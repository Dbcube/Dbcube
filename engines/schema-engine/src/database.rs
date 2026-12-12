use anyhow::Result;
use std::path::Path;
use serde_json;
use chrono::Utc;
use std::io::Write;

use sqlx::{Pool, MySql, Postgres, Sqlite};
use mongodb::{Client, Database};
use rusqlite::Connection;

use crate::Args;

#[derive(Clone)]
pub enum DatabasePool {
    MySql(Pool<MySql>),
    Postgres(Pool<Postgres>),
    Sqlite(Pool<Sqlite>),
    MongoDB(Database),
}

/// URI de MongoDB con credenciales opcionales (instancias locales sin auth)
/// y directConnection=true (replica sets de un nodo detrás de port-mapping).
fn build_mongodb_uri(args: &Args) -> Result<String> {
    // Connection string explícita (Atlas mongodb+srv://, TLS nativo).
    if let Some(url) = args.url.as_deref().filter(|u| !u.is_empty()) {
        return Ok(url.to_string());
    }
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
    let host = args.host.as_deref()
        .ok_or_else(|| anyhow::anyhow!("Missing --host for MongoDB connection"))?;
    let port = args.port
        .ok_or_else(|| anyhow::anyhow!("Missing --port for MongoDB connection"))?;
    let credentials = match (args.user.as_deref(), args.password.as_deref()) {
        (Some(u), Some(p)) if !u.is_empty() => format!("{}:{}@", pct(u), pct(p)),
        (Some(u), None) if !u.is_empty() => format!("{}@", pct(u)),
        _ => String::new(),
    };
    Ok(format!("mongodb://{}{}:{}/?directConnection=true", credentials, host, port))
}

/// Pool de Postgres del CLI: proceso de vida corta, así que 2 conexiones
/// bastan, y cada una lleva nombre en pg_stat_activity ("dbcube-schema", o
/// el `application_name` que traiga la URL) para que no salgan "sin identificar".
async fn connect_pg(database_url: &str) -> Result<Pool<sqlx::Postgres>> {
    let url = if database_url.contains("application_name=") {
        database_url.to_string()
    } else {
        let sep = if database_url.contains('?') { '&' } else { '?' };
        format!("{}{}application_name=dbcube-schema", database_url, sep)
    };
    Ok(sqlx::postgres::PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await?)
}

impl DatabasePool {
    pub async fn connect_without_database(args: &Args) -> Result<Self> {
        // Connection string (cloud): la BD ya existe en el proveedor, así que
        // conectamos directo a la URL (sqlx aplica TLS por runtime-tokio-rustls).
        let url = args.url.as_deref().filter(|u| !u.is_empty());
        match args.motor.as_str() {
            "mysql" => {
                let database_url = match url {
                    Some(u) => u.to_string(),
                    None => format!(
                        "mysql://{}:{}@{}:{}",
                        args.user.as_ref().unwrap(),
                        args.password.as_ref().unwrap(),
                        args.host.as_ref().unwrap(),
                        args.port.unwrap()
                    ),
                };
                let pool = sqlx::MySqlPool::connect(&database_url).await?;
                Ok(DatabasePool::MySql(pool))
            }
            "postgresql" => {
                let database_url = match url {
                    Some(u) => u.to_string(),
                    None => format!(
                        "postgresql://{}:{}@{}:{}/postgres",
                        args.user.as_ref().unwrap(),
                        args.password.as_ref().unwrap(),
                        args.host.as_ref().unwrap(),
                        args.port.unwrap()
                    ),
                };
                let pool = connect_pg(&database_url).await?;
                Ok(DatabasePool::Postgres(pool))
            }
            "sqlite" => {
                let database_path = create_sqlite_database_robust(args)?;
                let database_url = format!("sqlite:{}", database_path);
                let pool = sqlx::SqlitePool::connect(&database_url).await?;
                Ok(DatabasePool::Sqlite(pool))
            }
            "mongodb" => {
                let database_url = build_mongodb_uri(args)?;
                let client = Client::with_uri_str(&database_url).await?;
                let db = client.database(&args.database);
                Ok(DatabasePool::MongoDB(db))
            }
            _ => Err(anyhow::anyhow!("Unsupported database type")),
        }
    }

    pub async fn connect_to_config_database(args: &Args) -> Result<Pool<Sqlite>> {
        let database_path_config = create_sqlite_database_config(args)?;
        let database_url_config = format!("sqlite:{}", database_path_config);
        let pool = sqlx::SqlitePool::connect(&database_url_config).await
            .map_err(|e| anyhow::anyhow!("SQLx connection failed for config database: {}", e))?;
        Ok(pool)
    }

