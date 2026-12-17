use anyhow::{Result, Context};
use clap::Parser;
use std::fs;
use std::process;
use std::io::{self, Write};
use serde::{Deserialize, Serialize};
use chrono::Utc;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::timeout;
use std::sync::atomic::{AtomicU32, AtomicBool, AtomicU64, Ordering};
use std::collections::HashMap;
use tokio::sync::Mutex;
use std::sync::Mutex as StdMutex;
use std::time::Instant;
#[cfg(unix)]
use tokio::signal;

use sqlx::{Pool, MySql, Sqlite, Row, Column};
use mongodb::{Client, Database};
use lazy_static::lazy_static;
use tokio::net::{TcpListener, TcpStream};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

// Logging del hot path: cada println por query cuesta formateo + syscall +
// procesamiento en el cliente que lee el pipe. Off por defecto; activable
// con DBCUBE_ENGINE_LOG=1 para depurar.
lazy_static! {
    static ref VERBOSE: bool = std::env::var("DBCUBE_ENGINE_LOG")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
}

macro_rules! vlog {
    ($($arg:tt)*) => {
        if *VERBOSE {
            println!($($arg)*);
        }
    };
}

// Almacén global de conexiones persistentes
lazy_static! {
    static ref PERSISTENT_CONNECTIONS: Arc<Mutex<HashMap<String, SmartDatabasePools>>> = Arc::new(Mutex::new(HashMap::new()));
}

// Funciones para manejar conexiones persistentes
async fn store_persistent_connection(connection_id: String, pools: SmartDatabasePools) {
    let mut connections = PERSISTENT_CONNECTIONS.lock().await;
    connections.insert(connection_id, pools);
    vlog!("🔗 Conexión persistente almacenada");
}

async fn get_persistent_connection(connection_id: &str) -> Option<SmartDatabasePools> {
    let connections = PERSISTENT_CONNECTIONS.lock().await;
    connections.get(connection_id).cloned()
}

async fn remove_persistent_connection(connection_id: &str) -> Option<SmartDatabasePools> {
    let mut connections = PERSISTENT_CONNECTIONS.lock().await;
    if let Some(pools) = connections.remove(connection_id) {
        vlog!("🔒 Cerrando conexión persistente");
        drop(connections); // Release the lock before awaiting
        pools.close().await;
        Some(pools)
    } else {
        None
    }
}

async fn list_persistent_connections() -> Vec<String> {
    let connections = PERSISTENT_CONNECTIONS.lock().await;
    connections.keys().cloned().collect()
}

// Circuit Breaker para fail-fast
#[derive(Debug)]
pub struct CircuitBreaker {
    failure_count: AtomicU32,
    last_failure_nanos: AtomicU64,
    is_open: AtomicBool,
    failure_threshold: u32,
    recovery_timeout: Duration,
}

impl CircuitBreaker {
    pub fn new(failure_threshold: u32, recovery_timeout: Duration) -> Self {
        Self {
            failure_count: AtomicU32::new(0),
            last_failure_nanos: AtomicU64::new(0),
            is_open: AtomicBool::new(false),
            failure_threshold,
            recovery_timeout,
        }
    }

    pub fn is_open(&self) -> bool {
        if self.is_open.load(Ordering::Relaxed) {
            // Check if we should attempt recovery
            let last_failure_nanos = self.last_failure_nanos.load(Ordering::Relaxed);
            if last_failure_nanos > 0 {
                let now_nanos = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or(Duration::from_secs(0))
                    .as_nanos() as u64;
                let elapsed_nanos = now_nanos.saturating_sub(last_failure_nanos);
                let elapsed = Duration::from_nanos(elapsed_nanos);

                if elapsed > self.recovery_timeout {
                    self.is_open.store(false, Ordering::Relaxed);
                    self.failure_count.store(0, Ordering::Relaxed);
                    return false;
                }
            }
            return true;
        }
        false
    }

    pub fn record_success(&self) {
        self.failure_count.store(0, Ordering::Relaxed);
        self.is_open.store(false, Ordering::Relaxed);
    }

    pub fn record_failure(&self) {
        let failures = self.failure_count.fetch_add(1, Ordering::Relaxed) + 1;
        if failures >= self.failure_threshold {
            self.is_open.store(true, Ordering::Relaxed);
            let now_nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or(Duration::from_secs(0))
                .as_nanos() as u64;
            self.last_failure_nanos.store(now_nanos, Ordering::Relaxed);
        }
    }
}

// Pool único por motor de base de datos
#[derive(Clone)]
pub enum SmartDatabasePools {
    MySql {
        pool: Arc<Pool<MySql>>,
        circuit_breaker: Arc<CircuitBreaker>,
    },
    Postgres {
        // Conexiones COMPARTIDAS para queries autocommit (DML simple + raw). Cada
        // PgConn pipelinea múltiples queries en vuelo por el mismo socket → 100
        // lookups concurrentes ≈ 1 round-trip (la palanca del ciclo 7 que sqlx no
        // tenía) y cachea prepared statements por conexión. Round-robin con `next`.
        // Abiertas bajo demanda, reemplazadas si mueren, cerradas si quedan
        // ociosas (ver PgShared).
        clients: Arc<PgShared>,
        // Pool de conexiones EXCLUSIVAS para transacciones y batch_tx (BEGIN/COMMIT
        // necesitan aislamiento — no se pueden multiplexar en un cliente compartido).
        tx_pool: deadpool_postgres::Pool,
        circuit_breaker: Arc<CircuitBreaker>,
    },
    Sqlite {
        pool: Arc<Pool<Sqlite>>,
        circuit_breaker: Arc<CircuitBreaker>,
    },
    MongoDB {
        database: Database,
        circuit_breaker: Arc<CircuitBreaker>,
    },
    // Turso / libSQL remoto (cliente HTTP hrana). Se elige cuando motor=sqlite
    // y la URL es libsql://... La SQL generada es la misma de SQLite.
    Turso {
        db: Arc<libsql::Database>,
        circuit_breaker: Arc<CircuitBreaker>,
    },
}

/// Verificador que cifra pero NO valida el issuer del certificado. Equivale al
/// `sslmode=require` de libpq: TLS sí, verificación de CA no. Es lo que esperan
/// la mayoría de Postgres gestionados (Supabase/Neon/RDS), cuyos certs usan CAs
/// internas (p. ej. Amazon RDS) que no están en el set público de Mozilla y
/// fallarían con "UnknownIssuer". Para verificación estricta usar
/// `sslmode=verify-full` en la URL (ver build_pg_tls).
#[derive(Debug)]
struct NoCertVerify(Arc<rustls::crypto::CryptoProvider>);

impl rustls::client::danger::ServerCertVerifier for NoCertVerify {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> std::result::Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(
        &self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// Conector TLS (rustls) para tokio-postgres / deadpool.
///
/// `strict_verify=true` (sslmode=verify-ca/verify-full): valida el cert contra
/// las raíces de Mozilla (webpki-roots). `false` (sslmode ausente/require/prefer
/// — el default en cloud gestionado): cifra pero no valida el issuer, evitando
/// "UnknownIssuer" con CAs internas tipo Amazon RDS. En ambos casos el tráfico
/// va cifrado.
fn build_pg_tls(strict_verify: bool) -> Result<tokio_postgres_rustls::MakeRustlsConnect> {
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let config = if strict_verify {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| anyhow::anyhow!("rustls config error: {}", e))?
            .with_root_certificates(roots)
            .with_no_client_auth()
    } else {
        rustls::ClientConfig::builder_with_provider(provider.clone())
            .with_safe_default_protocol_versions()
            .map_err(|e| anyhow::anyhow!("rustls config error: {}", e))?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(NoCertVerify(provider)))
            .with_no_client_auth()
    };
    Ok(tokio_postgres_rustls::MakeRustlsConnect::new(config))
}

#[derive(Debug, Clone, Copy)]
pub enum OperationType {
    Read,      // SELECT
    Write,     // INSERT, UPDATE
    Critical,  // DELETE
}

impl SmartDatabasePools {
    pub async fn connect(args: &Args) -> Result<Self> {
        let circuit_breaker = Arc::new(CircuitBreaker::new(3, Duration::from_secs(30)));

        // Parámetros de pool configurables desde dbcube.config.js (sección `pool`)
        let is_sqlite = args.motor == "sqlite";
        let max_conns = args.max_connections.unwrap_or(if is_sqlite { 10 } else { 5 });
        // Nada "caliente" por defecto: las conexiones se abren al necesitarlas
        // y se cierran tras idle_timeout sin uso. Un proceso sin tráfico no
        // retiene conexiones en el servidor.
        let min_conns = args.min_connections.unwrap_or(0).min(max_conns);
        let acquire_timeout = Duration::from_millis(args.acquire_timeout_ms.unwrap_or(3000));
        let mut idle_timeout = Duration::from_millis(args.idle_timeout_ms.unwrap_or(60_000).max(1_000));

        // Timeout de sesión IDLE del lado servidor. Acota la vida de conexiones
        // huérfanas cuando el cliente muere de golpe (contenedor que se cae y
        // revive): el propio motor las cierra en vez de acumularlas hasta agotar
        // max_connections. 0 = desactivado (defaults del servidor).
        let session_idle_timeout_ms = args.session_idle_timeout_ms.unwrap_or(300_000);
        // Cerramos nosotros ANTES que el servidor: así una conexión ociosa se
        // cierra limpia en vez de quedar muerta dentro del pool.
        if session_idle_timeout_ms > 0 {
            let server = Duration::from_millis(session_idle_timeout_ms);
            let margin = (server / 10).max(Duration::from_secs(1));
            idle_timeout = idle_timeout.min(server.saturating_sub(margin).max(Duration::from_secs(1)));
        }

        match args.motor.as_str() {
            "mysql" => {
                // Connection string (TLS para PlanetScale/Aiven/RDS): sqlx parsea
                // la URL y aplica TLS según `?ssl-mode=` usando runtime-tokio-rustls.
                // Si no hay URL, se construyen ConnectOptions con campos sueltos
                // (evita panics por args faltantes y soporta contraseñas con @,#,/).
                let connect_options = if let Some(url) = args.url.as_deref().filter(|u| !u.is_empty()) {
                    use std::str::FromStr;
                    sqlx::mysql::MySqlConnectOptions::from_str(url)
                        .with_context(|| "Invalid MySQL connection URL")?
                } else {
                    let user = args.user.as_deref()
                        .ok_or_else(|| anyhow::anyhow!("Missing --user for MySQL connection"))?;
                    let host = args.host.as_deref()
                        .ok_or_else(|| anyhow::anyhow!("Missing --host for MySQL connection"))?;
                    let port = args.port
                        .ok_or_else(|| anyhow::anyhow!("Missing --port for MySQL connection"))?;
                    let mut opts = sqlx::mysql::MySqlConnectOptions::new()
                        .host(host)
                        .port(port)
                        .username(user)
                        .database(&args.database);
                    if let Some(pw) = args.password.as_deref() {
                        opts = opts.password(pw);
                    }
                    opts
                };

                // wait_timeout del servidor (en segundos). Con un valor corto,
                // MySQL cierra por sí mismo las conexiones huérfanas en `Sleep`
                // tras una muerte abrupta del cliente, en vez de retenerlas hasta
                // el default de 8h. Las conexiones VIVAS del pool que el servidor
                // cierre por inactividad se revalidan con test_before_acquire y se
                // reconectan de forma transparente.
                let mysql_wait_secs: Option<u64> = if session_idle_timeout_ms > 0 {
                    Some((session_idle_timeout_ms / 1000).max(1))
                } else {
                    None
                };

                // Pool con auto-reconexión y validación
                let pool = Arc::new(sqlx::mysql::MySqlPoolOptions::new()
                    .max_connections(max_conns)
                    .min_connections(min_conns)
                    .acquire_timeout(acquire_timeout)
                    .idle_timeout(Some(idle_timeout))
                    .max_lifetime(Some(Duration::from_secs(18000))) // Reciclar conexiones cada 5 horas
                    .test_before_acquire(true)  // ✅ Validar que la conexión esté viva antes de usar
                    .after_connect(move |conn, _meta| {
                        Box::pin(async move {
                            if let Some(secs) = mysql_wait_secs {
                                sqlx::query(&format!("SET SESSION wait_timeout = {}", secs))
                                    .execute(&mut *conn).await?;
                            }
                            Ok(())
                        })
                    })
                    .connect_with(connect_options).await
                    .with_context(|| "Failed to connect MySQL pool")?);

                Ok(SmartDatabasePools::MySql {
                    pool,
                    circuit_breaker,
                })
            }
            "postgresql" | "postgres" => {
                let has_url = args.url.as_deref().map(|u| !u.is_empty()).unwrap_or(false);

                // Verificación estricta del cert SOLO si la URL pide
                // sslmode=verify-ca / verify-full. Por defecto (require/prefer/
                // ausente, lo común en cloud gestionado) ciframos sin validar el
                // issuer — evita "UnknownIssuer" con CAs internas (Amazon RDS).
                let strict_verify = args.url.as_deref()
                    .map(|u| u.contains("sslmode=verify-ca") || u.contains("sslmode=verify-full"))
                    .unwrap_or(false);
                let tls = build_pg_tls(strict_verify)?;

                // --- Config para conexiones compartidas (autocommit) ---
                let mut pg_config = if has_url {
                    use std::str::FromStr;
                    let clean = strip_pooler_params(args.url.as_deref().unwrap());
                    let c = tokio_postgres::Config::from_str(&clean)
                        .with_context(|| "Invalid PostgreSQL connection URL")?;
                    c
                } else {
                    let user = args.user.as_deref()
                        .ok_or_else(|| anyhow::anyhow!("Missing --user (or --url) for PostgreSQL connection"))?;
                    let host = args.host.as_deref()
                        .ok_or_else(|| anyhow::anyhow!("Missing --host (or --url) for PostgreSQL connection"))?;
                    let port = args.port
                        .ok_or_else(|| anyhow::anyhow!("Missing --port (or --url) for PostgreSQL connection"))?;
                    let mut c = tokio_postgres::Config::new();
                    c.host(host).port(port).user(user).dbname(&args.database)
                        .options("-c statement_timeout=30000");
                    if let Some(pw) = args.password.as_deref() {
                        c.password(pw);
                    }
                    c
                };
                // TCP keepalive: detecta en ~1 min un servidor/red caído (por
                // defecto serían 2 h) para que la conexión muerta se reemplace.
                pg_config
                    .keepalives(true)
                    .keepalives_idle(Duration::from_secs(30))
                    .keepalives_interval(Duration::from_secs(10))
                    .keepalives_retries(3)
                    .connect_timeout(acquire_timeout);

                // Pooler en modo transacción: ni preparadas con nombre ni SET de
                // sesión (el ajuste se quedaría pegado a una conexión compartida
                // con otros clientes, y el ping no llegaría a esa misma conexión).
                let pooler = args.pooler || url_says_pooler(args.url.as_deref());
                POOLER_MODE.store(pooler, Ordering::Relaxed);
                if pooler {
                    vlog!("ℹ️  Pooler mode: sentencias sin nombre, sin idle_session_timeout");
                }

                // Conexiones compartidas: bajo demanda (nada se abre aquí).
                let mut tx_config = pg_config.clone();
                // Nombre visible en pg_stat_activity: el de la URL si lo trae
                // (?application_name=...), si no "dbcube"; las de transacción
                // llevan el sufijo "-tx".
                let app_name = pg_config.get_application_name().unwrap_or("dbcube").to_string();
                pg_config.application_name(&app_name);
                tx_config.application_name(&format!("{}-tx", app_name));

                let clients = PgShared::new(
                    pg_config,
                    tls.clone(),
                    pooler,
                    session_idle_timeout_ms,
                    max_conns as usize,
                    min_conns as usize,
                    acquire_timeout,
                    idle_timeout,
                );

                // --- Pool de transacciones (deadpool, conexiones exclusivas) ---
                // deadpool crea bajo demanda y (RecyclingMethod::Fast) descarta
                // las cerradas al reutilizar; el reaper de abajo cierra las ociosas.
                let idle_ms = if pooler { 0 } else { session_idle_timeout_ms };
                let manager = deadpool_postgres::Manager::from_config(
                    tx_config,
                    tls,
                    deadpool_postgres::ManagerConfig {
                        recycling_method: deadpool_postgres::RecyclingMethod::Fast,
                    },
                );
                let tx_pool = deadpool_postgres::Pool::builder(manager)
                    .max_size((max_conns as usize).max(1))
                    .runtime(deadpool_postgres::Runtime::Tokio1)
                    .wait_timeout(Some(acquire_timeout))
                    .create_timeout(Some(acquire_timeout))
                    .post_create(deadpool::managed::Hook::async_fn(move |client: &mut <deadpool_postgres::Manager as deadpool::managed::Manager>::Type, _metrics: &deadpool::managed::Metrics| {
                        Box::pin(async move {
                            if idle_ms > 0 {
                                let _ = client
                                    .batch_execute(&format!("SET idle_session_timeout = {}", idle_ms))
                                    .await;
                            }
                            Ok::<(), deadpool::managed::HookError<tokio_postgres::Error>>(())
                        })
                    }))
                    .build()
                    .with_context(|| "Failed to build PostgreSQL transaction pool")?;

                {
                    let weak = tx_pool.weak();
                    let every = (idle_timeout / 2).clamp(Duration::from_secs(1), Duration::from_secs(30));
                    tokio::spawn(async move {
                        loop {
                            tokio::time::sleep(every).await;
                            let Some(pool) = weak.upgrade() else { break };
                            pool.retain(|c, m| !c.is_closed() && m.last_used() < idle_timeout);
                        }
                    });
                }

                Ok(SmartDatabasePools::Postgres {
                    clients,
                    tx_pool,
                    circuit_breaker,
                })
            }
            "sqlite" => {
                // Turso / libSQL: si la URL es remota (libsql://, http(s)://) se
                // usa el cliente remoto de libsql en vez del SQLite local de sqlx.
                if let Some(url) = args.url.as_deref().filter(|u| {
                    u.starts_with("libsql://") || u.starts_with("http://") || u.starts_with("https://")
                }) {
                    let token = args.auth_token.clone().unwrap_or_default();
                    let db = libsql::Builder::new_remote(url.to_string(), token)
                        .build().await
                        .with_context(|| "Failed to connect Turso/libSQL")?;
                    return Ok(SmartDatabasePools::Turso {
                        db: Arc::new(db),
                        circuit_breaker,
                    });
                }

                let database_url = format!("sqlite:{}", args.database);

                // Pool optimizado con WAL mode para múltiples lecturas concurrentes
                let pool = Arc::new(sqlx::sqlite::SqlitePoolOptions::new()
                    .max_connections(max_conns)
                    .min_connections(min_conns)
                    .acquire_timeout(acquire_timeout)
                    .idle_timeout(Some(idle_timeout))
                    .max_lifetime(Some(Duration::from_secs(18000))) // Reciclar conexiones cada 5 horas
                    .test_before_acquire(true)  // ✅ Validar que la conexión esté viva antes de usar
                    .after_connect(|conn, _meta| {
                        Box::pin(async move {
                            // Habilitar WAL mode para mejor concurrencia en lecturas
                            sqlx::query("PRAGMA journal_mode = WAL;").execute(&mut *conn).await?;
                            // Optimizar sincronización (NORMAL es más rápido que FULL)
                            sqlx::query("PRAGMA synchronous = NORMAL;").execute(&mut *conn).await?;
                            // Aumentar tamaño de página para mejor rendimiento
                            sqlx::query("PRAGMA cache_size = -64000;").execute(&mut *conn).await?;
                            // Reducir tiempo de espera para locks
                            sqlx::query("PRAGMA busy_timeout = 5000;").execute(&mut *conn).await?;
                            // Optimizar memoria
                            sqlx::query("PRAGMA temp_store = MEMORY;").execute(&mut *conn).await?;
                            Ok(())
                        })
                    })
                    .connect(&database_url).await
                    .with_context(|| "Failed to connect SQLite pool")?);

                Ok(SmartDatabasePools::Sqlite {
                    pool,
                    circuit_breaker,
                })
            }
            "mongodb" => {
                // Connection string (Atlas): el driver soporta mongodb+srv:// y TLS
                // de forma nativa. Si hay URL, se usa tal cual.
                if let Some(url) = args.url.as_deref().filter(|u| !u.is_empty()) {
                    let mut opts = mongodb::options::ClientOptions::parse(url).await
                        .with_context(|| "Failed to parse MongoDB connection URL")?;
                    // max_idle_time: el driver cierra las conexiones ociosas del
                    // pool pasado este tiempo (cierre limpio → el servidor libera
                    // el backend), acotando el consumo de conexiones.
                    opts.max_idle_time = Some(idle_timeout);
                    opts.min_pool_size = Some(min_conns);
                    if args.max_connections.is_some() {
                        opts.max_pool_size = Some(max_conns);
                    }
                    let client = Client::with_options(opts)
                        .with_context(|| "Failed to connect MongoDB (URL)")?;
                    let db = client.database(&args.database);
                    return Ok(SmartDatabasePools::MongoDB { database: db, circuit_breaker });
                }
                let host = args.host.as_deref()
                    .ok_or_else(|| anyhow::anyhow!("Missing --host for MongoDB connection"))?;
                let port = args.port
                    .ok_or_else(|| anyhow::anyhow!("Missing --port for MongoDB connection"))?;
                // Percent-encode de credenciales: la URI de MongoDB lo exige
                // para caracteres reservados (@, :, /, %)
                fn pct(s: &str) -> String {
                    let mut out = String::with_capacity(s.len());
                    for b in s.bytes() {
                        match b {
                            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9'
                            | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
                            _ => out.push_str(&format!("%{:02X}", b)),
                        }
                    }
                    out
                }
                // Credenciales opcionales (instancias locales sin auth).
                // directConnection: evita que el driver intente descubrir los
                // hosts anunciados por el replica set (que pueden no ser
                // alcanzables desde fuera, p. ej. Docker con puerto mapeado).
                let credentials = match (args.user.as_deref(), args.password.as_deref()) {
                    (Some(u), Some(p)) if !u.is_empty() => format!("{}:{}@", pct(u), pct(p)),
                    (Some(u), None) if !u.is_empty() => format!("{}@", pct(u)),
                    _ => String::new(),
                };
                let database_url = format!(
                    "mongodb://{}{}:{}/?directConnection=true",
                    credentials, host, port
                );
                let mut opts = mongodb::options::ClientOptions::parse(&database_url).await?;
                opts.max_idle_time = Some(idle_timeout);
                opts.min_pool_size = Some(min_conns);
                if args.max_connections.is_some() {
                    opts.max_pool_size = Some(max_conns);
                }
                let client = Client::with_options(opts)?;
                let db = client.database(&args.database);

                Ok(SmartDatabasePools::MongoDB {
                    database: db,
                    circuit_breaker,
                })
            }
            _ => Err(anyhow::anyhow!("Unsupported database type")),
        }
    }

    // Pool único - siempre devuelve el mismo pool independientemente del tipo de operación
    pub fn get_pool_for_operation(&self, _op_type: OperationType) -> Result<Arc<dyn std::any::Any + Send + Sync>> {
        match self {
            SmartDatabasePools::MySql { pool, .. } =>
                Ok(pool.clone() as Arc<dyn std::any::Any + Send + Sync>),
            // Postgres ya no expone un Pool<Postgres> de sqlx (usa tokio-postgres);
            // este getter genérico no se usa para Postgres.
            SmartDatabasePools::Postgres { .. } =>
                Ok(Arc::new(()) as Arc<dyn std::any::Any + Send + Sync>),
            SmartDatabasePools::Sqlite { pool, .. } =>
                Ok(pool.clone() as Arc<dyn std::any::Any + Send + Sync>),
            SmartDatabasePools::MongoDB { database, .. } =>
                Ok(Arc::new(database.clone()) as Arc<dyn std::any::Any + Send + Sync>),
            SmartDatabasePools::Turso { .. } =>
                Ok(Arc::new(()) as Arc<dyn std::any::Any + Send + Sync>),
        }
    }

