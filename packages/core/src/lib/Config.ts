/**
 * Connection parameters for one database.
 */
export interface DatabaseConnectionConfig {
  /** Host name or IP (not used by SQLite) */
  HOST?: string;
  /** Database user (not used by SQLite) */
  USER?: string;
  /** Database password (not used by SQLite) */
  PASSWORD?: string;
  /** Database name (SQLite: file name without extension) */
  DATABASE: string;
  /** Port (not used by SQLite) */
  PORT?: number | string;
  /**
   * Full connection string. When set, it overrides HOST/USER/PASSWORD/PORT and
   * enables TLS for cloud databases:
   *   postgresql://user:pass@host:5432/db?sslmode=require   (Supabase/Neon/RDS)
   *   mysql://user:pass@host:3306/db?ssl-mode=REQUIRED       (PlanetScale/Aiven)
   *   mongodb+srv://user:pass@cluster.mongodb.net/db         (Atlas)
   * For MongoDB also set DATABASE to select the database.
   * For Turso/libSQL use type "sqlite" + URL "libsql://your-db.turso.io" + AUTH_TOKEN.
   */
  URL?: string;
  /** Auth token for Turso/libSQL (type "sqlite" with a libsql:// URL). */
  AUTH_TOKEN?: string;
  /**
   * The connection goes through a transaction-mode pooler (PgBouncer,
   * Supavisor — Supabase's, Neon's and dbtrix's pooled endpoints). There the
   * server connection is shared between clients, so named prepared statements
   * collide ("prepared statement s0 already exists") and session settings leak.
   * Set this and the engine runs statements unnamed and touches no session state.
   * A URL containing `?pgbouncer=true` (Prisma's convention) enables it too.
   */
  POOLER?: boolean;
}

/**
 * Connection-pool tuning. Every field is optional — engine defaults apply
 * when omitted (maxConnections 5 — 10 for SQLite —, minConnections 2,
 * acquireTimeoutMs 3000, idleTimeoutMs 3600000).
 */
export interface DatabasePoolConfig {
  /** Max simultaneous connections held by the engine pool */
  maxConnections?: number;
  /** Connections kept warm even when idle */
  minConnections?: number;
  /** How long to wait for a free connection before failing (ms) */
  acquireTimeoutMs?: number;
  /** Close connections idle longer than this (ms) */
  idleTimeoutMs?: number;
  /**
   * Server-side idle SESSION timeout (ms): the database itself terminates a
   * session left idle longer than this. Bounds how long orphaned connections
   * survive after an ungraceful client death (e.g. a container that keeps
   * crashing and restarting), which otherwise pile up until the server runs
   * out of connections. Applies to MySQL (`wait_timeout`), PostgreSQL
   * (`idle_session_timeout`) and MongoDB (`maxIdleTimeMS`); SQLite is local and
   * unaffected. Set to 0 to disable and keep server defaults.
   * Default: 300000 (5 minutes).
   */
  sessionIdleTimeoutMs?: number;
}

/**
 * Daemon-mode tuning.
 */
export interface DatabaseDaemonConfig {
  /** Set to false to disable the persistent TCP daemon (one-shot mode).
   *  Transactions require the daemon. Equivalent to DBCUBE_DAEMON=0. */
  enabled?: boolean;
  /** Per-request timeout against the daemon (ms, default 30000) */
  requestTimeoutMs?: number;
}

export type DatabaseType = 'mysql' | 'postgres' | 'postgresql' | 'sqlite' | 'mongodb';

/**
 * One database entry in dbcube.config.js.
 */
export interface DatabaseDefinition {
  type: DatabaseType;
  config: DatabaseConnectionConfig;
  pool?: DatabasePoolConfig;
  daemon?: DatabaseDaemonConfig;
}

/**
 * Shape accepted by config.set().
 */
export interface ConfigData {
  databases?: Record<string, DatabaseDefinition>;
  [key: string]: unknown;
}

/**
 * Clase para manejar la configuración del ORM
 */
export class Config {
  private data: ConfigData = {};
  private databases: Record<string, DatabaseDefinition> = {};

  /**
   * Establece la configuración
   * @param configData - Datos de configuración
   */
  set(configData: ConfigData): void {
    this.data = configData;

    if (configData.databases) {
      this.databases = configData.databases;
    }
  }

  /**
   * Obtiene un valor de configuración
   * @param key - Clave de configuración
   */
  get<T = unknown>(key: string): T {
    return this.data[key] as T;
  }

  /**
   * Obtiene la configuración de una base de datos específica
   * @param dbName - Nombre de la base de datos
   */
  getDatabase(dbName: string): DatabaseDefinition | null {
    return this.databases[dbName] || null;
  }

  /**
   * Obtiene todas las bases de datos configuradas
   */
  getAllDatabases(): Record<string, DatabaseDefinition> {
    return this.databases;
  }
}

export default Config;
