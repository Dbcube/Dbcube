use anyhow::Result;
use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use uuid::Uuid;

pub struct SeederProcessor {
    database_type: String,
}

#[derive(Debug)]
struct CubeData {
    database: Option<String>,
    table: String,
    fields: Vec<String>,
    dataset: Vec<Vec<String>>,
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
    }
}

impl SeederProcessor {
    pub fn new(database_type: String) -> Self {
        SeederProcessor { database_type }
    }

    pub fn execute_seeder(&self, cube_file_path: &str) -> Result<Vec<String>> {
        let cube_data = self.parse_cube_file(cube_file_path)?;
        self.generate_seeder_queries(&cube_data)
    }

    fn parse_cube_file(&self, file_path: &str) -> Result<CubeData> {
        let content = fs::read_to_string(file_path)
            .map_err(|e| anyhow::anyhow!("Failed to read cube file '{}': {}", file_path, e))?;

        let database = self.extract_database(&content);
        let table = self.extract_table(&content)?;
        let fields = self.extract_fields(&content)?;
        let dataset = self.extract_dataset(&content)?;

        Ok(CubeData {
            database,
            table,
            fields,
            dataset,
        })
    }

    fn extract_database(&self, content: &str) -> Option<String> {
        let re = Regex::new(r#"@database\s*\(\s*"([^"]+)"\s*\)"#).unwrap();
        if let Some(caps) = re.captures(content) {
            Some(caps[1].to_string())
        } else {
            None
        }
    }

    fn extract_table(&self, content: &str) -> Result<String> {
        let re = Regex::new(r#"@table\s*\(\s*"([^"]+)"\s*\)"#).unwrap();
        if let Some(caps) = re.captures(content) {
            Ok(caps[1].to_string())
        } else {
            Err(anyhow::anyhow!("No @table directive found in cube file"))
        }
    }

    fn extract_fields(&self, content: &str) -> Result<Vec<String>> {
        let re = Regex::new(r#"@fields\s*\(\s*([^)]+)\s*\)"#).unwrap();
        if let Some(caps) = re.captures(content) {
            let fields_str = &caps[1];
            let fields: Vec<String> = fields_str
                .split(',')
                .map(|field| {
                    field
                        .trim()
                        .trim_matches('"')
                        .trim_matches('\'')
                        .to_string()
                })
                .collect();

            if fields.is_empty() {
                return Err(anyhow::anyhow!("No fields found in @fields directive"));
            }

            Ok(fields)
        } else {
            Err(anyhow::anyhow!("No @fields directive found in cube file"))
        }
    }

    fn extract_dataset(&self, content: &str) -> Result<Vec<Vec<String>>> {
        // Locate @dataset and its opening '('
        let dataset_pos = match content.find("@dataset") {
            Some(p) => p,
            None => {
                let response = ProcessResponse::new(
                    404,
                    "[error] No @dataset directive found in cube file",
                    None,
                );
                response.print();
                return Err(anyhow::anyhow!("No @dataset directive found in cube file"));
            }
        };

        let search_from = dataset_pos + "@dataset".len();
        let offset = match content[search_from..].find('(') {
            Some(p) => p,
            None => {
                let response = ProcessResponse::new(
                    404,
                    "[error] No @dataset directive found in cube file",
                    None,
                );
                response.print();
                return Err(anyhow::anyhow!("Malformed @dataset directive"));
            }
        };
        let inner_start = search_from + offset + 1;

        let chars: Vec<char> = content[inner_start..].chars().collect();
        let mut i = 0;
        let mut dataset: Vec<Vec<String>> = Vec::new();

        while i < chars.len() {
            match chars[i] {
                ' ' | '\t' | '\n' | '\r' | ',' => { i += 1; }
                ')' | ';' => break, // closing paren of @dataset
                '(' => {
                    i += 1; // consume opening '(' of row
                    let row = parse_row_values(&chars, &mut i);
                    if !row.is_empty() {
                        dataset.push(row);
                    }
                }
                _ => { i += 1; }
            }
        }

        if dataset.is_empty() {
            let response =
                ProcessResponse::new(400, "[error] No data found in @dataset directive", None);
            response.print();
            return Err(anyhow::anyhow!("No data found in @dataset directive"));
        }

        Ok(dataset)
    }

    fn generate_seeder_queries(&self, cube_data: &CubeData) -> Result<Vec<String>> {
        let mut queries = Vec::new();

        // Agregar query de uso de base de datos si está especificada
        if let Some(database) = &cube_data.database {
            if let Some(use_query) = self.generate_use_database_query(database)? {
                queries.push(use_query);
            }
        }

        // Generar queries de inserción
        for row in &cube_data.dataset {
            if row.len() != cube_data.fields.len() {
                return Err(anyhow::anyhow!(
                    "Mismatch between fields count ({}) and row values count ({})",
                    cube_data.fields.len(),
                    row.len()
                ));
            }

            let query = self.generate_insert_query(&cube_data.table, &cube_data.fields, row)?;
            queries.push(query);
        }

        Ok(queries)
    }

    fn generate_use_database_query(&self, database: &str) -> Result<Option<String>> {
        match self.database_type.as_str() {
            "sqlite" => {
                // SQLite no tiene USE DATABASE, retornar None
                Ok(None)
            }
            "mysql" => {
                // MySQL no soporta USE en prepared statements
                // La base de datos debe seleccionarse al conectar
                // Retornar None para no ejecutar ninguna query
                Ok(None)
            }
            "postgresql" => {
                // PostgreSQL no permite cambiar de base dentro de una sesión y
                // `\c` es un meta-comando del cliente psql, no SQL (el servidor
                // responde `syntax error at or near "\"`). La base ya se
                // selecciona al conectar (connect_to_main_database usa
                // args.database), igual que en MySQL → no emitir ninguna query.
                let _ = database;
                Ok(None)
            }
            "mongodb" => Ok(Some(format!("use {};", database))),
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                self.database_type
            )),
        }
    }

    fn generate_insert_query(
        &self,
        table: &str,
        fields: &[String],
        values: &[String],
    ) -> Result<String> {
        match self.database_type.as_str() {
            "sqlite" | "mysql" | "postgresql" => {
                // Preparar campos y valores con UUID automático
                let mut final_fields = fields.to_vec();
                let mut final_values = values.to_vec();

                // Agregar UUID al inicio si no existe
                if !final_fields.contains(&"uuid".to_string()) {
                    final_fields.insert(0, "uuid".to_string());
                    final_values.insert(0, Uuid::new_v4().to_string());
                }

                let formatted_values: Vec<String> = final_values
                    .iter()
                    .map(|v| self.format_value_for_sql(v))
                    .collect();

                let (escaped_table, escaped_fields) = if self.database_type == "mysql" {
                    let et = format!("`{}`", table);
                    let ef: Vec<String> = final_fields.iter().map(|f| format!("`{}`", f)).collect();
                    (et, ef)
                } else {
                    (table.to_string(), final_fields.clone())
                };

                Ok(format!(
                    "INSERT INTO {} ({}) VALUES ({});",
                    escaped_table,
                    escaped_fields.join(", "),
                    formatted_values.join(", ")
                ))
            }
            "mongodb" => {
                // Preparar campos y valores con UUID automático para MongoDB
                let mut final_fields = fields.to_vec();
                let mut final_values = values.to_vec();

                // Agregar UUID si no existe
                if !final_fields.contains(&"uuid".to_string()) {
                    final_fields.insert(0, "uuid".to_string());
                    final_values.insert(0, Uuid::new_v4().to_string());
                }

                // Comando estructurado que el ejecutor corre con el driver
                // (la sintaxis shell `db.X.insertOne(...)` no es ejecutable)
                let mut doc = serde_json::Map::new();
                for (field, value) in final_fields.iter().zip(final_values.iter()) {
                    doc.insert(field.clone(), serde_json::Value::String(value.clone()));
                }
                let op = serde_json::json!({
                    "dbcube_op": "insertMany",
                    "collection": table,
                    "documents": [doc]
                });
                Ok(op.to_string())
            }
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                self.database_type
            )),
        }
    }

    fn format_value_for_sql(&self, value: &str) -> String {
        // Escapar comillas simples y envolver en comillas.
        // MySQL trata '\' como carácter de escape por defecto, así que también
        // hay que duplicarlo: sin esto, un valor como `\'` rompe el quoting.
        let escaped = if self.database_type == "mysql" {
            value.replace('\\', "\\\\").replace('\'', "''")
        } else {
            value.replace('\'', "''")
        };
        format!("'{}'", escaped)
    }


    // Método para ejecutar múltiples archivos .cube
    pub fn execute_multiple_seeders(&self, cube_files: &[&str]) -> Result<Vec<String>> {
        let mut all_queries = Vec::new();

        for file_path in cube_files {
            let mut queries = self.execute_seeder(file_path)?;
            all_queries.append(&mut queries);
        }

        Ok(all_queries)
    }

    // Método para generar queries en batch (útil para mejor rendimiento)
    pub fn generate_batch_insert_queries(
        &self,
        cube_file_path: &str,
        batch_size: usize,
    ) -> Result<Vec<String>> {
        let cube_data = self.parse_cube_file(cube_file_path)?;
        let mut queries = Vec::new();

        // Agregar query de uso de base de datos si está especificada
        if let Some(database) = &cube_data.database {
            if let Some(use_query) = self.generate_use_database_query(database)? {
                queries.push(use_query);
            }
        }

        match self.database_type.as_str() {
            "sqlite" | "mysql" | "postgresql" => {
                // Preparar campos con UUID si no existe
                let mut final_fields = cube_data.fields.clone();
                if !final_fields.contains(&"uuid".to_string()) {
                    final_fields.insert(0, "uuid".to_string());
                }

                // Procesar en lotes
                for chunk in cube_data.dataset.chunks(batch_size) {
                    let mut values_list = Vec::new();

                    for row in chunk {
                        if row.len() != cube_data.fields.len() {
                            return Err(anyhow::anyhow!(
                                "Mismatch between fields count ({}) and row values count ({})",
                                cube_data.fields.len(),
                                row.len()
                            ));
                        }

                        // Preparar valores con UUID si no existe
                        let mut final_values = row.clone();
                        if !cube_data.fields.contains(&"uuid".to_string()) {
                            final_values.insert(0, Uuid::new_v4().to_string());
                        }

                        let formatted_values: Vec<String> =
                            final_values.iter().map(|v| self.format_value_for_sql(v)).collect();

                        values_list.push(format!("({})", formatted_values.join(", ")));
                    }

                    let (escaped_table, escaped_fields) = if self.database_type == "mysql" {
                        let et = format!("`{}`", cube_data.table);
                        let ef: Vec<String> = final_fields.iter().map(|f| format!("`{}`", f)).collect();
                        (et, ef)
                    } else {
                        (cube_data.table.clone(), final_fields.clone())
                    };

                    let batch_query = format!(
                        "INSERT INTO {} ({}) VALUES {};",
                        escaped_table,
                        escaped_fields.join(", "),
                        values_list.join(", ")
                    );

                    queries.push(batch_query);
                }
            }
            "mongodb" => {
                // Preparar campos con UUID si no existe para MongoDB
                let mut final_fields = cube_data.fields.clone();
                if !final_fields.contains(&"uuid".to_string()) {
                    final_fields.insert(0, "uuid".to_string());
                }

                // Para MongoDB, crear inserciones múltiples como comandos
                // estructurados que el ejecutor corre con el driver
                for chunk in cube_data.dataset.chunks(batch_size) {
                    let mut documents = Vec::new();

                    for row in chunk {
                        if row.len() != cube_data.fields.len() {
                            return Err(anyhow::anyhow!(
                                "Mismatch between fields count ({}) and row values count ({})",
                                cube_data.fields.len(),
                                row.len()
                            ));
                        }

                        // Preparar valores con UUID si no existe
                        let mut final_values = row.clone();
                        if !cube_data.fields.contains(&"uuid".to_string()) {
                            final_values.insert(0, Uuid::new_v4().to_string());
                        }

                        let mut doc = serde_json::Map::new();
                        for (field, value) in final_fields.iter().zip(final_values.iter()) {
                            doc.insert(field.clone(), serde_json::Value::String(value.clone()));
                        }
                        documents.push(serde_json::Value::Object(doc));
                    }

                    let op = serde_json::json!({
                        "dbcube_op": "insertMany",
                        "collection": cube_data.table,
                        "documents": documents
                    });
                    queries.push(op.to_string());
                }
            }
            _ => {
                return Err(anyhow::anyhow!(
                    "Unsupported database type: {}",
                    self.database_type
                ));
            }
        }

        Ok(queries)
    }

    // Método de utilidad para validar archivo .cube
    pub fn validate_cube_file(&self, cube_file_path: &str) -> Result<()> {
        if !Path::new(cube_file_path).exists() {
            return Err(anyhow::anyhow!(
                "Cube file does not exist: {}",
                cube_file_path
            ));
        }

        let cube_data = self.parse_cube_file(cube_file_path)?;

        // Validar que todos los rows tengan el mismo número de campos
        for (i, row) in cube_data.dataset.iter().enumerate() {
            if row.len() != cube_data.fields.len() {
                return Err(anyhow::anyhow!(
                    "Row {} has {} values but {} fields are defined",
                    i + 1,
                    row.len(),
                    cube_data.fields.len()
                ));
            }
        }

        println!("Cube file validation successful:");
        println!("  Database: {:?}", cube_data.database);
        println!("  Table: {}", cube_data.table);
        println!("  Fields: {:?}", cube_data.fields);
        println!("  Rows: {}", cube_data.dataset.len());

        Ok(())
    }
}

