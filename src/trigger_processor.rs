use anyhow::{anyhow, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UseStatement {
    pub use_type: String, // "export" or "default"
    pub variable: String,
    pub package: String,
    pub original: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriggerDefinition {
    pub trigger_type: String, // beforeAdd, afterAdd, etc.
    pub name: String,
    pub description: String,
    pub function: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ParsedTrigger {
    pub database: String,
    pub table: String,
    pub uses: Vec<UseStatement>,
    pub triggers: Vec<TriggerDefinition>,
    pub trigger_type: String, // "trigger"
}

pub struct TriggerProcessor {
    supported_triggers: Vec<String>,
}

impl TriggerProcessor {
    pub fn new() -> Self {
        Self {
            supported_triggers: vec![
                "beforeAdd".to_string(),
                "afterAdd".to_string(),
                "beforeUpdate".to_string(),
                "afterUpdate".to_string(),
                "beforeDelete".to_string(),
                "afterDelete".to_string(),
            ],
        }
    }

    /// Procesa un archivo de trigger y genera las consultas correspondientes, permitiendo especificar la ruta de salida de los archivos JS
    pub fn process_with_output(
        &self,
        trigger_path: &str,
        db_type: &str,
        mode: &str,
        output_dir: &str,
    ) -> Result<String> {
        // Leer el archivo
        let content = std::fs::read_to_string(trigger_path)
            .map_err(|e| anyhow!("Error reading trigger file: {}", e))?;

        // Parsear el contenido
        let parsed_trigger = self.parse_trigger(&content)?;

        // Validar que tengamos la información mínima
        if parsed_trigger.database.is_empty() {
            return Err(anyhow!("Database name is required (@database)"));
        }
        if parsed_trigger.table.is_empty() {
            return Err(anyhow!("Table name is required (@table)"));
        }
        if parsed_trigger.triggers.is_empty() {
            return Err(anyhow!("At least one trigger is required"));
        }

        // Generar consultas según el modo
        match mode {
            "fresh" => {
                self.generate_fresh_queries_with_output(&parsed_trigger, db_type, output_dir)
            }
            "refresh" => {
                self.generate_refresh_queries_with_output(&parsed_trigger, db_type, output_dir)
            }
            _ => Err(anyhow!("Invalid mode: {}. Use 'fresh' or 'refresh'", mode)),
        }
    }

    /// Parsea el contenido del archivo de trigger
    fn parse_trigger(&self, content: &str) -> Result<ParsedTrigger> {
        let mut database = String::new();
        let mut table = String::new();
        let mut uses = Vec::new();
        let mut triggers = Vec::new();

        // Extraer database
        let db_regex = Regex::new(r#"@database\s*\(\s*"([^"]+)"\s*\)\s*;"#)?;
        if let Some(captures) = db_regex.captures(content) {
            database = captures.get(1).unwrap().as_str().to_string();
        }

        // Extraer table
        let table_regex = Regex::new(r#"@table\s*\(\s*"([^"]+)"\s*\)\s*;"#)?;
        if let Some(captures) = table_regex.captures(content) {
            table = captures.get(1).unwrap().as_str().to_string();
        }

        // Extraer uses
        let use_regex = Regex::new(r"@use\s*\([^)]+\)\s*;")?;
        for use_match in use_regex.find_iter(content) {
            if let Some(use_stmt) = self.parse_use_statement(use_match.as_str()) {
                uses.push(use_stmt);
            }
        }

        // Extraer triggers
        for trigger_type in &self.supported_triggers {
            let trigger_regex = Regex::new(&format!(
                r"@{}\s*\(\s*\{{([\s\S]*?)\}}\s*\)\s*;",
                regex::escape(trigger_type)
            ))?;

            for trigger_match in trigger_regex.captures_iter(content) {
                if let Some(trigger_content) = trigger_match.get(1) {
                    if let Some(trigger_def) =
                        self.parse_trigger_definition(trigger_content.as_str(), trigger_type)?
                    {
                        triggers.push(trigger_def);
                    }
                }
            }
        }

        Ok(ParsedTrigger {
            database,
            table,
            uses,
            triggers,
            trigger_type: "trigger".to_string(),
        })
    }

    /// Parsea una declaración @use
    fn parse_use_statement(&self, use_statement: &str) -> Option<UseStatement> {
        // Patrón para @use({ variable }, "package")
        let export_regex =
            Regex::new(r#"@use\s*\(\s*\{\s*([^}]+)\s*\}\s*,\s*"([^"]+)"\s*\)\s*;"#).ok()?;
        if let Some(captures) = export_regex.captures(use_statement) {
            return Some(UseStatement {
                use_type: "export".to_string(),
                variable: captures.get(1)?.as_str().trim().to_string(),
                package: captures.get(2)?.as_str().trim().to_string(),
                original: use_statement.trim().to_string(),
            });
        }

        // Patrón para @use(variable, "package")
        let default_regex = Regex::new(r#"@use\s*\(\s*([^,]+)\s*,\s*"([^"]+)"\s*\)\s*;"#).ok()?;
        if let Some(captures) = default_regex.captures(use_statement) {
            return Some(UseStatement {
                use_type: "default".to_string(),
                variable: captures.get(1)?.as_str().trim().to_string(),
                package: captures.get(2)?.as_str().trim().to_string(),
                original: use_statement.trim().to_string(),
            });
        }

        None
    }

    /// Parsea la definición de un trigger individual
    fn parse_trigger_definition(
        &self,
        trigger_content: &str,
        trigger_type: &str,
    ) -> Result<Option<TriggerDefinition>> {
        let mut name = String::new();
        let mut description = String::new();
        let mut function_code = String::new();

        // Extraer nombre
        let name_regex = Regex::new(r#"name\s*:\s*"([^"]+)""#)?;
        if let Some(captures) = name_regex.captures(trigger_content) {
            name = captures.get(1).unwrap().as_str().to_string();
        }

        // Extraer descripción
        let desc_regex = Regex::new(r#"description\s*:\s*"([^"]+)""#)?;
        if let Some(captures) = desc_regex.captures(trigger_content) {
            description = captures.get(1).unwrap().as_str().to_string();
        }

        // Extraer función
        let function_regex =
            Regex::new(r"function\s*:\s*(\([^)]*\)\s*=>\s*\{[\s\S]*?\})\s*;?\s*$")?;
        if let Some(captures) = function_regex.captures(trigger_content) {
            function_code = captures.get(1).unwrap().as_str().trim().to_string();
            // Remover punto y coma final si existe
            if function_code.ends_with(';') {
                function_code = function_code[..function_code.len() - 1].to_string();
            }
        }

        if name.is_empty() || function_code.is_empty() {
            return Ok(None);
        }

        Ok(Some(TriggerDefinition {
            trigger_type: trigger_type.to_string(),
            name,
            description,
            function: function_code,
        }))
    }

    /// Genera consultas para el modo 'fresh' (eliminar y recrear)
    fn generate_fresh_queries(
        &self,
        parsed_trigger: &ParsedTrigger,
        db_type: &str,
    ) -> Result<String> {
        if db_type == "mongodb" {
            return self.generate_mongodb_queries(parsed_trigger, "fresh");
        }

        let mut queries = String::new();

        // 1. Crear la tabla triggers si no existe
        queries.push_str(&self.generate_create_triggers_table_query(db_type)?);

        // 2. Eliminar triggers existentes para esta tabla
        queries.push_str(&self.generate_delete_triggers_query(
            &parsed_trigger.database,
            &parsed_trigger.table,
            db_type,
        )?);

        // 3. Validar nombres únicos de triggers
        let mut trigger_names = std::collections::HashSet::new();
        for trigger in &parsed_trigger.triggers {
            if !trigger_names.insert(&trigger.name) {
                return Err(anyhow!("Duplicate trigger name: {}", trigger.name));
            }
        }

        // 4. Insertar nuevos triggers
        for trigger in &parsed_trigger.triggers {
            queries.push_str(&self.generate_insert_trigger_query(
                &parsed_trigger.database,
                &parsed_trigger.table,
                trigger,
                db_type,
            )?);
        }

        // 5. Generar archivos JavaScript
        self.generate_trigger_files(parsed_trigger)?;

        Ok(queries)
    }

    /// Genera consultas para el modo 'refresh'
    fn generate_refresh_queries(
        &self,
        parsed_trigger: &ParsedTrigger,
        db_type: &str,
    ) -> Result<String> {
        // Similar a fresh pero sin eliminar triggers existentes
        let mut queries = String::new();

        // 1. Crear la tabla triggers si no existe
        queries.push_str(&self.generate_create_triggers_table_query(db_type)?);

        // 2. Insertar triggers (podría requerir lógica adicional para updates)
        for trigger in &parsed_trigger.triggers {
            queries.push_str(&self.generate_insert_trigger_query(
                &parsed_trigger.database,
                &parsed_trigger.table,
                trigger,
                db_type,
            )?);
        }

        Ok(queries)
    }

    /// Genera la consulta para crear la tabla triggers
    fn generate_create_triggers_table_query(&self, db_type: &str) -> Result<String> {
        let query = match db_type {
            "mysql" => "CREATE TABLE IF NOT EXISTS `dbcube_triggers_config` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `table_ref` VARCHAR(255) NOT NULL,
    `database_ref` VARCHAR(255) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `description` TEXT,
    `type` VARCHAR(50) NOT NULL
);\n"
                .to_string(),
            "postgresql" => "CREATE TABLE IF NOT EXISTS \"dbcube_triggers_config\" (
    \"id\" SERIAL PRIMARY KEY,
    \"table_ref\" VARCHAR(255) NOT NULL,
    \"database_ref\" VARCHAR(255) NOT NULL,
    \"name\" VARCHAR(255) NOT NULL,
    \"description\" TEXT,
    \"type\" VARCHAR(50) NOT NULL
);\n"
                .to_string(),
            "sqlite" => "CREATE TABLE IF NOT EXISTS \"dbcube_triggers_config\" (
    \"id\" INTEGER PRIMARY KEY AUTOINCREMENT,
    \"table_ref\" TEXT NOT NULL,
    \"database_ref\" TEXT NOT NULL,
    \"name\" TEXT NOT NULL,
    \"description\" TEXT,
    \"type\" TEXT NOT NULL
);\n"
                .to_string(),
            _ => return Err(anyhow!("Unsupported database type: {}", db_type)),
        };

        Ok(query)
    }

    /// Genera consulta para eliminar triggers existentes
    fn generate_delete_triggers_query(
        &self,
        database: &str,
        table: &str,
        db_type: &str,
    ) -> Result<String> {
        let query = match db_type {
            "mysql" => format!(
                "DELETE FROM `dbcube_triggers_config` WHERE `table_ref` = '{}' AND `database_ref` = '{}';\n",
                table, database
            ),
            "postgresql" => format!(
                "DELETE FROM \"dbcube_triggers_config\" WHERE \"table_ref\" = '{}' AND \"database_ref\" = '{}';\n",
                table, database
            ),
            "sqlite" => format!(
                "DELETE FROM \"dbcube_triggers_config\" WHERE \"table_ref\" = '{}' AND \"database_ref\" = '{}';\n",
                table, database
            ),
            _ => return Err(anyhow!("Unsupported database type: {}", db_type)),
        };

        Ok(query)
    }

    /// Genera consulta para insertar un trigger
    fn generate_insert_trigger_query(
        &self,
        database: &str,
        table: &str,
        trigger: &TriggerDefinition,
        db_type: &str,
    ) -> Result<String> {
        let escaped_name = self.escape_sql_string(&trigger.name);
        let escaped_description = self.escape_sql_string(&trigger.description);
        let escaped_type = self.escape_sql_string(&trigger.trigger_type);

        let query = match db_type {
            "mysql" => format!(
                "INSERT INTO `dbcube_triggers_config` (`database_ref`, `table_ref`, `name`, `description`, `type`) VALUES ('{}', '{}', '{}', '{}', '{}');\n",
                database, table, escaped_name, escaped_description, escaped_type
            ),
            "postgresql" => format!(
                "INSERT INTO \"dbcube_triggers_config\" (\"database_ref\", \"table_ref\", \"name\", \"description\", \"type\") VALUES ('{}', '{}', '{}', '{}', '{}');\n",
                database, table, escaped_name, escaped_description, escaped_type
            ),
            "sqlite" => format!(
                "INSERT INTO \"dbcube_triggers_config\" (\"database_ref\", \"table_ref\", \"name\", \"description\", \"type\") VALUES ('{}', '{}', '{}', '{}', '{}');\n",
                database, table, escaped_name, escaped_description, escaped_type
            ),
            _ => return Err(anyhow!("Unsupported database type: {}", db_type)),
        };

        Ok(query)
    }

    /// Genera archivos JavaScript para los triggers
    fn generate_trigger_files(&self, parsed_trigger: &ParsedTrigger) -> Result<()> {
        // Crear directorio si no existe
        let triggers_dir = Path::new("dbcube/assets/triggers");
        if !triggers_dir.exists() {
            std::fs::create_dir_all(triggers_dir)?;
        }

        // Eliminar archivos existentes para esta tabla
        if let Ok(entries) = std::fs::read_dir(triggers_dir) {
            for entry in entries {
                if let Ok(entry) = entry {
                    let file_name = entry.file_name();
                    let file_name_str = file_name.to_string_lossy();
                    let prefix = format!("{}_{}_", parsed_trigger.database, parsed_trigger.table);

                    if file_name_str.starts_with(&prefix) && file_name_str.ends_with(".js") {
                        let _ = std::fs::remove_file(entry.path());
                    }
                }
            }
        }

        // Generar un archivo por cada trigger
        for trigger in &parsed_trigger.triggers {
            let file_name = format!(
                "{}_{}_{}_{}.js",
                parsed_trigger.database, parsed_trigger.table, trigger.name, trigger.trigger_type
            );
            let file_path = triggers_dir.join(file_name);

            let file_content = self.generate_trigger_file_content(
                &parsed_trigger.uses,
                trigger,
                &parsed_trigger.database,
            )?;

            std::fs::write(file_path, file_content)?;
        }

        Ok(())
    }

    /// Genera el contenido de un archivo JavaScript de trigger
    fn generate_trigger_file_content(
        &self,
        uses: &[UseStatement],
        trigger: &TriggerDefinition,
        database: &str,
    ) -> Result<String> {
        let mut content = String::new();

        // Importar Dbcube
        content.push_str("const { Dbcube } = require('@dbcube/orm');\n");

        // Generar imports/requires
        if !uses.is_empty() {
            for use_stmt in uses {
                match use_stmt.use_type.as_str() {
                    "export" => {
                        content.push_str(&format!(
                            "const {{ {} }} = require(\"{}\");\n",
                            use_stmt.variable, use_stmt.package
                        ));
                    }
                    "default" => {
                        content.push_str(&format!(
                            "const {} = require(\"{}\");\n",
                            use_stmt.variable, use_stmt.package
                        ));
                    }
                    _ => {}
                }
            }
            content.push_str("\n");
        }
        content.push_str("\n");

        // Generar la función principal async
        content.push_str("async function GeneralTriggerExecuteFunction({db, oldData, newData}){\n");
        content.push_str("    const orm = new Dbcube();\n");
        content.push_str("    await orm.init();\n");
        content.push_str("    \n");

        // Extraer el cuerpo de la función
        let function_body = self.extract_function_body(&trigger.function)?;

        // Generar la función
        content.push_str(&format!(
            "    async function {}({{db, oldData, newData, gdb}}) {{\n",
            trigger.trigger_type
        ));
        content.push_str(&format!("    {}", function_body));
        content.push_str("}\n");
        content.push_str(&format!(
            "    await {}({{db, oldData, newData, gdb: orm}});\n",
            trigger.trigger_type
        ));
        content.push_str("}\n\n");
        content.push_str("module.exports = GeneralTriggerExecuteFunction;\n");

        Ok(content)
    }

    /// Extrae el cuerpo de una arrow function
    fn extract_function_body(&self, arrow_function: &str) -> Result<String> {
        let function_regex = Regex::new(r"\(.*?\)\s*=>\s*\{([\s\S]*)\}")?;

        if let Some(captures) = function_regex.captures(arrow_function) {
            let mut body = captures.get(1).unwrap().as_str().trim().to_string();

            // Si el body termina con punto y coma, removerlo
            if body.ends_with(';') {
                body = body[..body.len() - 1].trim().to_string();
            }

            // Mantener la indentación
            let lines: Vec<&str> = body.split('\n').collect();
            let indented_lines: Vec<String> = lines
                .iter()
                .map(|line| {
                    if line.trim().is_empty() {
                        String::new()
                    } else {
                        format!("    {}", line.trim())
                    }
                })
                .collect();

            return Ok(indented_lines.join("\n") + "\n");
        }

        // Si no encuentra el patrón, devolver la función tal como está
        Ok(format!("    {}\n", arrow_function))
    }

    /// Escapa cadenas para uso seguro en consultas SQL
    fn escape_sql_string(&self, s: &str) -> String {
        s.replace('\\', "\\\\")
            .replace('\'', "''")
            .replace('\r', "\\r")
            .replace('\n', "\\n")
            .replace('\t', "\\t")
    }

    /// Genera consultas para MongoDB
    fn generate_mongodb_queries(
        &self,
        _parsed_trigger: &ParsedTrigger,
        _mode: &str,
    ) -> Result<String> {
        // Implementación básica para MongoDB
        let result = serde_json::json!({
            "operation": "insertMany",
            "collection": "triggers",
            "documents": []
        });

        Ok(serde_json::to_string_pretty(&result)?)
    }

    fn generate_fresh_queries_with_output(
        &self,
        parsed_trigger: &ParsedTrigger,
        db_type: &str,
        output_dir: &str,
    ) -> Result<String> {
        if db_type == "mongodb" {
            return self.generate_mongodb_queries(parsed_trigger, "fresh");
        }

        let mut queries = String::new();
        queries.push_str(&self.generate_create_triggers_table_query(db_type)?);
        queries.push_str(&self.generate_delete_triggers_query(
            &parsed_trigger.database,
            &parsed_trigger.table,
            db_type,
        )?);
        let mut trigger_names = std::collections::HashSet::new();
        for trigger in &parsed_trigger.triggers {
            if !trigger_names.insert(&trigger.name) {
                return Err(anyhow!("Duplicate trigger name: {}", trigger.name));
            }
        }
        for trigger in &parsed_trigger.triggers {
            queries.push_str(&self.generate_insert_trigger_query(
                &parsed_trigger.database,
                &parsed_trigger.table,
                trigger,
                db_type,
            )?);
        }
        self.generate_trigger_files_with_output(parsed_trigger, output_dir)?;
        Ok(queries)
    }

    fn generate_refresh_queries_with_output(
        &self,
        parsed_trigger: &ParsedTrigger,
        db_type: &str,
        output_dir: &str,
    ) -> Result<String> {
        let mut queries = String::new();
        queries.push_str(&self.generate_create_triggers_table_query(db_type)?);
        for trigger in &parsed_trigger.triggers {
            queries.push_str(&self.generate_insert_trigger_query(
                &parsed_trigger.database,
                &parsed_trigger.table,
                trigger,
                db_type,
            )?);
        }
        self.generate_trigger_files_with_output(parsed_trigger, output_dir)?;
        Ok(queries)
    }

    /// Igual que generate_trigger_files pero permite especificar el directorio de salida
    fn generate_trigger_files_with_output(
        &self,
        parsed_trigger: &ParsedTrigger,
        output_dir: &str,
    ) -> Result<()> {
        let triggers_dir = std::path::Path::new(output_dir);
        if !triggers_dir.exists() {
            std::fs::create_dir_all(triggers_dir)?;
        }
        if let Ok(entries) = std::fs::read_dir(triggers_dir) {
            for entry in entries {
                if let Ok(entry) = entry {
                    let file_name = entry.file_name();
                    let file_name_str = file_name.to_string_lossy();
                    let prefix = format!("{}_{}_", parsed_trigger.database, parsed_trigger.table);
                    if file_name_str.starts_with(&prefix) && file_name_str.ends_with(".js") {
                        let _ = std::fs::remove_file(entry.path());
                    }
                }
            }
        }
        for trigger in &parsed_trigger.triggers {
            let file_name = format!(
                "{}_{}_{}.js",
                parsed_trigger.database, parsed_trigger.table, trigger.trigger_type
            );
            let file_path = triggers_dir.join(file_name);
            let file_content = self.generate_trigger_file_content(
                &parsed_trigger.uses,
                trigger,
                &parsed_trigger.database,
            )?;
            std::fs::write(file_path, file_content)?;
        }
        Ok(())
    }
}