    // Circuit Breaker Check (fail-fast)
    pub fn check_circuit(&self) -> Result<()> {
        let circuit_breaker = match self {
            SmartDatabasePools::MySql { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::Postgres { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::Sqlite { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::MongoDB { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::Turso { circuit_breaker, .. } => circuit_breaker,
        };

        if circuit_breaker.is_open() {
            return Err(anyhow::anyhow!("Circuit breaker is OPEN - failing fast to prevent cascade failures"));
        }
        Ok(())
    }

    // Lazy Health Check - solo después de errores
    pub async fn lazy_health_check(&self) -> Result<bool> {
        vlog!("🏥 Performing lazy health check after error...");

        let check_result = timeout(Duration::from_secs(3), async {
            match self {
                SmartDatabasePools::MySql { pool, .. } => {
                    sqlx::query("SELECT 1").fetch_one(pool.as_ref()).await.map(|_| ())
                }
                SmartDatabasePools::Postgres { clients, .. } => {
                    match clients.get().await {
                        Ok(c) => c.client.simple_query("SELECT 1").await
                            .map(|_| ())
                            .map_err(|e| sqlx::Error::Protocol(e.to_string())),
                        Err(e) => Err(sqlx::Error::Protocol(e.to_string())),
                    }
                }
                SmartDatabasePools::Sqlite { pool, .. } => {
                    sqlx::query("SELECT 1").fetch_one(pool.as_ref()).await.map(|_| ())
                }
                SmartDatabasePools::MongoDB { database, .. } => {
                    database.run_command(mongodb::bson::doc! {"ping": 1}).await
                        .map(|_| ())
                        .map_err(|e| sqlx::Error::Protocol(e.to_string()))
                }
                SmartDatabasePools::Turso { db, .. } => {
                    match db.connect() {
                        Ok(conn) => conn.execute("SELECT 1", ()).await
                            .map(|_| ())
                            .map_err(|e| sqlx::Error::Protocol(e.to_string())),
                        Err(e) => Err(sqlx::Error::Protocol(e.to_string())),
                    }
                }
            }
        }).await;

        match check_result {
            Ok(Ok(_)) => {
                vlog!("✅ Health check passed");
                Ok(true)
            }
            Ok(Err(e)) => {
                eprintln!("❌ Health check failed: {}", e);
                Ok(false)
            }
            Err(_) => {
                eprintln!("⏰ Health check timed out");
                Ok(false)
            }
        }
    }

    // Record success for circuit breaker
    pub fn record_success(&self) {
        let circuit_breaker = match self {
            SmartDatabasePools::MySql { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::Postgres { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::Sqlite { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::MongoDB { circuit_breaker, .. } => circuit_breaker,
            SmartDatabasePools::Turso { circuit_breaker, .. } => circuit_breaker,
        };
        circuit_breaker.record_success();
    }


    // Cerrar el pool único
    pub async fn close(&self) {
        match self {
            SmartDatabasePools::MySql { pool, .. } => {
                pool.close().await;
            }
            SmartDatabasePools::Postgres { clients, tx_pool, .. } => {
                clients.close();
                tx_pool.close();
            }
            SmartDatabasePools::Sqlite { pool, .. } => {
                pool.close().await;
            }
            SmartDatabasePools::MongoDB { .. } => {} // MongoDB client cierra automáticamente
            SmartDatabasePools::Turso { .. } => {} // cliente HTTP, sin pool que cerrar
        }
        vlog!("🔒 Database connection pool closed");
    }
}

#[derive(Parser, Debug)]
#[command(name = "query-engine")]
#[command(about = "Dbcube Query Engine - Handles database connections and queries")]
pub struct Args {
    #[arg(long)]
    action: String,
    
    #[arg(long)]
    database_ref: String,
    
    #[arg(long)]
    database: String,
    
    /// Database type (mysql, postgresql, sqlite, mongodb)
    #[arg(long)]
    motor: String,
    
    /// Unique identifier for the process
    #[arg(long)]
    id: String,
    
    /// Database host (not required for SQLite)
    #[arg(long)]
    host: Option<String>,
    
    /// Database port (not required for SQLite)
    #[arg(long)]
    port: Option<u16>,
    
    /// Database user (not required for SQLite)
    #[arg(long)]
    user: Option<String>,
    
    /// Database password (not required for SQLite)
    #[arg(long)]
    password: Option<String>,

    /// Full connection string (overrides host/port/user/password when present).
    /// Postgres: postgresql://user:pass@host:5432/db?sslmode=require
    /// MySQL:    mysql://user:pass@host:3306/db?ssl-mode=REQUIRED
    /// MongoDB:  mongodb+srv://user:pass@cluster.mongodb.net/db
    /// Turso:    libsql://your-db.turso.io   (con --auth-token)
    #[arg(long)]
    url: Option<String>,

    /// Auth token para Turso/libSQL (motor sqlite + url libsql://...)
    #[arg(long)]
    auth_token: Option<String>,

    /// La conexión va por un pooler en modo transacción (PgBouncer, Supavisor,
    /// el endpoint agrupado de Supabase/Neon/dbtrix). Ahí no se pueden usar
    /// sentencias preparadas con nombre ni fijar ajustes de sesión, porque la
    /// conexión de servidor se comparte entre clientes. Se activa solo si la
    /// URL trae `pgbouncer=true` (misma convención que Prisma) o `pooler=true`.
    #[arg(long)]
    pooler: bool,

    /// TCP server port for server mode (default: 9944)
    #[arg(long)]
    tcp_port: Option<u16>,

    /// Max pool connections (default: 5; sqlite: 10)
    #[arg(long)]
    max_connections: Option<u32>,

    /// Min pool connections kept open while idle (default: 0)
    #[arg(long)]
    min_connections: Option<u32>,

    /// Timeout to acquire a pool connection, in ms (default: 3000)
    #[arg(long)]
    acquire_timeout_ms: Option<u64>,

    /// Close idle connections after this many ms (default: 60000; always below
    /// session_idle_timeout_ms)
    #[arg(long)]
    idle_timeout_ms: Option<u64>,

    /// Server-side idle SESSION timeout in ms: the database itself terminates a
    /// session left idle longer than this. Bounds how long orphaned connections
    /// survive after an ungraceful client death (e.g. a container that crashes
    /// and restarts), which otherwise pile up until the server runs out of
    /// connections. 0 disables it (use server defaults). (default: 300000 = 5 min)
    #[arg(long)]
    session_idle_timeout_ms: Option<u64>,

    /// DML JSON for execute action
    #[arg(long)]
    dml: Option<String>,

    /// Raw SQL (or MongoDB command JSON) for raw action
    #[arg(long)]
    query: Option<String>,

    /// JSON array of bind parameters for raw action
    #[arg(long)]
    params: Option<String>,
}

impl Args {
    fn validate(&self) -> Result<()> {
        // Validar acción execute
        if self.action == "execute" {
            if self.dml.is_none() {
                return Err(anyhow::anyhow!("--dml is required for execute action"));
            }
            
            // Validar que el JSON sea válido
            if let Some(dml_json) = &self.dml {
                serde_json::from_str::<DMLQuery>(dml_json)
                    .with_context(|| "Invalid DML JSON format")?;
            }
        }

        // Validar motores soportados ("postgres" es alias de "postgresql")
        match self.motor.as_str() {
            "mysql" | "postgresql" | "postgres" | "sqlite" | "mongodb" => {}
            _ => return Err(anyhow::anyhow!("Unsupported database motor: {}", self.motor)),
        }

        // Si se pasa una connection string (--url), ella aporta todos los datos
        // de conexión; no exigimos host/port/user/password sueltos.
        let has_url = self.url.as_deref().map(|u| !u.is_empty()).unwrap_or(false);

        // Validar conexión para bases de datos no SQLite (cuando NO hay url)
        if self.motor != "sqlite" && !has_url {
            if self.host.is_none() {
                return Err(anyhow::anyhow!("--host (or --url) is required for database type: {}", self.motor));
            }
            if self.port.is_none() {
                return Err(anyhow::anyhow!("--port (or --url) is required for database type: {}", self.motor));
            }
            // MongoDB permite instancias sin autenticación (p. ej. desarrollo
            // local); los motores SQL siempre requieren credenciales
            if self.motor != "mongodb" {
                if self.user.is_none() {
                    return Err(anyhow::anyhow!("--user (or --url) is required for database type: {}", self.motor));
                }
                if self.password.is_none() {
                    return Err(anyhow::anyhow!("--password (or --url) is required for database type: {}", self.motor));
                }
            }
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct ProcessInfo {
    id: String,
    pid: u32,
    database: String,
    motor: String,
    host: Option<String>,
    port: Option<u16>,
    user: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct WhereCondition {
    column: Option<String>,
    operator: Option<String>,
    value: Option<serde_json::Value>,
    #[serde(rename = "type")]
    condition_type: String,
    #[serde(rename = "isGroup")]
    is_group: bool,
    conditions: Option<Vec<WhereCondition>>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct JoinCondition {
    #[serde(rename = "type")]
    join_type: String,
    table: String,
    on: JoinOn,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct JoinOn {
    column1: String,
    operator: String,
    column2: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct OrderBy {
    column: String,
    direction: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct Aggregation {
    #[serde(rename = "type")]
    agg_type: String,
    column: String,
    alias: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct DMLQuery {
    #[serde(rename = "type")]
    query_type: String,
    database: String,
    table: String,
    columns: Vec<String>,
    distinct: bool,
    joins: Vec<JoinCondition>,
    #[serde(rename = "where")]
    where_conditions: Vec<WhereCondition>,
    #[serde(rename = "orderBy")]
    order_by: Vec<OrderBy>,
    #[serde(rename = "groupBy")]
    group_by: Vec<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    data: Option<serde_json::Value>,
    aggregation: Option<Aggregation>,
    #[serde(default)]
    having: Vec<WhereCondition>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct QueryResult {
    pub success: bool,
    pub data: Vec<serde_json::Value>,
    pub message: String,
}

#[derive(Serialize, Deserialize, Debug)]
struct ProcessResponse {
    status: u16,
    message: String,
    data: Option<serde_json::Value>,
    timestamp: String,
}

impl ProcessResponse {
    fn new(status: u16, message: &str, data: Option<serde_json::Value>) -> Self {
        Self {
            status,
            message: message.to_string(),
            data,
            timestamp: Utc::now().to_rfc3339(),
        }
    }
    
    fn print(&self) {
        // Logs de usuario van a stderr
        eprintln!("⚡ {}", self.message);

        // Respuesta estructurada va a stdout. Un fallo de serialización o de
        // flush no debe tumbar el proceso: el cliente detecta la ausencia de
        // respuesta vía timeout.
        match serde_json::to_string(self) {
            Ok(json) => println!("PROCESS_RESPONSE:{}", json),
            Err(e) => println!(
                "PROCESS_RESPONSE:{{\"status\":500,\"message\":\"Failed to serialize response: {}\",\"data\":null,\"timestamp\":\"\"}}",
                e.to_string().replace('"', "'")
            ),
        }
        let _ = io::stdout().flush();
        let _ = io::stderr().flush();
    }
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

fn format_database_error(error: &anyhow::Error, motor: &str) -> String {
    let error_string = error.to_string();
    
    // Extraer solo el mensaje de error sin formato adicional
    match motor {
        "mysql" => {
            if error_string.contains("(code:") {
                // Formato: (code: 1) no such table: users
                if let Some(code_start) = error_string.find("(code:") {
                    if let Some(code_end) = error_string[code_start..].find(")") {
                        let message_part = &error_string[code_start + code_end + 2..].trim();
                        return message_part.to_string();
                    }
                }
            }
            // Fallback para otros formatos de error de MySQL
            error_string
        }
        "postgresql" => {
            if error_string.contains("(code:") {
                // Formato similar a MySQL
                if let Some(code_start) = error_string.find("(code:") {
                    if let Some(code_end) = error_string[code_start..].find(")") {
                        let message_part = &error_string[code_start + code_end + 2..].trim();
                        return message_part.to_string();
                    }
                }
            }
            // Fallback para otros formatos de error de PostgreSQL
            error_string
        }
        "sqlite" => {
            if error_string.contains("(code:") {
                // Formato: (code: 1) no such table: users
                if let Some(code_start) = error_string.find("(code:") {
                    if let Some(code_end) = error_string[code_start..].find(")") {
                        let message_part = &error_string[code_start + code_end + 2..].trim();
                        return message_part.to_string();
                    }
                }
            }
            // Fallback para otros formatos de error de SQLite
            error_string
        }
        "mongodb" => {
            // MongoDB tiene un formato diferente
            if error_string.contains("error code:") {
                if let Some(code_start) = error_string.find("error code:") {
                    let after_code = &error_string[code_start + 12..];
                    if let Some(code_end) = after_code.find(" ") {
                        let message_part = after_code[code_end..].trim();
                        return message_part.to_string();
                    }
                }
            }
            // Fallback para otros formatos de error de MongoDB
            error_string
        }
        _ => {
            // Formato genérico para cualquier otro motor
            error_string
        }
    }
}

// Determina si un error es de sistema (conectividad) o de usuario (SQL)
fn is_system_error(error: &anyhow::Error, motor: &str) -> bool {
    let error_string = error.to_string().to_lowercase();

    // Errores de sistema comunes en todos los motores
    let system_error_patterns = [
        "connection",
        "timeout",
        "network",
        "broken pipe",
        "connection reset",
        "connection refused",
        "connection closed",
        "pool timed out",
        "too many connections",
        "max_connections",
        "server has gone away",
        "lost connection",
        "unable to connect",
        "could not connect",
        "io error",
        "connection pool",
    ];

    // Primero verificar patrones generales de sistema
    for pattern in &system_error_patterns {
        if error_string.contains(pattern) {
            return true;
        }
    }

    // Códigos de error específicos por motor
    match motor {
        "mysql" => {
            // Códigos de error de MySQL que son de SISTEMA
            // 2002: Can't connect to server
            // 2003: Can't connect to MySQL server
            // 2006: MySQL server has gone away
            // 2013: Lost connection to MySQL server
            // 1040: Too many connections
            // 1203: User already has more than 'max_user_connections'
            if error_string.contains("(42s02)") || // Table doesn't exist
               error_string.contains("1146") ||     // Table doesn't exist
               error_string.contains("1054") ||     // Unknown column
               error_string.contains("1064") ||     // SQL syntax error
               error_string.contains("1452") ||     // Foreign key constraint
               error_string.contains("1062") {      // Duplicate entry
                return false; // Errores de usuario/SQL
            }
            if error_string.contains("2002") ||
               error_string.contains("2003") ||
               error_string.contains("2006") ||
               error_string.contains("2013") ||
               error_string.contains("1040") ||
               error_string.contains("1203") {
                return true; // Errores de sistema
            }
        }
        "postgresql" => {
            // Códigos de error de PostgreSQL que son de USUARIO
            // 42P01: undefined_table
            // 42703: undefined_column
            // 42601: syntax_error
            // 23505: unique_violation
            // 23503: foreign_key_violation
            if error_string.contains("42p01") || // Table doesn't exist
               error_string.contains("42703") || // Column doesn't exist
               error_string.contains("42601") || // Syntax error
               error_string.contains("23505") || // Unique violation
               error_string.contains("23503") {  // Foreign key violation
                return false; // Errores de usuario/SQL
            }
            // 08000-08006: Connection errors
            // 53000-53400: Insufficient resources
            if error_string.contains("08000") ||
               error_string.contains("08003") ||
               error_string.contains("08006") ||
               error_string.contains("53") {
                return true; // Errores de sistema
            }
        }
        "sqlite" => {
            // SQLite: errores de usuario comunes
            if error_string.contains("no such table") ||
               error_string.contains("no such column") ||
               error_string.contains("syntax error") ||
               error_string.contains("constraint failed") {
                return false; // Errores de usuario/SQL
            }
            // SQLite: errores de sistema
            if error_string.contains("database is locked") ||
               error_string.contains("disk i/o error") ||
               error_string.contains("database disk image is malformed") {
                return true; // Errores de sistema
            }
        }
        "mongodb" => {
            // MongoDB: errores de usuario
            if error_string.contains("collection") && error_string.contains("not found") {
                return false;
            }
        }
        _ => {}
    }

    // Por defecto, si no podemos determinar, asumimos que NO es error de sistema
    // Esto evita que errores de SQL activen el circuit breaker
    false
}

fn get_process_registry_path() -> Result<std::path::PathBuf> {
    #[cfg(unix)]
    let home_dir = std::env::var("HOME")
        .with_context(|| "Failed to get HOME environment variable")?;

    #[cfg(windows)]
    let home_dir = std::env::var("USERPROFILE")
        .with_context(|| "Failed to get USERPROFILE environment variable")?;

    let dbcube_dir = std::path::Path::new(&home_dir).join(".dbcube");

    if !dbcube_dir.exists() {
        fs::create_dir_all(&dbcube_dir)
            .with_context(|| "Failed to create .dbcube directory")?;
    }
    
    Ok(dbcube_dir.join("processes.json"))
}




fn format_value_for_sql(value: &serde_json::Value, motor: &str) -> String {
    match value {
        serde_json::Value::String(s) => {
            // Detectar y convertir fechas a formato SQL estándar
            // Formatos soportados:
            // - Solo fecha: "2024-01-15" o "2004-03-16"
            // - ISO 8601 con hora: "2024-01-15T10:30:00.000Z" o "2024-01-15T10:30:00Z"
            // - ISO sin Z: "2024-01-15T10:30:00"

            // Verificar si es formato de fecha YYYY-MM-DD (con o sin hora)
            if s.len() >= 10 && s.chars().nth(4) == Some('-') && s.chars().nth(7) == Some('-') {
                // Es formato de fecha válido
                if s.contains('T') && s.len() >= 19 {
                    // Tiene hora: "2024-01-15T10:30:00[.ms][Z/+offset]"
                    let date_part = if s.contains('Z') {
                        s.split('Z').next().unwrap_or(s)
                    } else if s.contains('+') {
                        s.split('+').next().unwrap_or(s)
                    } else if s.contains('.') {
                        s.split('.').next().unwrap_or(s)
                    } else {
                        s.as_str()
                    };

                    // Reemplazar 'T' por espacio: "YYYY-MM-DD HH:MM:SS"
                    let sql_datetime = date_part.replace('T', " ");
                    // Solo tratar como fecha si TODOS los caracteres son válidos;
                    // si no, cae al escape genérico (evita inyección vía strings
                    // que solo aparentan ser fechas)
                    let is_valid_datetime = sql_datetime
                        .chars()
                        .all(|c| c.is_ascii_digit() || c == '-' || c == ':' || c == ' ');
                    if is_valid_datetime {
                        return format!("'{}'", sql_datetime);
                    }
                } else if s.len() == 10 {
                    // Solo fecha sin hora: "YYYY-MM-DD"
                    // Verificar que los caracteres sean válidos (números y guiones)
                    let is_valid_date = s.chars().enumerate().all(|(i, c)| {
                        if i == 4 || i == 7 {
                            c == '-'
                        } else {
                            c.is_ascii_digit()
                        }
                    });

                    if is_valid_date {
                        return format!("'{}'", s);
                    }
                }
            }

            // Si no es fecha, escapar caracteres especiales para SQL.
            // Solo MySQL trata '\' como carácter de escape; duplicarlo en
            // SQLite/PostgreSQL corrompe los datos (se guardaría '\\').
            let escaped = if motor == "mysql" {
                s.replace('\\', "\\\\").replace('\'', "''")
            } else {
                s.replace('\'', "''")
            };
            format!("'{}'", escaped)
        }
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        serde_json::Value::Null => "NULL".to_string(),
        serde_json::Value::Array(arr) => {
            let values: Vec<String> = arr.iter().map(|v| format_value_for_sql(v, motor)).collect();
            format!("({})", values.join(", "))
        }
        _ => "NULL".to_string(),
    }
}

fn cleanup_dead_processes() -> Result<()> {
    let registry_path = get_process_registry_path()?;
    
    if !registry_path.exists() {
        return Ok(());
    }
    
    let registry_data = fs::read_to_string(&registry_path)
        .with_context(|| "Failed to read process registry")?;
    
    let processes: Vec<ProcessInfo> = serde_json::from_str(&registry_data)
        .with_context(|| "Failed to parse process registry")?;
    
    let mut active_processes = Vec::new();
    
    for process in processes {
        // Verificar si el proceso está activo
        #[cfg(unix)]
        {
            use nix::sys::signal::{self, Signal};
            use nix::unistd::Pid;
            
            let pid = Pid::from_raw(process.pid as i32);
            if signal::kill(pid, None).is_ok() {
                active_processes.push(process);
            }
        }
        
        #[cfg(windows)]
        {
            use std::process::Command;
            
            let output = Command::new("tasklist")
                .args(["/FI", &format!("PID eq {}", process.pid)])
                .output();
            
            if let Ok(output) = output {
                let output_str = String::from_utf8_lossy(&output.stdout);
                if output_str.contains(&process.pid.to_string()) {
                    active_processes.push(process);
                }
            }
        }
    }
    
    // Guardar solo procesos activos
    let registry_json = serde_json::to_string_pretty(&active_processes)?;
    fs::write(&registry_path, registry_json)
        .with_context(|| format!("Failed to save process registry: {}", registry_path.display()))?;
    
    Ok(())
}

/// Rejects conditions that cannot be turned into a filter.
///
/// A condition without a usable value used to be skipped, so the query ran
/// without it: `where('id', '=', undefined).delete()` emptied the table. Every
/// path that builds a filter calls this first.
fn validate_conditions(dml: &DMLQuery, is_mongodb: bool) -> Result<()> {
    let filters = count_valid_conditions(&dml.where_conditions, is_mongodb)?;
    count_valid_conditions(&dml.having, is_mongodb)?;

    // `whereGroup(() => {})` adds no filter. Harmless in a read, not in a write.
    let is_write = matches!(dml.query_type.as_str(), "update" | "delete");
    if is_write && filters == 0 && !dml.where_conditions.is_empty() {
        return Err(anyhow::anyhow!(
            "The WHERE of this {} has no conditions: it would affect every row", dml.query_type
        ));
    }
    Ok(())
}

fn count_valid_conditions(conditions: &[WhereCondition], is_mongodb: bool) -> Result<usize> {
    let mut count = 0;
    for condition in conditions {
        if condition.is_group {
            count += count_valid_conditions(condition.conditions.as_deref().unwrap_or(&[]), is_mongodb)?;
            continue;
        }
        let column = condition.column.as_deref().unwrap_or("");
        let operator = condition.operator.as_deref().unwrap_or("");
        if column.is_empty() || operator.is_empty() {
            return Err(anyhow::anyhow!("A WHERE or HAVING condition needs a column and an operator"));
        }
        // JSON null llega como None, igual que un valor ausente (undefined)
        let value = condition.value.as_ref().filter(|v| !v.is_null());
        match operator {
            "IS NULL" | "IS NOT NULL" => {}
            "IN" | "NOT IN" => {
                if !value.and_then(|v| v.as_array()).is_some_and(|v| !v.is_empty()) {
                    return Err(anyhow::anyhow!("{} on '{}' needs a non-empty list of values", operator, column));
                }
            }
            "BETWEEN" | "NOT BETWEEN" => {
                let complete = value.and_then(|v| v.as_array())
                    .is_some_and(|v| v.len() == 2 && v.iter().all(|x| !x.is_null()));
                if !complete {
                    return Err(anyhow::anyhow!("{} on '{}' needs two values", operator, column));
                }
            }
            // En MongoDB comparar con null es válido: campo nulo o ausente
            "=" | "!=" | "<>" if is_mongodb => {}
            _ => {
                if value.is_none() {
                    return Err(anyhow::anyhow!(
                        "The value for '{}' {} is null or undefined. To match NULL use whereNull() or whereNotNull()",
                        column, operator
                    ));
                }
            }
        }
        count += 1;
    }
    Ok(count)
}

fn build_where_clause(conditions: &[WhereCondition], motor: &str) -> String {
    if conditions.is_empty() {
        return String::new();
    }
    
    let mut clause = String::new();
    let mut first = true;
    
    for condition in conditions {
        let mut condition_added = false;
        
        if condition.is_group {
            if let Some(ref sub_conditions) = condition.conditions {
                let sub_clause = build_where_clause(sub_conditions, motor);
                if !sub_clause.is_empty() {
                    if !first {
                        clause.push_str(&format!(" {} ", condition.condition_type));
                    }
                    clause.push_str(&format!("({})", sub_clause));
                    condition_added = true;
                }
            }
        } else {
            let default_string = String::new();
            let column = condition.column.as_ref().unwrap_or(&default_string);
            let operator = condition.operator.as_ref().unwrap_or(&default_string);
            
            // Skip empty/invalid conditions
            if column.is_empty() || operator.is_empty() {
                continue;
            }
            
            let mut valid_condition = false;
            let mut condition_text = String::new();
            
            let quoted_column = quote_column(column, motor);
            // Whitelist de operadores: nada fuera de esta lista llega al SQL
            match operator.as_str() {
                "IS NULL" | "IS NOT NULL" => {
                    condition_text = format!("{} {}", quoted_column, operator);
                    valid_condition = true;
                }
                "BETWEEN" | "NOT BETWEEN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        if values.len() == 2 {
                            condition_text = format!("{} {} {} AND {}",
                                quoted_column,
                                operator,
                                format_value_for_sql(&values[0], motor),
                                format_value_for_sql(&values[1], motor)
                            );
                            valid_condition = true;
                        }
                    }
                }
                "IN" | "NOT IN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        let formatted_values: Vec<String> = values.iter()
                            .map(|v| format_value_for_sql(v, motor))
                            .collect();
                        condition_text = format!("{} {} ({})", quoted_column, operator, formatted_values.join(", "));
                        valid_condition = true;
                    }
                }
                "=" | "!=" | "<>" | ">" | "<" | ">=" | "<=" | "LIKE" | "NOT LIKE" => {
                    if let Some(ref value) = condition.value {
                        condition_text = format!("{} {} {}", quoted_column, operator, format_value_for_sql(value, motor));
                        valid_condition = true;
                    }
                }
                other => {
                    // Operador desconocido: condición imposible (fail-closed).
                    // Omitirla ampliaría el WHERE — fatal en UPDATE/DELETE.
                    eprintln!("⚠️ Unsupported operator '{}' in WHERE; failing closed (1=0)", other);
                    condition_text = "1=0".to_string();
                    valid_condition = true;
                }
            }
            
            // Only add the condition if it's valid
            if valid_condition && !condition_text.is_empty() {
                if !first {
                    clause.push_str(&format!(" {} ", condition.condition_type));
                }
                clause.push_str(&condition_text);
                condition_added = true;
            }
        }
        
        // Only mark as not-first if we actually added a condition
        if condition_added {
            first = false;
        }
    }
    
    clause
}

// ============================================================
// PARAMETRIZED SQL — bind params en todo el camino DML.
// Los VALORES jamás se interpolan en el SQL: van como parámetros
// bindeados (inyección SQL imposible a través de valores).
// Los identificadores (tablas/columnas) se siguen quoteando.
// ============================================================

macro_rules! bind_json_params {
    ($query:expr, $params:expr) => {{
        let mut q = $query;
        for p in $params {
            q = match p {
                serde_json::Value::Null => q.bind(None::<String>),
                serde_json::Value::Bool(b) => q.bind(*b),
                serde_json::Value::Number(n) => {
                    // Bind exacto por tipo de valor: enteros como i64 (preserva el
                    // uso del índice btree en columnas int), floats como f64. La
                    // estabilidad de tipo del prepared statement la garantiza el
                    // cast `::double precision` que SqlParams::bind añade a los
                    // placeholders de valores float en Postgres (ver SqlParams),
                    // de modo que las queries con valor entero y con valor float
                    // generan SQL distinto → statements cacheados distintos, sin
                    // que un int8 fijado trunque un float posterior.
                    if let Some(i) = n.as_i64() {
                        q.bind(i)
                    } else {
                        q.bind(n.as_f64().unwrap_or(0.0))
                    }
                }
                serde_json::Value::String(s) => q.bind(s.as_str()),
                other => q.bind(other.to_string()),
            };
        }
        q
    }};
}

/// Acumulador de parámetros con placeholders por motor (`?` o `$n`).
struct SqlParams {
    pg: bool,
    params: Vec<serde_json::Value>,
}

impl SqlParams {
    fn new(motor: &str) -> Self {
        SqlParams { pg: matches!(motor, "postgresql" | "postgres"), params: Vec::new() }
    }

    /// Registra un valor y devuelve su placeholder.
    fn bind(&mut self, v: &serde_json::Value) -> String {
        let stored = match v {
            // Objetos/arrays viajan como JSON serializado
            serde_json::Value::Object(_) | serde_json::Value::Array(_) => {
                serde_json::Value::String(v.to_string())
            }
            other => other.clone(),
        };
        // ¿El valor es float? (Number sin representación entera exacta.)
        let is_float = matches!(&stored, serde_json::Value::Number(n) if n.as_i64().is_none());
        self.params.push(stored);
        if self.pg {
            // Type-stability del prepared statement cacheado: en Postgres sqlx
            // fija el tipo del parámetro al del PRIMER bind sobre ese SQL y, en
            // los siguientes usos, castea el valor a ese tipo. Si el statement
            // `WHERE num = $1` se cachea con un entero (int8), un float posterior
            // (-99999.5) se truncaría a -99999 y la fila no haría match (bug
            // dependiente de la conexión del pool). Añadiendo `::double precision`
            // SOLO a los placeholders de valores float, las queries con valor
            // entero y con valor float generan SQL distinto → statements distintos,
            // cada uno con su tipo consistente. Los enteros quedan como `$N` puro,
            // preservando el uso del índice btree (columna int = $N int8).
            if is_float {
                format!("${}::double precision", self.params.len())
            } else {
                format!("${}", self.params.len())
            }
        } else {
            "?".to_string()
        }
    }
}

fn build_where_clause_params(conditions: &[WhereCondition], motor: &str, sp: &mut SqlParams) -> String {
    if conditions.is_empty() {
        return String::new();
    }

    let mut clause = String::new();
    let mut first = true;

    for condition in conditions {
        let mut condition_added = false;

        if condition.is_group {
            if let Some(ref sub_conditions) = condition.conditions {
                let sub_clause = build_where_clause_params(sub_conditions, motor, sp);
                if !sub_clause.is_empty() {
                    if !first {
                        clause.push_str(&format!(" {} ", condition.condition_type));
                    }
                    clause.push_str(&format!("({})", sub_clause));
                    condition_added = true;
                }
            }
        } else {
            let default_string = String::new();
            let column = condition.column.as_ref().unwrap_or(&default_string);
            let operator = condition.operator.as_ref().unwrap_or(&default_string);

            if column.is_empty() || operator.is_empty() {
                continue;
            }

            let mut valid_condition = false;
            let mut condition_text = String::new();

            let quoted_column = quote_column(column, motor);
            // Whitelist de operadores: nada fuera de esta lista llega al SQL
            match operator.as_str() {
                "IS NULL" | "IS NOT NULL" => {
                    condition_text = format!("{} {}", quoted_column, operator);
                    valid_condition = true;
                }
                "BETWEEN" | "NOT BETWEEN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        if values.len() == 2 {
                            let p1 = sp.bind(&values[0]);
                            let p2 = sp.bind(&values[1]);
                            condition_text = format!("{} {} {} AND {}", quoted_column, operator, p1, p2);
                            valid_condition = true;
                        }
                    }
                }
                "IN" | "NOT IN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        if !values.is_empty() {
                            let placeholders: Vec<String> = values.iter().map(|v| sp.bind(v)).collect();
                            condition_text = format!("{} {} ({})", quoted_column, operator, placeholders.join(", "));
                            valid_condition = true;
                        }
                    }
                }
                "=" | "!=" | "<>" | ">" | "<" | ">=" | "<=" | "LIKE" | "NOT LIKE" => {
                    if let Some(ref value) = condition.value {
                        let p = sp.bind(value);
                        condition_text = format!("{} {} {}", quoted_column, operator, p);
                        valid_condition = true;
                    }
                }
                other => {
                    // Operador desconocido: condición imposible (fail-closed).
                    // Omitirla ampliaría el WHERE — fatal en UPDATE/DELETE.
                    eprintln!("⚠️ Unsupported operator '{}' in WHERE; failing closed (1=0)", other);
                    condition_text = "1=0".to_string();
                    valid_condition = true;
                }
            }

            if valid_condition && !condition_text.is_empty() {
                if !first {
                    clause.push_str(&format!(" {} ", condition.condition_type));
                }
                clause.push_str(&condition_text);
                condition_added = true;
            }
        }

        if condition_added {
            first = false;
        }
    }

    clause
}

/// Traduce el plan DML a SQL con TODOS los valores como bind params.
fn translate_dml_to_sql_params(dml: &DMLQuery, motor: &str) -> Result<(String, Vec<serde_json::Value>)> {
    validate_conditions(dml, false)?;
    let mut sp = SqlParams::new(motor);

    let sql = match dml.query_type.as_str() {
        "select" => {
            let mut query = String::new();
            query.push_str("SELECT ");
            if dml.distinct {
                query.push_str("DISTINCT ");
            }

            if dml.columns.is_empty() || dml.columns.contains(&"*".to_string()) {
                query.push_str("*");
            } else {
                let quoted_cols: Vec<String> = dml.columns.iter()
                    .map(|c| quote_col_ref(c, motor))
                    .collect();
                query.push_str(&quoted_cols.join(", "));
            }

            query.push_str(&format!(" FROM {}", quote_identifier(&dml.table, motor)));
            query.push_str(&build_joins_clause(&dml.joins, motor)?);

            let where_clause = build_where_clause_params(&dml.where_conditions, motor, &mut sp);
            if !where_clause.is_empty() {
                query.push_str(&format!(" WHERE {}", where_clause));
            }

            query.push_str(&build_group_by_clause(&dml.group_by, motor));

            let having_clause = build_where_clause_params(&dml.having, motor, &mut sp);
            if !having_clause.is_empty() {
                query.push_str(&format!(" HAVING {}", having_clause));
            }

            query.push_str(&build_order_by_clause(&dml.order_by, motor));
            query.push_str(&build_limit_clause(dml.limit, dml.offset, motor));
            query
        }
        "insert" => {
            if let Some(serde_json::Value::Array(data_array)) = &dml.data {
                if data_array.is_empty() {
                    return Err(anyhow::anyhow!("No data provided for insert"));
                }

                let mut query = format!("INSERT INTO {} ", quote_identifier(&dml.table, motor));

                if let Some(serde_json::Value::Object(first_record)) = data_array.first() {
                    let mut columns: Vec<String> = first_record.keys().cloned().collect();
                    if !columns.contains(&"uuid".to_string()) {
                        columns.insert(0, "uuid".to_string());
                    }

                    query.push_str(&format!(
                        "({}) VALUES ",
                        columns.iter().map(|c| quote_identifier(c, motor)).collect::<Vec<_>>().join(", ")
                    ));

                    let mut values_clauses = Vec::new();
                    for record in data_array {
                        if let serde_json::Value::Object(obj) = record {
                            let mut row = Vec::new();
                            for col in &columns {
                                if col == "uuid" {
                                    let uuid_value = obj.get("uuid")
                                        .cloned()
                                        .unwrap_or_else(|| serde_json::Value::String(uuid::Uuid::new_v4().to_string()));
                                    row.push(sp.bind(&uuid_value));
                                } else {
                                    row.push(sp.bind(obj.get(col).unwrap_or(&serde_json::Value::Null)));
                                }
                            }
                            values_clauses.push(format!("({})", row.join(", ")));
                        }
                    }
                    query.push_str(&values_clauses.join(", "));
                    query
                } else {
                    return Err(anyhow::anyhow!("Invalid data format for insert"));
                }
            } else {
                return Err(anyhow::anyhow!("No data provided for insert"));
            }
        }
        "update" => {
            if let Some(serde_json::Value::Object(data_obj)) = &dml.data {
                let mut query = format!("UPDATE {} SET ", quote_identifier(&dml.table, motor));

                let mut set_clauses: Vec<String> = Vec::new();
                for (key, value) in data_obj.iter() {
                    // Incremento atómico: { col: { "$inc": n } } → col = col + ?
                    if let serde_json::Value::Object(op) = value {
                        if let Some(inc) = op.get("$inc") {
                            let col = quote_identifier(key, motor);
                            let p = sp.bind(inc);
                            set_clauses.push(format!("{} = {} + {}", col, col, p));
                            continue;
                        }
                    }
                    let p = sp.bind(value);
                    set_clauses.push(format!("{} = {}", quote_identifier(key, motor), p));
                }
                query.push_str(&set_clauses.join(", "));

                let where_clause = build_where_clause_params(&dml.where_conditions, motor, &mut sp);
                if !where_clause.is_empty() {
                    query.push_str(&format!(" WHERE {}", where_clause));
                }
                query
            } else {
                return Err(anyhow::anyhow!("No data provided for update"));
            }
        }
        "delete" => {
            let mut query = format!("DELETE FROM {}", quote_identifier(&dml.table, motor));
            let where_clause = build_where_clause_params(&dml.where_conditions, motor, &mut sp);
            if !where_clause.is_empty() {
                query.push_str(&format!(" WHERE {}", where_clause));
            }
            query
        }
        other => return Err(anyhow::anyhow!("Unsupported query type: {}", other)),
    };

    Ok((sql, sp.params))
}

/// Logging de debug: solo cuando DBCUBE_DEBUG está activo.
fn debug_enabled() -> bool {
    static FLAG: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *FLAG.get_or_init(|| {
        std::env::var("DBCUBE_DEBUG").map(|v| v != "0" && !v.is_empty()).unwrap_or(false)
    })
}

macro_rules! dlog {
    ($($arg:tt)*) => {
        if debug_enabled() {
            println!($($arg)*);
        }
    };
}

fn build_joins_clause(joins: &[JoinCondition], motor: &str) -> Result<String> {
    let mut clause = String::new();
    for join in joins {
        // El tipo y el operador se escriben en el SQL: solo valores de una lista fija.
        let join_type = match join.join_type.to_uppercase().as_str() {
            "INNER" => "INNER",
            "LEFT" => "LEFT",
            "RIGHT" => "RIGHT",
            "FULL" => "FULL",
            "CROSS" => "CROSS",
            other => return Err(anyhow::anyhow!("Unsupported join type: {}", other)),
        };
        let operator = match join.on.operator.as_str() {
            op @ ("=" | "!=" | "<>" | ">" | "<" | ">=" | "<=") => op,
            other => return Err(anyhow::anyhow!("Unsupported join operator: {}", other)),
        };
        clause.push_str(&format!(" {} JOIN {} ON {} {} {}",
            join_type,
            quote_identifier(&join.table, motor),
            quote_column(&join.on.column1, motor),
            operator,
            quote_column(&join.on.column2, motor)
        ));
    }

    Ok(clause)
}

fn build_order_by_clause(order_by: &[OrderBy], motor: &str) -> String {
    if order_by.is_empty() {
        return String::new();
    }

    let clauses: Vec<String> = order_by.iter()
        .map(|ob| {
            let direction = if ob.direction.eq_ignore_ascii_case("DESC") { "DESC" } else { "ASC" };
            format!("{} {}", quote_column(&ob.column, motor), direction)
        })
        .collect();

    format!(" ORDER BY {}", clauses.join(", "))
}

fn build_group_by_clause(group_by: &[String], motor: &str) -> String {
    if group_by.is_empty() {
        return String::new();
    }

    let quoted: Vec<String> = group_by.iter()
        .map(|c| quote_column(c, motor))
        .collect();
    format!(" GROUP BY {}", quoted.join(", "))
}

fn build_limit_clause(limit: Option<u32>, offset: Option<u32>, motor: &str) -> String {
    let mut clause = String::new();
    
    if let Some(limit_val) = limit {
        match motor {
            "mysql" | "postgresql" | "sqlite" => {
                clause.push_str(&format!(" LIMIT {}", limit_val));
                if let Some(offset_val) = offset {
                    clause.push_str(&format!(" OFFSET {}", offset_val));
                }
            }
            _ => {}
        }
    }
    
    clause
}

// Configuración de optimizaciones para máximo rendimiento
// Medido contra Postgres real: statements multi-VALUES grandes ganan por
// mucho a muchos statements chicos (menos round-trips y menos overhead de
// parseo por statement). 500 filas/statement × 4 en paralelo cubre 2000
// filas por ola sin acercarse a límites de tamaño de query.
const BATCH_SIZE: usize = 500;
const MAX_PARALLEL_BATCHES: usize = 4; // Parallel execution limit




fn quote_identifier(name: &str, motor: &str) -> String {
    // Duplicar el carácter de quoting impide escapar del identificador.
    // SQLite también usa backticks: con comillas dobles, un nombre que no es
    // columna se convierte en texto en silencio en vez de dar error.
    match motor {
        "mysql" | "sqlite" => format!("`{}`", name.replace('`', "``")),
        _ => format!("\"{}\"", name.replace('"', "\"\"")),
    }
}

/// Column reference in WHERE, HAVING, ORDER BY, GROUP BY and JOIN ON.
///
/// These names often come from a request (a filter, a sort column), so nothing
/// is ever written raw: each dot-separated part is quoted, and anything that is
/// not a column, like `(SELECT ...)`, becomes a quoted name the database rejects
/// as an unknown column. The one exception is a plain aggregate such as
/// `COUNT(*)` or `SUM(orders.total)`, which `having()` documents: it is matched
/// against a strict pattern and its argument is quoted too.
fn quote_column(name: &str, motor: &str) -> String {
    if let Some(aggregate) = quote_aggregate(name, motor) {
        return aggregate;
    }
    name.split('.')
        .map(|part| quote_identifier(part, motor))
        .collect::<Vec<_>>()
        .join(".")
}

fn is_plain_identifier(s: &str) -> bool {
    let mut chars = s.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

/// `COUNT(*)`, `COUNT(DISTINCT col)`, `SUM(table.col)`... with every name quoted.
fn quote_aggregate(name: &str, motor: &str) -> Option<String> {
    let open = name.find('(')?;
    let function = name[..open].trim().to_uppercase();
    if !matches!(function.as_str(), "COUNT" | "SUM" | "AVG" | "MIN" | "MAX") {
        return None;
    }
    let inner = name[open + 1..].strip_suffix(')')?.trim();
    if inner == "*" {
        return (function == "COUNT").then(|| "COUNT(*)".to_string());
    }
    let (distinct, column) = match inner.get(..9) {
        Some(prefix) if prefix.eq_ignore_ascii_case("DISTINCT ") => ("DISTINCT ", inner[9..].trim()),
        _ => ("", inner),
    };
    let parts: Vec<&str> = column.split('.').collect();
    if parts.len() > 3 || !parts.iter().all(|p| is_plain_identifier(p)) {
        return None;
    }
    let quoted: Vec<String> = parts.iter().map(|p| quote_identifier(p, motor)).collect();
    Some(format!("{}({}{})", function, distinct, quoted.join(".")))
}

/// SELECT list item. Unlike `quote_column`, expressions pass through on purpose:
/// `count()`, `sum()` and `selectRaw()` send `COUNT(id) AS count` and the like.
/// Never build a select list from request input.
fn quote_col_ref(name: &str, motor: &str) -> String {
    if name == "*" || name.contains('(') || name.contains(' ') {
        return name.to_string();
    }
    if let Some(dot_pos) = name.find('.') {
        let table_part = &name[..dot_pos];
        let col_part = &name[dot_pos + 1..];
        if col_part == "*" {
            return format!("{}.*", quote_identifier(table_part, motor));
        }
        return format!("{}.{}", quote_identifier(table_part, motor), quote_identifier(col_part, motor));
    }
    quote_identifier(name, motor)
}



// Función optimizada para batch processing de INSERTs grandes
async fn execute_batch_insert(dml: &DMLQuery, pools: &SmartDatabasePools) -> Result<QueryResult> {
    if let Some(serde_json::Value::Array(data_array)) = &dml.data {
        let total_records = data_array.len();

        // Si es pequeño, usar método normal
        if total_records <= BATCH_SIZE {
            return execute_single_insert(dml, pools).await;
        }

        vlog!("🚀 TURBO INSERT: {} records | Batch: {} | Parallel: {}x",
                total_records, BATCH_SIZE, MAX_PARALLEL_BATCHES);

        // Dividir en chunks para procesamiento paralelo
        let chunks: Vec<Vec<&serde_json::Value>> = data_array
            .chunks(BATCH_SIZE)
            .map(|chunk| chunk.iter().collect())
            .collect();

        let mut all_records: Vec<serde_json::Value> = Vec::new();
        let start_time = std::time::Instant::now();

        // Ejecutar chunks en paralelo (máximo MAX_PARALLEL_BATCHES a la vez)
        for batch_group in chunks.chunks(MAX_PARALLEL_BATCHES) {
            let mut tasks = Vec::new();

            for (_i, chunk) in batch_group.iter().enumerate() {
                // Crear DML para este chunk
                let chunk_dml = DMLQuery {
                    query_type: dml.query_type.clone(),
                    database: dml.database.clone(),
                    table: dml.table.clone(),
                    columns: dml.columns.clone(),
                    distinct: dml.distinct,
                    joins: dml.joins.clone(),
                    where_conditions: dml.where_conditions.clone(),
                    order_by: dml.order_by.clone(),
                    group_by: dml.group_by.clone(),
                    limit: dml.limit,
                    offset: dml.offset,
                    data: Some(serde_json::Value::Array(chunk.iter().map(|&v| v.clone()).collect())),
                    aggregation: dml.aggregation.clone(),
                    having: dml.having.clone(),
                };

                // Clonar pools para uso en task async
                let pools_clone = pools.clone();

                // Crear task paralelo
                let task = tokio::spawn(async move {
                    execute_single_insert(&chunk_dml, &pools_clone).await
                });

                tasks.push(task);
            }

            // Esperar que terminen todos los tasks de este grupo
            let results = futures::future::join_all(tasks).await;

            for result in results {
                match result {
                    Ok(Ok(query_result)) => {
                        all_records.extend(query_result.data);
                    }
                    Ok(Err(e)) => return Err(e),
                    Err(e) => return Err(anyhow::anyhow!("Task failed: {}", e)),
                }
            }
        }

        let elapsed = start_time.elapsed();
        let records_per_sec = total_records as f64 / elapsed.as_secs_f64();
        let ms_per_record = elapsed.as_millis() as f64 / total_records as f64;

        vlog!("✅ TURBO INSERT: {} records in {:.2}ms ({:.0} rec/s, {:.3}ms/record, {} batches)",
                total_records, elapsed.as_millis(), records_per_sec, ms_per_record, chunks.len());

        Ok(QueryResult {
            success: true,
            data: all_records,
            message: format!("Batch insert executed successfully: {} records", total_records),
        })
    } else {
        Err(anyhow::anyhow!("No data provided for batch insert"))
    }
}

// Función helper para INSERT individual (mantiene código estable)
async fn execute_single_insert(dml: &DMLQuery, pools: &SmartDatabasePools) -> Result<QueryResult> {
    match pools {
        SmartDatabasePools::MySql { pool, .. } => {
            execute_mysql_query(&mut dml.clone(), pool.as_ref()).await
        }
        SmartDatabasePools::Postgres { clients, .. } => {
            let client = pg_pick_client(clients).await?;
            execute_postgresql_query(&mut dml.clone(), &client).await
        }
        SmartDatabasePools::Sqlite { pool, .. } => {
            execute_sqlite_query(&mut dml.clone(), pool.as_ref()).await
        }
        SmartDatabasePools::MongoDB { database, .. } => {
            execute_mongodb_query(&mut dml.clone(), database).await
        }
        SmartDatabasePools::Turso { db, .. } => {
            execute_turso_query(&mut dml.clone(), db).await
        }
    }
}

fn translate_dml_to_sql(dml: &DMLQuery, motor: &str) -> Result<String> {
    validate_conditions(dml, false)?;
    match dml.query_type.as_str() {
        "select" => {
            let mut query = String::new();

            // SELECT clause
            query.push_str("SELECT ");
            if dml.distinct {
                query.push_str("DISTINCT ");
            }

            if dml.columns.is_empty() || dml.columns.contains(&"*".to_string()) {
                query.push_str("*");
            } else {
                let quoted_cols: Vec<String> = dml.columns.iter()
                    .map(|c| quote_col_ref(c, motor))
                    .collect();
                query.push_str(&quoted_cols.join(", "));
            }

            // FROM clause
            query.push_str(&format!(" FROM {}", quote_identifier(&dml.table, motor)));
            
            // JOIN clauses
            query.push_str(&build_joins_clause(&dml.joins, motor)?);
            
            // WHERE clause
            let where_clause = build_where_clause(&dml.where_conditions, motor);
            if !where_clause.is_empty() {
                query.push_str(&format!(" WHERE {}", where_clause));
            }
            
            // GROUP BY clause
            query.push_str(&build_group_by_clause(&dml.group_by, motor));

            // HAVING clause
            let having_clause = build_where_clause(&dml.having, motor);
            if !having_clause.is_empty() {
                query.push_str(&format!(" HAVING {}", having_clause));
            }

            // ORDER BY clause
            query.push_str(&build_order_by_clause(&dml.order_by, motor));
            
            // LIMIT clause
            query.push_str(&build_limit_clause(dml.limit, dml.offset, motor));
            
            Ok(query)
        }
        "insert" => {
            if let Some(serde_json::Value::Array(data_array)) = &dml.data {
                if data_array.is_empty() {
                    return Err(anyhow::anyhow!("No data provided for insert"));
                }

                let mut query = format!("INSERT INTO {} ", quote_identifier(&dml.table, motor));

                // Get columns from first record and add uuid column
                if let Some(serde_json::Value::Object(first_record)) = data_array.first() {
                    let mut columns: Vec<String> = first_record.keys().cloned().collect();

                    // Add uuid column if not already present
                    if !columns.contains(&"uuid".to_string()) {
                        columns.insert(0, "uuid".to_string());
                    }

                    query.push_str(&format!("({}) VALUES ", columns.iter().map(|c| quote_identifier(c, motor)).collect::<Vec<_>>().join(", ")));

                    let mut values_clauses = Vec::new();
                    for record in data_array {
                        if let serde_json::Value::Object(obj) = record {
                            let mut values = Vec::new();

                            for col in &columns {
                                if col == "uuid" {
                                    // Generate UUID if not provided
                                    let uuid_value = obj.get("uuid")
                                        .cloned()
                                        .unwrap_or_else(|| {
                                            let uuid = uuid::Uuid::new_v4();
                                            serde_json::Value::String(uuid.to_string())
                                        });
                                    values.push(format_value_for_sql(&uuid_value, motor));
                                } else {
                                    values.push(format_value_for_sql(obj.get(col).unwrap_or(&serde_json::Value::Null), motor));
                                }
                            }

                            values_clauses.push(format!("({})", values.join(", ")));
                        }
                    }

                    query.push_str(&values_clauses.join(", "));
                    Ok(query)
                } else {
                    Err(anyhow::anyhow!("Invalid data format for insert"))
                }
            } else {
                Err(anyhow::anyhow!("No data provided for insert"))
            }
        }
        "update" => {
            if let Some(serde_json::Value::Object(data_obj)) = &dml.data {
                let mut query = format!("UPDATE {} SET ", quote_identifier(&dml.table, motor));
                
                let set_clauses: Vec<String> = data_obj.iter()
                    .map(|(key, value)| {
                        // Soporte para incrementos atómicos: { col: { "$inc": n } }
                        if let serde_json::Value::Object(op) = value {
                            if let Some(inc) = op.get("$inc") {
                                let col = quote_identifier(key, motor);
                                return format!("{} = {} + {}", col, col, format_value_for_sql(inc, motor));
                            }
                        }
                        format!("{} = {}", quote_identifier(key, motor), format_value_for_sql(value, motor))
                    })
                    .collect();
                
                query.push_str(&set_clauses.join(", "));
                
                let where_clause = build_where_clause(&dml.where_conditions, motor);
                if !where_clause.is_empty() {
                    query.push_str(&format!(" WHERE {}", where_clause));
                }
                
                Ok(query)
            } else {
                Err(anyhow::anyhow!("No data provided for update"))
            }
        }
        "delete" => {
            let mut query = format!("DELETE FROM {}", quote_identifier(&dml.table, motor));
            
            let where_clause = build_where_clause(&dml.where_conditions, motor);
            if !where_clause.is_empty() {
                query.push_str(&format!(" WHERE {}", where_clause));
            }
            
            Ok(query)
        }
        _ => Err(anyhow::anyhow!("Unsupported query type: {}", dml.query_type))
    }
}

#[allow(dead_code)]
fn translate_dml_to_mongodb(dml: &DMLQuery) -> Result<String> {
    match dml.query_type.as_str() {
        "select" => {
            let mut mongo_query = serde_json::Map::new();
            
            // Build filter (WHERE conditions)
            if !dml.where_conditions.is_empty() {
                let filter = build_mongodb_filter(&dml.where_conditions)?;
                mongo_query.insert("filter".to_string(), filter);
            }
            
            // Build projection (SELECT columns)
            if !dml.columns.is_empty() && !dml.columns.contains(&"*".to_string()) {
                let mut projection = serde_json::Map::new();
                for col in &dml.columns {
                    projection.insert(col.clone(), serde_json::Value::Number(1.into()));
                }
                mongo_query.insert("projection".to_string(), serde_json::Value::Object(projection));
            }
            
            // Build sort (ORDER BY)
            if !dml.order_by.is_empty() {
                let mut sort = serde_json::Map::new();
                for ob in &dml.order_by {
                    let direction = if ob.direction == "ASC" { 1 } else { -1 };
                    sort.insert(ob.column.clone(), serde_json::Value::Number(direction.into()));
                }
                mongo_query.insert("sort".to_string(), serde_json::Value::Object(sort));
            }
            
            // Build limit and skip
            if let Some(limit) = dml.limit {
                mongo_query.insert("limit".to_string(), serde_json::Value::Number(limit.into()));
            }
            if let Some(offset) = dml.offset {
                mongo_query.insert("skip".to_string(), serde_json::Value::Number(offset.into()));
            }
            
            let result = serde_json::Value::Object(mongo_query);
            Ok(format!("db.{}.find({})", dml.table, serde_json::to_string(&result)?))
        }
        "insert" => {
            if let Some(data) = &dml.data {
                Ok(format!("db.{}.insertMany({})", dml.table, serde_json::to_string(data)?))
            } else {
                Err(anyhow::anyhow!("No data provided for insert"))
            }
        }
        "update" => {
            if let Some(data) = &dml.data {
                let filter = if !dml.where_conditions.is_empty() {
                    build_mongodb_filter(&dml.where_conditions)?
                } else {
                    serde_json::Value::Object(serde_json::Map::new())
                };
                
                let mut update_doc = serde_json::Map::new();
                update_doc.insert("$set".to_string(), data.clone());
                
                Ok(format!("db.{}.updateMany({}, {})", 
                    dml.table, 
                    serde_json::to_string(&filter)?, 
                    serde_json::to_string(&serde_json::Value::Object(update_doc))?
                ))
            } else {
                Err(anyhow::anyhow!("No data provided for update"))
            }
        }
        "delete" => {
            let filter = if !dml.where_conditions.is_empty() {
                build_mongodb_filter(&dml.where_conditions)?
            } else {
                serde_json::Value::Object(serde_json::Map::new())
            };
            
            Ok(format!("db.{}.deleteMany({})", dml.table, serde_json::to_string(&filter)?))
        }
        _ => Err(anyhow::anyhow!("Unsupported query type: {}", dml.query_type))
    }
}

/// Field name for a MongoDB filter, sort or aggregate.
///
/// A name starting with `$` is an operator, not a field: `$where` runs
/// JavaScript on the server and `$expr` evaluates any expression. Names often
/// come from a request, so they are rejected. `author.$id`, `.$ref` and `.$db`
/// are the fields of a DBRef and stay valid after the first part.
fn check_mongodb_field(name: &str) -> Result<()> {
    let is_operator = |(i, part): (usize, &str)| {
        part.starts_with('$') && (i == 0 || !matches!(part, "$id" | "$ref" | "$db"))
    };
    if name.is_empty() || name.contains('\0') || name.split('.').enumerate().any(is_operator) {
        return Err(anyhow::anyhow!("Invalid MongoDB field name: {:?}", name));
    }
    Ok(())
}

/// Value compared in a MongoDB filter.
///
/// An object from a request, such as `{"$ne": null}` in a password field, would
/// act as an operator and match everything. Keys starting with `$` are only
/// accepted for the typed values the engine itself returns (`{"$oid": "..."}`,
/// dates, numbers, binary), so rows can be used in the next query. Regular
/// expressions are left out on purpose: use LIKE.
fn check_mongodb_value(value: &serde_json::Value) -> Result<()> {
    match value {
        serde_json::Value::Array(items) => items.iter().try_for_each(check_mongodb_value),
        serde_json::Value::Object(map) => {
            if let Some(key) = map.keys().find(|k| k.starts_with('$')) {
                if map.len() != 1 || !is_mongodb_typed_value(key, &map[key.as_str()]) {
                    return Err(anyhow::anyhow!(
                        "MongoDB operators are not allowed inside a value: {:?}", key
                    ));
                }
                return Ok(());
            }
            map.values().try_for_each(check_mongodb_value)
        }
        _ => Ok(()),
    }
}

fn is_mongodb_typed_value(key: &str, inner: &serde_json::Value) -> bool {
    let has_exactly = |keys: [&str; 2]| {
        inner.as_object().is_some_and(|o| {
            o.len() == 2 && keys.iter().all(|k| o.get(*k).is_some_and(|v| v.is_string() || v.is_number()))
        })
    };
    match key {
        "$oid" | "$uuid" | "$numberInt" | "$numberLong" | "$numberDouble" | "$numberDecimal" => inner.is_string(),
        "$date" => {
            inner.is_string()
                || inner.is_number()
                || inner.as_object().is_some_and(|o| {
                    o.len() == 1 && o.get("$numberLong").is_some_and(|v| v.is_string())
                })
        }
        "$binary" => has_exactly(["base64", "subType"]),
        "$timestamp" => has_exactly(["t", "i"]),
        _ => false,
    }
}

fn build_mongodb_sort(order_by: &[OrderBy]) -> Result<mongodb::bson::Document> {
    let mut sort = mongodb::bson::Document::new();
    for order in order_by {
        check_mongodb_field(&order.column)?;
        sort.insert(order.column.clone(), if order.direction.eq_ignore_ascii_case("DESC") { -1 } else { 1 });
    }
    Ok(sort)
}

fn build_mongodb_filter(conditions: &[WhereCondition]) -> Result<serde_json::Value> {
    if conditions.is_empty() {
        return Ok(serde_json::Value::Object(serde_json::Map::new()));
    }

    // Precedencia SQL (AND liga más fuerte que OR): la lista se parte en
    // "runs" de condiciones unidas por AND, y los runs se unen con OR.
    // a AND b OR c  →  (a AND b) OR (c)
    let mut groups: Vec<Vec<serde_json::Value>> = vec![Vec::new()];

    for condition in conditions {
        let filter = if condition.is_group {
            match condition.conditions {
                Some(ref sub_conditions) => build_mongodb_filter(sub_conditions)?,
                None => continue,
            }
        } else {
            let column = condition.column.as_ref()
                .ok_or_else(|| anyhow::anyhow!("Column name is required"))?;
            let operator = condition.operator.as_ref()
                .ok_or_else(|| anyhow::anyhow!("Operator is required"))?;

            check_mongodb_field(column)?;
            if let Some(value) = &condition.value {
                check_mongodb_value(value)?;
            }

            let mongo_condition = match operator.as_str() {
                // $eq compara siempre de forma literal
                "=" => serde_json::json!({ "$eq": condition.value }),
                ">" => serde_json::json!({ "$gt": condition.value }),
                "<" => serde_json::json!({ "$lt": condition.value }),
                ">=" => serde_json::json!({ "$gte": condition.value }),
                "<=" => serde_json::json!({ "$lte": condition.value }),
                "!=" | "<>" => serde_json::json!({ "$ne": condition.value }),
                "IN" => serde_json::json!({ "$in": condition.value }),
                "NOT IN" => serde_json::json!({ "$nin": condition.value }),
                "LIKE" | "NOT LIKE" => {
                    // Patrón SQL → regex anclada: % = .*, _ = . (resto escapado)
                    let pattern = condition.value.as_ref()
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| anyhow::anyhow!("LIKE requires a string value"))?;
                    let mut regex = String::with_capacity(pattern.len() + 2);
                    regex.push('^');
                    for c in pattern.chars() {
                        match c {
                            '%' => regex.push_str(".*"),
                            '_' => regex.push('.'),
                            c if "\\^$.|?*+()[]{}".contains(c) => {
                                regex.push('\\');
                                regex.push(c);
                            }
                            c => regex.push(c),
                        }
                    }
                    regex.push('$');
                    if operator == "LIKE" {
                        serde_json::json!({ "$regex": regex, "$options": "i" })
                    } else {
                        serde_json::json!({ "$not": { "$regex": regex, "$options": "i" } })
                    }
                }
                "BETWEEN" | "NOT BETWEEN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        if values.len() == 2 {
                            if operator == "BETWEEN" {
                                serde_json::json!({ "$gte": values[0], "$lte": values[1] })
                            } else {
                                serde_json::json!({ "$not": { "$gte": values[0], "$lte": values[1] } })
                            }
                        } else {
                            return Err(anyhow::anyhow!("BETWEEN requires exactly 2 values"));
                        }
                    } else {
                        return Err(anyhow::anyhow!("BETWEEN requires an array of values"));
                    }
                }
                "IS NULL" => serde_json::Value::Null,
                "IS NOT NULL" => serde_json::json!({ "$ne": serde_json::Value::Null }),
                _ => return Err(anyhow::anyhow!("Unsupported operator: {}", operator)),
            };
            
            serde_json::json!({ column: mongo_condition })
        };

        // Un conector OR cierra el run actual y abre uno nuevo
        if condition.condition_type == "OR" && !groups.last().map(|g| g.is_empty()).unwrap_or(true) {
            groups.push(Vec::new());
        }
        if let Some(last) = groups.last_mut() {
            last.push(filter);
        }
    }

    let and_of = |mut g: Vec<serde_json::Value>| -> serde_json::Value {
        if g.len() == 1 { g.remove(0) } else { serde_json::json!({ "$and": g }) }
    };

    groups.retain(|g| !g.is_empty());
    match groups.len() {
        0 => Ok(serde_json::Value::Object(serde_json::Map::new())),
        1 => Ok(and_of(groups.remove(0))),
        _ => {
            let ors: Vec<serde_json::Value> = groups.into_iter().map(and_of).collect();
            Ok(serde_json::json!({ "$or": ors }))
        }
    }
}

fn extract_and_add_uuids_to_dml(dml: &mut DMLQuery) -> Vec<String> {
    let mut uuids = Vec::new();

    if let Some(serde_json::Value::Array(data_array)) = &mut dml.data {
        for record in data_array.iter_mut() {
            if let serde_json::Value::Object(obj) = record {
                let uuid_value = if let Some(existing_uuid) = obj.get("uuid") {
                    // Si ya existe un UUID, usarlo
                    existing_uuid.clone()
                } else {
                    // Si no hay UUID, generar uno nuevo y agregarlo al objeto
                    let new_uuid = uuid::Uuid::new_v4().to_string();
                    let uuid_value = serde_json::Value::String(new_uuid);
                    obj.insert("uuid".to_string(), uuid_value.clone());
                    uuid_value
                };

                if let serde_json::Value::String(uuid_str) = uuid_value {
                    uuids.push(uuid_str);
                }
            }
        }
    }

    uuids
}

pub async fn execute_dml_query(dml_json: &str, pools: &SmartDatabasePools) -> Result<QueryResult> {
    let dml: DMLQuery = serde_json::from_str(dml_json)
        .with_context(|| "Failed to parse DML JSON")?;
    execute_dml_parsed(dml, pools).await
}

/// Variante sin parseo previo: el server TCP puede recibir el DML ya como
/// objeto JSON (clientes nuevos) y deserializarlo directo sin el round-trip
/// de string anidado + escape.
pub async fn execute_dml_value(dml_value: serde_json::Value, pools: &SmartDatabasePools) -> Result<QueryResult> {
    let dml: DMLQuery = serde_json::from_value(dml_value)
        .with_context(|| "Failed to parse DML object")?;
    execute_dml_parsed(dml, pools).await
}

async fn execute_dml_parsed(mut dml: DMLQuery, pools: &SmartDatabasePools) -> Result<QueryResult> {
    vlog!("📊 Executing {} query on table: {}", dml.query_type, dml.table);

    // 1. Circuit Breaker Check (fail-fast - ~0.1ms)
    if let Err(e) = pools.check_circuit() {
        return Err(e);
    }

    // 2. Determinar tipo de operación para smart pool selection
    let operation_type = match dml.query_type.as_str() {
        "select" | "columns" => OperationType::Read,
        "insert" | "update" => OperationType::Write,
        "delete" => OperationType::Critical,
        _ => OperationType::Read,
    };

    // 3. Configurar timeout adaptativo
    let operation_timeout = Duration::from_secs(match operation_type {
        OperationType::Read => 15,      // SELECT rápido
        OperationType::Write => 30,     // INSERT/UPDATE moderado
        OperationType::Critical => 60,  // DELETE con cuidado
    });

    // 4. FAST PATH: Detectar INSERT grandes y usar batch processing
    if dml.query_type == "insert" {
        if let Some(serde_json::Value::Array(data_array)) = &dml.data {
            if data_array.len() > BATCH_SIZE {
                vlog!("🚀 TURBO MODE: Large INSERT detected ({} records), using batch processing", data_array.len());
                return execute_batch_insert(&dml, pools).await;
            }
        }
    }

    // 6. Ejecutar operación normal con smart pools
    let result = timeout(operation_timeout, async {
        match pools {
            SmartDatabasePools::MySql { pool, .. } => {
                execute_mysql_query(&mut dml, pool.as_ref()).await
            }
            SmartDatabasePools::Postgres { clients, .. } => {
                let client = pg_pick_client(clients).await?;
                execute_postgresql_query(&mut dml, &client).await
            }
            SmartDatabasePools::Sqlite { pool, .. } => {
                execute_sqlite_query(&mut dml, pool.as_ref()).await
            }
            SmartDatabasePools::MongoDB { database, .. } => {
                execute_mongodb_query(&mut dml, database).await
            }
            SmartDatabasePools::Turso { db, .. } => {
                execute_turso_query(&mut dml, db).await
            }
        }
    }).await;

    // 7. Manejo de resultados con circuit breaker
    match result {
        Ok(Ok(query_result)) => {
            pools.record_success();
            Ok(query_result)
        }
        Ok(Err(e)) => {
            let motor = match pools {
                SmartDatabasePools::MySql { .. } => "mysql",
                SmartDatabasePools::Postgres { .. } => "postgresql",
                SmartDatabasePools::Sqlite { .. } => "sqlite",
                SmartDatabasePools::MongoDB { .. } => "mongodb",
                SmartDatabasePools::Turso { .. } => "sqlite",
            };

            // Solo registrar fallo en circuit breaker si es un error de SISTEMA (conectividad)
            // NO registrar si es un error de SQL (tabla no existe, syntax error, etc.)
            if is_system_error(&e, motor) {
                match pools {
                    SmartDatabasePools::MySql { circuit_breaker, .. } => {
                        circuit_breaker.record_failure();
                        eprintln!("🔴 System error detected - Circuit breaker failure recorded");
                    }
                    SmartDatabasePools::Postgres { circuit_breaker, .. } => {
                        circuit_breaker.record_failure();
                        eprintln!("🔴 System error detected - Circuit breaker failure recorded");
                    }
                    SmartDatabasePools::Sqlite { circuit_breaker, .. } => {
                        circuit_breaker.record_failure();
                        eprintln!("🔴 System error detected - Circuit breaker failure recorded");
                    }
                    SmartDatabasePools::MongoDB { circuit_breaker, .. } => {
                        circuit_breaker.record_failure();
                        eprintln!("🔴 System error detected - Circuit breaker failure recorded");
                    }
                    SmartDatabasePools::Turso { circuit_breaker, .. } => {
                        circuit_breaker.record_failure();
                        eprintln!("🔴 System error detected - Circuit breaker failure recorded");
                    }
                }

                // Lazy Health Check - solo después de errores de sistema
                if matches!(operation_type, OperationType::Critical) {
                    if !pools.lazy_health_check().await.unwrap_or(false) {
                        eprintln!("⚠️  Critical: Connection pool may be corrupted after {} operation", dml.query_type);
                    }
                }
            } else {
                // Es un error de SQL/usuario - NO activar circuit breaker
                // Solo registrar el éxito para resetear el contador si había fallos previos
                pools.record_success();
            }

            let formatted_error = format_database_error(&e, motor);
            Err(anyhow::anyhow!(formatted_error))
        }
        Err(_) => {
            // Timeout es SIEMPRE un error de sistema
            match pools {
                SmartDatabasePools::MySql { circuit_breaker, .. } => {
                    circuit_breaker.record_failure();
                }
                SmartDatabasePools::Postgres { circuit_breaker, .. } => {
                    circuit_breaker.record_failure();
                }
                SmartDatabasePools::Sqlite { circuit_breaker, .. } => {
                    circuit_breaker.record_failure();
                }
                SmartDatabasePools::MongoDB { circuit_breaker, .. } => {
                    circuit_breaker.record_failure();
                }
                SmartDatabasePools::Turso { circuit_breaker, .. } => {
                    circuit_breaker.record_failure();
                }
            }
            eprintln!("🔴 Timeout error - Circuit breaker failure recorded");
            Err(anyhow::anyhow!("Operation timed out after {} seconds", operation_timeout.as_secs()))
        }
    }
}

async fn execute_mysql_query(dml: &mut DMLQuery, pool: &Pool<MySql>) -> Result<QueryResult> {
    // Extract and add UUIDs BEFORE generating the query
    let uuids = if dml.query_type == "insert" {
        extract_and_add_uuids_to_dml(dml)
    } else {
        Vec::new()
    };

    // Para operaciones críticas, usar transacciones automáticas
    match dml.query_type.as_str() {
        "columns" => {
            let query = format!("SHOW COLUMNS FROM `{}`", dml.table);
            vlog!("🔍 Getting columns for table: {}", dml.table);

            let rows = sqlx::query(&query).fetch_all(pool).await?;
            let mut data = Vec::new();

            for row in rows {
                let column_name: String = row.try_get("Field")?;
                data.push(serde_json::json!({
                    "column_name": column_name
                }));
            }

            Ok(QueryResult {
                success: true,
                data,
                message: "Columns retrieved successfully".to_string(),
            })
        }
        "insert" | "update" | "delete" => {
            let (query, params) = translate_dml_to_sql_params(dml, "mysql")?;
            dlog!("🔍 Generated MySQL query: {}", query);

            let mut tx = pool.begin().await.with_context(|| "Failed to begin MySQL transaction")?;

            let result = match dml.query_type.as_str() {
                "insert" => {
                    bind_json_params!(sqlx::query(&query), &params).execute(&mut *tx).await?;
                    // Re-fetch de las filas insertadas por uuid (bindeado)
                    let placeholders: Vec<String> = uuids.iter().map(|_| "?".to_string()).collect();
                    let select_query = format!(
                        "SELECT * FROM `{}` WHERE uuid IN ({})",
                        dml.table, placeholders.join(", ")
                    );
                    let uuid_params: Vec<serde_json::Value> = uuids.iter()
                        .map(|u| serde_json::Value::String(u.clone()))
                        .collect();
                    let rows = bind_json_params!(sqlx::query(&select_query), &uuid_params)
                        .fetch_all(&mut *tx).await?;
                    let mut data = Vec::new();
                    for row in rows {
                        let mut record = serde_json::Map::new();
                        for (i, column) in row.columns().iter().enumerate() {
                            record.insert(column.name().to_string(), convert_mysql_value(&row, i));
                        }
                        data.push(serde_json::Value::Object(record));
                    }
                    Ok(QueryResult {
                        success: true,
                        data,
                        message: "Insert executed successfully".to_string(),
                    })
                }
                "update" | "delete" => {
                    let result = bind_json_params!(sqlx::query(&query), &params).execute(&mut *tx).await?;
                    Ok(QueryResult {
                        success: true,
                        data: vec![serde_json::json!({"affected_rows": result.rows_affected()})],
                        message: "Query executed successfully".to_string(),
                    })
                }
                _ => unreachable!()
            };

            match result {
                Ok(query_result) => {
                    tx.commit().await.with_context(|| "Failed to commit MySQL transaction")?;
                    dlog!("✅ MySQL transaction committed successfully");
                    Ok(query_result)
                }
                Err(e) => {
                    if let Err(rollback_err) = tx.rollback().await {
                        eprintln!("❌ Failed to rollback MySQL transaction: {}", rollback_err);
                    } else {
                        dlog!("🔄 MySQL transaction rolled back due to error");
                    }
                    Err(e)
                }
            }
        }
        "select" => {
            let (query, params) = translate_dml_to_sql_params(dml, "mysql")?;
            dlog!("🔍 Generated MySQL query: {}", query);

            let rows = bind_json_params!(sqlx::query(&query), &params).fetch_all(pool).await?;
            let mut data = Vec::new();

            for row in rows {
                let mut record = serde_json::Map::new();
                for (i, column) in row.columns().iter().enumerate() {
                    let column_name = column.name();
                    let value = convert_mysql_value(&row, i);
                    record.insert(column_name.to_string(), value);
                }
                data.push(serde_json::Value::Object(record));
            }

            Ok(QueryResult {
                success: true,
                data,
                message: "Query executed successfully".to_string(),
            })
        }
        _ => Err(anyhow::anyhow!("Unsupported query type")),
    }
}

// ---- tokio-postgres: pool de conexiones compartidas (bajo demanda) ----

enum PgSlot {
    Empty,
    Connecting,
    Ready { conn: Arc<PgConn>, last_used: Instant },
}

/// Conexiones compartidas de PostgreSQL, abiertas BAJO DEMANDA:
/// - no abre nada al arrancar; la primera query abre la primera conexión;
/// - reutiliza la conexión libre; abre otra solo si todas tienen queries en
///   vuelo y queda hueco (tope = max_connections);
/// - una conexión cerrada (por el servidor, un proxy o la red) se descarta y
///   se reemplaza en el siguiente uso, sin reiniciar el proceso;
/// - un reaper cierra las conexiones ociosas más de `idle_timeout` (dejando
///   `min_conns`), así un proceso sin tráfico no retiene conexiones.
pub struct PgShared {
    slots: StdMutex<Vec<PgSlot>>,
    config: tokio_postgres::Config,
    tls: tokio_postgres_rustls::MakeRustlsConnect,
    pooler: bool,
    session_idle_timeout_ms: u64,
    acquire_timeout: Duration,
    idle_timeout: Duration,
    min_conns: usize,
}

impl PgShared {
    fn new(
        config: tokio_postgres::Config,
        tls: tokio_postgres_rustls::MakeRustlsConnect,
        pooler: bool,
        session_idle_timeout_ms: u64,
        max_conns: usize,
        min_conns: usize,
        acquire_timeout: Duration,
        idle_timeout: Duration,
    ) -> Arc<Self> {
        let slots = (0..max_conns.max(1)).map(|_| PgSlot::Empty).collect();
        let shared = Arc::new(PgShared {
            slots: StdMutex::new(slots),
            config,
            tls,
            pooler,
            session_idle_timeout_ms,
            acquire_timeout,
            idle_timeout,
            min_conns,
        });
        Self::spawn_reaper(Arc::downgrade(&shared));
        shared
    }

    async fn open(&self) -> Result<Arc<PgConn>> {
        let (client, connection) = timeout(self.acquire_timeout, self.config.connect(self.tls.clone()))
            .await
            .map_err(|_| anyhow::anyhow!("Timed out connecting to PostgreSQL"))?
            .with_context(|| "Failed to connect PostgreSQL (tokio-postgres)")?;
        tokio::spawn(async move {
            if let Err(e) = connection.await {
                eprintln!("🔴 PostgreSQL connection error: {}", e);
            }
        });
        // idle_session_timeout: si el proceso muere sin cerrar, el servidor
        // termina la sesión huérfana. Con SET (no `-c`) para que en PG < 14
        // falle en silencio. Nuestro idle_timeout es menor, así que una
        // conexión viva se cierra por nuestro lado antes de que la reape él.
        if self.session_idle_timeout_ms > 0 && !self.pooler {
            let _ = client
                .batch_execute(&format!("SET idle_session_timeout = {}", self.session_idle_timeout_ms))
                .await;
        }
        Ok(Arc::new(PgConn::new(client, self.pooler)))
    }

    /// Devuelve una conexión viva: reutiliza, reemplaza muertas, abre si hace falta.
    pub async fn get(&self) -> Result<Arc<PgConn>> {
        let deadline = Instant::now() + self.acquire_timeout;
        loop {
            let reserved = {
                let mut slots = self.slots.lock().unwrap();
                // Descartar conexiones cerradas (se reemplazan más abajo).
                for s in slots.iter_mut() {
                    if let PgSlot::Ready { conn, .. } = s {
                        if conn.client.is_closed() {
                            *s = PgSlot::Empty;
                        }
                    }
                }
                // La viva con menos queries en vuelo (strong_count - 1 = en uso).
                let best = slots.iter().enumerate()
                    .filter_map(|(i, s)| match s {
                        PgSlot::Ready { conn, .. } => Some((i, Arc::strong_count(conn))),
                        _ => None,
                    })
                    .min_by_key(|&(_, n)| n);
                let empty = slots.iter().position(|s| matches!(s, PgSlot::Empty));
                let connecting = slots.iter().any(|s| matches!(s, PgSlot::Connecting));
                let reuse = match (best, empty) {
                    // Hay una libre: reutilizarla.
                    (Some((i, 1)), _) => Some(i),
                    // Todas ocupadas y hay hueco: abrir otra (abajo).
                    (_, Some(_)) => None,
                    // Sin hueco y hay una abriéndose: esperarla en vez de
                    // amontonar queries en la más cargada.
                    (Some(_), None) if connecting => None,
                    // Sin hueco: la menos cargada (pipelining en el socket).
                    (Some((i, _)), None) => Some(i),
                    (None, None) => None,
                };
                if let Some(i) = reuse {
                    if let PgSlot::Ready { conn, last_used } = &mut slots[i] {
                        *last_used = Instant::now();
                        return Ok(conn.clone());
                    }
                }
                match empty {
                    Some(e) if best.map_or(true, |(_, n)| n > 1) => {
                        slots[e] = PgSlot::Connecting;
                        Some(e)
                    }
                    _ => None,
                }
            };

            if let Some(idx) = reserved {
                let opened = self.open().await;
                let mut slots = self.slots.lock().unwrap();
                return match opened {
                    Ok(conn) => {
                        slots[idx] = PgSlot::Ready { conn: conn.clone(), last_used: Instant::now() };
                        Ok(conn)
                    }
                    Err(e) => {
                        slots[idx] = PgSlot::Empty;
                        Err(e)
                    }
                };
            }

            if Instant::now() >= deadline {
                return Err(anyhow::anyhow!("Timed out waiting for a PostgreSQL connection"));
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    }

    /// Cierra las conexiones ociosas (sin queries en vuelo) más de idle_timeout.
    fn spawn_reaper(weak: std::sync::Weak<PgShared>) {
        tokio::spawn(async move {
            loop {
                let every = match weak.upgrade() {
                    Some(s) => (s.idle_timeout / 2).clamp(Duration::from_secs(1), Duration::from_secs(30)),
                    None => break,
                };
                tokio::time::sleep(every).await;
                let Some(shared) = weak.upgrade() else { break };
                let mut slots = shared.slots.lock().unwrap();
                let mut alive = slots.iter().filter(|s| matches!(s, PgSlot::Ready { .. })).count();
                for s in slots.iter_mut() {
                    if alive <= shared.min_conns {
                        break;
                    }
                    let idle = match s {
                        PgSlot::Ready { conn, last_used } =>
                            conn.client.is_closed()
                                || (Arc::strong_count(conn) == 1 && last_used.elapsed() >= shared.idle_timeout),
                        _ => false,
                    };
                    if idle {
                        // Dropear el Client cierra el socket (Terminate) → el
                        // servidor libera el backend.
                        *s = PgSlot::Empty;
                        alive -= 1;
                    }
                }
            }
        });
    }

    /// Suelta todas las conexiones libres (las que estén en uso se cierran al terminar).
    pub fn close(&self) {
        let mut slots = self.slots.lock().unwrap();
        for s in slots.iter_mut() {
            *s = PgSlot::Empty;
        }
    }
}

// ---- tokio-postgres: puente de parámetros, decodificación y helpers ----

/// Conexión compartida con caché de prepared statements por SQL. tokio-postgres
/// con `query(&str)` re-prepara en cada llamada (round-trip extra); cacheando el
/// Statement el hot path queda en un solo round-trip (Bind+Execute), como sqlx,
/// pero conservando el pipelining de queries concurrentes en el mismo socket.
pub struct PgConn {
    client: tokio_postgres::Client,
    cache: tokio::sync::Mutex<HashMap<String, tokio_postgres::Statement>>,
    /// Detrás de un pooler en modo transacción (PgBouncer, Supavisor…) las
    /// sentencias preparadas con nombre chocan ("prepared statement s0 already
    /// exists"): el pooler reparte la misma conexión de servidor entre varios
    /// clientes, y cada uno numera las suyas desde s0. En ese modo se usa la
    /// sentencia SIN nombre, que es propiedad de la transacción en curso.
    pooler: bool,
}

impl PgConn {
    fn new(client: tokio_postgres::Client, pooler: bool) -> Self {
        PgConn { client, cache: tokio::sync::Mutex::new(HashMap::new()), pooler }
    }

    /// Ejecuta con la sentencia sin nombre (Parse+Bind+Describe+Execute en un
    /// solo viaje) y los parámetros en texto con tipo sin especificar. Es el
    /// camino compatible con poolers; el servidor replanifica cada vez, que es
    /// el único coste frente a la sentencia preparada cacheada.
    async fn query_unnamed(
        &self,
        sql: &str,
        params: &[serde_json::Value],
    ) -> std::result::Result<(Vec<tokio_postgres::Row>, u64), tokio_postgres::Error> {
        use futures::TryStreamExt;
        let ty = pg_unspecified_type();
        let typed: Vec<(PgTextParam<'_>, tokio_postgres::types::Type)> =
            params.iter().map(|v| (PgTextParam(v), ty.clone())).collect();
        let stream = self.client.query_typed_raw(sql, typed).await?;
        futures::pin_mut!(stream);
        let mut rows = Vec::new();
        while let Some(row) = stream.try_next().await? {
            rows.push(row);
        }
        let affected = stream.rows_affected().unwrap_or(rows.len() as u64);
        Ok((rows, affected))
    }

    /// Devuelve el Statement cacheado para `sql`, preparándolo en el primer uso.
    async fn prepare_cached(&self, sql: &str) -> std::result::Result<tokio_postgres::Statement, tokio_postgres::Error> {
        if let Some(s) = self.cache.lock().await.get(sql) {
            return Ok(s.clone());
        }
        // No mantenemos el lock durante el prepare (await) para no serializar
        // las demás queries; una doble preparación concurrente es inocua.
        let stmt = self.client.prepare(sql).await?;
        self.cache.lock().await.insert(sql.to_string(), stmt.clone());
        Ok(stmt)
    }
}

/// Conexión compartida viva (la abre o la reemplaza si hace falta).
async fn pg_pick_client(clients: &PgShared) -> Result<Arc<PgConn>> {
    clients.get().await
}

/// Formatea un error de tokio-postgres conservando el SQLSTATE en el string,
/// para que `is_system_error`/`extract_clean_error_message` (basados en texto)
/// sigan clasificando igual que con sqlx (p.ej. "42p01", "23505").
fn pg_err(e: tokio_postgres::Error) -> anyhow::Error {
    if let Some(db) = e.as_db_error() {
        anyhow::anyhow!("postgres error (code: {}): {}", db.code().code(), db.message())
    } else {
        anyhow::anyhow!("postgres connection error: {}", e)
    }
}

/// Adaptador serde_json::Value → tokio_postgres ToSql, dirigido por el tipo de
/// columna que el servidor infiere para cada placeholder. Espejo de
/// `convert_pg_tokio_value` en el lado de lectura.
#[derive(Debug)]
struct PgParam<'a>(&'a serde_json::Value);

impl<'a> tokio_postgres::types::ToSql for PgParam<'a> {
    fn to_sql(
        &self,
        ty: &tokio_postgres::types::Type,
        out: &mut bytes::BytesMut,
    ) -> std::result::Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
        use serde_json::Value as J;
        use chrono::{NaiveDate, NaiveDateTime, DateTime, Utc};
        match self.0 {
            J::Null => Ok(tokio_postgres::types::IsNull::Yes),
            J::Bool(b) => b.to_sql(ty, out),
            J::Number(n) => match ty.name() {
                "int2" => (n.as_i64().ok_or("not an i64")? as i16).to_sql(ty, out),
                "int4" => (n.as_i64().ok_or("not an i64")? as i32).to_sql(ty, out),
                "int8" => (n.as_i64().ok_or("not an i64")?).to_sql(ty, out),
                "float4" => (n.as_f64().ok_or("not an f64")? as f32).to_sql(ty, out),
                "float8" => (n.as_f64().ok_or("not an f64")?).to_sql(ty, out),
                "numeric" => {
                    let d = rust_decimal::Decimal::from_str_exact(&n.to_string())?;
                    d.to_sql(ty, out)
                }
                _ => {
                    // Tipo no numérico inferido (raro): entero → i64, si no → f64.
                    if let Some(i) = n.as_i64() { i.to_sql(ty, out) }
                    else { n.as_f64().unwrap_or(0.0).to_sql(ty, out) }
                }
            },
            J::String(s) => match ty.name() {
                "uuid" => uuid::Uuid::parse_str(s)?.to_sql(ty, out),
                "json" | "jsonb" => {
                    let v: serde_json::Value =
                        serde_json::from_str(s).unwrap_or_else(|_| J::String(s.clone()));
                    v.to_sql(ty, out)
                }
                "timestamptz" => {
                    let dt = DateTime::parse_from_rfc3339(s)
                        .map(|d| d.with_timezone(&Utc))
                        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S")
                            .map(|nd| DateTime::<Utc>::from_naive_utc_and_offset(nd, Utc)))?;
                    dt.to_sql(ty, out)
                }
                "timestamp" => {
                    let nd = NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S")
                        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S"))
                        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f"))
                        .or_else(|_| DateTime::parse_from_rfc3339(s).map(|d| d.naive_utc()))?;
                    nd.to_sql(ty, out)
                }
                "date" => NaiveDate::parse_from_str(s, "%Y-%m-%d")?.to_sql(ty, out),
                "int2" | "int4" | "int8" => {
                    let i: i64 = s.parse()?;
                    match ty.name() {
                        "int2" => (i as i16).to_sql(ty, out),
                        "int4" => (i as i32).to_sql(ty, out),
                        _ => i.to_sql(ty, out),
                    }
                }
                "float4" => (s.parse::<f64>()? as f32).to_sql(ty, out),
                "float8" => s.parse::<f64>()?.to_sql(ty, out),
                "bool" => s.parse::<bool>()?.to_sql(ty, out),
                "numeric" => rust_decimal::Decimal::from_str_exact(s)?.to_sql(ty, out),
                // text, varchar, bpchar, name, citext, enums, etc.
                _ => s.as_str().to_sql(ty, out),
            },
            other => match ty.name() {
                "json" | "jsonb" => other.to_sql(ty, out),
                _ => other.to_string().to_sql(ty, out),
            },
        }
    }

    fn accepts(_ty: &tokio_postgres::types::Type) -> bool { true }

    tokio_postgres::types::to_sql_checked!();
}

/// Construye el vector de referencias `&dyn ToSql` que tokio-postgres espera.
fn pg_bind<'a>(wrapped: &'a [PgParam<'a>]) -> Vec<&'a (dyn tokio_postgres::types::ToSql + Sync)> {
    wrapped.iter().map(|p| p as &(dyn tokio_postgres::types::ToSql + Sync)).collect()
}

/// Parámetro para el modo pooler: se manda en formato TEXTO y con el tipo sin
/// especificar (OID 0), así que es el servidor quien infiere el tipo desde el
/// contexto (la columna, el operador) y parsea el texto — igual que hace psql.
///
/// Es lo que permite ejecutar SIN sentencias preparadas con nombre detrás de un
/// PgBouncer en modo transacción, sin tener que adivinar aquí el tipo de cada
/// columna: uuid, numeric, jsonb o timestamptz se parsean solos en el servidor.
#[derive(Debug)]
struct PgTextParam<'a>(&'a serde_json::Value);

impl<'a> tokio_postgres::types::ToSql for PgTextParam<'a> {
    fn to_sql(
        &self,
        _ty: &tokio_postgres::types::Type,
        out: &mut bytes::BytesMut,
    ) -> std::result::Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
        use bytes::BufMut;
        use serde_json::Value as J;
        let text = match self.0 {
            J::Null => return Ok(tokio_postgres::types::IsNull::Yes),
            J::Bool(b) => if *b { "true".to_string() } else { "false".to_string() },
            J::Number(n) => n.to_string(),
            J::String(s) => s.clone(),
            // json/jsonb y arrays: su representación JSON es válida como literal.
            other => serde_json::to_string(other)?,
        };
        out.put_slice(text.as_bytes());
        Ok(tokio_postgres::types::IsNull::No)
    }

    fn accepts(_ty: &tokio_postgres::types::Type) -> bool { true }

    fn encode_format(&self, _ty: &tokio_postgres::types::Type) -> tokio_postgres::types::Format {
        tokio_postgres::types::Format::Text
    }

    tokio_postgres::types::to_sql_checked!();
}

/// ¿La URL declara que se conecta a un pooler? `?pgbouncer=true` es la
/// convención que ya usa Prisma, así que la misma cadena sirve para ambos.
fn url_says_pooler(url: Option<&str>) -> bool {
    url.map(|u| {
        let u = u.to_ascii_lowercase();
        u.contains("pgbouncer=true") || u.contains("pooler=true")
    })
    .unwrap_or(false)
}

/// Modo pooler del proceso. Las transacciones se ejecutan lejos del sitio donde
/// se construyen las conexiones, y necesitan saberlo para no preparar con nombre.
static POOLER_MODE: AtomicBool = AtomicBool::new(false);

/// Quita de la URL los parámetros que son para nosotros, no para el driver:
/// `pgbouncer=true` (convención de Prisma) y `pooler=true`. tokio-postgres
/// rechaza cualquier opción que no conozca ("unknown option `pgbouncer`"), así
/// que la misma cadena que usa Prisma tiene que llegar limpia al conectar.
fn strip_pooler_params(url: &str) -> String {
    let (base, query) = match url.split_once('?') {
        Some((b, q)) => (b, q),
        None => return url.to_string(),
    };
    let kept: Vec<&str> = query
        .split('&')
        .filter(|kv| {
            let key = kv.split('=').next().unwrap_or("").to_ascii_lowercase();
            key != "pgbouncer" && key != "pooler"
        })
        .filter(|kv| !kv.is_empty())
        .collect();
    if kept.is_empty() {
        base.to_string()
    } else {
        format!("{}?{}", base, kept.join("&"))
    }
}

/// Tipo "sin especificar" (OID 0): le dice al servidor que infiera el tipo del
/// parámetro en lugar de imponérselo nosotros.
fn pg_unspecified_type() -> tokio_postgres::types::Type {
    tokio_postgres::types::Type::new(
        "unspecified".to_string(),
        0,
        tokio_postgres::types::Kind::Simple,
        "pg_catalog".to_string(),
    )
}

/// Convierte una fila de tokio-postgres a un objeto JSON (espejo del decoder sqlx).
fn pg_row_to_json(row: &tokio_postgres::Row) -> serde_json::Value {
    let mut record = serde_json::Map::new();
    for (i, column) in row.columns().iter().enumerate() {
        record.insert(column.name().to_string(), convert_pg_tokio_value(row, i));
    }
    serde_json::Value::Object(record)
}

async fn execute_postgresql_query(dml: &mut DMLQuery, conn: &PgConn) -> Result<QueryResult> {
    // Extract and add UUIDs BEFORE generating the query
    let _uuids = if dml.query_type == "insert" {
        extract_and_add_uuids_to_dml(dml)
    } else {
        Vec::new()
    };

    match dml.query_type.as_str() {
        "select" => {
            // El SQL es idéntico entre llamadas (`WHERE "id" = $1`) → Statement
            // cacheado por conexión; tokio-postgres pipelinea ejecuciones
            // concurrentes en el mismo socket.
            let (query, params) = translate_dml_to_sql_params(dml, "postgresql")?;
            vlog!("🔍 Generated PostgreSQL query: {}", query);
            let rows = if conn.pooler {
                conn.query_unnamed(&query, &params).await.map_err(pg_err)?.0
            } else {
                let stmt = conn.prepare_cached(&query).await.map_err(pg_err)?;
                let wrapped: Vec<PgParam> = params.iter().map(PgParam).collect();
                conn.client.query(&stmt, &pg_bind(&wrapped)).await.map_err(pg_err)?
            };
            let data = rows.iter().map(pg_row_to_json).collect();
            Ok(QueryResult { success: true, data, message: "Query executed successfully".to_string() })
        }
        "insert" => {
            // RETURNING *: una sola query devuelve las filas insertadas.
            let (base, params) = translate_dml_to_sql_params(dml, "postgresql")?;
            let query = format!("{} RETURNING *", base);
            vlog!("🔍 Generated PostgreSQL query: {}", query);
            let rows = if conn.pooler {
                conn.query_unnamed(&query, &params).await.map_err(pg_err)?.0
            } else {
                let stmt = conn.prepare_cached(&query).await.map_err(pg_err)?;
                let wrapped: Vec<PgParam> = params.iter().map(PgParam).collect();
                conn.client.query(&stmt, &pg_bind(&wrapped)).await.map_err(pg_err)?
            };
            let data = rows.iter().map(pg_row_to_json).collect();
            Ok(QueryResult { success: true, data, message: "Insert executed successfully".to_string() })
        }
        "columns" => {
            let query = "SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position";
            vlog!("🔍 Getting columns for table: {}", dml.table);
            let rows = if conn.pooler {
                let p = vec![serde_json::Value::String(dml.table.clone())];
                conn.query_unnamed(query, &p).await.map_err(pg_err)?.0
            } else {
                let stmt = conn.prepare_cached(query).await.map_err(pg_err)?;
                conn.client.query(&stmt, &[&dml.table]).await.map_err(pg_err)?
            };
            let mut data = Vec::new();
            for row in &rows {
                let column_name: String = row.get(0);
                data.push(serde_json::json!({ "column_name": column_name }));
            }
            Ok(QueryResult { success: true, data, message: "Columns retrieved successfully".to_string() })
        }
        _ => {
            let (query, params) = translate_dml_to_sql_params(dml, "postgresql")?;
            vlog!("🔍 Generated PostgreSQL query: {}", query);
            let affected = if conn.pooler {
                conn.query_unnamed(&query, &params).await.map_err(pg_err)?.1
            } else {
                let stmt = conn.prepare_cached(&query).await.map_err(pg_err)?;
                let wrapped: Vec<PgParam> = params.iter().map(PgParam).collect();
                conn.client.execute(&stmt, &pg_bind(&wrapped)).await.map_err(pg_err)?
            };
            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": affected})],
                message: "Query executed successfully".to_string(),
            })
        }
    }
}

async fn execute_sqlite_query(dml: &mut DMLQuery, pool: &Pool<Sqlite>) -> Result<QueryResult> {
    // Extract and add UUIDs BEFORE generating the query
    let uuids = if dml.query_type == "insert" {
        extract_and_add_uuids_to_dml(dml)
    } else {
        Vec::new()
    };

    match dml.query_type.as_str() {
        "select" => {
            // Bind params → prepared statement reutilizable (ver Postgres)
            let (query, params) = translate_dml_to_sql_params(dml, "sqlite")?;
            vlog!("🔍 Generated SQLite query: {}", query);
            let rows = bind_json_params!(sqlx::query(&query), &params).fetch_all(pool).await?;
            let mut data = Vec::new();

            for row in rows {
                let mut record = serde_json::Map::new();
                for (i, column) in row.columns().iter().enumerate() {
                    let column_name = column.name();
                    let value = convert_sqlite_value(&row, i);
                    record.insert(column_name.to_string(), value);
                }
                data.push(serde_json::Value::Object(record));
            }

            Ok(QueryResult {
                success: true,
                data,
                message: "Query executed successfully".to_string(),
            })
        }
        "insert" => {
            // RETURNING * (SQLite ≥ 3.35): una sola query devuelve las filas
            // insertadas. Bind params → prepared statement reutilizable.
            let _ = &uuids;
            let (base, params) = translate_dml_to_sql_params(dml, "sqlite")?;
            let query = format!("{} RETURNING *", base);
            vlog!("🔍 Generated SQLite query: {}", query);
            let rows = bind_json_params!(sqlx::query(&query), &params).fetch_all(pool).await?;
            let mut data = Vec::new();
            for row in rows {
                let mut record = serde_json::Map::new();
                for (i, column) in row.columns().iter().enumerate() {
                    record.insert(column.name().to_string(), convert_sqlite_value(&row, i));
                }
                data.push(serde_json::Value::Object(record));
            }
            Ok(QueryResult {
                success: true,
                data,
                message: "Insert executed successfully".to_string(),
            })
        }
        "columns" => {
            let query = format!("PRAGMA table_info({})", dml.table);
            vlog!("🔍 Getting columns for table: {}", dml.table);

            let rows = sqlx::query(&query).fetch_all(pool).await?;
            let mut data = Vec::new();

            for row in rows {
                let column_name: String = row.try_get("name")?;
                data.push(serde_json::json!({
                    "column_name": column_name
                }));
            }

            Ok(QueryResult {
                success: true,
                data,
                message: "Columns retrieved successfully".to_string(),
            })
        }
        _ => {
            let (query, params) = translate_dml_to_sql_params(dml, "sqlite")?;
            vlog!("🔍 Generated SQLite query: {}", query);
            let result = bind_json_params!(sqlx::query(&query), &params).execute(pool).await?;
            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": result.rows_affected()})],
                message: "Query executed successfully".to_string(),
            })
        }
    }
}