    pub async fn connect_to_main_database(args: &Args) -> Result<DatabasePool> {
        let url = args.url.as_deref().filter(|u| !u.is_empty());
        match args.motor.as_str() {
            "mysql" => {
                let database_url = match url {
                    Some(u) => u.to_string(),
                    None => format!(
                        "mysql://{}:{}@{}:{}/{}",
                        args.user.as_ref().unwrap(),
                        args.password.as_ref().unwrap(),
                        args.host.as_ref().unwrap(),
                        args.port.unwrap(),
                        args.database
                    ),
                };
                let pool = sqlx::MySqlPool::connect(&database_url).await?;
                Ok(DatabasePool::MySql(pool))
            }
            "postgresql" => {
                let database_url = match url {
                    Some(u) => u.to_string(),
                    None => format!(
                        "postgresql://{}:{}@{}:{}/{}",
                        args.user.as_ref().unwrap(),
                        args.password.as_ref().unwrap(),
                        args.host.as_ref().unwrap(),
                        args.port.unwrap(),
                        args.database
                    ),
                };
                let pool = connect_pg(&database_url).await?;
                Ok(DatabasePool::Postgres(pool))
            }
            "sqlite" => {
                let database_path = create_sqlite_database_robust(args)?;
                let database_url = format!("sqlite:{}", database_path);
                let pool = sqlx::SqlitePool::connect(&database_url).await?;
                Ok(DatabasePool::Sqlite(pool))
            }
            "mongodb" => {
                let database_url = build_mongodb_uri(args)?;
                let client = Client::with_uri_str(&database_url).await?;
                let db = client.database(&args.database);
                Ok(DatabasePool::MongoDB(db))
            }
            _ => Err(anyhow::anyhow!("Unsupported database type")),
        }
    }
}

#[derive(serde::Serialize, serde::Deserialize, Debug)]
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
        eprintln!("⚡ {}", self.message);
        println!("PROCESS_RESPONSE:{}", serde_json::to_string(self).unwrap());
        std::io::stdout().flush().unwrap();
        std::io::stderr().flush().unwrap();
    }
}

pub struct DatabaseManager;

impl DatabaseManager {
    pub fn new() -> Self {
        DatabaseManager
    }
    
    pub async fn create_config_tables(&self, args: &Args) -> Result<()> {
        let database_path_config = create_sqlite_database_config(args)?;
        
        let database_url_config = format!("sqlite:{}", database_path_config);
        let config_pool = sqlx::SqlitePool::connect(&database_url_config).await
            .map_err(|e| anyhow::anyhow!("SQLx connection failed after file creation: {}", e))?;
        
        // Crear tabla dbcube_metadata_config
        let create_metadata_table = r#"
            CREATE TABLE IF NOT EXISTS dbcube_metadata_config (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT NOT NULL,
                type TEXT NOT NULL,
                database_ref TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(name, database_ref)
            )
        "#;
        
        // Crear tabla dbcube_computes_config
        let create_computes_table = r#"
            CREATE TABLE IF NOT EXISTS dbcube_computes_config (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                table_ref TEXT NOT NULL,
                database_ref TEXT NOT NULL,
                column TEXT NOT NULL,
                type TEXT NOT NULL,
                instruction TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(table_ref, database_ref)
            )
        "#;
        
        // Crear tabla dbcube_schemas_config
        let create_schemas_table = r#"
            CREATE TABLE IF NOT EXISTS dbcube_schemas_config (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                table_ref TEXT NOT NULL,
                database_ref TEXT NOT NULL,
                struct TEXT NOT NULL,
                UNIQUE(table_ref, database_ref)
            )
        "#;
        
        // Ejecutar las queries de creación
        println!("Creating dbcube_metadata_config table...");
        sqlx::query(create_metadata_table).execute(&config_pool).await
            .map_err(|e| anyhow::anyhow!("Failed to create dbcube_metadata_config table: {}", e))?;
        
        println!("Creating dbcube_computes_config table...");
        sqlx::query(create_computes_table).execute(&config_pool).await
            .map_err(|e| anyhow::anyhow!("Failed to create dbcube_computes_config table: {}", e))?;
        
        println!("Creating dbcube_schemas_config table...");
            sqlx::query(create_schemas_table).execute(&config_pool).await
                .map_err(|e| anyhow::anyhow!("Failed to create dbcube_schemas_config table: {}", e))?;

        // Self-healing: config.db antiguos crearon dbcube_computes_config sin database_ref.
        // ALTER falla silenciosamente si la columna ya existe (comportamiento deseado).
        let _ = sqlx::query("ALTER TABLE dbcube_computes_config ADD COLUMN database_ref TEXT NOT NULL DEFAULT ''")
            .execute(&config_pool).await;

        Ok(())
    }

