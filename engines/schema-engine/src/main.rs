use anyhow::Result;
use clap::Parser;
use std::io::{self, Write};
use std::path::Path;
use serde::{Deserialize, Serialize};
use chrono::Utc;
mod database;
use database::DatabaseManager;
mod table_processor;
use table_processor::ColumnProcessor;
mod query;
use query::QueryGenerator;
mod seeder_processor;
use seeder_processor::SeederProcessor;
mod trigger_processor;
use trigger_processor::TriggerProcessor;
mod alter_processor;
use alter_processor::AlterProcessor;

#[derive(Parser, Debug)]
#[command(name = "create-database")]
#[command(about = "Create Database - Creates database if it doesn't exist")]
pub struct Args {
    #[arg(long)]
    action: String,
    
    #[arg(long)]
    database_ref: String,
    
    #[arg(long)]
    database: String,
    
    /// Unique identifier for the process
    #[arg(long)]
    id: String,
    
    /// Database type (mysql, postgresql, sqlite, mongodb)
    #[arg(long)]
    motor: String,
    
    /// Path for database directory (for SQLite) or schema file (for parse_table)
    #[arg(long)]
    path: Option<String>,
    
    /// Path for database directory (for SQLite) or schema file (for parse_table)
    #[arg(long)]
    schema_path: Option<String>,
    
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

    /// Full connection string (overrides host/port/user/password; enables TLS
    /// for cloud DBs: postgresql://...?sslmode=require, mysql://...?ssl-mode=REQUIRED,
    /// mongodb+srv://...).
    #[arg(long)]
    url: Option<String>,

    /// DML JSON string for generate action
    #[arg(long)]
    dml: Option<String>,
    
    /// Mode for execute action (create or fresh)
    #[arg(long)]
    mode: Option<String>,
    
    /// Ruta de salida para los archivos de triggers
    #[arg(long)]
    path_exit: Option<String>,
}

#[derive(Serialize, Deserialize, Debug)]
struct ExecuteDML {
    config_queries: Vec<String>,
    regular_queries: Vec<String>,
}

impl Args {
    fn validate(&self) -> Result<()> {
        match self.motor.as_str() {
            "mysql" | "postgresql" | "sqlite" | "mongodb" => {}
            _ => return Err(anyhow::anyhow!("Unsupported database motor: {}", self.motor)),
        }
        
        match self.action.as_str() {
            "create_database" => {
                let has_url = self.url.as_deref().map(|u| !u.is_empty()).unwrap_or(false);
                if self.motor != "sqlite" && !has_url {
                    if self.host.is_none() {
                        return Err(anyhow::anyhow!("--host (or --url) is required for database type: {}", self.motor));
                    }
                    if self.port.is_none() {
                        return Err(anyhow::anyhow!("--port (or --url) is required for database type: {}", self.motor));
                    }
                    // MongoDB permite instancias sin autenticación
                    if self.motor != "mongodb" {
                        if self.user.is_none() {
                            return Err(anyhow::anyhow!("--user (or --url) is required for database type: {}", self.motor));
                        }
                        if self.password.is_none() {
                            return Err(anyhow::anyhow!("--password (or --url) is required for database type: {}", self.motor));
                        }
                    }
                } else if self.motor == "sqlite" {
                    if self.database.is_empty() {
                        return Err(anyhow::anyhow!("--database is required for SQLite"));
                    }
                }
            }
            "parse_table" => {
                if self.schema_path.is_none() {
                    return Err(anyhow::anyhow!("--schema-path is required for parse_table action"));
                }
                // Verificar que el archivo existe
                if let Some(path) = &self.schema_path {
                    let path_obj = Path::new(path);
                    if !path_obj.exists() {
                        return Err(anyhow::anyhow!("Schema file not found: {}", path));
                    }
                }
            }
            "generate" => {
                if self.dml.is_none() {
                    return Err(anyhow::anyhow!("--dml is required for generate action"));
                }
            }
            "execute" => {
                if self.dml.is_none() {
                    return Err(anyhow::anyhow!("--dml is required for execute action"));
                }
                if self.mode.is_none() {
                    return Err(anyhow::anyhow!("--mode is required for execute action"));
                }
                match self.mode.as_ref().unwrap().as_str() {
                    "refresh" | "fresh" | "alter" => {}
                    _ => return Err(anyhow::anyhow!("--mode must be 'refresh', 'fresh', or 'alter'"))
                }
            }
            "seeder" => {
                if self.schema_path.is_none() {
                    return Err(anyhow::anyhow!("--schema-path is required for parse_table action"));
                }
            }
            "trigger" => {
                if self.schema_path.is_none() {
                    return Err(anyhow::anyhow!("--schema-path is required for trigger action"));
                }
            }
            "parse_alter" => {
                if self.schema_path.is_none() {
                    return Err(anyhow::anyhow!("--schema-path is required for parse_alter action"));
                }
                if let Some(path) = &self.schema_path {
                    let path_obj = Path::new(path);
                    if !path_obj.exists() {
                        return Err(anyhow::anyhow!("Alter schema file not found: {}", path));
                    }
                }
            }
            _ => {
                return Err(anyhow::anyhow!("Unknown action: {}. Use 'create_database', 'parse_table', 'parse_alter', 'generate', or 'execute'", self.action));
            }
        }
        
        Ok(())
    }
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
        eprintln!("⚡ {}", self.message);
        println!("PROCESS_RESPONSE:{}", serde_json::to_string(self).unwrap());
        io::stdout().flush().unwrap();
        io::stderr().flush().unwrap();