// ---- Turso / libSQL: bind de params, decodificación y ejecución ----

/// serde_json::Value → libsql::Value (SQLite no tiene bool: va como entero).
fn json_to_libsql(v: &serde_json::Value) -> libsql::Value {
    use serde_json::Value as J;
    match v {
        J::Null => libsql::Value::Null,
        J::Bool(b) => libsql::Value::Integer(if *b { 1 } else { 0 }),
        J::Number(n) => {
            if let Some(i) = n.as_i64() { libsql::Value::Integer(i) }
            else { libsql::Value::Real(n.as_f64().unwrap_or(0.0)) }
        }
        J::String(s) => libsql::Value::Text(s.clone()),
        other => libsql::Value::Text(other.to_string()),
    }
}

/// libsql::Value → serde_json::Value (espejo del decoder de SQLite).
fn libsql_to_json(v: &libsql::Value) -> serde_json::Value {
    match v {
        libsql::Value::Null => serde_json::Value::Null,
        libsql::Value::Integer(i) => serde_json::Value::Number((*i).into()),
        libsql::Value::Real(f) => num_f64(*f),
        libsql::Value::Text(s) => serde_json::Value::String(s.clone()),
        // Blob como array de bytes (lossless, sin dependencia base64).
        libsql::Value::Blob(b) => serde_json::Value::Array(
            b.iter().map(|byte| serde_json::Value::Number((*byte).into())).collect()
        ),
    }
}