    pub async fn create_database_if_not_exists(&self, args: &Args) -> Result<()> {
        self.create_config_tables(args).await?;

        // Con una connection string (URL) la base es GESTIONADA por el proveedor
        // (Supabase/Neon/PlanetScale/Atlas/Turso) y YA EXISTE — no se puede ni se
        // debe ejecutar CREATE DATABASE. Solo confirmamos. (Antes: con URL,
        // args.database iba vacío → CREATE DATABASE "" → "zero-length identifier".)
        if args.url.as_deref().map(|u| !u.is_empty()).unwrap_or(false) {
            let response = ProcessResponse::new(
                200,
                "Using managed database from connection URL (skipping CREATE DATABASE)",
                Some(serde_json::json!({
                    "motor": args.motor,
                    "action": "create_database",
                    "managed": true
                }))
            );
            response.print();
            return Ok(());
        }

        match args.motor.as_str() {
            "mysql" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::MySql(pool) = pool {
                    let query = format!("CREATE DATABASE IF NOT EXISTS `{}`", args.database);
                    sqlx::query(&query).execute(&pool).await?;
                    
                    let response = ProcessResponse::new(
                        200,
                        &format!("MySQL database '{}' created successfully or already exists", args.database),
                        Some(serde_json::json!({
                            "database": args.database,
                            "motor": args.motor,
                            "action": "create_database"
                        }))
                    );
                    response.print();
                }
            }
            "postgresql" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::Postgres(pool) = pool {
                    let check_query = "SELECT 1 FROM pg_database WHERE datname = $1";
                    let exists = sqlx::query(check_query)
                        .bind(&args.database)
                        .fetch_optional(&pool)
                        .await?;
                    
                    if exists.is_none() {
                        let query = format!("CREATE DATABASE \"{}\"", args.database);
                        sqlx::query(&query).execute(&pool).await?;
                        
                        let response = ProcessResponse::new(
                            200,
                            &format!("PostgreSQL database '{}' created successfully", args.database),
                            Some(serde_json::json!({
                                "database": args.database,
                                "motor": args.motor,
                                "action": "create_database"
                            }))
                        );
                        response.print();
                    } else {
                        let response = ProcessResponse::new(
                            200,
                            &format!("PostgreSQL database '{}' already exists", args.database),
                            Some(serde_json::json!({
                                "database": args.database,
                                "motor": args.motor,
                                "action": "create_database",
                                "already_exists": true
                            }))
                        );
                        response.print();
                    }
                }
            }
            "sqlite" => {
                let database_path = create_sqlite_database_robust(args)?;
                
                let database_url = format!("sqlite:{}", database_path);
                let _pool = sqlx::SqlitePool::connect(&database_url).await
                    .map_err(|e| anyhow::anyhow!("SQLx connection failed after file creation: {}", e))?;
                
                let response = ProcessResponse::new(
                    200,
                    &format!("SQLite database '{}' created successfully or already exists", database_path),
                    Some(serde_json::json!({
                        "database": args.database,
                        "full_path": database_path,
                        "motor": args.motor,
                        "action": "create_database"
                    }))
                );
                response.print();
            }
            "mongodb" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::MongoDB(db) = pool {
                    let collection_name = "_temp_collection";
                    let collection = db.collection::<mongodb::bson::Document>(collection_name);
                    
                    let temp_doc = mongodb::bson::doc! { "_temp": true };
                    collection.insert_one(temp_doc).await?;
                    
                    let filter = mongodb::bson::doc! { "_temp": true };
                    collection.delete_one(filter).await?;
                    
                    collection.drop().await?;
                    
                    let response = ProcessResponse::new(
                        200,
                        &format!("MongoDB database '{}' created successfully or already exists", args.database),
                        Some(serde_json::json!({
                            "database": args.database,
                            "motor": args.motor,
                            "action": "create_database"
                        }))
                    );
                    response.print();
                }
            }
            _ => {
                return Err(anyhow::anyhow!("Unsupported database type: {}", args.motor));
            }
        }
        
        Ok(())
    }

    pub async fn execute_config_queries(&self, args: &Args, queries: &[String]) -> Result<Vec<String>> {
        let config_pool = DatabasePool::connect_to_config_database(args).await?;
        let mut results = Vec::new();
        
        for (i, query) in queries.iter().enumerate() {
            println!("  Executing config query {}: {}", i + 1, query);
            
            match sqlx::query(query).execute(&config_pool).await {
                Ok(result) => {
                    let result_message = format!("Success: {} rows affected", result.rows_affected());
                    results.push(result_message.clone());
                    println!("    ✅ {}", result_message);
                }
                Err(e) => {
                    let error_message = format!("Error: {}", e);
                    results.push(error_message.clone());
                    println!("    ❌ {}", error_message);
                    return Err(anyhow::anyhow!("Config query {} failed: {}", i + 1, e));
                }
            }
        }
        
        Ok(results)
    }

    /// Ejecuta queries en una base de datos SQLite específica (por ruta absoluta)
    pub async fn execute_config_queries_path(&self, db_path: &str, queries: &[String]) -> Result<Vec<String>> {
        // El config.db debe crearse siempre que se ejecute algo y no exista todavía
        // (antes solo se creaba al ejecutar .cube de tablas). Aseguramos el
        // directorio contenedor (.dbcube) y dejamos que SQLite cree el archivo.
        if let Some(parent) = Path::new(db_path).parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| anyhow::anyhow!("No se pudo crear el directorio del config database '{}': {}", parent.display(), e))?;
            }
        }
        let options = <sqlx::sqlite::SqliteConnectOptions as std::str::FromStr>::from_str(&format!("sqlite:{}", db_path))
            .map_err(|e| anyhow::anyhow!("Ruta de config database inválida '{}': {}", db_path, e))?
            .create_if_missing(true);
        let pool = sqlx::SqlitePool::connect_with(options).await
            .map_err(|e| anyhow::anyhow!("SQLx connection failed for config database (ruta personalizada): {}", e))?;
        let mut results = Vec::new();
        for (i, query) in queries.iter().enumerate() {
            println!("  Ejecutando config query {}: {}", i + 1, query);
            match sqlx::query(query).execute(&pool).await {
                Ok(result) => {
                    let result_message = format!("Success: {} rows affected", result.rows_affected());
                    results.push(result_message.clone());
                    println!("    ✅ {}", result_message);
                }
                Err(e) => {
                    let error_message = format!("Error: {}", e);
                    results.push(error_message.clone());
                    println!("    ❌ {}", error_message);
                    return Err(anyhow::anyhow!("Config query {} failed: {}", i + 1, e));
                }
            }
        }
        Ok(results)
    }

    pub async fn execute_regular_queries(&self, args: &Args, queries: &[String]) -> Result<Vec<String>> {
        let main_pool = DatabasePool::connect_to_main_database(args).await?;
        let mut results = Vec::new();
        
        // Verificar si hay operaciones DROP y RENAME en las queries
        let has_drop_and_rename = queries.iter().any(|q| q.trim().to_uppercase().starts_with("DROP")) &&
                                queries.iter().any(|q| q.trim().to_uppercase().contains("RENAME"));
        
        // Usar transacciones para operaciones DROP + RENAME en motores que lo soporten
        if has_drop_and_rename {
            match &main_pool {
                DatabasePool::Sqlite(pool) => {
                    println!("  🔄 Using SQLite transaction for DROP/RENAME operations...");
                    
                    let mut transaction = pool.begin().await
                        .map_err(|e| anyhow::anyhow!("Failed to begin SQLite transaction: {}", e))?;
                    
                    for (i, query) in queries.iter().enumerate() {
                        println!("  Executing regular query {}: {}", i + 1, query);
                        
                        match sqlx::query(query).execute(&mut *transaction).await {
                            Ok(result) => {
                                let result_message = format!("Success: {} rows affected", result.rows_affected());
                                results.push(result_message.clone());
                                println!("    ✅ Query {} executed successfully", i + 1);
                            }
                            Err(e) => {
                                println!("    ❌ Query {} failed: {}", i + 1, e);
                                // Rollback en caso de error
                                if let Err(rollback_err) = transaction.rollback().await {
                                    eprintln!("    ⚠️  Rollback failed: {}", rollback_err);
                                }
                                return Err(anyhow::anyhow!("Regular query {} failed: {}", i + 1, e));
                            }
                        }
                    }
                    
                    // Commit de la transacción
                    transaction.commit().await
                        .map_err(|e| anyhow::anyhow!("Failed to commit SQLite transaction: {}", e))?;
                    
                    println!("  ✅ SQLite transaction committed successfully");
                }
                
                DatabasePool::MySql(pool) => {
                    println!("  🔄 Using MySQL transaction for DROP/RENAME operations...");
                    
                    let mut transaction = pool.begin().await
                        .map_err(|e| anyhow::anyhow!("Failed to begin MySQL transaction: {}", e))?;
                    
                    for (i, query) in queries.iter().enumerate() {
                        println!("  Executing regular query {}: {}", i + 1, query);
                        
                        match sqlx::query(query).execute(&mut *transaction).await {
                            Ok(result) => {
                                let result_message = format!("Success: {} rows affected", result.rows_affected());
                                results.push(result_message.clone());
                                println!("    ✅ Query {} executed successfully", i + 1);
                            }
                            Err(e) => {
                                println!("    ❌ Query {} failed: {}", i + 1, e);
                                // Rollback en caso de error
                                if let Err(rollback_err) = transaction.rollback().await {
                                    eprintln!("    ⚠️  Rollback failed: {}", rollback_err);
                                }
                                return Err(anyhow::anyhow!("Regular query {} failed: {}", i + 1, e));
                            }
                        }
                    }
                    
                    // Commit de la transacción
                    transaction.commit().await
                        .map_err(|e| anyhow::anyhow!("Failed to commit MySQL transaction: {}", e))?;
                    
                    println!("  ✅ MySQL transaction committed successfully");
                }
                
                DatabasePool::Postgres(pool) => {
                    println!("  🔄 Using PostgreSQL transaction for DROP/RENAME operations...");
                    
                    let mut transaction = pool.begin().await
                        .map_err(|e| anyhow::anyhow!("Failed to begin PostgreSQL transaction: {}", e))?;
                    
                    for (i, query) in queries.iter().enumerate() {
                        println!("  Executing regular query {}: {}", i + 1, query);
                        
                        match sqlx::query(query).execute(&mut *transaction).await {
                            Ok(result) => {
                                let result_message = format!("Success: {} rows affected", result.rows_affected());
                                results.push(result_message.clone());
                                println!("    ✅ Query {} executed successfully", i + 1);
                            }
                            Err(e) => {
                                println!("    ❌ Query {} failed: {}", i + 1, e);
                                // Rollback en caso de error
                                if let Err(rollback_err) = transaction.rollback().await {
                                    eprintln!("    ⚠️  Rollback failed: {}", rollback_err);
                                }
                                return Err(anyhow::anyhow!("Regular query {} failed: {}", i + 1, e));
                            }
                        }
                    }
                    
                    // Commit de la transacción
                    transaction.commit().await
                        .map_err(|e| anyhow::anyhow!("Failed to commit PostgreSQL transaction: {}", e))?;
                    
                    println!("  ✅ PostgreSQL transaction committed successfully");
                }
                
                DatabasePool::MongoDB(_) => {
                    println!("  ⚠️  MongoDB doesn't support SQL transactions. Executing queries sequentially...");
                    // Para MongoDB, ejecutar secuencialmente ya que no soporta transacciones SQL
                    for (i, query) in queries.iter().enumerate() {
                        println!("  Executing regular query {}: {}", i + 1, query);
                        
                        match self.execute_query_on_pool(&main_pool, query).await {
                            Ok(result) => {
                                let result_message = format!("Success: {}", result);
                                results.push(result_message.clone());
                                println!("    ✅ Query {} executed successfully", i + 1);
                            }
                            Err(e) => {
                                let error_message = format!("Error: {}", e);
                                results.push(error_message.clone());
                                println!("    ❌ Query {} failed: {}", i + 1, e);
                                return Err(anyhow::anyhow!("Regular query {} failed: {}", i + 1, e));
                            }
                        }
                    }
                }
            }
        } else {
            // Para operaciones que no involucran DROP + RENAME, ejecutar normalmente
            for (i, query) in queries.iter().enumerate() {
                println!("  Executing regular query {}: {}", i + 1, query);
                
                match self.execute_query_on_pool(&main_pool, query).await {
                    Ok(result) => {
                        let result_message = format!("Success: {}", result);
                        results.push(result_message.clone());
                        println!("    ✅ Query {} executed successfully", i + 1);
                    }
                    Err(e) => {
                        let error_message = format!("Error: {}", e);
                        results.push(error_message.clone());
                        println!("    ❌ Query {} failed: {}", i + 1, e);
                        return Err(anyhow::anyhow!("Regular query {} failed: {}", i + 1, e));
                    }
                }
            }
        }
        
        Ok(results)
    }

    async fn execute_query_on_pool(&self, pool: &DatabasePool, query: &str) -> Result<serde_json::Value> {
        match pool {
            DatabasePool::MySql(pool) => {
                let result = sqlx::query(query).execute(pool).await?;
                Ok(serde_json::json!({
                    "rows_affected": result.rows_affected(),
                    "last_insert_id": result.last_insert_id(),
                    "motor": "mysql"
                }))
            }
            DatabasePool::Postgres(pool) => {
                let result = sqlx::query(query).execute(pool).await?;
                Ok(serde_json::json!({
                    "rows_affected": result.rows_affected(),
                    "motor": "postgresql"
                }))
            }
            DatabasePool::Sqlite(pool) => {
                let result = sqlx::query(query).execute(pool).await?;
                Ok(serde_json::json!({
                    "rows_affected": result.rows_affected(),
                    "last_insert_rowid": result.last_insert_rowid(),
                    "motor": "sqlite"
                }))
            }
            DatabasePool::MongoDB(db) => {
                // Comandos estructurados de Dbcube (seeders): JSON con dbcube_op
                let trimmed = query.trim();
                if trimmed.starts_with('{') {
                    if let Ok(op) = serde_json::from_str::<serde_json::Value>(trimmed) {
                        if op.get("dbcube_op").and_then(|v| v.as_str()) == Some("insertMany") {
                            let collection_name = op.get("collection").and_then(|v| v.as_str())
                                .ok_or_else(|| anyhow::anyhow!("dbcube_op insertMany: missing 'collection'"))?;
                            let documents = op.get("documents").and_then(|v| v.as_array())
                                .ok_or_else(|| anyhow::anyhow!("dbcube_op insertMany: missing 'documents'"))?;

                            let mut docs = Vec::with_capacity(documents.len());
                            for d in documents {
                                docs.push(mongodb::bson::to_document(d)
                                    .map_err(|e| anyhow::anyhow!("Invalid seeder document: {}", e))?);
                            }
                            let count = docs.len();
                            let collection = db.collection::<mongodb::bson::Document>(collection_name);
                            collection.insert_many(docs).await?;

                            return Ok(serde_json::json!({
                                "rows_affected": count,
                                "motor": "mongodb",
                                "operation": "insert_many",
                                "collection": collection_name
                            }));
                        }
                    }
                }

                // Para MongoDB, intentar parsear operaciones SQL básicas
                let query_upper = query.trim().to_uppercase();

                if query_upper.starts_with("CREATE TABLE") {
                    // Para CREATE TABLE, crear una colección
                    let table_name = extract_table_name_from_create(query);
                    let collection = db.collection::<mongodb::bson::Document>(&table_name);
                    
                    // Crear un documento vacío para inicializar la colección
                    let doc = mongodb::bson::doc! { "_id": "init" };
                    collection.insert_one(doc).await?;
                    
                    // Eliminar el documento de inicialización
                    collection.delete_one(mongodb::bson::doc! { "_id": "init" }).await?;
                    
                    Ok(serde_json::json!({
                        "rows_affected": 0,
                        "motor": "mongodb",
                        "operation": "create_collection",
                        "collection": table_name
                    }))
                } else if query_upper.starts_with("DROP TABLE") {
                    // Para DROP TABLE, eliminar la colección
                    let table_name = extract_table_name_from_drop(query);
                    db.collection::<mongodb::bson::Document>(&table_name).drop().await?;
                    
                    Ok(serde_json::json!({
                        "rows_affected": 0,
                        "motor": "mongodb",
                        "operation": "drop_collection",
                        "collection": table_name
                    }))
                } else if query_upper.contains("RENAME TO") {
                    // Para RENAME, crear nueva colección y copiar datos
                    let (old_name, new_name) = extract_table_names_from_rename(query);
                    let old_collection = db.collection::<mongodb::bson::Document>(&old_name);
                    let new_collection = db.collection::<mongodb::bson::Document>(&new_name);
                    
                    // Para simplificar, solo crear la nueva colección sin copiar datos
                    // ya que MongoDB no tiene transacciones SQL y esto es más seguro
                    let doc = mongodb::bson::doc! { "_id": "init" };
                    new_collection.insert_one(doc).await?;
                    new_collection.delete_one(mongodb::bson::doc! { "_id": "init" }).await?;
                    
                    // Eliminar la colección antigua
                    old_collection.drop().await?;
                    
                    Ok(serde_json::json!({
                        "rows_affected": 0,
                        "motor": "mongodb",
                        "operation": "rename_collection",
                        "old_collection": old_name,
                        "new_collection": new_name,
                        "note": "Data not copied due to MongoDB limitations"
                    }))
                } else if query_upper.starts_with("INSERT INTO") {
                    // Para INSERT, insertar documento
                    let (table_name, data) = extract_insert_data(query);
                    let collection = db.collection::<mongodb::bson::Document>(&table_name);
                    
                    let doc = mongodb::bson::to_document(&data)?;
                    let result = collection.insert_one(doc).await?;
                    
                    Ok(serde_json::json!({
                        "rows_affected": 1,
                        "motor": "mongodb",
                        "operation": "insert",
                        "collection": table_name,
                        "inserted_id": result.inserted_id
                    }))
                } else {
                    // Para otras operaciones, usar ping como fallback
                    let command = mongodb::bson::doc! { "ping": 1 };
                    let result = db.run_command(command).await?;
                    Ok(serde_json::json!({
                        "result": result,
                        "motor": "mongodb",
                        "note": "Unsupported SQL operation for MongoDB. Consider using MongoDB-specific operations."
                    }))
                }
            }
        }
    }

    pub async fn execute(&self, args: &Args, sql: &str) -> Result<serde_json::Value> {
        match args.motor.as_str() {
            "mysql" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::MySql(pool) = pool {
                    let result = sqlx::query(sql).execute(&pool).await?;
                    Ok(serde_json::json!({
                        "rows_affected": result.rows_affected(),
                        "last_insert_id": result.last_insert_id(),
                        "motor": "mysql"
                    }))
                } else {
                    Err(anyhow::anyhow!("Failed to connect to MySQL"))
                }
            }
            "postgresql" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::Postgres(pool) = pool {
                    let result = sqlx::query(sql).execute(&pool).await?;
                    Ok(serde_json::json!({
                        "rows_affected": result.rows_affected(),
                        "motor": "postgresql"
                    }))
                } else {
                    Err(anyhow::anyhow!("Failed to connect to PostgreSQL"))
                }
            }
            "sqlite" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::Sqlite(pool) = pool {
                    let result = sqlx::query(sql).execute(&pool).await?;
                    Ok(serde_json::json!({
                        "rows_affected": result.rows_affected(),
                        "last_insert_rowid": result.last_insert_rowid(),
                        "motor": "sqlite"
                    }))
                } else {
                    Err(anyhow::anyhow!("Failed to connect to SQLite"))
                }
            }
            "mongodb" => {
                // Para MongoDB, necesitarías parsear el SQL o usar una query específica de MongoDB
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::MongoDB(db) = pool {
                    let command = mongodb::bson::doc! { "ping": 1 };
                    let result = db.run_command(command).await?;
                    Ok(serde_json::json!({
                        "result": result,
                        "motor": "mongodb",
                        "note": "MongoDB commands are different from SQL. Consider using MongoDB-specific operations."
                    }))
                } else {
                    Err(anyhow::anyhow!("Failed to connect to MongoDB"))
                }
            }
            _ => Err(anyhow::anyhow!("Unsupported database type: {}", args.motor)),
        }
    }

    /// Drop database completa - elimina la base de datos entera
    pub async fn drop_database(&self, args: &Args) -> Result<()> {
        match args.motor.as_str() {
            "mysql" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::MySql(pool) = pool {
                    let query = format!("DROP DATABASE IF EXISTS `{}`", args.database);
                    sqlx::query(&query).execute(&pool).await?;

                    let response = ProcessResponse::new(
                        200,
                        &format!("MySQL database '{}' dropped successfully", args.database),
                        Some(serde_json::json!({
                            "database": args.database,
                            "motor": args.motor,
                            "action": "drop_database"
                        }))
                    );
                    response.print();
                }
            }
            "postgresql" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::Postgres(pool) = pool {
                    // PostgreSQL requiere terminar conexiones activas antes de eliminar la DB
                    let terminate_query = format!(
                        "SELECT pg_terminate_backend(pg_stat_activity.pid) FROM pg_stat_activity WHERE pg_stat_activity.datname = '{}' AND pid <> pg_backend_pid();",
                        args.database
                    );
                    let _ = sqlx::query(&terminate_query).execute(&pool).await;

                    let query = format!("DROP DATABASE IF EXISTS \"{}\"", args.database);
                    sqlx::query(&query).execute(&pool).await?;

                    let response = ProcessResponse::new(
                        200,
                        &format!("PostgreSQL database '{}' dropped successfully", args.database),
                        Some(serde_json::json!({
                            "database": args.database,
                            "motor": args.motor,
                            "action": "drop_database"
                        }))
                    );
                    response.print();
                }
            }
            "sqlite" => {
                // Para SQLite, eliminar el archivo físico
                let database_path = if let Some(path) = &args.path {
                    let path_obj = Path::new(path);
                    let full_path = path_obj.join(&args.database);

                    if path_obj.is_absolute() {
                        full_path
                    } else {
                        std::env::current_dir()?.join(full_path)
                    }
                } else {
                    std::env::current_dir()?.join(&args.database)
                };

                if database_path.exists() {
                    std::fs::remove_file(&database_path)
                        .map_err(|e| anyhow::anyhow!("Failed to delete SQLite database file: {}", e))?;

                    let response = ProcessResponse::new(
                        200,
                        &format!("SQLite database file '{}' deleted successfully", database_path.display()),
                        Some(serde_json::json!({
                            "database": args.database,
                            "full_path": database_path.to_string_lossy(),
                            "motor": args.motor,
                            "action": "drop_database"
                        }))
                    );
                    response.print();
                } else {
                    let response = ProcessResponse::new(
                        200,
                        &format!("SQLite database file '{}' does not exist, skipping deletion", database_path.display()),
                        Some(serde_json::json!({
                            "database": args.database,
                            "full_path": database_path.to_string_lossy(),
                            "motor": args.motor,
                            "action": "drop_database",
                            "skipped": true
                        }))
                    );
                    response.print();
                }
            }
            "mongodb" => {
                let pool = DatabasePool::connect_without_database(args).await?;
                if let DatabasePool::MongoDB(db) = pool {
                    db.drop().await?;

                    let response = ProcessResponse::new(
                        200,
                        &format!("MongoDB database '{}' dropped successfully", args.database),
                        Some(serde_json::json!({
                            "database": args.database,
                            "motor": args.motor,
                            "action": "drop_database"
                        }))
                    );
                    response.print();
                }
            }
            _ => {
                return Err(anyhow::anyhow!("Unsupported database type: {}", args.motor));
            }
        }

        Ok(())
    }
}