// Parses the values inside a row tuple ( ... ), advancing `i` past the closing ')'.
// Handles quoted strings correctly — parentheses inside quotes are not treated as delimiters.
fn parse_row_values(chars: &[char], i: &mut usize) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();

    while *i < chars.len() {
        match chars[*i] {
            ' ' | '\t' | '\n' | '\r' => { *i += 1; }
            ',' => { *i += 1; }
            ')' => { *i += 1; break; } // end of row tuple
            '"' | '\'' => {
                let q = chars[*i];
                *i += 1; // consume opening quote
                let mut s = String::new();
                while *i < chars.len() && chars[*i] != q {
                    s.push(chars[*i]);
                    *i += 1;
                }
                if *i < chars.len() { *i += 1; } // consume closing quote
                values.push(s);
            }
            _ => {
                // unquoted value: null, true, false, numbers
                let mut s = String::new();
                while *i < chars.len()
                    && chars[*i] != ','
                    && chars[*i] != ')'
                    && !chars[*i].is_whitespace()
                {
                    s.push(chars[*i]);
                    *i += 1;
                }
                if !s.is_empty() {
                    values.push(s);
                }
            }
        }
    }

    values
}

// Función de utilidad para usar el SeederProcessor
pub fn create_seeder_queries(database_type: &str, cube_file_path: &str) -> Result<Vec<String>> {
    let seeder = SeederProcessor::new(database_type.to_string());
    seeder.execute_seeder(cube_file_path)
}

