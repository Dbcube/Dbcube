use anyhow::Result;
use clap::Parser;
use rusqlite::{Connection, Row, params_from_iter};
use serde::{Deserialize, Serialize};
use std::io::{self, Write};

#[derive(Parser, Debug)]
#[command(name = "sqlite-engine")]
#[command(about = "DBCube SQLite Engine - Ultra-fast SQLite operations")]
pub struct Args {
    #[arg(long)]
    action: String,
    
    #[arg(long)]
    database: String,
    
    #[arg(long)]
    query: Option<String>,
    
    #[arg(long)]
    params: Option<String>, // JSON array of parameters
}

#[derive(Serialize, Deserialize, Debug)]
struct QueryResult {
    status: String,
    message: String,
    data: Option<serde_json::Value>,
}

#[derive(Serialize, Deserialize, Debug)]
struct RunResult {
    changes: usize,
    #[serde(rename = "lastID")]
    last_id: i64,
}

impl QueryResult {
    fn success(message: &str, data: Option<serde_json::Value>) -> Self {
        Self {
            status: "success".to_string(),
            message: message.to_string(),
            data,
        }
    }
    
    fn error(message: &str) -> Self {
        Self {
            status: "error".to_string(),
            message: message.to_string(),
            data: None,
        }
    }
    
    fn print(&self) {
        println!("{}", serde_json::to_string(self).unwrap());
        io::stdout().flush().unwrap();
    }
}

fn row_to_json(row: &Row) -> Result<serde_json::Value> {
    let mut map = serde_json::Map::new();
    let column_count = row.as_ref().column_count();
    
    for i in 0..column_count {
        let column_name = row.as_ref().column_name(i)?;
        let value = match row.get_ref(i)? {
            rusqlite::types::ValueRef::Null => serde_json::Value::Null,
            rusqlite::types::ValueRef::Integer(i) => serde_json::Value::Number(i.into()),
            rusqlite::types::ValueRef::Real(f) => {
                serde_json::Number::from_f64(f)
                    .map(serde_json::Value::Number)
                    .unwrap_or(serde_json::Value::Null)
            }
            rusqlite::types::ValueRef::Text(s) => {
                serde_json::Value::String(String::from_utf8_lossy(s).to_string())
            }
            rusqlite::types::ValueRef::Blob(b) => {
                // Convert blob to base64 string
                serde_json::Value::String(base64_encode(b))
            }
        };
        map.insert(column_name.to_string(), value);
    }
    
    Ok(serde_json::Value::Object(map))
}

fn base64_encode(data: &[u8]) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::new();
    
    for chunk in data.chunks(3) {
        let b1 = chunk[0] as u32;
        let b2 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b3 = chunk.get(2).copied().unwrap_or(0) as u32;
        
        let combined = (b1 << 16) | (b2 << 8) | b3;
        
        result.push(CHARS[((combined >> 18) & 0x3F) as usize] as char);
        result.push(CHARS[((combined >> 12) & 0x3F) as usize] as char);
        result.push(if chunk.len() > 1 { CHARS[((combined >> 6) & 0x3F) as usize] as char } else { '=' });
        result.push(if chunk.len() > 2 { CHARS[(combined & 0x3F) as usize] as char } else { '=' });
    }
    
    result
}