fn create_sqlite_database_robust(args: &Args) -> Result<String> {
    let database_path = if let Some(path) = &args.path {
        let path_obj = Path::new(path);
        let full_path = path_obj.join(&args.database);
        
        if path_obj.is_absolute() {
            full_path
        } else {
            std::env::current_dir()?.join(full_path)
        }
    } else {
        std::env::current_dir()?.join(&args.database)
    };
    
    let database_path_str = database_path.to_string_lossy().to_string();
    
    if let Some(parent) = database_path.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent)
                .map_err(|e| anyhow::anyhow!("Cannot create directory '{}': {}", parent.display(), e))?;
        }
    }
    
    let conn = Connection::open(&database_path)
        .map_err(|e| anyhow::anyhow!("Cannot open database '{}': {}", database_path_str, e))?;
    
    drop(conn);
    
    if !database_path.exists() {
        return Err(anyhow::anyhow!("Database file was not created successfully"));
    }
    
    Ok(database_path_str)
}

fn create_sqlite_database_config(args: &Args) -> Result<String> {
    let base_path = if let Some(path) = &args.path {
        let path_obj = Path::new(path);
        
        if path_obj.is_absolute() {
            path_obj.to_path_buf()
        } else {
            std::env::current_dir()?.join(path_obj)
        }
    } else {
        std::env::current_dir()?
    };
    
    // Crear la subcarpeta .dbcube dentro del path especificado
    let dbcube_path = base_path.join(".dbcube");
    
    // La base de datos siempre se llama config.db
    let database_path = dbcube_path.join("config.db");
    
    let database_path_str = database_path.to_string_lossy().to_string();
    
    // Crear el directorio .dbcube si no existe
    if !dbcube_path.exists() {
        std::fs::create_dir_all(&dbcube_path)
            .map_err(|e| anyhow::anyhow!("Cannot create directory '{}': {}", dbcube_path.display(), e))?;
    }
    
    let conn = Connection::open(&database_path)
        .map_err(|e| anyhow::anyhow!("Cannot open database '{}': {}", database_path_str, e))?;
    
    drop(conn);
    
    if !database_path.exists() {
        return Err(anyhow::anyhow!("Database file was not created successfully"));
    }
    
    Ok(database_path_str)
}