fn libsql_params(params: &[serde_json::Value]) -> Vec<libsql::Value> {
    params.iter().map(json_to_libsql).collect()
}

/// Recorre las filas de un resultado libsql → Vec de objetos JSON.
async fn libsql_rows_to_json(mut rows: libsql::Rows) -> Result<Vec<serde_json::Value>> {
    let mut data = Vec::new();
    let n = rows.column_count();
    // Nombres de columna (estables durante la iteración).
    let names: Vec<String> = (0..n)
        .map(|i| rows.column_name(i).unwrap_or("?").to_string())
        .collect();
    while let Some(row) = rows.next().await? {
        let mut record = serde_json::Map::new();
        for i in 0..n {
            let val = row.get_value(i as i32).unwrap_or(libsql::Value::Null);
            record.insert(names[i as usize].clone(), libsql_to_json(&val));
        }
        data.push(serde_json::Value::Object(record));
    }
    Ok(data)
}

/// Ejecuta un DML contra Turso/libSQL (misma SQL que SQLite).
async fn execute_turso_query(dml: &mut DMLQuery, db: &libsql::Database) -> Result<QueryResult> {
    if dml.query_type == "insert" {
        extract_and_add_uuids_to_dml(dml);
    }
    let conn = db.connect().with_context(|| "Failed to open Turso connection")?;

    match dml.query_type.as_str() {
        "select" => {
            let (query, params) = translate_dml_to_sql_params(dml, "sqlite")?;
            vlog!("🔍 Generated Turso query: {}", query);
            let rows = conn.query(&query, libsql_params(&params)).await?;
            let data = libsql_rows_to_json(rows).await?;
            Ok(QueryResult { success: true, data, message: "Query executed successfully".to_string() })
        }
        "insert" => {
            let (base, params) = translate_dml_to_sql_params(dml, "sqlite")?;
            let query = format!("{} RETURNING *", base);
            vlog!("🔍 Generated Turso query: {}", query);
            let rows = conn.query(&query, libsql_params(&params)).await?;
            let data = libsql_rows_to_json(rows).await?;
            Ok(QueryResult { success: true, data, message: "Insert executed successfully".to_string() })
        }
        "columns" => {
            let query = format!("PRAGMA table_info({})", dml.table);
            let rows = conn.query(&query, ()).await?;
            let all = libsql_rows_to_json(rows).await?;
            let data = all.into_iter().filter_map(|r| {
                r.get("name").cloned().map(|name| serde_json::json!({ "column_name": name }))
            }).collect();
            Ok(QueryResult { success: true, data, message: "Columns retrieved successfully".to_string() })
        }
        _ => {
            let (query, params) = translate_dml_to_sql_params(dml, "sqlite")?;
            vlog!("🔍 Generated Turso query: {}", query);
            let affected = conn.execute(&query, libsql_params(&params)).await?;
            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": affected})],
                message: "Query executed successfully".to_string(),
            })
        }
    }
}