        // Terminar el proceso inmediatamente después de imprimir la respuesta
        std::process::exit(if self.status == 200 { 0 } else { 1 });
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = Args::parse();
    
    if let Err(e) = args.validate() {
        let response = ProcessResponse::new(
            400,
            &format!("[error] Validation failed: {}", e),
            None
        );
        response.print();
        return Err(e);
    }
    
    println!("🚀 Database Creation Tool starting...");
    println!("🗄️  Database name: {}", args.database);
    println!("🔧 Database type: {}", args.motor);
    
    match args.action.as_str() {
        "create_database" => {
            if args.motor != "sqlite" {
                // Con --url no hay host/port/user sueltos (no imprimir la URL:
                // lleva la contraseña).
                if args.url.as_deref().map_or(false, |u| !u.is_empty()) {
                    println!("🌐 Connection: URL");
                } else {
                    println!("🌐 Host: {}", args.host.as_deref().unwrap_or("-"));
                    println!("🔌 Port: {}", args.port.map(|p| p.to_string()).unwrap_or_else(|| "-".into()));
                    println!("👤 User: {}", args.user.as_deref().unwrap_or("-"));
                }
            } else {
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
                
                println!("📁 Full path: {}", database_path.display());
            }
            
            let db_manager = DatabaseManager::new();
            println!("🔨 Creating database if it doesn't exist...");
            match db_manager.create_database_if_not_exists(&args).await {
                Ok(()) => {
                    println!("✅ Database creation completed successfully");
                }
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Failed to create database: {}", e),
                        None
                    );
                    response.print();
                    return Err(e);
                }
            }
        }
        "parse_table" => {
            let schema_path = args.schema_path.as_ref().unwrap();
            println!("📄 Schema file: {}", schema_path);
            
            println!("🔍 Parsing table schema...");
            let processor = ColumnProcessor::new();
            let mode = args.mode.as_deref().unwrap_or("fresh");
            match processor.process(schema_path, &args.motor, &args.database_ref, mode) {
                Ok(dml_actions) => {
                    println!("✅ Schema parsing completed successfully");
                    println!("📊 Generated {} DML actions", dml_actions.len());
                    
                    // Opcional: mostrar las acciones generadas
                    for (i, action) in dml_actions.iter().enumerate() {
                        println!("📝 Action {}: {}", i + 1, action);
                    }
                    let table_name = dml_actions.iter()
                        .find(|action| action.operation == "create_table" || action.operation == "create_table_if_not_exists")
                        .map(|action| action.target.clone())
                        .unwrap_or_else(|| "unknown_table".to_string());

                    let response = ProcessResponse::new(
                        200,
                        "[success] Schema parsed successfully",
                        Some(serde_json::json!({
                            "actions_count": dml_actions.len(),
                            "actions": dml_actions,
                            "database": args.database_ref,
                            "motor": args.motor,
                            "table": table_name
                        }))
                    );
                    response.print();
                }
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Failed to parse schema: {}", e),
                        None
                    );
                    response.print();
                    return Err(anyhow::anyhow!("Failed to parse schema: {}", e));
                }
            }
        }
        "generate" => {
            let dml_json = args.dml.as_ref().unwrap();
            println!("🔄 Generating SQL queries from DML...");
            
            let mut query_generator = QueryGenerator::new();
            
            // Separar operaciones entre config y regulares
            match query_generator.separate_operations(dml_json) {
                Ok((config_operations, regular_operations)) => {
                    println!("📋 Found {} config operations and {} regular operations", 
                        config_operations.len(), regular_operations.len());
                    
                    // Generar queries para operaciones de config (config.db)
                    let config_queries = if !config_operations.is_empty() {
                        match serde_json::to_string(&config_operations) {
                            Ok(config_json) => {
                                match query_generator.generate_queries(&config_json, "sqlite") {
                                    Ok(queries) => queries,
                                    Err(e) => {
                                        let response = ProcessResponse::new(
                                            500,
                                            &format!("[error] Failed to generate config queries: {}", e),
                                            None
                                        );
                                        response.print();
                                        return Err(anyhow::anyhow!("Failed to generate config queries: {}", e));
                                    }
                                }
                            }
                            Err(e) => {
                                let response = ProcessResponse::new(
                                    500,
                                    &format!("[error] Failed to serialize config operations: {}", e),
                                    None
                                );
                                response.print();
                                return Err(anyhow::anyhow!("Failed to serialize config operations: {}", e));
                            }
                        }
                    } else {
                        Vec::new()
                    };
                    
                    // Generar queries para operaciones regulares
                    let regular_queries = if !regular_operations.is_empty() {
                        match serde_json::to_string(&regular_operations) {
                            Ok(regular_json) => {
                                match query_generator.generate_queries(&regular_json, &args.motor) {
                                    Ok(queries) => queries,
                                    Err(e) => {
                                        let response = ProcessResponse::new(
                                            500,
                                            &format!("[error] Failed to generate regular queries: {}", e),
                                            None
                                        );
                                        response.print();
                                        return Err(anyhow::anyhow!("Failed to generate regular queries: {}", e));
                                    }
                                }
                            }
                            Err(e) => {
                                let response = ProcessResponse::new(
                                    500,
                                    &format!("[error] Failed to serialize regular operations: {}", e),
                                    None
                                );
                                response.print();
                                return Err(anyhow::anyhow!("Failed to serialize regular operations: {}", e));
                            }
                        }
                    } else {
                        Vec::new()
                    };
                    
                    println!("✅ Query generation completed successfully");
                    println!("🗃️  Generated {} config queries", config_queries.len());
                    println!("🗄️  Generated {} regular queries", regular_queries.len());
                    
                    // Mostrar las queries generadas
                    if !config_queries.is_empty() {
                        println!("\n📝 Config Database Queries (SQLite):");
                        for (i, query) in config_queries.iter().enumerate() {
                            println!("  {}. {}", i + 1, query);
                        }
                    }
                    
                    if !regular_queries.is_empty() {
                        println!("\n📝 Regular Database Queries ({}):", args.motor.to_uppercase());
                        for (i, query) in regular_queries.iter().enumerate() {
                            println!("  {}. {}", i + 1, query);
                        }
                    }
                    
                    let response = ProcessResponse::new(
                        200,
                        "[success] Queries generated successfully",
                        Some(serde_json::json!({
                            "config_queries": config_queries,
                            "regular_queries": regular_queries,
                            "database_type": args.motor
                        }))
                    );
                    response.print();
                }
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Failed to separate operations: {}", e),
                        None
                    );
                    response.print();
                    return Err(anyhow::anyhow!("Failed to separate operations: {}", e));
                }
            }
        }
        "execute" => {
            let dml_json = args.dml.as_ref().unwrap();
            let mode = args.mode.as_ref().unwrap();

            println!("🔄 Executing DML queries...");
            println!("📋 Mode: {}", mode);

            // Parsear el JSON del DML
            let execute_dml: ExecuteDML = match serde_json::from_str(dml_json) {
                Ok(dml) => dml,
                Err(e) => {
                    let response = ProcessResponse::new(
                        400,
                        &format!("[error] Failed to parse DML JSON: {}", e),
                        None
                    );
                    response.print();
                    return Err(anyhow::anyhow!("Failed to parse DML JSON: {}", e));
                }
            };

            let db_manager = DatabaseManager::new();

            // refresh = NO destructivo (estilo migrate): jamás borra la base ni tablas.
            // Solo asegura que la base exista para poder crear las tablas faltantes.
            if mode == "refresh" {
                println!("\n🔄 Mode is 'refresh' - non-destructive: creating missing tables / applying diffs...");
                if let Err(e) = db_manager.create_database_if_not_exists(&args).await {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Failed to ensure database exists: {}", e),
                        None
                    );
                    response.print();
                    return Err(anyhow::anyhow!("Failed to ensure database exists: {}", e));
                }
            }

            // Filtrar queries según el modo
            let filtered_regular_queries = if mode == "create" || mode == "refresh" {
                // Modo create o refresh: excluir DROP TABLE y hacer los CREATE idempotentes
                execute_dml.regular_queries.into_iter()
                    .filter(|query| !query.trim().to_uppercase().starts_with("DROP TABLE"))
                    .map(|query| {
                        if mode == "refresh" {
                            // CREATE TABLE → CREATE TABLE IF NOT EXISTS (tablas existentes quedan intactas)
                            let trimmed = query.trim_start();
                            let upper = trimmed.to_uppercase();
                            if upper.starts_with("CREATE TABLE") && !upper.starts_with("CREATE TABLE IF NOT EXISTS") {
                                let rest = &trimmed["CREATE TABLE".len()..];
                                format!("CREATE TABLE IF NOT EXISTS{}", rest)
                            } else {
                                query
                            }
                        } else {
                            query
                        }
                    })
                    .collect::<Vec<_>>()
            } else if mode == "fresh" {
                // Modo fresh = DESTRUCTIVO: dropear cada tabla antes de su CREATE
                // para garantizar una recreación limpia desde el .cube
                let mut out: Vec<String> = Vec::new();
                for query in execute_dml.regular_queries.into_iter() {
                    let trimmed = query.trim_start();
                    let upper = trimmed.to_uppercase();
                    if upper.starts_with("CREATE TABLE") {
                        let rest = if upper.starts_with("CREATE TABLE IF NOT EXISTS") {
                            &trimmed["CREATE TABLE IF NOT EXISTS".len()..]
                        } else {
                            &trimmed["CREATE TABLE".len()..]
                        };
                        let table_name: String = rest
                            .trim_start()
                            .chars()
                            .take_while(|c| !c.is_whitespace() && *c != '(')
                            .collect::<String>()
                            .trim_matches(|c| c == '`' || c == '"')
                            .to_string();
                        if !table_name.is_empty() {
                            // PostgreSQL rechaza dropear una tabla referenciada por una
                            // FK de otra tabla (orders/suscription → plan). CASCADE
                            // elimina esas constraints dependientes (NO las tablas, que
                            // se recrean en el mismo fresh), evitando el error
                            // "cannot drop table X because other objects depend on it".
                            let drop_stmt = if args.motor == "postgresql" {
                                format!("DROP TABLE IF EXISTS {} CASCADE;", table_name)
                            } else {
                                format!("DROP TABLE IF EXISTS {};", table_name)
                            };
                            if !out.iter().any(|q| q == &drop_stmt) {
                                out.push(drop_stmt);
                            }
                        }
                    }
                    // Evitar duplicar DROPs que ya vengan generados
                    if !upper.starts_with("DROP TABLE") || !out.iter().any(|q| q.trim().to_uppercase() == upper) {
                        out.push(query);
                    }
                }
                out
            } else {
                execute_dml.regular_queries
            };
            
            println!("🗃️  Executing {} config queries", execute_dml.config_queries.len());
            println!("🗄️  Executing {} regular queries", filtered_regular_queries.len());
            
            // Ejecutar config queries
            if !execute_dml.config_queries.is_empty() {
                println!("\n📝 Executing Config Database Queries (SQLite):");
                match db_manager.execute_config_queries(&args, &execute_dml.config_queries).await {
                    Ok(results) => {
                        println!("✅ Config queries executed successfully");
                        for (i, result) in results.iter().enumerate() {
                            println!("  {}. Query result: {}", i + 1, result);
                        }
                    }
                    Err(e) => {
                        let response = ProcessResponse::new(
                            500,
                            &format!("[error] Failed to execute config queries: {}", e),
                            None
                        );
                        response.print();
                        return Err(anyhow::anyhow!("Failed to execute config queries: {}", e));
                    }
                }
            }
            
            // Ejecutar regular queries
            if !filtered_regular_queries.is_empty() {
                println!("\n📝 Executing Regular Database Queries ({}):", args.motor.to_uppercase());
                match db_manager.execute_regular_queries(&args, &filtered_regular_queries).await {
                    Ok(results) => {
                        println!("✅ Regular queries executed successfully");
                        for (i, result) in results.iter().enumerate() {
                            println!("  {}. Query result: {}", i + 1, result);
                        }
                    }
                    Err(e) => {
                        let response = ProcessResponse::new(
                            500,
                            &format!("[error] Failed to execute regular queries: {}", e),
                            None
                        );
                        response.print();
                        return Err(anyhow::anyhow!("Failed to execute regular queries: {}", e));
                    }
                }
            }
            
            let response = ProcessResponse::new(
                200,
                "[success] DML queries executed successfully",
                Some(serde_json::json!({
                    "config_queries_count": execute_dml.config_queries.len(),
                    "regular_queries_count": filtered_regular_queries.len(),
                    "mode": mode,
                    "database_type": args.motor,
                    "database_dropped_and_recreated": false
                }))
            );
            response.print();
        }
        "parse_alter" => {
            let schema_path = args.schema_path.as_ref().unwrap();
            println!("📄 Alter schema file: {}", schema_path);

            println!("🔍 Parsing alter schema...");
            let processor = AlterProcessor::new();
            match processor.process(schema_path, &args.motor, &args.database_ref) {
                Ok(dml_actions) => {
                    println!("✅ Alter schema parsing completed successfully");
                    println!("📊 Generated {} DML actions", dml_actions.len());

                    for (i, action) in dml_actions.iter().enumerate() {
                        println!("📝 Action {}: {}", i + 1, action);
                    }

                    let table_name = args.schema_path.as_ref()
                        .and_then(|p| std::path::Path::new(p).file_stem())
                        .and_then(|s| s.to_str())
                        .map(|s| s.replace(".alter", ""))
                        .unwrap_or_else(|| "unknown_table".to_string());

                    let response = ProcessResponse::new(
                        200,
                        "[success] Alter schema parsed successfully",
                        Some(serde_json::json!({
                            "actions_count": dml_actions.len(),
                            "actions": dml_actions,
                            "database": args.database_ref,
                            "motor": args.motor,
                            "table": table_name
                        }))
                    );
                    response.print();
                }
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Failed to parse alter schema: {}", e),
                        None
                    );
                    response.print();
                    return Err(anyhow::anyhow!("Failed to parse alter schema: {}", e));
                }
            }
        }
        "seeder" => {
            let seeder_path = args.schema_path.as_ref().unwrap();
            let motor = args.motor.clone();
            let seeder = SeederProcessor::new(motor);
            
            
            println!("🔄 Executing seeder...");
            seeder.validate_cube_file(seeder_path)?;
            let queries = seeder.execute_seeder(seeder_path)?;
            
            let db_manager = DatabaseManager::new();
            println!("🔨 Creating seeders in database...");
            match db_manager.execute_regular_queries(&args, &queries).await {
                Ok(results) => {
                    println!("✅ Regular queries executed successfully");
                    for (i, result) in results.iter().enumerate() {
                        println!("  {}. Query result: {}", i + 1, result);
                    }
                }
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Failed to create database: {}", e),
                        None
                    );
                    response.print();
                    return Err(e);
                }
            }
            
            let response = ProcessResponse::new(
                200,
                "[success] Seeders executed successfully",
                None
            );
            response.print();
        }
        "trigger" => {
            let trigger_path = args.schema_path.as_ref().unwrap();
            let motor = "sqlite"; // Forzar a sqlite para config.db
            let mode = args.mode.as_deref().unwrap_or("fresh");
            let path_exit = args.path_exit.as_deref().unwrap_or("dbcube/assets/triggers");
            let processor = TriggerProcessor::new();

            // Construir la ruta absoluta a config.db
            let config_db_path = if let Some(base_path) = &args.path {
                let mut p = std::path::PathBuf::from(base_path);
                p.push(".dbcube/config.db");
                p.to_string_lossy().to_string()
            } else {
                ".dbcube/config.db".to_string()
            };

            println!("🔄 Ejecutando trigger...");
            let queries = match processor.process_with_output(trigger_path, motor, mode, path_exit) {
                Ok(q) => q,
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Falló el procesamiento del trigger: {}", e),
                        None
                    );
                    response.print();
                    return Err(e);
                }
            };

            let db_manager = DatabaseManager::new();
            println!("🔨 Ejecutando queries de trigger en config.db...");
            // Aquí debes ejecutar las queries en config.db, no en la base de datos principal
            match db_manager.execute_config_queries_path(&config_db_path, &vec![queries.clone()]).await {
                Ok(results) => {
                    println!("✅ Queries de trigger ejecutadas correctamente en config.db");
                    for (i, result) in results.iter().enumerate() {
                        println!("  {}. Resultado de la query: {}", i + 1, result);
                    }
                }
                Err(e) => {
                    let response = ProcessResponse::new(
                        500,
                        &format!("[error] Falló la ejecución de queries de trigger en config.db: {}", e),
                        None
                    );
                    response.print();
                    return Err(e);
                }
            }

            let response = ProcessResponse::new(
                200,
                "[success] Triggers ejecutados correctamente en config.db",
                None
            );
            response.print();
        }
        _ => {
            let response = ProcessResponse::new(
                400,
                &format!("Unknown action: {}. Use 'create_database', 'parse_table', 'parse_alter', 'generate', 'trigger', 'seeder', or 'execute'", args.action),
                None
            );
            response.print();
            return Err(anyhow::anyhow!("Unknown action: {}", args.action));
        }
    }
    
    Ok(())
}