// Funciones auxiliares para parsear queries SQL para MongoDB
fn extract_table_name_from_create(query: &str) -> String {
    // Extraer nombre de tabla de CREATE TABLE table_name
    let query_upper = query.to_uppercase();
    if let Some(start) = query_upper.find("CREATE TABLE") {
        let after_create = &query[start + 12..]; // "CREATE TABLE".len()
        if let Some(end) = after_create.find('(') {
            return after_create[..end].trim().to_string();
        }
    }
    "unknown_table".to_string()
}

fn extract_table_name_from_drop(query: &str) -> String {
    // Extraer nombre de tabla de DROP TABLE table_name
    let query_upper = query.to_uppercase();
    if let Some(start) = query_upper.find("DROP TABLE") {
        let after_drop = &query[start + 10..]; // "DROP TABLE".len()
        return after_drop.trim().to_string();
    }
    "unknown_table".to_string()
}

fn extract_table_names_from_rename(query: &str) -> (String, String) {
    // Extraer nombres de tabla de ALTER TABLE old_name RENAME TO new_name
    let query_upper = query.to_uppercase();
    if let Some(start) = query_upper.find("ALTER TABLE") {
        let after_alter = &query[start + 11..]; // "ALTER TABLE".len()
        if let Some(rename_start) = after_alter.to_uppercase().find("RENAME TO") {
            let old_name = after_alter[..rename_start].trim().to_string();
            let new_name = after_alter[rename_start + 9..].trim().to_string(); // "RENAME TO".len()
            return (old_name, new_name);
        }
    }
    ("unknown_old".to_string(), "unknown_new".to_string())
}

fn extract_insert_data(query: &str) -> (String, serde_json::Value) {
    // Extraer datos de INSERT INTO table_name (columns) VALUES (values)
    let query_upper = query.to_uppercase();
    if let Some(start) = query_upper.find("INSERT INTO") {
        let after_insert = &query[start + 11..]; // "INSERT INTO".len()
        if let Some(values_start) = after_insert.to_uppercase().find("VALUES") {
            let table_part = &after_insert[..values_start];
            let table_name = if let Some(paren_start) = table_part.find('(') {
                table_part[..paren_start].trim().to_string()
            } else {
                table_part.trim().to_string()
            };
            
            // Por simplicidad, crear un documento básico
            let data = serde_json::json!({
                "inserted_at": chrono::Utc::now().to_rfc3339()
            });
            
            return (table_name, data);
        }
    }
    ("unknown_table".to_string(), serde_json::json!({}))
}