// Función auxiliar para construir estructura jerárquica de columnas MongoDB
fn build_mongodb_column_structure(doc: &mongodb::bson::Document) -> serde_json::Value {
    let mut columns = Vec::new();
    let mut submenu = serde_json::Map::new();

    for (key, value) in doc.iter() {
        columns.push(key.clone());

        // Si el valor es un documento anidado, procesarlo recursivamente
        if let mongodb::bson::Bson::Document(nested_doc) = value {
            let nested_structure = build_mongodb_column_structure(nested_doc);
            submenu.insert(key.clone(), nested_structure);
        }
    }

    serde_json::json!({
        "columns": columns,
        "submenu": submenu
    })
}

async fn execute_mongodb_query(dml: &mut DMLQuery, db: &Database) -> Result<QueryResult> {
    validate_conditions(dml, true)?;
    let collection = db.collection::<mongodb::bson::Document>(&dml.table);

    // Un select con agregación (count/sum/avg/max/min) debe ir al pipeline de
    // agregación (brazo final del match), no al find normal
    if dml.query_type == "select" && dml.aggregation.is_some() {
        dml.query_type = "aggregate".to_string();
    }

    match dml.query_type.as_str() {
        "select" => {
            let filter = if !dml.where_conditions.is_empty() {
                build_mongodb_filter(&dml.where_conditions)?
            } else {
                serde_json::json!({})
            };

            let filter_doc: mongodb::bson::Document = serde_json::from_str(&filter.to_string())?;

            // Build find options with limit, skip, and sort
            let mut find_options = mongodb::options::FindOptions::default();

            // Apply limit
            if let Some(limit) = dml.limit {
                find_options.limit = Some(limit as i64);
            }

            // Apply offset (skip)
            if let Some(offset) = dml.offset {
                find_options.skip = Some(offset as u64);
            }

            // Apply orderBy (sort)
            if !dml.order_by.is_empty() {
                find_options.sort = Some(build_mongodb_sort(&dml.order_by)?);
            }

            let mut cursor = collection.find(filter_doc).with_options(find_options).await?;

            let mut data = Vec::new();
            while cursor.advance().await? {
                let doc = cursor.current();
                let json_value: serde_json::Value = serde_json::to_string(&doc)
                    .map_err(|e| anyhow::anyhow!("Failed to convert BSON to JSON: {}", e))
                    .and_then(|s| serde_json::from_str(&s)
                        .map_err(|e| anyhow::anyhow!("Failed to parse JSON: {}", e)))?;
                data.push(json_value);
            }

            // Apply distinct if needed (MongoDB distinct requires aggregation pipeline)
            if dml.distinct && !dml.columns.is_empty() && dml.columns[0] != "*" {
                // For distinct, we need to use aggregation pipeline
                // This is a simplified version - in production you'd want to use $group
                let mut unique_data: Vec<serde_json::Value> = Vec::new();
                let mut seen = std::collections::HashSet::new();

                for item in data {
                    if let serde_json::Value::Object(obj) = &item {
                        let key = dml.columns.iter()
                            .filter_map(|col| obj.get(col).map(|v| v.to_string()))
                            .collect::<Vec<_>>()
                            .join("|");

                        if seen.insert(key) {
                            unique_data.push(item);
                        }
                    }
                }

                return Ok(QueryResult {
                    success: true,
                    data: unique_data,
                    message: "Query executed successfully".to_string(),
                });
            }

            Ok(QueryResult {
                success: true,
                data,
                message: "Query executed successfully".to_string(),
            })
        }
        "insert" => {
            // Generate and add UUIDs to the data (modifies dml in place)
            let uuids = extract_and_add_uuids_to_dml(dml);

            if let Some(serde_json::Value::Array(data_array)) = &dml.data {
                // Convert to BSON documents
                let mut documents = Vec::new();
                for item in data_array {
                    let doc_str = serde_json::to_string(item)?;
                    let doc: mongodb::bson::Document = serde_json::from_str(&doc_str)?;
                    documents.push(doc);
                }

                collection.insert_many(documents).await?;

                // Post-insert find to return complete documents
                let uuid_bson: Vec<mongodb::bson::Bson> = uuids.iter()
                    .map(|u| mongodb::bson::Bson::String(u.clone()))
                    .collect();
                let filter = mongodb::bson::doc! { "uuid": { "$in": uuid_bson } };
                let mut cursor = collection.find(filter).await?;
                let mut data = Vec::new();
                while cursor.advance().await? {
                    let json_value: serde_json::Value = serde_json::from_str(
                        &serde_json::to_string(&cursor.current())?
                    )?;
                    data.push(json_value);
                }

                Ok(QueryResult {
                    success: true,
                    data,
                    message: "Insert executed successfully".to_string(),
                })
            } else {
                Err(anyhow::anyhow!("No data provided for insert"))
            }
        }
        "update" => {
            if let Some(data) = &dml.data {
                let filter = if !dml.where_conditions.is_empty() {
                    build_mongodb_filter(&dml.where_conditions)?
                } else {
                    serde_json::json!({})
                };

                let filter_doc: mongodb::bson::Document = serde_json::from_str(&filter.to_string())?;
                // build_mongodb_update_doc separa $inc de los sets (increment/decrement)
                let update_doc = build_mongodb_update_doc(data)?;

                let result = collection.update_many(filter_doc, update_doc).await?;

                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({"affected_rows": result.modified_count})],
                    message: "Update executed successfully".to_string(),
                })
            } else {
                Err(anyhow::anyhow!("No data provided for update"))
            }
        }
        "delete" => {
            let filter = if !dml.where_conditions.is_empty() {
                build_mongodb_filter(&dml.where_conditions)?
            } else {
                serde_json::json!({})
            };

            let filter_doc: mongodb::bson::Document = serde_json::from_str(&filter.to_string())?;
            let result = collection.delete_many(filter_doc).await?;

            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": result.deleted_count})],
                message: "Delete executed successfully".to_string(),
            })
        }
        "columns" => {
            vlog!("🔍 Getting columns for collection: {}", dml.table);

            // Obtener un documento de muestra para extraer los campos
            let sample_doc = collection.find_one(mongodb::bson::doc! {}).await?;

            if let Some(doc) = sample_doc {
                // Construir estructura jerárquica
                let structure = build_mongodb_column_structure(&doc);

                Ok(QueryResult {
                    success: true,
                    data: vec![structure],
                    message: "Columns retrieved successfully".to_string(),
                })
            } else {
                // Si no hay documentos, devolver estructura vacía
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({
                        "columns": [],
                        "submenu": {}
                    })],
                    message: "No documents found in collection".to_string(),
                })
            }
        }
        _ => {
            // Check if it's an aggregation operation
            if let Some(ref aggregation) = dml.aggregation {
                let filter = if !dml.where_conditions.is_empty() {
                    build_mongodb_filter(&dml.where_conditions)?
                } else {
                    serde_json::json!({})
                };

                let filter_doc: mongodb::bson::Document = serde_json::from_str(&filter.to_string())?;

                match aggregation.agg_type.to_uppercase().as_str() {
                    "COUNT" => {
                        let count = collection.count_documents(filter_doc).await?;
                        Ok(QueryResult {
                            success: true,
                            data: vec![serde_json::json!({"count": count})],
                            message: "Count executed successfully".to_string(),
                        })
                    }
                    "SUM" | "AVG" | "MAX" | "MIN" => {
                        check_mongodb_field(&aggregation.column)?;
                        // Build aggregation pipeline
                        let mut pipeline = Vec::new();

                        // Match stage (WHERE conditions)
                        if !dml.where_conditions.is_empty() {
                            pipeline.push(mongodb::bson::doc! {
                                "$match": filter_doc.clone()
                            });
                        }

                        // Group stage for aggregation
                        let group_stage = match aggregation.agg_type.to_uppercase().as_str() {
                            "SUM" => mongodb::bson::doc! {
                                "$group": {
                                    "_id": mongodb::bson::Bson::Null,
                                    "result": { "$sum": format!("${}", aggregation.column) }
                                }
                            },
                            "AVG" => mongodb::bson::doc! {
                                "$group": {
                                    "_id": mongodb::bson::Bson::Null,
                                    "result": { "$avg": format!("${}", aggregation.column) }
                                }
                            },
                            "MAX" => mongodb::bson::doc! {
                                "$group": {
                                    "_id": mongodb::bson::Bson::Null,
                                    "result": { "$max": format!("${}", aggregation.column) }
                                }
                            },
                            "MIN" => mongodb::bson::doc! {
                                "$group": {
                                    "_id": mongodb::bson::Bson::Null,
                                    "result": { "$min": format!("${}", aggregation.column) }
                                }
                            },
                            _ => return Err(anyhow::anyhow!("Unsupported aggregation type: {}", aggregation.agg_type)),
                        };

                        pipeline.push(group_stage);

                        let mut cursor = collection.aggregate(pipeline).await?;

                        if cursor.advance().await? {
                            let doc = cursor.current();
                            if let Ok(Some(result_value)) = doc.get("result") {
                                let value = match result_value {
                                    mongodb::bson::RawBsonRef::Int32(v) => serde_json::json!(v),
                                    mongodb::bson::RawBsonRef::Int64(v) => serde_json::json!(v),
                                    mongodb::bson::RawBsonRef::Double(v) => serde_json::json!(v),
                                    _ => serde_json::json!(0),
                                };

                                let result_key = aggregation.agg_type.to_lowercase();
                                Ok(QueryResult {
                                    success: true,
                                    data: vec![serde_json::json!({result_key: value})],
                                    message: format!("{} executed successfully", aggregation.agg_type),
                                })
                            } else {
                                Ok(QueryResult {
                                    success: true,
                                    data: vec![serde_json::json!({aggregation.agg_type.to_lowercase(): 0})],
                                    message: format!("{} executed successfully", aggregation.agg_type),
                                })
                            }
                        } else {
                            Ok(QueryResult {
                                success: true,
                                data: vec![serde_json::json!({aggregation.agg_type.to_lowercase(): 0})],
                                message: format!("{} executed successfully", aggregation.agg_type),
                            })
                        }
                    }
                    _ => Err(anyhow::anyhow!("Unsupported aggregation type: {}", aggregation.agg_type)),
                }
            } else {
                Err(anyhow::anyhow!("Unsupported MongoDB operation: {}", dml.query_type))
            }
        }
    }
}