fn execute_query_with_params(conn: &Connection, sql: &str, params_json: Option<&str>) -> Result<QueryResult> {
    let params: Vec<serde_json::Value> = if let Some(params_str) = params_json {
        serde_json::from_str(params_str)?
    } else {
        Vec::new()
    };
    
    // Convert JSON values to rusqlite parameters
    let rusqlite_params: Vec<rusqlite::types::Value> = params.into_iter().map(|v| {
        match v {
            serde_json::Value::Null => rusqlite::types::Value::Null,
            serde_json::Value::Bool(b) => rusqlite::types::Value::Integer(if b { 1 } else { 0 }),
            serde_json::Value::Number(n) => {
                if let Some(i) = n.as_i64() {
                    rusqlite::types::Value::Integer(i)
                } else if let Some(f) = n.as_f64() {
                    rusqlite::types::Value::Real(f)
                } else {
                    rusqlite::types::Value::Null
                }
            }
            serde_json::Value::String(s) => rusqlite::types::Value::Text(s),
            _ => rusqlite::types::Value::Null,
        }
    }).collect();
    
    let trimmed_sql = sql.trim().to_lowercase();
    let is_select = trimmed_sql.starts_with("select") || trimmed_sql.starts_with("pragma");
    
    if is_select {
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt.query_map(params_from_iter(rusqlite_params.iter()), |row| {
            row_to_json(row).map_err(|e| rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_MISUSE), Some(e.to_string())))
        })?;
        
        let mut results = Vec::new();
        for row_result in rows {
            results.push(row_result?);
        }
        
        Ok(QueryResult::success(
            "Query executed successfully",
            Some(serde_json::Value::Array(results)),
        ))
    } else {
        let mut stmt = conn.prepare(sql)?;
        let changes = stmt.execute(params_from_iter(rusqlite_params.iter()))?;
        let last_id = conn.last_insert_rowid();
        
        let run_result = RunResult {
            changes,
            last_id,
        };
        
        Ok(QueryResult::success(
            "Query executed successfully",
            Some(serde_json::to_value(run_result)?),
        ))
    }
}

fn execute_multiple_queries(conn: &Connection, sql: &str) -> Result<QueryResult> {
    let commands: Vec<&str> = sql.split(';')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    
    let mut results = Vec::new();
    
    for command in commands {
        let trimmed = command.to_lowercase();
        let is_select = trimmed.starts_with("select") || trimmed.starts_with("pragma");
        
        if is_select {
            let mut stmt = conn.prepare(command)?;
            let rows = stmt.query_map([], |row| {
                row_to_json(row).map_err(|e| rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_MISUSE), Some(e.to_string())))
            })?;
            
            let mut query_results = Vec::new();
            for row_result in rows {
                query_results.push(row_result?);
            }
            results.push(serde_json::Value::Array(query_results));
        } else {
            let changes = conn.execute(command, [])?;
            let last_id = conn.last_insert_rowid();
            
            let run_result = RunResult {
                changes,
                last_id,
            };
            results.push(serde_json::to_value(run_result)?);
        }
    }
    
    let final_result = if results.len() == 1 {
        results.into_iter().next().unwrap()
    } else {
        serde_json::Value::Array(results)
    };
    
    Ok(QueryResult::success(
        "Query executed successfully",
        Some(final_result),
    ))
}

fn check_database_exists(db_path: &str) -> bool {
    std::path::Path::new(db_path).exists()
}

fn main() -> Result<()> {
    let args = Args::parse();
    
    match args.action.as_str() {
        "connect" => {
            match Connection::open(&args.database) {
                Ok(_) => {
                    QueryResult::success("Connected to database", None).print();
                }
                Err(e) => {
                    QueryResult::error(&format!("Failed to connect: {}", e)).print();
                }
            }
        }
        "query" => {
            if let Some(sql) = &args.query {
                match Connection::open(&args.database) {
                    Ok(conn) => {
                        let result = if args.params.is_some() {
                            execute_query_with_params(&conn, sql, args.params.as_deref())
                        } else {
                            execute_multiple_queries(&conn, sql)
                        };
                        
                        match result {
                            Ok(query_result) => query_result.print(),
                            Err(e) => QueryResult::error(&format!("Query failed: {}", e)).print(),
                        }
                    }
                    Err(e) => {
                        QueryResult::error(&format!("Failed to connect: {}", e)).print();
                    }
                }
            } else {
                QueryResult::error("No query provided").print();
            }
        }
        "exists" => {
            let exists = check_database_exists(&args.database);
            QueryResult::success(
                "Database existence checked",
                Some(serde_json::Value::Bool(exists)),
            ).print();
        }
        _ => {
            QueryResult::error("Unknown action").print();
        }
    }
    
    Ok(())
}