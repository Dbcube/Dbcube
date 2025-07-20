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

impl DatabasePool {
    pub async fn connect_without_database(args: &Args) -> Result<Self> {
        match args.motor.as_str() {
            "mysql" => {
                let database_url = format!(
                    "mysql://{}:{}@{}:{}",
                    args.user.as_ref().unwrap(),
                    args.password.as_ref().unwrap(),
                    args.host.as_ref().unwrap(),
                    args.port.unwrap()
                );
                let pool = sqlx::MySqlPool::connect(&database_url).await?;
                Ok(DatabasePool::MySql(pool))
            }
            "postgresql" => {
                let database_url = format!(
                    "postgresql://{}:{}@{}:{}/postgres",
                    args.user.as_ref().unwrap(),
                    args.password.as_ref().unwrap(),
                    args.host.as_ref().unwrap(),
                    args.port.unwrap()
                );
                let pool = sqlx::PgPool::connect(&database_url).await?;
                Ok(DatabasePool::Postgres(pool))
            }
            "sqlite" => {
                let database_path = create_sqlite_database_robust(args)?;
                let database_url = format!("sqlite:{}", database_path);
                let pool = sqlx::SqlitePool::connect(&database_url).await?;
                Ok(DatabasePool::Sqlite(pool))
            }
            "mongodb" => {
                let database_url = format!(
                    "mongodb://{}:{}@{}:{}/",
                    args.user.as_ref().unwrap(),
                    args.password.as_ref().unwrap(),
                    args.host.as_ref().unwrap(),
                    args.port.unwrap()
                );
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
        match args.motor.as_str() {
            "mysql" => {
                let database_url = format!(
                    "mysql://{}:{}@{}:{}/{}",
                    args.user.as_ref().unwrap(),
                    args.password.as_ref().unwrap(),
                    args.host.as_ref().unwrap(),
                    args.port.unwrap(),
                    args.database
                );
                let pool = sqlx::MySqlPool::connect(&database_url).await?;
                Ok(DatabasePool::MySql(pool))
            }
            "postgresql" => {
                let database_url = format!(
                    "postgresql://{}:{}@{}:{}/{}",
                    args.user.as_ref().unwrap(),
                    args.password.as_ref().unwrap(),
                    args.host.as_ref().unwrap(),
                    args.port.unwrap(),
                    args.database
                );
                let pool = sqlx::PgPool::connect(&database_url).await?;
                Ok(DatabasePool::Postgres(pool))
            }
            "sqlite" => {
                let database_path = create_sqlite_database_robust(args)?;
                let database_url = format!("sqlite:{}", database_path);
                let pool = sqlx::SqlitePool::connect(&database_url).await?;
                Ok(DatabasePool::Sqlite(pool))
            }
            "mongodb" => {
                let database_url = format!(
                    "mongodb://{}:{}@{}:{}/",
                    args.user.as_ref().unwrap(),
                    args.password.as_ref().unwrap(),
                    args.host.as_ref().unwrap(),
                    args.port.unwrap()
                );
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
        Ok(())
    }

    pub async fn create_database_if_not_exists(&self, args: &Args) -> Result<()> {
        self.create_config_tables(args).await?;
        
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

    pub async fn execute_regular_queries(&self, args: &Args, queries: &[String]) -> Result<Vec<String>> {
        let main_pool = DatabasePool::connect_to_main_database(args).await?;
        let mut results = Vec::new();
        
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
                // Para MongoDB, necesitarías parsear el SQL o usar una query específica de MongoDB
                let command = mongodb::bson::doc! { "ping": 1 };
                let result = db.run_command(command).await?;
                Ok(serde_json::json!({
                    "result": result,
                    "motor": "mongodb",
                    "note": "MongoDB commands are different from SQL. Consider using MongoDB-specific operations."
                }))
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
    
    // Crear la subcarpeta dbcube dentro del path especificado
    let dbcube_path = base_path.join("dbcube");
    
    // La base de datos siempre se llama config.db
    let database_path = dbcube_path.join("config.db");
    
    let database_path_str = database_path.to_string_lossy().to_string();
    
    // Crear el directorio dbcube si no existe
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