// Función para convertir valores de SQLite
// ── Decode tipado ────────────────────────────────────────────────────────
// El tipo de la columna se consulta UNA vez (type_info) y se despacha con un
// match — sin las cadenas de try_get por ensayo y error, donde cada intento
// fallido construía y descartaba un error de sqlx (asignación de memoria por
// CELDA). En una lista de 20 filas × 7 columnas eran ~400 errores basura.

macro_rules! cell {
    ($row:expr, $idx:expr, $t:ty, $conv:expr) => {
        match $row.try_get::<Option<$t>, _>($idx) {
            Ok(Some(v)) => $conv(v),
            Ok(None) => serde_json::Value::Null,
            Err(_) => serde_json::Value::Null,
        }
    };
}

fn num_f64(v: f64) -> serde_json::Value {
    serde_json::Number::from_f64(v)
        .map(serde_json::Value::Number)
        .unwrap_or(serde_json::Value::Null)
}

/// NUMERIC/DECIMAL → JSON. Intenta número f64; si no cabe, preserva el string
/// exacto (evita pérdida silenciosa de precisión en decimales grandes).
fn decimal_to_json(s: &str) -> serde_json::Value {
    s.parse::<f64>()
        .ok()
        .and_then(serde_json::Number::from_f64)
        .map(serde_json::Value::Number)
        .unwrap_or_else(|| serde_json::Value::String(s.to_string()))
}

fn convert_sqlite_value(row: &sqlx::sqlite::SqliteRow, index: usize) -> serde_json::Value {
    use sqlx::{Row, Column, TypeInfo};

    // SQLite es dinámico: el nombre refleja el tipo declarado de la columna,
    // pero la celda puede contener otro tipo. Despachamos por el declarado y
    // caemos al chain corto solo si no coincide.
    let type_name = row.columns()[index].type_info().name();
    match type_name {
        "INTEGER" | "INT" | "BIGINT" => {
            if let Ok(Some(v)) = row.try_get::<Option<i64>, _>(index) {
                return serde_json::Value::Number(v.into());
            }
        }
        "REAL" | "FLOAT" | "DOUBLE" | "NUMERIC" => {
            if let Ok(Some(v)) = row.try_get::<Option<f64>, _>(index) {
                return num_f64(v);
            }
        }
        "TEXT" | "VARCHAR" | "DATE" | "DATETIME" => {
            if let Ok(Some(v)) = row.try_get::<Option<String>, _>(index) {
                return serde_json::Value::String(v);
            }
        }
        "BOOLEAN" | "BOOL" => {
            if let Ok(Some(v)) = row.try_get::<Option<bool>, _>(index) {
                return serde_json::Value::Bool(v);
            }
        }
        _ => {}
    }

    // Fallback dinámico (celda NULL o de tipo distinto al declarado)
    if let Ok(Some(v)) = row.try_get::<Option<i64>, _>(index) {
        return serde_json::Value::Number(v.into());
    }
    if let Ok(Some(v)) = row.try_get::<Option<f64>, _>(index) {
        return num_f64(v);
    }
    if let Ok(Some(v)) = row.try_get::<Option<String>, _>(index) {
        return serde_json::Value::String(v);
    }
    serde_json::Value::Null
}

// Función para convertir valores de MySQL (despacho tipado)
fn convert_mysql_value(row: &sqlx::mysql::MySqlRow, index: usize) -> serde_json::Value {
    use sqlx::{Row, Column, TypeInfo};
    use chrono::{NaiveDateTime, NaiveDate, DateTime, Utc};

    let type_name = row.columns()[index].type_info().name();
    match type_name {
        "TINYINT" | "SMALLINT" | "MEDIUMINT" | "INT" | "BIGINT" | "YEAR" => {
            cell!(row, index, i64, |v: i64| serde_json::Value::Number(v.into()))
        }
        "TINYINT UNSIGNED" | "SMALLINT UNSIGNED" | "MEDIUMINT UNSIGNED" | "INT UNSIGNED" | "BIGINT UNSIGNED" => {
            cell!(row, index, u64, |v: u64| serde_json::json!(v))
        }
        "BOOLEAN" => cell!(row, index, bool, serde_json::Value::Bool),
        "FLOAT" => cell!(row, index, f32, |v: f32| num_f64(v as f64)),
        "DOUBLE" => cell!(row, index, f64, num_f64),
        "DECIMAL" => cell!(row, index, sqlx::types::BigDecimal, |v: sqlx::types::BigDecimal| decimal_to_json(&v.to_string())),
        "DATE" => cell!(row, index, NaiveDate, |v: NaiveDate| {
            serde_json::Value::String(v.format("%Y-%m-%d").to_string())
        }),
        "DATETIME" => cell!(row, index, NaiveDateTime, |v: NaiveDateTime| {
            serde_json::Value::String(v.format("%Y-%m-%d %H:%M:%S").to_string())
        }),
        "TIMESTAMP" => cell!(row, index, DateTime<Utc>, |v: DateTime<Utc>| {
            serde_json::Value::String(v.to_rfc3339())
        }),
        "JSON" => cell!(row, index, serde_json::Value, |v| v),
        "CHAR" | "VARCHAR" | "TEXT" | "TINYTEXT" | "MEDIUMTEXT" | "LONGTEXT" | "ENUM" | "SET" => {
            cell!(row, index, String, serde_json::Value::String)
        }
        // Tipo no mapeado: intentos en orden de probabilidad (camino frío)
        _ => {
            if let Ok(Some(v)) = row.try_get::<Option<String>, _>(index) {
                return serde_json::Value::String(v);
            }
            if let Ok(Some(v)) = row.try_get::<Option<i64>, _>(index) {
                return serde_json::Value::Number(v.into());
            }
            if let Ok(Some(v)) = row.try_get::<Option<f64>, _>(index) {
                return num_f64(v);
            }
            serde_json::Value::Null
        }
    }
}

// Función para convertir valores de PostgreSQL (despacho tipado)
/// Decodifica una celda de tokio-postgres a JSON, dirigido por el tipo de columna
/// (espejo del decoder sqlx anterior). `tcell!` mapea NULL → Null y mismatch → Null.
macro_rules! tcell {
    ($row:expr, $idx:expr, $t:ty, $conv:expr) => {
        match $row.try_get::<_, Option<$t>>($idx) {
            Ok(Some(v)) => $conv(v),
            Ok(None) => serde_json::Value::Null,
            Err(_) => serde_json::Value::Null,
        }
    };
}

fn convert_pg_tokio_value(row: &tokio_postgres::Row, index: usize) -> serde_json::Value {
    use chrono::{NaiveDateTime, NaiveDate, DateTime, Utc};

    let type_name = row.columns()[index].type_().name();
    match type_name {
        "int2" => tcell!(row, index, i16, |v: i16| serde_json::Value::Number(v.into())),
        "int4" => tcell!(row, index, i32, |v: i32| serde_json::Value::Number(v.into())),
        "int8" => tcell!(row, index, i64, |v: i64| serde_json::Value::Number(v.into())),
        "float4" => tcell!(row, index, f32, |v: f32| num_f64(v as f64)),
        "float8" => tcell!(row, index, f64, num_f64),
        "numeric" => tcell!(row, index, rust_decimal::Decimal, |v: rust_decimal::Decimal| decimal_to_json(&v.to_string())),
        "bool" => tcell!(row, index, bool, serde_json::Value::Bool),
        "text" | "varchar" | "char" | "bpchar" | "name" | "citext" => {
            tcell!(row, index, String, serde_json::Value::String)
        }
        "uuid" => tcell!(row, index, uuid::Uuid, |v: uuid::Uuid| {
            serde_json::Value::String(v.to_string())
        }),
        "json" | "jsonb" => tcell!(row, index, serde_json::Value, |v| v),
        "date" => tcell!(row, index, NaiveDate, |v: NaiveDate| {
            serde_json::Value::String(v.format("%Y-%m-%d").to_string())
        }),
        "timestamp" => tcell!(row, index, NaiveDateTime, |v: NaiveDateTime| {
            serde_json::Value::String(v.format("%Y-%m-%d %H:%M:%S").to_string())
        }),
        "timestamptz" => tcell!(row, index, DateTime<Utc>, |v: DateTime<Utc>| {
            serde_json::Value::String(v.to_rfc3339())
        }),
        // Tipo no mapeado (arrays, rangos, custom): camino frío con intentos
        _ => {
            if let Ok(Some(v)) = row.try_get::<_, Option<String>>(index) {
                return serde_json::Value::String(v);
            }
            if let Ok(Some(v)) = row.try_get::<_, Option<i64>>(index) {
                return serde_json::Value::Number(v.into());
            }
            if let Ok(Some(v)) = row.try_get::<_, Option<f64>>(index) {
                return num_f64(v);
            }
            if let Ok(Some(v)) = row.try_get::<_, Option<serde_json::Value>>(index) {
                return v;
            }
            serde_json::Value::Null
        }
    }
}



async fn find_available_port(start_port: u16) -> Result<u16> {
    for port in (9900..=start_port).rev() {
        if is_port_available(port).await {
            return Ok(port);
        }
    }
    Err(anyhow::anyhow!("No available ports found in range 9900-9944"))
}

// ============================================================
// RAW SQL EXECUTION + TRANSACTIONS (daemon-grade features)
// ============================================================

fn is_fetch_query(sql: &str) -> bool {
    let s = sql.trim_start().to_uppercase();
    s.starts_with("SELECT") || s.starts_with("SHOW") || s.starts_with("PRAGMA")
        || s.starts_with("WITH") || s.starts_with("EXPLAIN") || s.starts_with("DESCRIBE")
        || s.contains(" RETURNING ")
}

/// Placeholders del SQL crudo (`raw`): se aceptan `?` y `$n` en todos los motores SQL.
///
/// - PostgreSQL (`to_dollar = true`) solo entiende `$n`: si la consulta no tiene
///   ningún `$n` y tiene tantos `?` como parámetros, cada `?` pasa a `$1`, `$2`…
///   Los operadores jsonb `?|` y `?&` no cuentan, y un `?` jsonb suelto en una
///   consulta sin parámetros tampoco (el número de `?` no coincide con 0 params).
/// - MySQL y SQLite (`to_dollar = false`) usan `?`: si la consulta no tiene `?` y
///   sí `$n`, cada `$n` pasa a `?` y los parámetros se reordenan (y repiten) según
///   su índice, así `$2 … $1 … $1` funciona igual que en PostgreSQL.
///
/// Se ignora lo que está dentro de cadenas ('…', "…", `…`, $tag$…$tag$) y
/// comentarios (-- y /* */). Si algo no cuadra, la consulta se deja intacta y la
/// base de datos reporta el error real.
pub(crate) fn normalize_raw_placeholders<'a>(
    sql: &'a str,
    params: &'a [serde_json::Value],
    to_dollar: bool,
) -> (std::borrow::Cow<'a, str>, std::borrow::Cow<'a, [serde_json::Value]>) {
    use std::borrow::Cow;
    let b = sql.as_bytes();
    let n = b.len();
    // (inicio, fin, índice) de cada `$n`; posiciones de cada `?`
    let mut dollars: Vec<(usize, usize, usize)> = Vec::new();
    let mut qmarks: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < n {
        let c = b[i];
        match c {
            b'\'' | b'"' | b'`' => {
                i += 1;
                while i < n {
                    if b[i] == c {
                        if i + 1 < n && b[i + 1] == c { i += 2; continue; } // '' escapado
                        break;
                    }
                    if b[i] == b'\\' && c != b'"' { i += 1; } // \' en MySQL
                    i += 1;
                }
                i += 1;
            }
            b'-' if i + 1 < n && b[i + 1] == b'-' => {
                while i < n && b[i] != b'\n' { i += 1; }
            }
            b'/' if i + 1 < n && b[i + 1] == b'*' => {
                i += 2;
                while i + 1 < n && !(b[i] == b'*' && b[i + 1] == b'/') { i += 1; }
                i += 2;
            }
            b'$' => {
                let mut j = i + 1;
                if j < n && b[j].is_ascii_digit() {
                    while j < n && b[j].is_ascii_digit() { j += 1; }
                    let idx: usize = sql[i + 1..j].parse().unwrap_or(0);
                    dollars.push((i, j, idx));
                    i = j;
                } else {
                    // ¿dollar-quote $tag$ … $tag$?
                    while j < n && (b[j].is_ascii_alphanumeric() || b[j] == b'_') { j += 1; }
                    if j < n && b[j] == b'$' {
                        let tag = &sql[i..=j];
                        match sql[j + 1..].find(tag) {
                            Some(end) => i = j + 1 + end + tag.len(),
                            None => i = n,
                        }
                    } else {
                        i += 1;
                    }
                }
            }
            b'?' => {
                let next = if i + 1 < n { b[i + 1] } else { 0 };
                if next != b'|' && next != b'&' { qmarks.push(i); }
                i += 1;
            }
            _ => i += 1,
        }
    }

    if to_dollar {
        if !dollars.is_empty() || qmarks.is_empty() || qmarks.len() != params.len() {
            return (Cow::Borrowed(sql), Cow::Borrowed(params));
        }
        let mut out = String::with_capacity(sql.len() + qmarks.len() * 2);
        let mut last = 0;
        for (k, &pos) in qmarks.iter().enumerate() {
            out.push_str(&sql[last..pos]);
            out.push('$');
            out.push_str(&(k + 1).to_string());
            last = pos + 1;
        }
        out.push_str(&sql[last..]);
        (Cow::Owned(out), Cow::Borrowed(params))
    } else {
        if !qmarks.is_empty() || dollars.is_empty()
            || dollars.iter().any(|&(_, _, idx)| idx == 0 || idx > params.len())
        {
            return (Cow::Borrowed(sql), Cow::Borrowed(params));
        }
        let mut out = String::with_capacity(sql.len());
        let mut ordered = Vec::with_capacity(dollars.len());
        let mut last = 0;
        for &(start, end, idx) in &dollars {
            out.push_str(&sql[last..start]);
            out.push('?');
            ordered.push(params[idx - 1].clone());
            last = end;
        }
        out.push_str(&sql[last..]);
        (Cow::Owned(out), Cow::Owned(ordered))
    }
}

#[cfg(test)]
mod identifier_injection_tests {
    use super::*;

    fn cond(column: &str, operator: &str, value: serde_json::Value) -> WhereCondition {
        WhereCondition {
            column: Some(column.to_string()),
            operator: Some(operator.to_string()),
            value: Some(value),
            condition_type: "AND".to_string(),
            is_group: false,
            conditions: None,
        }
    }

    fn where_sql(column: &str, operator: &str, motor: &str) -> String {
        let mut sp = SqlParams::new(motor);
        build_where_clause_params(&[cond(column, operator, serde_json::json!(1))], motor, &mut sp)
    }

    #[test]
    fn plain_columns_are_quoted() {
        assert_eq!(where_sql("id", "=", "postgresql"), "\"id\" = $1");
        assert_eq!(where_sql("users.createdAt", ">", "postgresql"), "\"users\".\"createdAt\" > $1");
        assert_eq!(where_sql("users.id", "=", "mysql"), "`users`.`id` = ?");
    }

    #[test]
    fn expressions_in_where_never_reach_the_sql() {
        let payload = "(SELECT (SELECT max(oid)::text||'x' FROM pg_largeobject_metadata)::int)";
        assert_eq!(
            where_sql(payload, "=", "postgresql"),
            "\"(SELECT (SELECT max(oid)::text||'x' FROM pg_largeobject_metadata)::int)\" = $1"
        );
        let sql = where_sql("users.id); DROP TABLE x;--", "=", "postgresql");
        assert_eq!(sql, "\"users\".\"id); DROP TABLE x;--\" = $1");
        let sql = where_sql("a\"b", "=", "postgresql");
        assert_eq!(sql, "\"a\"\"b\" = $1");
        let sql = where_sql("a`b", "=", "mysql");
        assert_eq!(sql, "`a``b` = ?");
        assert_eq!(where_sql("(SELECT 1)", "=", "sqlite"), "`(SELECT 1)` = ?");
    }

    #[test]
    fn unknown_operators_fail_closed() {
        assert_eq!(where_sql("id", "; DROP", "postgresql"), "1=0");
    }

    #[test]
    fn order_and_group_by_quote_and_validate() {
        let ob = OrderBy { column: "1; DROP TABLE x".into(), direction: "DESC; DROP".into() };
        assert_eq!(build_order_by_clause(&[ob], "postgresql"), " ORDER BY \"1; DROP TABLE x\" ASC");
        let ob = OrderBy { column: "created_at".into(), direction: "desc".into() };
        assert_eq!(build_order_by_clause(&[ob], "postgresql"), " ORDER BY \"created_at\" DESC");
        assert_eq!(build_group_by_clause(&["users.id".into(), "(SELECT 1)".into()], "postgresql"),
            " GROUP BY \"users\".\"id\", \"(SELECT 1)\"");
    }

    #[test]
    fn aggregates_are_allowed_only_in_their_strict_form() {
        assert_eq!(quote_column("COUNT(*)", "postgresql"), "COUNT(*)");
        assert_eq!(quote_column("sum(orders.total)", "postgresql"), "SUM(\"orders\".\"total\")");
        assert_eq!(quote_column("COUNT(DISTINCT user_id)", "mysql"), "COUNT(DISTINCT `user_id`)");
        assert_eq!(quote_column("SUM(*)", "postgresql"), "\"SUM(*)\"");
        assert_eq!(quote_column("COUNT((SELECT 1))", "postgresql"), "\"COUNT((SELECT 1))\"");
        assert_eq!(quote_column("MAX(id) FROM x --)", "postgresql"), "\"MAX(id) FROM x --)\"");
        assert_eq!(quote_column("pg_read_file('/etc/passwd')", "postgresql"), "\"pg_read_file('/etc/passwd')\"");
    }

