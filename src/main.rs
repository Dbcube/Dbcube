use anyhow::{Result, Context};
use clap::Parser;
use std::fs;
use std::process;
use std::io::{self, Write};
use serde::{Deserialize, Serialize};
use chrono::Utc;
#[cfg(unix)]
use tokio::signal;

use sqlx::{Pool, MySql, Postgres, Sqlite, Row, Column};
use mongodb::{Client, Database};

#[derive(Clone)]
pub enum DatabasePool {
    MySql(Pool<MySql>),
    Postgres(Pool<Postgres>),
    Sqlite(Pool<Sqlite>),
    MongoDB(Database),
}

impl DatabasePool {
    pub async fn connect(args: &Args) -> Result<Self> {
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
                let database_url = format!("sqlite:{}", args.database);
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

#[derive(Parser, Debug)]
#[command(name = "query-engine")]
#[command(about = "DBCube Query Engine - Handles database connections and queries")]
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
    
    /// DML JSON for execute action
    #[arg(long)]
    dml: Option<String>,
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

        // Validar motores soportados
        match self.motor.as_str() {
            "mysql" | "postgresql" | "sqlite" | "mongodb" => {}
            _ => return Err(anyhow::anyhow!("Unsupported database motor: {}", self.motor)),
        }

        // Validar conexión para bases de datos no SQLite
        if self.motor != "sqlite" {
            if self.host.is_none() {
                return Err(anyhow::anyhow!("--host is required for database type: {}", self.motor));
            }
            if self.port.is_none() {
                return Err(anyhow::anyhow!("--port is required for database type: {}", self.motor));
            }
            if self.user.is_none() {
                return Err(anyhow::anyhow!("--user is required for database type: {}", self.motor));
            }
            if self.password.is_none() {
                return Err(anyhow::anyhow!("--password is required for database type: {}", self.motor));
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
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct QueryResult {
    success: bool,
    data: Vec<serde_json::Value>,
    message: String,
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
        
        // Respuesta estructurada va a stdout
        println!("PROCESS_RESPONSE:{}", serde_json::to_string(self).unwrap());
        
        // Flush
        io::stdout().flush().unwrap();
        io::stderr().flush().unwrap();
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

fn save_process_info(args: &Args) -> Result<()> {
    let process_info = ProcessInfo {
        id: args.id.clone(),
        pid: process::id(),
        database: args.database.clone(),
        motor: args.motor.clone(),
        host: args.host.clone(),
        port: args.port,
        user: args.user.clone(),
    };
    
    let registry_path = get_process_registry_path()?;
    let mut processes: Vec<ProcessInfo> = if registry_path.exists() {
        let registry_data = fs::read_to_string(&registry_path)
            .with_context(|| "Failed to read process registry")?;
        serde_json::from_str(&registry_data).unwrap_or_default()
    } else {
        Vec::new()
    };
    
    // Remover cualquier proceso existente con el mismo ID
    processes.retain(|p| p.id != args.id);
    
    // Agregar el nuevo proceso
    processes.push(process_info);
    
    let registry_json = serde_json::to_string_pretty(&processes)?;
    fs::write(&registry_path, registry_json)
        .with_context(|| format!("Failed to save process registry: {}", registry_path.display()))?;
    
    Ok(())
}

fn find_process_by_id(id: &str) -> Result<Option<ProcessInfo>> {
    let registry_path = get_process_registry_path()?;
    
    if !registry_path.exists() {
        return Ok(None);
    }
    
    let registry_data = fs::read_to_string(&registry_path)
        .with_context(|| "Failed to read process registry")?;
    
    let processes: Vec<ProcessInfo> = serde_json::from_str(&registry_data)
        .with_context(|| "Failed to parse process registry")?;
    
    Ok(processes.into_iter().find(|p| p.id == id))
}

fn remove_process_from_registry(id: &str) -> Result<()> {
    let registry_path = get_process_registry_path()?;
    
    if !registry_path.exists() {
        return Ok(());
    }
    
    let registry_data = match fs::read_to_string(&registry_path) {
        Ok(data) => data,
        Err(e) => {
            ProcessResponse::new(500, "[error] Failed to read process registry.\n[help] Check file permissions, disk space, or recreate registry file.", Some(serde_json::Value::String(e.to_string()))).print();
            return Err(e.into());
        }
    };

    let mut processes: Vec<ProcessInfo> = match serde_json::from_str(&registry_data) {
        Ok(p) => p,
        Err(e) => {
            ProcessResponse::new(500, "[error] Failed to parse process registry.\n[help] Registry file is corrupted. Delete it to recreate automatically.", Some(serde_json::Value::String(e.to_string()))).print();
            return Err(e.into());
        }
    };
    
    processes.retain(|p| p.id != id);

    let registry_json = match serde_json::to_string_pretty(&processes) {
        Ok(json) => json,
        Err(e) => {
            ProcessResponse::new(500, "[error] Failed to serialize updated registry.\n[help] Check disk space, permissions, or restart application.", Some(serde_json::Value::String(e.to_string()))).print();
            return Err(e.into());
        }
    };

    if let Err(e) = fs::write(&registry_path, registry_json) {
        ProcessResponse::new(
            500,
            &format!("[error] Failed to save process registry: {}.\n[help] Check disk space, permissions, or run with elevated privileges.", registry_path.display()),
            Some(serde_json::Value::String(e.to_string())),
        ).print();
        return Err(e.into());
    }

    Ok(())
}

fn format_value_for_sql(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(s) => {
            // Escapar caracteres especiales para SQL
            let escaped = s.replace("'", "''").replace("\\", "\\\\");
            format!("'{}'", escaped)
        }
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        serde_json::Value::Null => "NULL".to_string(),
        serde_json::Value::Array(arr) => {
            let values: Vec<String> = arr.iter().map(format_value_for_sql).collect();
            format!("({})", values.join(", "))
        }
        _ => "NULL".to_string(),  // Cambiar * => por _ =>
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
            if signal::kill(pid, Signal::from_c_int(0).unwrap()).is_ok() {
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
            
            match operator.as_str() {
                "IS NULL" | "IS NOT NULL" => {
                    condition_text = format!("{} {}", column, operator);
                    valid_condition = true;
                }
                "BETWEEN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        if values.len() == 2 {
                            condition_text = format!("{} BETWEEN {} AND {}", 
                                column, 
                                format_value_for_sql(&values[0]), 
                                format_value_for_sql(&values[1])
                            );
                            valid_condition = true;
                        }
                    }
                }
                "IN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        let formatted_values: Vec<String> = values.iter()
                            .map(format_value_for_sql)
                            .collect();
                        condition_text = format!("{} IN ({})", column, formatted_values.join(", "));
                        valid_condition = true;
                    }
                }
                _ => {
                    if let Some(ref value) = condition.value {
                        condition_text = format!("{} {} {}", column, operator, format_value_for_sql(value));
                        valid_condition = true;
                    }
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

fn build_joins_clause(joins: &[JoinCondition]) -> String {
    if joins.is_empty() {
        return String::new();
    }
    
    let mut clause = String::new();
    for join in joins {
        clause.push_str(&format!(" {} JOIN {} ON {} {} {}",
            join.join_type,
            join.table,
            join.on.column1,
            join.on.operator,
            join.on.column2
        ));
    }
    
    clause
}

fn build_order_by_clause(order_by: &[OrderBy]) -> String {
    if order_by.is_empty() {
        return String::new();
    }
    
    let clauses: Vec<String> = order_by.iter()
        .map(|ob| format!("{} {}", ob.column, ob.direction))
        .collect();
    
    format!(" ORDER BY {}", clauses.join(", "))
}

fn build_group_by_clause(group_by: &[String]) -> String {
    if group_by.is_empty() {
        return String::new();
    }
    
    format!(" GROUP BY {}", group_by.join(", "))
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

fn translate_dml_to_sql(dml: &DMLQuery, motor: &str) -> Result<String> {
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
                query.push_str(&dml.columns.join(", "));
            }
            
            // FROM clause
            query.push_str(&format!(" FROM {}", dml.table));
            
            // JOIN clauses
            query.push_str(&build_joins_clause(&dml.joins));
            
            // WHERE clause
            let where_clause = build_where_clause(&dml.where_conditions, motor);
            if !where_clause.is_empty() {
                query.push_str(&format!(" WHERE {}", where_clause));
            }
            
            // GROUP BY clause
            query.push_str(&build_group_by_clause(&dml.group_by));
            
            // ORDER BY clause
            query.push_str(&build_order_by_clause(&dml.order_by));
            
            // LIMIT clause
            query.push_str(&build_limit_clause(dml.limit, dml.offset, motor));
            
            Ok(query)
        }
        "insert" => {
            if let Some(serde_json::Value::Array(data_array)) = &dml.data {
                if data_array.is_empty() {
                    return Err(anyhow::anyhow!("No data provided for insert"));
                }

                let mut query = format!("INSERT INTO {} ", dml.table);

                // Get columns from first record and add uuid column
                if let Some(serde_json::Value::Object(first_record)) = data_array.first() {
                    let mut columns: Vec<String> = first_record.keys().cloned().collect();

                    // Add uuid column if not already present
                    if !columns.contains(&"uuid".to_string()) {
                        columns.insert(0, "uuid".to_string());
                    }

                    query.push_str(&format!("({}) VALUES ", columns.join(", ")));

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
                                    values.push(format_value_for_sql(&uuid_value));
                                } else {
                                    values.push(format_value_for_sql(obj.get(col).unwrap_or(&serde_json::Value::Null)));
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
                let mut query = format!("UPDATE {} SET ", dml.table);
                
                let set_clauses: Vec<String> = data_obj.iter()
                    .map(|(key, value)| format!("{} = {}", key, format_value_for_sql(value)))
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
            let mut query = format!("DELETE FROM {}", dml.table);
            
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

fn build_mongodb_filter(conditions: &[WhereCondition]) -> Result<serde_json::Value> {
    if conditions.is_empty() {
        return Ok(serde_json::Value::Object(serde_json::Map::new()));
    }
    
    let mut and_conditions = Vec::new();
    let mut or_conditions = Vec::new();
    
    for condition in conditions {
        if condition.is_group {
            if let Some(ref sub_conditions) = condition.conditions {
                let sub_filter = build_mongodb_filter(sub_conditions)?;
                if condition.condition_type == "OR" {
                    or_conditions.push(sub_filter);
                } else {
                    and_conditions.push(sub_filter);
                }
            }
        } else {
            let column = condition.column.as_ref()
                .ok_or_else(|| anyhow::anyhow!("Column name is required"))?;
            let operator = condition.operator.as_ref()
                .ok_or_else(|| anyhow::anyhow!("Operator is required"))?;
            
            let mongo_condition = match operator.as_str() {
                "=" => condition.value.clone().unwrap_or(serde_json::Value::Null),
                ">" => serde_json::json!({ "$gt": condition.value }),
                "<" => serde_json::json!({ "$lt": condition.value }),
                ">=" => serde_json::json!({ "$gte": condition.value }),
                "<=" => serde_json::json!({ "$lte": condition.value }),
                "!=" | "<>" => serde_json::json!({ "$ne": condition.value }),
                "IN" => serde_json::json!({ "$in": condition.value }),
                "BETWEEN" => {
                    if let Some(serde_json::Value::Array(values)) = &condition.value {
                        if values.len() == 2 {
                            serde_json::json!({ "$gte": values[0], "$lte": values[1] })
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
            
            let field_condition = serde_json::json!({ column: mongo_condition });
            
            if condition.condition_type == "OR" {
                or_conditions.push(field_condition);
            } else {
                and_conditions.push(field_condition);
            }
        }
    }
    
    // Simplificar la lógica de combinación
    match (and_conditions.len(), or_conditions.len()) {
        (0, 0) => Ok(serde_json::Value::Object(serde_json::Map::new())),
        (1, 0) => Ok(and_conditions.into_iter().next().unwrap()),
        (0, 1) => Ok(or_conditions.into_iter().next().unwrap()),
        (_, 0) => Ok(serde_json::json!({ "$and": and_conditions })),
        (0, _) => Ok(serde_json::json!({ "$or": or_conditions })),
        (_, _) => Ok(serde_json::json!({ 
            "$and": [
                serde_json::json!({ "$and": and_conditions }),
                serde_json::json!({ "$or": or_conditions })
            ]
        })),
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

async fn execute_dml_query(dml_json: &str, pool: &DatabasePool) -> Result<QueryResult> {
    let mut dml: DMLQuery = serde_json::from_str(dml_json)
        .with_context(|| "Failed to parse DML JSON")?;

    println!("📊 Executing {} query on table: {}", dml.query_type, dml.table);

    let result = match pool {
        DatabasePool::MySql(pool) => execute_mysql_query(&mut dml, pool).await,
        DatabasePool::Postgres(pool) => execute_postgresql_query(&mut dml, pool).await,
        DatabasePool::Sqlite(pool) => execute_sqlite_query(&mut dml, pool).await,
        DatabasePool::MongoDB(db) => execute_mongodb_query(&dml, db).await,
    };
    
    match result {
        Ok(query_result) => Ok(query_result),
        Err(e) => {
            let motor = match pool {
                DatabasePool::MySql(_) => "mysql",
                DatabasePool::Postgres(_) => "postgresql",
                DatabasePool::Sqlite(_) => "sqlite",
                DatabasePool::MongoDB(_) => "mongodb",
            };
            let formatted_error = format_database_error(&e, motor);
            Err(anyhow::anyhow!(formatted_error))
        }
    }
}

async fn execute_mysql_query(dml: &mut DMLQuery, pool: &Pool<MySql>) -> Result<QueryResult> {
    let query = translate_dml_to_sql(dml, "mysql")?;
    println!("🔍 Generated MySQL query: {}", query);

    match dml.query_type.as_str() {
        "select" => {
            let rows = sqlx::query(&query).fetch_all(pool).await?;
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
        "insert" => {
            // Extraer y agregar UUIDs al DML
            let uuids = extract_and_add_uuids_to_dml(dml);

            let _result = sqlx::query(&query).execute(pool).await?;

            // Obtener los registros insertados usando los UUIDs
            if !uuids.is_empty() {
                let uuid_placeholders: Vec<String> = uuids.iter().map(|_| "?".to_string()).collect();
                let select_query = format!(
                    "SELECT * FROM {} WHERE uuid IN ({})",
                    dml.table,
                    uuid_placeholders.join(", ")
                );

                let mut query_builder = sqlx::query(&select_query);
                for uuid in &uuids {
                    query_builder = query_builder.bind(uuid);
                }

                let rows = query_builder.fetch_all(pool).await?;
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
                    message: "Records inserted successfully".to_string(),
                })
            } else {
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({"affected_rows": "Insert executed successfully"})],
                    message: "Insert executed successfully".to_string(),
                })
            }
        }
        "update" | "delete" => {
            let result = sqlx::query(&query).execute(pool).await?;

            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": result.rows_affected()})],
                message: "Query executed successfully".to_string(),
            })
        }
        _ => Err(anyhow::anyhow!("Unsupported query type")),
    }
}

async fn execute_postgresql_query(dml: &mut DMLQuery, pool: &Pool<Postgres>) -> Result<QueryResult> {
    let mut query = translate_dml_to_sql(dml, "postgresql")?;

    match dml.query_type.as_str() {
        "select" => {
            println!("🔍 Generated PostgreSQL query: {}", query);
            let rows = sqlx::query(&query).fetch_all(pool).await?;
            let mut data = Vec::new();

            for row in rows {
                let mut record = serde_json::Map::new();
                for (i, column) in row.columns().iter().enumerate() {
                    let column_name = column.name();
                    let value = convert_postgresql_value(&row, i);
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
            // Extraer y agregar UUIDs al DML
            let _uuids = extract_and_add_uuids_to_dml(dml);

            // Para PostgreSQL, modificar query para devolver los registros insertados
            query.push_str(" RETURNING *");
            println!("🔍 Generated PostgreSQL query: {}", query);

            let rows = sqlx::query(&query).fetch_all(pool).await?;
            let mut data = Vec::new();

            for row in rows {
                let mut record = serde_json::Map::new();
                for (i, column) in row.columns().iter().enumerate() {
                    let column_name = column.name();
                    let value = convert_postgresql_value(&row, i);
                    record.insert(column_name.to_string(), value);
                }
                data.push(serde_json::Value::Object(record));
            }

            Ok(QueryResult {
                success: true,
                data,
                message: "Records inserted successfully".to_string(),
            })
        }
        "update" | "delete" => {
            println!("🔍 Generated PostgreSQL query: {}", query);
            let result = sqlx::query(&query).execute(pool).await?;

            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": result.rows_affected()})],
                message: "Query executed successfully".to_string(),
            })
        }
        _ => Err(anyhow::anyhow!("Unsupported query type")),
    }
}

async fn execute_sqlite_query(dml: &mut DMLQuery, pool: &Pool<Sqlite>) -> Result<QueryResult> {
    let query = translate_dml_to_sql(dml, "sqlite")?;
    println!("🔍 Generated SQLite query: {}", query);

    match dml.query_type.as_str() {
        "select" => {
            let rows = sqlx::query(&query).fetch_all(pool).await?;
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
            // Extraer y agregar UUIDs al DML
            let uuids = extract_and_add_uuids_to_dml(dml);

            let _result = sqlx::query(&query).execute(pool).await?;

            // Obtener los registros insertados usando los UUIDs
            if !uuids.is_empty() {
                let uuid_placeholders: Vec<String> = uuids.iter().map(|_| "?".to_string()).collect();
                let select_query = format!(
                    "SELECT * FROM {} WHERE uuid IN ({})",
                    dml.table,
                    uuid_placeholders.join(", ")
                );

                let mut query_builder = sqlx::query(&select_query);
                for uuid in &uuids {
                    query_builder = query_builder.bind(uuid);
                }

                let rows = query_builder.fetch_all(pool).await?;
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
                    message: "Records inserted successfully".to_string(),
                })
            } else {
                Ok(QueryResult {
                    success: true,
                    data: vec![serde_json::json!({"affected_rows": "Insert executed successfully"})],
                    message: "Insert executed successfully".to_string(),
                })
            }
        }
        "update" | "delete" => {
            let result = sqlx::query(&query).execute(pool).await?;

            Ok(QueryResult {
                success: true,
                data: vec![serde_json::json!({"affected_rows": result.rows_affected()})],
                message: "Query executed successfully".to_string(),
            })
        }
        _ => Err(anyhow::anyhow!("Unsupported query type")),
    }
}

async fn execute_mongodb_query(dml: &DMLQuery, db: &Database) -> Result<QueryResult> {
    let collection = db.collection::<mongodb::bson::Document>(&dml.table);
    
    match dml.query_type.as_str() {
        "select" => {
            let filter = if !dml.where_conditions.is_empty() {
                build_mongodb_filter(&dml.where_conditions)?
            } else {
                serde_json::json!({})
            };
            
            let filter_doc: mongodb::bson::Document = serde_json::from_str(&filter.to_string())?;
            let mut cursor = collection.find(filter_doc).await?;
            
            let mut data = Vec::new();
            while cursor.advance().await? {
                let doc = cursor.current();
                let json_value: serde_json::Value = serde_json::to_string(&doc)
                    .map_err(|e| anyhow::anyhow!("Failed to convert BSON to JSON: {}", e))
                    .and_then(|s| serde_json::from_str(&s)
                        .map_err(|e| anyhow::anyhow!("Failed to parse JSON: {}", e)))?;
                data.push(json_value);
            }
            
            Ok(QueryResult {
                success: true,
                data,
                message: "Query executed successfully".to_string(),
            })
        }
        _ => Err(anyhow::anyhow!("MongoDB operations not fully implemented")),
    }
}

// Función para convertir valores de SQLite
fn convert_sqlite_value(row: &sqlx::sqlite::SqliteRow, index: usize) -> serde_json::Value {
    use sqlx::Row;
    
    // Primero intentar obtener el valor como diferentes tipos
    if let Ok(value) = row.try_get::<Option<i64>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::Number(v.into()),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<f64>, _>(index) {
        return match value {
            Some(v) => serde_json::Number::from_f64(v)
                .map(serde_json::Value::Number)
                .unwrap_or(serde_json::Value::Null),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<String>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::String(v),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<bool>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::Bool(v),
            None => serde_json::Value::Null,
        };
    }
    
    // Si no se puede convertir a ningún tipo conocido, devolver null
    serde_json::Value::Null
}

// Función para convertir valores de MySQL
fn convert_mysql_value(row: &sqlx::mysql::MySqlRow, index: usize) -> serde_json::Value {
    use sqlx::Row;
    
    if let Ok(value) = row.try_get::<Option<i64>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::Number(v.into()),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<f64>, _>(index) {
        return match value {
            Some(v) => serde_json::Number::from_f64(v)
                .map(serde_json::Value::Number)
                .unwrap_or(serde_json::Value::Null),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<String>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::String(v),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<bool>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::Bool(v),
            None => serde_json::Value::Null,
        };
    }
    
    serde_json::Value::Null
}

// Función para convertir valores de PostgreSQL
fn convert_postgresql_value(row: &sqlx::postgres::PgRow, index: usize) -> serde_json::Value {
    use sqlx::Row;
    
    if let Ok(value) = row.try_get::<Option<i64>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::Number(v.into()),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<f64>, _>(index) {
        return match value {
            Some(v) => serde_json::Number::from_f64(v)
                .map(serde_json::Value::Number)
                .unwrap_or(serde_json::Value::Null),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<String>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::String(v),
            None => serde_json::Value::Null,
        };
    }
    
    if let Ok(value) = row.try_get::<Option<bool>, _>(index) {
        return match value {
            Some(v) => serde_json::Value::Bool(v),
            None => serde_json::Value::Null,
        };
    }
    
    serde_json::Value::Null
}

async fn run_daemon(args: Args) -> Result<()> {
    println!("🔄 Running as daemon process...");
    println!("📋 Process ID: {}", process::id());
    println!("🏷️  Process Name: {}", args.id);
    
    // Conectar a la base de datos
    let _pool = match DatabasePool::connect(&args).await {
        Ok(pool) => {
            let response = ProcessResponse::new(
                200,
                "Database connection established",
                None
            );
            response.print();
            pool
        }
        Err(e) => {
            let response = ProcessResponse::new(
                500,
                "[error] Failed to connect to database.\n[help] Check configuration, service status, network, or credentials.",
                Some(serde_json::Value::String(e.to_string()))
            );
            response.print();
            return Err(e);
        }
    };
    
    // Guardar información del proceso
    save_process_info(&args)?;
    
    // Esperar señales de terminación (solo en Unix)
    #[cfg(unix)]
    {
        let mut sigterm = signal::unix::signal(signal::unix::SignalKind::terminate())?;
        let mut sigint = signal::unix::signal(signal::unix::SignalKind::interrupt())?;
        
        tokio::select! {
            _ = sigterm.recv() => {
                println!("📡 Received SIGTERM, shutting down gracefully...");
            }
            _ = sigint.recv() => {
                println!("📡 Received SIGINT, shutting down gracefully...");
            }
        }
    }
    
    // En Windows, simplemente esperar Ctrl+C
    #[cfg(windows)]
    {
        tokio::signal::ctrl_c().await?;
        println!("📡 Received Ctrl+C, shutting down gracefully...");
    }
    
    // Remover del registro
    remove_process_from_registry(&args.id)?;
    println!("🧹 Process removed from registry");
    
    Ok(())
}

fn kill_process_by_id(id: &str) -> Result<()> {
    if let Some(process_info) = find_process_by_id(id)? {
        println!("🔍 Found process {} with PID: {}", id, process_info.pid);
        
        #[cfg(unix)]
        {
            use nix::sys::signal::{self, Signal};
            use nix::unistd::Pid;
            
            let pid = Pid::from_raw(process_info.pid as i32);
            
            if let Err(e) = signal::kill(pid, Signal::SIGTERM) {
                let msg = format!("[warning] Failed to send SIGTERM to process {}. Trying SIGKILL...", process_info.pid);
                ProcessResponse::new(600, &msg, Some(serde_json::Value::String(e.to_string()))).print();
                
                // Si SIGTERM falla, intentar SIGKILL
                if let Err(e) = signal::kill(pid, Signal::SIGKILL) {
                    let msg = format!("[warning] Failed to kill process {} with SIGKILL. Process may already be terminated.", process_info.pid);
                    ProcessResponse::new(600, &msg, Some(serde_json::Value::String(e.to_string()))).print();
                    // No retornamos error aquí, continuamos con la limpieza del registro
                }
            }
        }
        
        #[cfg(windows)]
        {
            use std::process::Command;
            
            let output = Command::new("taskkill")
                .args(["/PID", &process_info.pid.to_string(), "/F"])
                .output()
                .with_context(|| format!("Failed to kill process {}", process_info.pid))?;
            
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let msg = format!("[warning] Failed to kill process {} using taskkill. Process may already be terminated.", process_info.pid);
                ProcessResponse::new(600, &msg, Some(serde_json::Value::String(stderr.to_string()))).print();
                // No retornamos error aquí, continuamos con la limpieza del registro
            }
        }
        
        // Remover del registro
        remove_process_from_registry(id)?;       
        let msg = format!("Process {} (PID: {}) terminated", id, process_info.pid);
        ProcessResponse::new(200, &msg, None).print();
        println!("🧹 Process removed from registry");
    } else {
        let msg = format!("[warning] Process with ID '{}' not found", id);
        ProcessResponse::new(600, &msg, None).print();
    }
    
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = Args::parse();
    
    // Validar argumentos basados en el tipo de base de datos
    args.validate()?;
    println!("🚀 DBCube Query Engine starting...");
    println!("🏷️  Process ID: {}", args.id);
    println!("🗄️  Database name: {}", args.database);
    println!("🔧 Database type: {}", args.motor);
    
    if args.motor != "sqlite" {
        println!("🌐 Host: {}", args.host.as_ref().unwrap());
        println!("🔌 Port: {}", args.port.unwrap());
        println!("👤 User: {}", args.user.as_ref().unwrap());
    }

    match args.action.as_str() {
        "connect" => {
            println!("🔌 Connecting to database...");
            run_daemon(args).await?;
        }

        "disconnect" => {
            println!("🔌 Disconnecting to database...");
            kill_process_by_id(&args.id)?;
        }
        "execute" => {
            if let Some(dml_json) = &args.dml {
                let pool = DatabasePool::connect(&args).await?;
                
                match execute_dml_query(dml_json, &pool).await {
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
        "list" => {
            println!("📋 Active DBCube processes:");
            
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