pub fn create_batch_seeder_queries(
    database_type: &str,
    cube_file_path: &str,
    batch_size: usize,
) -> Result<Vec<String>> {
    let seeder = SeederProcessor::new(database_type.to_string());
    seeder.generate_batch_insert_queries(cube_file_path, batch_size)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn test_parse_cube_file() {
        let dir = tempdir().unwrap();
        let file_path = dir.path().join("test.cube");
        let mut file = File::create(&file_path).unwrap();

        writeln!(file, r#"@database("test");"#).unwrap();
        writeln!(file, r#"@table("users");"#).unwrap();
        writeln!(file, r#"@fields("name","last_name");"#).unwrap();
        writeln!(file, r#"@dataset("#).unwrap();
        writeln!(file, r#"    ("Albert", "Araya Cory"),"#).unwrap();
        writeln!(file, r#"    ("Omar", "Araya Villareal")"#).unwrap();
        writeln!(file, r#");"#).unwrap();

        let seeder = SeederProcessor::new("mysql".to_string());
        let result = seeder.parse_cube_file(file_path.to_str().unwrap());

        assert!(result.is_ok());
        let cube_data = result.unwrap();
        assert_eq!(cube_data.database, Some("test".to_string()));
        assert_eq!(cube_data.table, "users");
        assert_eq!(cube_data.fields, vec!["name", "last_name"]);
        assert_eq!(cube_data.dataset.len(), 2);
    }

    #[test]
    fn test_generate_mysql_queries() {
        let dir = tempdir().unwrap();
        let file_path = dir.path().join("test.cube");
        let mut file = File::create(&file_path).unwrap();

        writeln!(file, r#"@table("users");"#).unwrap();
        writeln!(file, r#"@fields("name","age");"#).unwrap();
        writeln!(file, r#"@dataset("#).unwrap();
        writeln!(file, r#"    ("John", "25")"#).unwrap();
        writeln!(file, r#");"#).unwrap();

        let seeder = SeederProcessor::new("mysql".to_string());
        let queries = seeder.execute_seeder(file_path.to_str().unwrap()).unwrap();

        assert_eq!(queries.len(), 1);
        // En MySQL tabla y columnas van escapadas con backticks: `users`, `uuid`...
        // (el test daba por buena la forma sin escapar y llevaba tiempo en rojo).
        assert!(
            queries[0].starts_with("INSERT INTO `users` (`uuid`, `name`, `age`) VALUES ('"),
            "query inesperada: {}",
            queries[0]
        );
        assert!(queries[0].contains("'John', '25'"), "query inesperada: {}", queries[0]);
        // El UUID se genera solo; basta con comprobar que ocupa la primera columna.
        assert!(
            queries[0].contains("VALUES ('") && queries[0].ends_with("');"),
            "query inesperada: {}",
            queries[0]
        );
    }
}