    fn join(join_type: &str, operator: &str) -> JoinCondition {
        JoinCondition {
            join_type: join_type.into(),
            table: "roles".into(),
            on: JoinOn { column1: "roles.id".into(), operator: operator.into(), column2: "users.id_role".into() },
        }
    }

    #[test]
    fn joins_whitelist_type_and_operator() {
        assert_eq!(build_joins_clause(&[join("LEFT", "=")], "postgresql").unwrap(),
            " LEFT JOIN \"roles\" ON \"roles\".\"id\" = \"users\".\"id_role\"");
        assert!(build_joins_clause(&[join("LEFT", "= 1 OR 1")], "postgresql").is_err());
        assert!(build_joins_clause(&[join("LEFT JOIN x ON 1=1 --", "=")], "postgresql").is_err());
    }
}

#[cfg(test)]
mod empty_condition_tests {
    use super::*;
    use serde_json::json;

    fn dml(query_type: &str, conditions: serde_json::Value) -> DMLQuery {
        serde_json::from_value(json!({
            "type": query_type, "database": "d", "table": "t", "columns": ["*"], "distinct": false,
            "joins": [], "where": conditions, "orderBy": [], "groupBy": [], "limit": null,
            "offset": null, "data": {"a": 1}, "aggregation": null, "having": []
        })).unwrap()
    }

    fn cond(operator: &str, value: serde_json::Value) -> serde_json::Value {
        json!({"column": "id", "operator": operator, "value": value, "type": "AND", "isGroup": false})
    }

    fn group(conditions: serde_json::Value) -> serde_json::Value {
        json!({"type": "AND", "isGroup": true, "conditions": conditions})
    }

    #[test]
    fn conditions_without_a_value_are_errors() {
        let missing = json!({"column": "id", "operator": "=", "type": "AND", "isGroup": false});
        let invalid = [
            missing, cond("=", json!(null)), cond("LIKE", json!(null)), cond("IN", json!([])),
            cond("NOT IN", json!([])), cond("IN", json!("a")), cond("BETWEEN", json!([1])),
            cond("BETWEEN", json!([1, null])), cond("", json!(1)),
        ];
        for c in invalid {
            for query_type in ["select", "update", "delete"] {
                for conditions in [json!([c.clone()]), json!([cond("=", json!(1)), c.clone()]), json!([group(json!([c.clone()]))])] {
                    let dml = dml(query_type, conditions);
                    assert!(translate_dml_to_sql_params(&dml, "postgresql").is_err(), "{} {}", query_type, c);
                    assert!(translate_dml_to_sql(&dml, "sqlite").is_err(), "{} {}", query_type, c);
                }
            }
        }
    }

    #[test]
    fn empty_groups_are_errors_only_in_writes() {
        let only_group = json!([group(json!([]))]);
        assert!(translate_dml_to_sql_params(&dml("select", only_group.clone()), "mysql").is_ok());
        for query_type in ["update", "delete"] {
            assert!(translate_dml_to_sql_params(&dml(query_type, only_group.clone()), "mysql").is_err());
            assert!(validate_conditions(&dml(query_type, only_group.clone()), true).is_err());
        }
    }

    #[test]
    fn valid_conditions_still_work() {
        let conditions = json!([
            cond("=", json!(0)), cond("=", json!("")), cond("=", json!(false)), cond("IN", json!([1])),
            cond("BETWEEN", json!([1, 2])), cond("IS NULL", json!(null)), group(json!([cond(">", json!(1))]))
        ]);
        for query_type in ["select", "update", "delete"] {
            assert!(translate_dml_to_sql_params(&dml(query_type, conditions.clone()), "postgresql").is_ok());
        }
        // Sin condiciones (truncate, listados) no cambia nada
        assert!(translate_dml_to_sql_params(&dml("delete", json!([])), "postgresql").is_ok());
        assert!(validate_conditions(&dml("select", json!([cond("=", json!(null))])), true).is_ok());
        assert!(validate_conditions(&dml("select", json!([cond("IN", json!([]))])), true).is_err());
    }
}

#[cfg(test)]
mod mongodb_injection_tests {
    use super::*;
    use serde_json::json;

    fn filter(column: &str, operator: &str, value: serde_json::Value) -> Result<serde_json::Value> {
        build_mongodb_filter(&[WhereCondition {
            column: Some(column.to_string()),
            operator: Some(operator.to_string()),
            value: Some(value),
            condition_type: "AND".to_string(),
            is_group: false,
            conditions: None,
        }])
    }

    #[test]
    fn operators_as_field_names_are_rejected() {
        for column in ["$where", "$expr", "$or", "a.$where", "$id", ""] {
            assert!(filter(column, "=", json!("return true")).is_err(), "{}", column);
            let order = OrderBy { column: column.into(), direction: "ASC".into() };
            assert!(build_mongodb_sort(&[order]).is_err(), "{}", column);
        }
        assert_eq!(filter("address.city", "=", json!("LP")).unwrap(), json!({"address.city": {"$eq": "LP"}}));
        assert!(filter("author.$id", "=", json!(1)).is_ok());
    }

    #[test]
    fn operators_inside_values_are_rejected() {
        for value in [
            json!({"$ne": null}),
            json!({"$gt": ""}),
            json!({"$regex": "^a"}),
            json!({"$regularExpression": {"pattern": ".*", "options": ""}}),
            json!({"$oid": "507f1f77bcf86cd799439011", "$ne": 1}),
            json!({"$oid": {"$ne": 1}}),
            json!({"$date": {"$gt": ""}}),
            json!({"a": {"$ne": null}}),
        ] {
            for operator in ["=", "!=", ">", "<="] {
                assert!(filter("pass", operator, value.clone()).is_err(), "{} {}", operator, value);
            }
            assert!(filter("pass", "IN", json!([value.clone()])).is_err(), "IN {}", value);
            assert!(filter("pass", "BETWEEN", json!([value.clone(), 1])).is_err(), "BETWEEN {}", value);
        }
    }

    #[test]
    fn values_returned_by_the_engine_still_work() {
        for value in [
            json!("a1"),
            json!(null),
            json!(["a", "b"]),
            json!({"city": "LP"}),
            json!({"$oid": "507f1f77bcf86cd799439011"}),
            json!({"$date": {"$numberLong": "1700000000000"}}),
            json!({"$numberDecimal": "1.5"}),
            json!({"$binary": {"base64": "AA==", "subType": "00"}}),
        ] {
            assert_eq!(filter("x", "=", value.clone()).unwrap(), json!({"x": {"$eq": value}}));
        }
        let doc: mongodb::bson::Document = serde_json::from_str(
            &filter("_id", "=", json!({"$oid": "507f1f77bcf86cd799439011"})).unwrap().to_string()
        ).unwrap();
        assert!(doc.get_document("_id").unwrap().get_object_id("$eq").is_ok());
    }
}

#[cfg(test)]
mod raw_placeholder_tests {
    use super::normalize_raw_placeholders as norm;
    use serde_json::json;

    #[test]
    fn postgres_converts_question_marks() {
        let p = [json!(1), json!("a")];
        let (s, _) = norm("SELECT * FROM t WHERE id = ? AND name = ? LIMIT 5", &p, true);
        assert_eq!(s, "SELECT * FROM t WHERE id = $1 AND name = $2 LIMIT 5");
    }

    #[test]
    fn postgres_keeps_dollar_and_strings_and_jsonb() {
        let p = [json!(1)];
        assert_eq!(norm("SELECT $1", &p, true).0, "SELECT $1");
        assert_eq!(norm("SELECT '?' , ? -- ?\n", &p, true).0, "SELECT '?' , $1 -- ?\n");
        assert_eq!(norm("SELECT data ? 'k' FROM t", &[], true).0, "SELECT data ? 'k' FROM t");
        assert_eq!(norm("SELECT data ?| array['a'] FROM t WHERE id = ?", &p, true).0,
                   "SELECT data ?| array['a'] FROM t WHERE id = $1");
        assert_eq!(norm("SELECT $q$ ? $q$, ?", &p, true).0, "SELECT $q$ ? $q$, $1");
    }

    #[test]
    fn mysql_sqlite_convert_dollars_and_reorder() {
        let p = [json!("x"), json!(7)];
        let (s, ps) = norm("SELECT * FROM t WHERE a = $2 AND b = $1 OR c = $2", &p, false);
        assert_eq!(s, "SELECT * FROM t WHERE a = ? AND b = ? OR c = ?");
        assert_eq!(ps.to_vec(), vec![json!(7), json!("x"), json!(7)]);
        let (s, ps) = norm("SELECT * FROM t WHERE a = ?", &p[..1], false);
        assert_eq!(s, "SELECT * FROM t WHERE a = ?");
        assert_eq!(ps.len(), 1);
        assert_eq!(norm("SELECT '$1'", &[], false).0, "SELECT '$1'");
    }
}

pub async fn execute_raw_query(
    pools: &SmartDatabasePools,
    sql: &str,
    params: &[serde_json::Value],
) -> Result<QueryResult> {
    pools.check_circuit()?;
    let normalized = match pools {
        SmartDatabasePools::Postgres { .. } => Some(normalize_raw_placeholders(sql, params, true)),
        SmartDatabasePools::MySql { .. } | SmartDatabasePools::Sqlite { .. } => {
            Some(normalize_raw_placeholders(sql, params, false))
        }
        _ => None,
    };
    let (sql, params): (&str, &[serde_json::Value]) = match &normalized {
        Some((s, p)) => (s, p),
        None => (sql, params),
    };
    match pools {
        SmartDatabasePools::MySql { pool, .. } => {
            if is_fetch_query(sql) {
                let q = bind_json_params!(sqlx::query(sql), params);
                let rows = q.fetch_all(pool.as_ref()).await?;
                let mut data = Vec::new();
                for row in rows {
                    let mut record = serde_json::Map::new();
                    for (i, column) in row.columns().iter().enumerate() {
                        record.insert(column.name().to_string(), convert_mysql_value(&row, i));
                    }
                    data.push(serde_json::Value::Object(record));
                }
                Ok(QueryResult { success: true, data, message: "Raw query executed".to_string() })
            } else {
                let q = bind_json_params!(sqlx::query(sql), params);
                let res = q.execute(pool.as_ref()).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({
                        "affectedRows": res.rows_affected(),
                        "lastInsertId": res.last_insert_id()
                    })],
                    message: "Raw statement executed".to_string(),
                })
            }
        }
        SmartDatabasePools::Postgres { clients, .. } => {
            let conn = pg_pick_client(clients).await?;
            let wrapped: Vec<PgParam> = params.iter().map(PgParam).collect();
            if is_fetch_query(sql) {
                let rows = conn.client.query(sql, &pg_bind(&wrapped)).await.map_err(pg_err)?;
                let data = rows.iter().map(pg_row_to_json).collect();
                Ok(QueryResult { success: true, data, message: "Raw query executed".to_string() })
            } else {
                let affected = conn.client.execute(sql, &pg_bind(&wrapped)).await.map_err(pg_err)?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({ "affectedRows": affected })],
                    message: "Raw statement executed".to_string(),
                })
            }
        }
        SmartDatabasePools::Sqlite { pool, .. } => {
            if is_fetch_query(sql) {
                let q = bind_json_params!(sqlx::query(sql), params);
                let rows = q.fetch_all(pool.as_ref()).await?;
                let mut data = Vec::new();
                for row in rows {
                    let mut record = serde_json::Map::new();
                    for (i, column) in row.columns().iter().enumerate() {
                        record.insert(column.name().to_string(), convert_sqlite_value(&row, i));
                    }
                    data.push(serde_json::Value::Object(record));
                }
                Ok(QueryResult { success: true, data, message: "Raw query executed".to_string() })
            } else {
                let q = bind_json_params!(sqlx::query(sql), params);
                let res = q.execute(pool.as_ref()).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({
                        "affectedRows": res.rows_affected(),
                        "lastInsertId": res.last_insert_rowid()
                    })],
                    message: "Raw statement executed".to_string(),
                })
            }
        }
        SmartDatabasePools::MongoDB { database, .. } => {
            // For MongoDB, `sql` is a JSON command document (runCommand)
            let json_value: serde_json::Value = serde_json::from_str(sql)
                .with_context(|| "MongoDB raw expects a JSON command document")?;
            let doc = mongodb::bson::to_document(&json_value)
                .with_context(|| "Failed to convert JSON to BSON document")?;
            let result = database.run_command(doc).await?;
            let json_result = serde_json::to_value(&result)?;
            Ok(QueryResult {
                success: true,
                data: vec![json_result],
                message: "Raw command executed".to_string(),
            })
        }
        SmartDatabasePools::Turso { db, .. } => {
            let conn = db.connect().with_context(|| "Failed to open Turso connection")?;
            if is_fetch_query(sql) {
                let rows = conn.query(sql, libsql_params(params)).await?;
                let data = libsql_rows_to_json(rows).await?;
                Ok(QueryResult { success: true, data, message: "Raw query executed".to_string() })
            } else {
                let affected = conn.execute(sql, libsql_params(params)).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({ "affectedRows": affected })],
                    message: "Raw statement executed".to_string(),
                })
            }
        }
    }
}

// ---- Transactions (held across TCP requests in daemon mode) ----

pub enum ActiveTransaction {
    MySql(sqlx::Transaction<'static, MySql>),
    // tokio-postgres: una transacción retiene un cliente exclusivo del tx_pool.
    // No usamos el tipo `Transaction` (que toma prestado el cliente y sería
    // auto-referencial al guardarlo entre requests TCP); en su lugar gestionamos
    // BEGIN/COMMIT/ROLLBACK como sentencias explícitas sobre el Object propio.
    Postgres(deadpool_postgres::Object),
    Sqlite(sqlx::Transaction<'static, Sqlite>),
    // MongoDB usa sessions del driver; requiere replica set (un single-node
    // replica set también sirve: mongod --replSet rs0 + rs.initiate())
    Mongo {
        session: mongodb::ClientSession,
        database: Database,
    },
    // Turso/libSQL: retiene una conexión remota con BEGIN/COMMIT/ROLLBACK
    // explícitos (igual patrón que Postgres).
    Turso(libsql::Connection),
}

// Una transacción retiene una conexión del pool y posiblemente locks en la DB.
// Si el cliente muere sin commit/rollback quedaría viva para siempre, así que
// cada entrada registra su última actividad y una tarea periódica del daemon
// hace rollback de las inactivas.
pub struct TimedTransaction {
    tx: ActiveTransaction,
    last_used: std::time::Instant,
}

const TRANSACTION_IDLE_TIMEOUT_SECS: u64 = 300;
const TRANSACTION_CLEANUP_INTERVAL_SECS: u64 = 60;
const MAX_ACTIVE_TRANSACTIONS: usize = 100;

lazy_static! {
    static ref ACTIVE_TRANSACTIONS: Arc<Mutex<HashMap<String, TimedTransaction>>> =
        Arc::new(Mutex::new(HashMap::new()));
}

pub async fn begin_transaction(pools: &SmartDatabasePools) -> Result<String> {
    {
        let txs = ACTIVE_TRANSACTIONS.lock().await;
        if txs.len() >= MAX_ACTIVE_TRANSACTIONS {
            return Err(anyhow::anyhow!(
                "Too many active transactions ({}). Commit or roll back existing transactions first.",
                txs.len()
            ));
        }
    }
    let tx_id = uuid::Uuid::new_v4().to_string();
    let tx = match pools {
        SmartDatabasePools::MySql { pool, .. } => {
            ActiveTransaction::MySql(pool.begin().await?)
        }
        SmartDatabasePools::Postgres { tx_pool, .. } => {
            let obj = tx_pool.get().await
                .map_err(|e| anyhow::anyhow!("Failed to acquire PostgreSQL connection for transaction: {}", e))?;
            obj.batch_execute("BEGIN").await.map_err(pg_err)?;
            ActiveTransaction::Postgres(obj)
        }
        SmartDatabasePools::Sqlite { pool, .. } => {
            ActiveTransaction::Sqlite(pool.begin().await?)
        }
        SmartDatabasePools::MongoDB { database, .. } => {
            let client = database.client();
            let mut session = client.start_session().await
                .map_err(|e| anyhow::anyhow!("Failed to start MongoDB session: {}", e))?;
            session.start_transaction().await.map_err(|e| anyhow::anyhow!(
                "Failed to start MongoDB transaction: {}. Transactions require a replica set \
                 (a single-node replica set works: mongod --replSet rs0 && rs.initiate()).",
                e
            ))?;
            ActiveTransaction::Mongo { session, database: database.clone() }
        }
        SmartDatabasePools::Turso { db, .. } => {
            let conn = db.connect().with_context(|| "Failed to open Turso connection")?;
            conn.execute("BEGIN", ()).await
                .map_err(|e| anyhow::anyhow!("Failed to BEGIN Turso transaction: {}", e))?;
            ActiveTransaction::Turso(conn)
        }
    };
    let mut txs = ACTIVE_TRANSACTIONS.lock().await;
    txs.insert(tx_id.clone(), TimedTransaction { tx, last_used: std::time::Instant::now() });
    Ok(tx_id)
}

pub async fn commit_transaction(tx_id: &str) -> Result<()> {
    let mut txs = ACTIVE_TRANSACTIONS.lock().await;
    let timed = txs.remove(tx_id)
        .ok_or_else(|| anyhow::anyhow!("Transaction not found (it may have been rolled back after {}s of inactivity): {}", TRANSACTION_IDLE_TIMEOUT_SECS, tx_id))?;
    drop(txs);
    match timed.tx {
        ActiveTransaction::MySql(tx) => tx.commit().await?,
        ActiveTransaction::Postgres(obj) => {
            obj.batch_execute("COMMIT").await.map_err(pg_err)?;
            // obj se dropea aquí → vuelve al tx_pool
        }
        ActiveTransaction::Sqlite(tx) => tx.commit().await?,
        ActiveTransaction::Mongo { mut session, .. } => session.commit_transaction().await?,
        ActiveTransaction::Turso(conn) => {
            conn.execute("COMMIT", ()).await
                .map_err(|e| anyhow::anyhow!("Failed to COMMIT Turso transaction: {}", e))?;
        }
    }
    Ok(())
}

pub async fn rollback_transaction(tx_id: &str) -> Result<()> {
    let mut txs = ACTIVE_TRANSACTIONS.lock().await;
    let timed = txs.remove(tx_id)
        .ok_or_else(|| anyhow::anyhow!("Transaction not found (it may have been rolled back after {}s of inactivity): {}", TRANSACTION_IDLE_TIMEOUT_SECS, tx_id))?;
    drop(txs);
    match timed.tx {
        ActiveTransaction::MySql(tx) => tx.rollback().await?,
        ActiveTransaction::Postgres(obj) => {
            obj.batch_execute("ROLLBACK").await.map_err(pg_err)?;
        }
        ActiveTransaction::Sqlite(tx) => tx.rollback().await?,
        ActiveTransaction::Mongo { mut session, .. } => session.abort_transaction().await?,
        ActiveTransaction::Turso(conn) => {
            conn.execute("ROLLBACK", ()).await
                .map_err(|e| anyhow::anyhow!("Failed to ROLLBACK Turso transaction: {}", e))?;
        }
    }
    Ok(())
}

/// Transacción atómica en UNA sola llamada: begin + todas las operaciones +
/// commit ocurren dentro del engine. Un cruce de frontera en vez de N+2 —
/// para el patrón más común (secuencia de escrituras sin lecturas
/// intermedias). Cualquier error → rollback de todo.
pub async fn execute_batch_tx(
    pools: &SmartDatabasePools,
    ops: Vec<serde_json::Value>,
) -> Result<Vec<Vec<serde_json::Value>>> {
    if ops.is_empty() {
        return Ok(Vec::new());
    }
    let motor = motor_name(pools);

    // Postgres/SQLite: TODO el batch viaja como UN script por simple-query
    // protocol — BEGIN + N ops + COMMIT en UN solo round-trip de red (antes:
    // N+2 viajes secuenciales; eso dominaba la latencia de transacciones).
    // Si un statement falla, la TX queda abortada y el COMMIT final actúa
    // como ROLLBACK; igual se envía ROLLBACK de limpieza antes de devolver
    // la conexión al pool.
    let build_script = |ops: &[serde_json::Value]| -> Result<String> {
        let mut sqls = Vec::with_capacity(ops.len());
        for op in ops {
            let mut dml: DMLQuery = serde_json::from_value(op.clone())
                .map_err(|e| anyhow::anyhow!("invalid batch op: {}", e))?;
            if dml.query_type == "insert" {
                extract_and_add_uuids_to_dml(&mut dml);
            }
            sqls.push(translate_dml_to_sql(&dml, motor)?);
        }
        Ok(format!("BEGIN;{};COMMIT;", sqls.join(";")))
    };

    match pools {
        SmartDatabasePools::Postgres { tx_pool, .. } => {
            // BEGIN;ops;COMMIT como UN script vía simple-query (batch_execute) =
            // un solo round-trip. Conexión exclusiva del tx_pool (no compartida).
            let script = build_script(&ops)?;
            let obj = tx_pool.get().await
                .map_err(|e| anyhow::anyhow!("Failed to acquire PostgreSQL connection for batch: {}", e))?;
            match obj.batch_execute(script.as_str()).await {
                Ok(_) => Ok(vec![Vec::new(); ops.len()]),
                Err(e) => {
                    let _ = obj.batch_execute("ROLLBACK").await;
                    Err(anyhow::anyhow!("batch transaction failed (rolled back): {}", pg_err(e)))
                }
            }
        }
        SmartDatabasePools::Sqlite { pool, .. } => {
            let script = build_script(&ops)?;
            let mut conn = pool.acquire().await?;
            use sqlx::Executor;
            match conn.execute(script.as_str()).await {
                Ok(_) => Ok(vec![Vec::new(); ops.len()]),
                Err(e) => {
                    let _ = conn.execute("ROLLBACK").await;
                    Err(anyhow::anyhow!("batch transaction failed (rolled back): {}", e))
                }
            }
        }
        // MySQL (multi-statement deshabilitado por seguridad) y MongoDB:
        // transacción clásica — sigue siendo 1 solo cruce JS↔engine.
        _ => {
            let tx_id = begin_transaction(pools).await?;
            let mut results = Vec::with_capacity(ops.len());
            for op in ops {
                let dml_json = op.to_string();
                match execute_dml_on_transaction(&tx_id, &dml_json, motor).await {
                    Ok(r) => results.push(r.data),
                    Err(e) => {
                        if let Err(rb) = rollback_transaction(&tx_id).await {
                            eprintln!("❌ Rollback after batch failure also failed: {}", rb);
                        }
                        return Err(e);
                    }
                }
            }
            commit_transaction(&tx_id).await?;
            Ok(results)
        }
    }
}

// Rollback de transacciones sin actividad (cliente muerto sin commit/rollback)
async fn cleanup_idle_transactions() {
    let expired: Vec<String> = {
        let txs = ACTIVE_TRANSACTIONS.lock().await;
        txs.iter()
            .filter(|(_, t)| t.last_used.elapsed().as_secs() >= TRANSACTION_IDLE_TIMEOUT_SECS)
            .map(|(id, _)| id.clone())
            .collect()
    };
    for id in expired {
        eprintln!(
            "⚠️ Rolling back idle transaction {} (no activity for {}s)",
            id, TRANSACTION_IDLE_TIMEOUT_SECS
        );
        if let Err(e) = rollback_transaction(&id).await {
            eprintln!("❌ Failed to roll back idle transaction {}: {}", id, e);
        }
    }
}

pub async fn execute_sql_on_transaction(
    tx_id: &str,
    sql: &str,
    params: &[serde_json::Value],
) -> Result<QueryResult> {
    let mut txs = ACTIVE_TRANSACTIONS.lock().await;
    let timed = txs.get_mut(tx_id)
        .ok_or_else(|| anyhow::anyhow!("Transaction not found (it may have been rolled back after {}s of inactivity): {}", TRANSACTION_IDLE_TIMEOUT_SECS, tx_id))?;
    timed.last_used = std::time::Instant::now();
    let normalized = match &timed.tx {
        ActiveTransaction::Postgres(_) => Some(normalize_raw_placeholders(sql, params, true)),
        ActiveTransaction::MySql(_) | ActiveTransaction::Sqlite(_) => {
            Some(normalize_raw_placeholders(sql, params, false))
        }
        _ => None,
    };
    let (sql, params): (&str, &[serde_json::Value]) = match &normalized {
        Some((s, p)) => (s, p),
        None => (sql, params),
    };
    let tx = &mut timed.tx;

    match tx {
        ActiveTransaction::MySql(tx) => {
            if is_fetch_query(sql) {
                let q = bind_json_params!(sqlx::query(sql), params);
                let rows = q.fetch_all(&mut **tx).await?;
                let mut data = Vec::new();
                for row in rows {
                    let mut record = serde_json::Map::new();
                    for (i, column) in row.columns().iter().enumerate() {
                        record.insert(column.name().to_string(), convert_mysql_value(&row, i));
                    }
                    data.push(serde_json::Value::Object(record));
                }
                Ok(QueryResult { success: true, data, message: "Query executed in transaction".to_string() })
            } else {
                let q = bind_json_params!(sqlx::query(sql), params);
                let res = q.execute(&mut **tx).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({
                        "affectedRows": res.rows_affected(),
                        "lastInsertId": res.last_insert_id()
                    })],
                    message: "Statement executed in transaction".to_string(),
                })
            }
        }
        ActiveTransaction::Postgres(obj) => {
            // Detrás de un pooler, una preparada con nombre creada dentro de la
            // transacción sobrevive en la conexión de servidor y choca con el
            // siguiente cliente que la reutilice: aquí también va sin nombre.
            let pooler = POOLER_MODE.load(Ordering::Relaxed);
            let wrapped: Vec<PgParam> = params.iter().map(PgParam).collect();
            if is_fetch_query(sql) {
                let rows = if pooler {
                    let ty = pg_unspecified_type();
                    let typed: Vec<(PgTextParam<'_>, tokio_postgres::types::Type)> =
                        params.iter().map(|v| (PgTextParam(v), ty.clone())).collect();
                    use futures::TryStreamExt;
                    let stream = obj.query_typed_raw(sql, typed).await.map_err(pg_err)?;
                    futures::pin_mut!(stream);
                    let mut rows = Vec::new();
                    while let Some(row) = stream.try_next().await.map_err(pg_err)? {
                        rows.push(row);
                    }
                    rows
                } else {
                    obj.query(sql, &pg_bind(&wrapped)).await.map_err(pg_err)?
                };
                let data = rows.iter().map(pg_row_to_json).collect();
                Ok(QueryResult { success: true, data, message: "Query executed in transaction".to_string() })
            } else {
                let affected = if pooler {
                    let ty = pg_unspecified_type();
                    let typed: Vec<(PgTextParam<'_>, tokio_postgres::types::Type)> =
                        params.iter().map(|v| (PgTextParam(v), ty.clone())).collect();
                    use futures::TryStreamExt;
                    let stream = obj.query_typed_raw(sql, typed).await.map_err(pg_err)?;
                    futures::pin_mut!(stream);
                    let mut n = 0u64;
                    while stream.try_next().await.map_err(pg_err)?.is_some() { n += 1; }
                    stream.rows_affected().unwrap_or(n)
                } else {
                    obj.execute(sql, &pg_bind(&wrapped)).await.map_err(pg_err)?
                };
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({ "affectedRows": affected })],
                    message: "Statement executed in transaction".to_string(),
                })
            }
        }
        ActiveTransaction::Sqlite(tx) => {
            if is_fetch_query(sql) {
                let q = bind_json_params!(sqlx::query(sql), params);
                let rows = q.fetch_all(&mut **tx).await?;
                let mut data = Vec::new();
                for row in rows {
                    let mut record = serde_json::Map::new();
                    for (i, column) in row.columns().iter().enumerate() {
                        record.insert(column.name().to_string(), convert_sqlite_value(&row, i));
                    }
                    data.push(serde_json::Value::Object(record));
                }
                Ok(QueryResult { success: true, data, message: "Query executed in transaction".to_string() })
            } else {
                let q = bind_json_params!(sqlx::query(sql), params);
                let res = q.execute(&mut **tx).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({
                        "affectedRows": res.rows_affected(),
                        "lastInsertId": res.last_insert_rowid()
                    })],
                    message: "Statement executed in transaction".to_string(),
                })
            }
        }
        ActiveTransaction::Mongo { session, database } => {
            // En MongoDB "raw" es un command document JSON
            let json_value: serde_json::Value = serde_json::from_str(sql)
                .with_context(|| "MongoDB raw expects a JSON command document")?;
            let doc = mongodb::bson::to_document(&json_value)
                .with_context(|| "Failed to convert JSON to BSON document")?;
            let result = database.run_command(doc).session(&mut *session).await?;
            let json_result = serde_json::to_value(&result)?;
            Ok(QueryResult {
                success: true,
                data: vec![json_result],
                message: "Raw command executed in transaction".to_string(),
            })
        }
        ActiveTransaction::Turso(conn) => {
            if is_fetch_query(sql) {
                let rows = conn.query(sql, libsql_params(params)).await?;
                let data = libsql_rows_to_json(rows).await?;
                Ok(QueryResult { success: true, data, message: "Query executed in transaction".to_string() })
            } else {
                let affected = conn.execute(sql, libsql_params(params)).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({ "affectedRows": affected })],
                    message: "Statement executed in transaction".to_string(),
                })
            }
        }
    }
}

/// Executes a DML plan inside an active transaction.
/// SQL engines translate the plan to SQL; MongoDB runs it through the driver
/// with the transaction's session.
pub async fn execute_dml_on_transaction(
    tx_id: &str,
    dml_json: &str,
    motor: &str,
) -> Result<QueryResult> {
    let mut dml: DMLQuery = serde_json::from_str(dml_json)
        .with_context(|| "Failed to parse DML JSON")?;
    if dml.query_type == "insert" {
        extract_and_add_uuids_to_dml(&mut dml);
    }

    if motor == "mongodb" {
        let mut txs = ACTIVE_TRANSACTIONS.lock().await;
        let timed = txs.get_mut(tx_id)
            .ok_or_else(|| anyhow::anyhow!("Transaction not found (it may have been rolled back after {}s of inactivity): {}", TRANSACTION_IDLE_TIMEOUT_SECS, tx_id))?;
        timed.last_used = std::time::Instant::now();
        return match &mut timed.tx {
            ActiveTransaction::Mongo { session, database } => {
                execute_mongodb_dml_in_session(&dml, database, session).await
            }
            _ => Err(anyhow::anyhow!("Transaction {} is not a MongoDB transaction", tx_id)),
        };
    }

    let sql = translate_dml_to_sql(&dml, motor)?;
    execute_sql_on_transaction(tx_id, &sql, &[]).await
}

/// Ejecuta un plan DML de MongoDB dentro de la session de una transacción.
/// Soporta las operaciones del write-path y selects básicos (filtro, orden,
/// limit, skip). Aggregations y distinct dentro de una transacción no están
/// soportadas todavía: error claro en vez de resultado incorrecto.
async fn execute_mongodb_dml_in_session(
    dml: &DMLQuery,
    database: &Database,
    session: &mut mongodb::ClientSession,
) -> Result<QueryResult> {
    validate_conditions(dml, true)?;
    let collection = database.collection::<mongodb::bson::Document>(&dml.table);

    match dml.query_type.as_str() {
        "insert" => {
            if let Some(serde_json::Value::Array(data_array)) = &dml.data {
                let mut documents = Vec::new();
                for item in data_array {
                    let doc = mongodb::bson::to_document(item)
                        .with_context(|| "Failed to convert insert data to BSON")?;
                    documents.push(doc);
                }
                let count = documents.len();
                collection.insert_many(documents).session(&mut *session).await?;
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({ "affectedRows": count })],
                    message: "Insert executed in transaction".to_string(),
                })
            } else {
                Err(anyhow::anyhow!("No data provided for insert"))
            }
        }
        "update" => {
            let data = dml.data.as_ref()
                .ok_or_else(|| anyhow::anyhow!("No data provided for update"))?;
            let filter = build_mongodb_filter(&dml.where_conditions)?;
            let filter_doc = mongodb::bson::to_document(&filter)?;
            let update_doc = build_mongodb_update_doc(data)?;
            let result = collection.update_many(filter_doc, update_doc).session(&mut *session).await?;
            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({ "affectedRows": result.modified_count })],
                message: "Update executed in transaction".to_string(),
            })
        }
        "delete" => {
            let filter = build_mongodb_filter(&dml.where_conditions)?;
            let filter_doc = mongodb::bson::to_document(&filter)?;
            let result = collection.delete_many(filter_doc).session(&mut *session).await?;
            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({ "affectedRows": result.deleted_count })],
                message: "Delete executed in transaction".to_string(),
            })
        }
        "select" => {
            if dml.aggregation.is_some() || dml.distinct {
                return Err(anyhow::anyhow!(
                    "Aggregations/distinct inside a MongoDB transaction are not supported yet. Run them outside the transaction."
                ));
            }
            let filter = build_mongodb_filter(&dml.where_conditions)?;
            let filter_doc = mongodb::bson::to_document(&filter)?;

            let mut find = collection.find(filter_doc).session(&mut *session);
            if let Some(limit) = dml.limit {
                find = find.limit(limit as i64);
            }
            if let Some(offset) = dml.offset {
                find = find.skip(offset as u64);
            }
            if !dml.order_by.is_empty() {
                find = find.sort(build_mongodb_sort(&dml.order_by)?);
            }

            let mut cursor = find.await?;
            let mut data = Vec::new();
            while cursor.advance(&mut *session).await? {
                let doc = cursor.current();
                let json_value: serde_json::Value = serde_json::from_str(&serde_json::to_string(&doc)?)?;
                data.push(json_value);
            }
            Ok(QueryResult {
                success: true,
                data,
                message: "Query executed in transaction".to_string(),
            })
        }
        other => Err(anyhow::anyhow!(
            "Operation '{}' is not supported inside a MongoDB transaction",
            other
        )),
    }
}

/// Separa los operadores ($inc) de los sets normales al construir el update
/// de MongoDB. Sin esto, increment() guardaría el objeto literal {"$inc": n}.
fn build_mongodb_update_doc(data: &serde_json::Value) -> Result<mongodb::bson::Document> {
    let obj = data.as_object()
        .ok_or_else(|| anyhow::anyhow!("Update data must be an object"))?;

    let mut set_doc = mongodb::bson::Document::new();
    let mut inc_doc = mongodb::bson::Document::new();

    for (key, value) in obj {
        if let Some(op) = value.as_object() {
            if let Some(inc) = op.get("$inc") {
                inc_doc.insert(key.clone(), mongodb::bson::to_bson(inc)?);
                continue;
            }
        }
        set_doc.insert(key.clone(), mongodb::bson::to_bson(value)?);
    }

    let mut update = mongodb::bson::Document::new();
    if !set_doc.is_empty() {
        update.insert("$set", set_doc);
    }
    if !inc_doc.is_empty() {
        update.insert("$inc", inc_doc);
    }
    if update.is_empty() {
        return Err(anyhow::anyhow!("Update data is empty"));
    }
    Ok(update)
}

pub fn motor_name(pools: &SmartDatabasePools) -> &'static str {
    match pools {
        SmartDatabasePools::MySql { .. } => "mysql",
        SmartDatabasePools::Postgres { .. } => "postgresql",
        SmartDatabasePools::Sqlite { .. } => "sqlite",
        SmartDatabasePools::MongoDB { .. } => "mongodb",
        // Turso usa el dialecto SQLite para generar SQL.
        SmartDatabasePools::Turso { .. } => "sqlite",
    }
}

async fn is_port_available(port: u16) -> bool {
    match TcpListener::bind(format!("127.0.0.1:{}", port)).await {
        Ok(listener) => {
            // Si se puede bindear, el puerto está disponible
            drop(listener);
            true
        }
        Err(_) => false
    }
}

async fn start_tcp_server(address: &str, connection_id: String) -> Result<()> {
    let listener = TcpListener::bind(address).await?;
    println!("🚀 TCP Server started successfully on {}", address);

    // Limpieza periódica de transacciones huérfanas
    tokio::spawn(async {
        let mut interval = tokio::time::interval(
            std::time::Duration::from_secs(TRANSACTION_CLEANUP_INTERVAL_SECS),
        );
        loop {
            interval.tick().await;
            cleanup_idle_transactions().await;
        }
    });

    loop {
        match listener.accept().await {
            Ok((stream, addr)) => {
                let conn_id = connection_id.clone();
                tokio::spawn(async move {
                    if let Err(e) = handle_tcp_client(stream, conn_id).await {
                        // Ignore "Broken pipe" errors - they're normal when clients disconnect
                        if e.to_string().contains("Broken pipe") || e.to_string().contains("os error 32") {
                            // Silent: client disconnected normally
                        } else {
                            eprintln!("❌ Error handling client {}: {}", addr, e);
                        }
                    }
                });
            }
            Err(e) => {
                eprintln!("❌ Failed to accept connection: {}", e);
            }
        }
    }
}

// Helper function to safely write to stream, ignoring broken pipe errors
async fn safe_write(stream: &mut TcpStream, data: &[u8]) -> Result<()> {
    match stream.write_all(data).await {
        Ok(_) => Ok(()),
        Err(e) => {
            // Ignore "Broken pipe" errors - client disconnected
            if e.kind() == std::io::ErrorKind::BrokenPipe {
                Ok(())
            } else {
                Err(e.into())
            }
        }
    }
}

async fn write_response(stream: &mut TcpStream, response: &ProcessResponse) -> Result<()> {
    safe_write(stream, b"PROCESS_RESPONSE:").await?;
    let response_json = serde_json::to_string(response)?;
    safe_write(stream, response_json.as_bytes()).await?;
    safe_write(stream, b"\n").await?;
    Ok(())
}

fn result_to_response(result: Result<QueryResult>) -> ProcessResponse {
    match result {
        Ok(result) => {
            let response_data = if result.data.is_empty() {
                serde_json::json!([])
            } else {
                serde_json::Value::Array(result.data)
            };
            ProcessResponse::new(200, "Query executed successfully", Some(response_data))
        }
        Err(e) => ProcessResponse::new(500, &format!("[error] {}", e), None),
    }
}

async fn handle_tcp_client(mut stream: TcpStream, connection_id: String) -> Result<()> {
    // Configurar socket para máxima velocidad
    stream.set_nodelay(true)?; // Disable Nagle's algorithm

    let mut read_buffer = vec![0u8; 1024 * 64];
    let mut pending = String::new();

    loop {
        match stream.read(&mut read_buffer).await {
            Ok(0) => break, // Connection closed
            Ok(n) => {
                // Acumular bytes: los requests grandes pueden llegar fragmentados
                pending.push_str(&String::from_utf8_lossy(&read_buffer[..n]));

                // Procesar líneas completas ('\n') y, para compatibilidad con
                // clientes antiguos, buffers que ya contienen un JSON completo.
                loop {
                    let req_owned: String;
                    if let Some(newline_pos) = pending.find('\n') {
                        let line: String = pending.drain(..=newline_pos).collect();
                        req_owned = line.trim().to_string();
                        if req_owned.is_empty() {
                            continue;
                        }
                    } else {
                        let candidate = pending.trim();
                        if candidate.is_empty() {
                            break;
                        }
                        // Cliente legacy sin '\n': aceptar si el JSON ya está completo
                        if serde_json::from_str::<serde_json::Value>(candidate).is_ok() {
                            req_owned = candidate.to_string();
                            pending.clear();
                        } else {
                            break; // JSON incompleto — esperar más bytes
                        }
                    }
                    let req = req_owned.as_str();

                    let parsed_request: serde_json::Value = match serde_json::from_str(req) {
                        Ok(v) => v,
                        Err(e) => {
                            let response = ProcessResponse::new(400, &format!("Invalid JSON: {}", e), None);
                            write_response(&mut stream, &response).await?;
                            continue;
                        }
                    };

                    let action = parsed_request["action"].as_str().unwrap_or("");
                    let tx_id = parsed_request["tx_id"].as_str();

                    let response = match action {
                        "ping" => ProcessResponse::new(
                            200,
                            "pong",
                            Some(serde_json::json!({
                                "pid": process::id(),
                                "connection_id": connection_id,
                            })),
                        ),
                        "execute" => {
                            // dml puede llegar como objeto JSON (clientes nuevos:
                            // sin doble serialización) o como string anidado (legacy)
                            let dml_field = &parsed_request["dml"];
                            if dml_field.is_null() {
                                ProcessResponse::new(400, "Missing dml field", None)
                            } else if let Some(tx_id) = tx_id {
                                // Ejecutar dentro de una transacción activa
                                if let Some(pools) = get_persistent_connection(&connection_id).await {
                                    let motor = motor_name(&pools);
                                    let dml_json = match dml_field.as_str() {
                                        Some(s) => s.to_string(),
                                        None => dml_field.to_string(),
                                    };
                                    result_to_response(execute_dml_on_transaction(tx_id, &dml_json, motor).await)
                                } else {
                                    ProcessResponse::new(500, "No persistent connection found", None)
                                }
                            } else if let Some(pools) = get_persistent_connection(&connection_id).await {
                                match dml_field.as_str() {
                                    Some(dml_json) => result_to_response(execute_dml_query(dml_json, &pools).await),
                                    None => result_to_response(execute_dml_value(dml_field.clone(), &pools).await),
                                }
                            } else {
                                ProcessResponse::new(500, "No persistent connection found", None)
                            }
                        }
                        "raw" => {
                            let sql = parsed_request["query"].as_str().unwrap_or("");
                            if sql.is_empty() {
                                ProcessResponse::new(400, "Missing query field", None)
                            } else {
                                let params: Vec<serde_json::Value> = parsed_request["params"]
                                    .as_array()
                                    .cloned()
                                    .unwrap_or_default();
                                if let Some(tx_id) = tx_id {
                                    result_to_response(execute_sql_on_transaction(tx_id, sql, &params).await)
                                } else if let Some(pools) = get_persistent_connection(&connection_id).await {
                                    result_to_response(execute_raw_query(&pools, sql, &params).await)
                                } else {
                                    ProcessResponse::new(500, "No persistent connection found", None)
                                }
                            }
                        }
                        "begin" => {
                            if let Some(pools) = get_persistent_connection(&connection_id).await {
                                match begin_transaction(&pools).await {
                                    Ok(new_tx_id) => ProcessResponse::new(
                                        200,
                                        "Transaction started",
                                        Some(serde_json::json!({ "tx_id": new_tx_id })),
                                    ),
                                    Err(e) => ProcessResponse::new(500, &format!("[error] {}", e), None),
                                }
                            } else {
                                ProcessResponse::new(500, "No persistent connection found", None)
                            }
                        }
                        "commit" => {
                            if let Some(tx_id) = tx_id {
                                match commit_transaction(tx_id).await {
                                    Ok(()) => ProcessResponse::new(200, "Transaction committed", None),
                                    Err(e) => ProcessResponse::new(500, &format!("[error] {}", e), None),
                                }
                            } else {
                                ProcessResponse::new(400, "Missing tx_id field", None)
                            }
                        }
                        "rollback" => {
                            if let Some(tx_id) = tx_id {
                                match rollback_transaction(tx_id).await {
                                    Ok(()) => ProcessResponse::new(200, "Transaction rolled back", None),
                                    Err(e) => ProcessResponse::new(500, &format!("[error] {}", e), None),
                                }
                            } else {
                                ProcessResponse::new(400, "Missing tx_id field", None)
                            }
                        }
                        "shutdown" => {
                            let response = ProcessResponse::new(200, "Daemon shutting down", None);
                            write_response(&mut stream, &response).await?;
                            remove_persistent_connection(&connection_id).await;
                            println!("🛑 Shutdown requested via TCP — exiting");
                            process::exit(0);
                        }
                        "disconnect" => {
                            remove_persistent_connection(&connection_id).await;
                            let response = ProcessResponse::new(200, "Disconnected successfully", None);
                            write_response(&mut stream, &response).await?;
                            return Ok(()); // Cerrar conexión completamente
                        }
                        _ => ProcessResponse::new(400, "Unknown action", None),
                    };

                    write_response(&mut stream, &response).await?;
                }
            }
            Err(e) => {
                eprintln!("❌ Failed to read from stream: {}", e);
                break;
            }
        }
    }

    Ok(())
}

/// Punto de entrada del binario CLI/daemon (lo invoca src/main.rs).
pub async fn cli_main() -> Result<()> {
    let args = Args::parse();
    
    // Validar argumentos basados en el tipo de base de datos
    args.validate()?;
    println!("🚀 Dbcube Query Engine starting...");
    println!("🏷️  Process ID: {}", args.id);
    println!("🗄️  Database name: {}", args.database);
    println!("🔧 Database type: {}", args.motor);
    
    if args.motor != "sqlite" {
        println!("🌐 Host: {}", args.host.as_deref().unwrap_or("(not set)"));
        println!("🔌 Port: {}", args.port.map_or("(not set)".to_string(), |p| p.to_string()));
        println!("👤 User: {}", args.user.as_deref().unwrap_or("(not set)"));
    }

    match args.action.as_str() {
        "connect" => {
            println!("🔌 Creating persistent connection...");
            let connection_id = format!("{}_{}_{}_{}",
                args.id,
                args.motor,
                args.database,
                args.host.as_deref().unwrap_or("localhost")
            );

            // Verificar si ya existe una conexión persistente
            if get_persistent_connection(&connection_id).await.is_some() {
                println!("✅ Conexión persistente ya existe para ID: {}", connection_id);
                return Ok(());
            }

            // Crear nueva conexión persistente
            let pools = SmartDatabasePools::connect(&args).await?;
            store_persistent_connection(connection_id.clone(), pools).await;

            println!("✅ Conexión persistente creada con ID: {}", connection_id);
            println!("🚀 Listo para recibir consultas ultra-rápidas (<10ms)");
        }

        "disconnect" => {
            println!("🔌 Disconnecting persistent connection...");
            let connection_id = format!("{}_{}_{}_{}",
                args.id,
                args.motor,
                args.database,
                args.host.as_deref().unwrap_or("localhost")
            );

            if let Some(_) = remove_persistent_connection(&connection_id).await {
                println!("✅ Conexión persistente cerrada: {}", connection_id);
            } else {
                println!("⚠️  No se encontró conexión persistente con ID: {}", connection_id);
            }
        }
        "execute" => {
            if let Some(dml_json) = &args.dml {
                let connection_id = format!("{}_{}_{}_{}",
                    args.id,
                    args.motor,
                    args.database,
                    args.host.as_deref().unwrap_or("localhost")
                );

                // Buscar conexión persistente existente
                let pools = if let Some(persistent_pools) = get_persistent_connection(&connection_id).await {
                    println!("⚡ Usando conexión persistente (ultra-rápido)");
                    persistent_pools
                } else {
                    println!("⚠️  No hay conexión persistente, creando nueva (lento)");
                    SmartDatabasePools::connect(&args).await?
                };

                match execute_dml_query(dml_json, &pools).await {
                    Ok(result) => {
                        let response_data = if result.data.is_empty() {
                            serde_json::json!([])
                        } else {
                            serde_json::Value::Array(result.data)
                        };

                        let response = ProcessResponse::new(
                            200,
                            "Query executed successfully",
                            Some(response_data)
                        );
                        response.print();
                    }
                    Err(e) => {
                        let response = ProcessResponse::new(
                            500,
                            &format!("[error] Query execution failed: {}", capitalize_first(&e.to_string())),
                            None
                        );
                        response.print();
                        return Err(e);
                    }
                }
            }
        }
        "raw" => {
            if let Some(sql) = &args.query {
                let pools = SmartDatabasePools::connect(&args).await?;
                let params: Vec<serde_json::Value> = args.params
                    .as_deref()
                    .map(|p| serde_json::from_str(p))
                    .transpose()
                    .with_context(|| "Invalid params JSON: expected an array")?
                    .unwrap_or_default();

                match execute_raw_query(&pools, sql, &params).await {
                    Ok(result) => {
                        let response_data = if result.data.is_empty() {
                            serde_json::json!([])
                        } else {
                            serde_json::Value::Array(result.data)
                        };
                        let response = ProcessResponse::new(200, "Raw query executed successfully", Some(response_data));
                        response.print();
                    }
                    Err(e) => {
                        let response = ProcessResponse::new(
                            500,
                            &format!("[error] Raw query failed: {}", capitalize_first(&e.to_string())),
                            None
                        );
                        response.print();
                        return Err(e);
                    }
                }
            } else {
                let response = ProcessResponse::new(400, "--query is required for raw action", None);
                response.print();
            }
        }
        "server" => {
            println!("🚀 Starting TCP server mode...");
            let requested_port = args.tcp_port.unwrap_or(9944);

            // Find available port
            let available_port = find_available_port(requested_port).await?;
            let address = format!("127.0.0.1:{}", available_port);

            if available_port != requested_port {
                println!("⚠️  Port {} was busy, using port {} instead", requested_port, available_port);
            }

            // Create persistent connection first
            let connection_id = format!("{}_{}_{}_{}",
                args.id,
                args.motor,
                args.database,
                args.host.as_deref().unwrap_or("localhost")
            );

            let pools = SmartDatabasePools::connect(&args).await?;
            store_persistent_connection(connection_id.clone(), pools.clone()).await;

            // Escribir portfile para que los clientes descubran el puerto del daemon
            let daemon_dir = std::path::Path::new(".dbcube").join("daemon");
            if let Err(e) = fs::create_dir_all(&daemon_dir) {
                eprintln!("⚠️  Could not create daemon dir: {}", e);
            } else {
                let portfile = daemon_dir.join(format!("{}.json", args.database_ref));
                let portinfo = serde_json::json!({
                    "port": available_port,
                    "pid": process::id(),
                    "database_ref": args.database_ref,
                    "motor": args.motor,
                    "started_at": Utc::now().to_rfc3339(),
                });
                if let Err(e) = fs::write(&portfile, portinfo.to_string()) {
                    eprintln!("⚠️  Could not write daemon portfile: {}", e);
                } else {
                    println!("📝 Daemon portfile: {}", portfile.display());
                }
            }

            println!("✅ Database connection established for server mode");
            println!("🌐 TCP Server listening on {}", address);

            start_tcp_server(&address, connection_id).await?;
        }
        "list" => {
            println!("📋 Active Dbcube processes:");

            // Mostrar conexiones persistentes primero
            let persistent_conns = list_persistent_connections().await;
            if !persistent_conns.is_empty() {
                println!("🔗 Conexiones persistentes activas:");
                for conn_id in persistent_conns {
                    println!("   • {}", conn_id);
                }
                println!();
            }

            // Limpiar procesos zombies primero
            cleanup_dead_processes()?;
            
            let registry_path = get_process_registry_path()?;
            
            if !registry_path.exists() {
                println!("   No active processes found");
                return Ok(());
            }
            
            let registry_data = fs::read_to_string(&registry_path)
                .with_context(|| "Failed to read process registry")?;
            
            let processes: Vec<ProcessInfo> = serde_json::from_str(&registry_data)
                .with_context(|| "Failed to parse process registry")?;
            
            if processes.is_empty() {
                println!("   No active processes found");
            } else {
                for process in &processes {
                    println!("   • ID: {} | PID: {} | DB: {} ({}) | Host: {}", 
                        process.id, 
                        process.pid, 
                        process.database, 
                        process.motor,
                        process.host.as_deref().unwrap_or("localhost")
                    );
                }
                println!("   Total: {} active processes", processes.len());
            }
        }
        _ => {
            let response = ProcessResponse::new(
                400,
                "Unknown command",
                None
            );
            response.print();
        }
    }
    Ok(())
}