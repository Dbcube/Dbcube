use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Deserialize, Serialize)]
pub struct DmlOperation {
    pub operation: String,
    pub target: String,
    pub data: Option<serde_json::Value>,
    pub conditions: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ColumnDefinition {
    // Hacer que 'name' sea opcional y usar el key del HashMap como fallback
    pub name: Option<String>,
    #[serde(rename = "type")]
    pub column_type: String,
    pub nullable: Option<bool>,
    pub default: Option<serde_json::Value>,
    pub length: Option<String>,
    pub primary: Option<bool>,
    pub auto_increment: Option<bool>,
    pub enum_values: Option<Vec<String>>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct TableDefinition {
    pub columns: Option<HashMap<String, ColumnDefinition>>,
    pub constraints: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct TableData {
    pub definition: Option<TableDefinition>,
    pub columns: Option<HashMap<String, ColumnDefinition>>,
    pub constraints: Option<serde_json::Value>,
    pub database: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct AlterColumnData {
    pub column: ColumnDefinition,
    pub if_not_exists: Option<bool>,
}

pub struct QueryGenerator {
    // Track de las tablas creadas y sus columnas para evitar duplicados
    created_tables: std::collections::HashSet<String>,
    table_columns: HashMap<String, std::collections::HashSet<String>>,
}

impl QueryGenerator {
    pub fn new() -> Self {
        QueryGenerator {
            created_tables: std::collections::HashSet::new(),
            table_columns: HashMap::new(),
        }
    }

    pub fn generate_queries(&mut self, dml_json: &str, database_type: &str) -> Result<Vec<String>> {
        let operations: Vec<DmlOperation> = serde_json::from_str(dml_json)
            .map_err(|e| anyhow::anyhow!("Failed to parse DML JSON: {}", e))?;

        // Reiniciar el tracking para cada generación
        self.created_tables.clear();
        self.table_columns.clear();

        let mut queries = Vec::new();

        for operation in operations {
            match self.generate_single_query(&operation, database_type) {
                Ok(query) => {
                    if !query.is_empty() {
                        queries.push(query);
                    }
                }
                Err(e) => {
                    eprintln!(
                        "Warning: Failed to generate query for operation {:?}: {}",
                        operation.operation, e
                    );
                    // Continúa con las otras operaciones en lugar de fallar completamente
                }
            }
        }

        Ok(queries)
    }

    fn generate_single_query(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        match operation.operation.as_str() {
            "drop_table" => self.generate_drop_table(operation, database_type),
            "create_table" => self.generate_create_table(operation, database_type),
            "create_table_if_not_exists" => {
                self.generate_create_table_if_not_exists(operation, database_type)
            }
            "alter_table_add_column" => {
                self.generate_alter_table_add_column(operation, database_type)
            }
            "alter_table_drop_column" => {
                self.generate_alter_table_drop_column(operation, database_type)
            }
            "get_current_table_schema" => {
                // Esta operación solo es informativa para el processor
                Ok(String::new())
            }
            "alter_table_smart" => {
                self.generate_alter_table_smart(operation, database_type)
            }
            "rename_table" => self.generate_rename_table(operation, database_type),
            "rename_column" => self.generate_rename_column(operation, database_type),
            "alter_table_modify_column" => self.generate_alter_table_modify_column(operation, database_type),
            "alter_table_change_default" => self.generate_alter_table_change_default(operation, database_type),
            "alter_table_modify_options" => self.generate_alter_table_modify_options(operation, database_type),
            "alter_table_change_enum" => self.generate_alter_table_change_enum(operation, database_type),
            "create_index" => self.generate_create_index(operation, database_type),
            "create_extension" => self.generate_create_extension(operation, database_type),
            "create_vector_index" => self.generate_create_vector_index(operation, database_type),
            "insert" => self.generate_insert(operation, database_type),
            "delete" => self.generate_delete(operation, database_type),
            _ => {
                eprintln!("Warning: Unsupported operation: {}", operation.operation);
                Ok(String::new())
            }
        }
    }

    fn generate_drop_table(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        // Remover del tracking si se elimina la tabla
        self.created_tables.remove(&operation.target);
        self.table_columns.remove(&operation.target);

        let if_exists = operation
            .data
            .as_ref()
            .and_then(|d| d.get("if_exists"))
            .and_then(|ie| ie.as_bool())
            .unwrap_or(false);

        match database_type {
            "mysql" => {
                if if_exists {
                    Ok(format!("DROP TABLE IF EXISTS `{}`;", operation.target))
                } else {
                    Ok(format!("DROP TABLE `{}`;", operation.target))
                }
            }
            "sqlite" | "postgresql" => {
                if if_exists {
                    Ok(format!("DROP TABLE IF EXISTS {};", operation.target))
                } else {
                    Ok(format!("DROP TABLE {};", operation.target))
                }
            }
            "mongodb" => Ok(format!("db.{}.drop();", operation.target)),
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                database_type
            )),
        }
    }

    fn generate_alter_table_add_column(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        let alter_data: AlterColumnData =
            serde_json::from_value(operation.data.clone().unwrap_or_default())
                .map_err(|e| anyhow::anyhow!("Failed to parse alter column data: {}", e))?;

        let column = &alter_data.column;
        let if_not_exists = alter_data.if_not_exists.unwrap_or(false);

        // Obtener el nombre de la columna
        let column_name = column.name.as_ref().ok_or_else(|| {
            anyhow::anyhow!("Column name is required for alter table add column operation")
        })?;

        // Validar que no se intente agregar columna UUID
        if column_name.to_lowercase() == "uuid" {
            return Err(anyhow::anyhow!(
                "Cannot add column '{}': UUID column is automatically managed by the system",
                column_name
            ));
        }

        // Verificar si la columna ya existe en la tabla trackeada
        if let Some(existing_columns) = self.table_columns.get(&operation.target) {
            if existing_columns.contains(column_name) {
                if if_not_exists {
                    // Si if_not_exists es true y la columna ya existe, retornar vacío
                    eprintln!(
                        "Info: Column '{}' already exists in table '{}', skipping ADD COLUMN",
                        column_name, operation.target
                    );
                    return Ok(String::new());
                } else {
                    // Si if_not_exists es false, aún así advertir pero generar la query
                    eprintln!("Warning: Column '{}' already exists in table '{}', but generating ADD COLUMN anyway", column_name, operation.target);
                }
            }
        }

        // Agregar la columna al tracking
        self.table_columns
            .entry(operation.target.clone())
            .or_insert_with(std::collections::HashSet::new)
            .insert(column_name.clone());

        match database_type {
            "sqlite" => {
                let col_def = format!(
                    "{} {}{}{}",
                    column_name,
                    self.map_type_to_sqlite(&column.column_type),
                    if let Some(nullable) = column.nullable {
                        if !nullable {
                            " NOT NULL"
                        } else {
                            ""
                        }
                    } else {
                        ""
                    },
                    if let Some(default) = &column.default {
                        if !default.is_null() {
                            format!(" DEFAULT {}", self.format_default_value(default, database_type))
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    }
                );

                if if_not_exists {
                    // Para SQLite con IF NOT EXISTS, generar una query condicional
                    Ok(format!(
                        "-- Verificar si la columna existe antes de ejecutar\n-- PRAGMA table_info({});\nALTER TABLE {} ADD COLUMN {};",
                        operation.target, operation.target, col_def
                    ))
                } else {
                    Ok(format!(
                        "ALTER TABLE {} ADD COLUMN {};",
                        operation.target, col_def
                    ))
                }
            }
            "mysql" => {
                let mut col_def = format!(
                    "{} {}",
                    column_name,
                    self.map_type_to_mysql(&column.column_type, &column.length)
                );

                // En MySQL, AUTO_INCREMENT requiere que la columna sea NOT NULL
                let is_auto_increment = column.auto_increment.unwrap_or(false);

                if let Some(nullable) = column.nullable {
                    if !nullable || is_auto_increment {
                        col_def.push_str(" NOT NULL");
                    }
                } else if is_auto_increment {
                    col_def.push_str(" NOT NULL");
                }

                // PRIMARY KEY debe ir antes de AUTO_INCREMENT en MySQL
                if let Some(primary) = column.primary {
                    if primary {
                        col_def.push_str(" PRIMARY KEY");
                    }
                }

                if is_auto_increment {
                    col_def.push_str(" AUTO_INCREMENT");
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        let type_upper = self.map_type_to_mysql(&column.column_type, &column.length).to_uppercase();
                        let is_no_default_type = matches!(
                            type_upper.as_str(),
                            "TEXT" | "BLOB" | "TINYTEXT" | "MEDIUMTEXT" | "LONGTEXT"
                                | "TINYBLOB" | "MEDIUMBLOB" | "LONGBLOB"
                        );
                        if !is_no_default_type {
                            col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default, database_type)));
                        }
                    }
                }

                if if_not_exists {
                    // MySQL: generar query condicional usando información del esquema
                    Ok(format!(
                        "-- Verificar si la columna existe: SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME='{}' AND COLUMN_NAME='{}';\nALTER TABLE `{}` ADD COLUMN {};",
                        operation.target, column_name, operation.target, col_def
                    ))
                } else {
                    Ok(format!(
                        "ALTER TABLE `{}` ADD COLUMN {};",
                        operation.target, col_def
                    ))
                }
            }
            "postgresql" => {
                let mut col_def = format!(
                    "{} {}",
                    column_name,
                    self.map_type_to_postgresql(&column.column_type, &column.length)
                );

                if let Some(nullable) = column.nullable {
                    if !nullable {
                        col_def.push_str(" NOT NULL");
                    }
                }

                if let Some(primary) = column.primary {
                    if primary {
                        col_def.push_str(" PRIMARY KEY");
                    }
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        col_def
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default, database_type)));
                    }
                }

                if if_not_exists {
                    Ok(format!(
                        "ALTER TABLE {} ADD COLUMN IF NOT EXISTS {};",
                        operation.target, col_def
                    ))
                } else {
                    Ok(format!(
                        "ALTER TABLE {} ADD COLUMN {};",
                        operation.target, col_def
                    ))
                }
            }
            "mongodb" => {
                Ok(format!("-- MongoDB: Las columnas se crean automáticamente al insertar documentos\n-- Columna propuesta: {}", column_name))
            }
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                database_type
            )),
        }
    }

    fn generate_alter_table_drop_column(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        if let Some(data) = &operation.data {
            if let Some(column_name) = data.get("column_name").and_then(|v| v.as_str()) {
                // Remover del tracking
                if let Some(columns) = self.table_columns.get_mut(&operation.target) {
                    columns.remove(column_name);
                }

                match database_type {
                    // SQLite >= 3.35 (2021) soporta DROP COLUMN nativo
                    "sqlite" | "mysql" | "postgresql" => Ok(format!(
                        "ALTER TABLE {} DROP COLUMN {};",
                        operation.target, column_name
                    )),
                    "mongodb" => Ok(format!(
                        "db.{}.updateMany({{}}, {{$unset: {{\"{}\": \"\"}}}});",
                        operation.target, column_name
                    )),
                    _ => Err(anyhow::anyhow!(
                        "Unsupported database type: {}",
                        database_type
                    )),
                }
            } else {
                Err(anyhow::anyhow!(
                    "Column name not specified for drop column operation"
                ))
            }
        } else {
            Err(anyhow::anyhow!(
                "No data provided for drop column operation"
            ))
        }
    }

    fn generate_alter_table_smart(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        if let Some(data) = &operation.data {
            let new_schema = data.get("new_schema")
                .ok_or_else(|| anyhow::anyhow!("new_schema not provided for alter_table_smart"))?;

            let validation_rules = data.get("validation_rules")
                .ok_or_else(|| anyhow::anyhow!("validation_rules not provided for alter_table_smart"))?;

            // Parse new schema
            let table_data: TableData = serde_json::from_value(new_schema.clone())
                .map_err(|e| anyhow::anyhow!("Failed to parse new schema: {}", e))?;

            // Esta operación generará un comentario explicativo sobre lo que debería hacer
            // En una implementación real, aquí se haría la comparación con el esquema actual
            // y se generarían las operaciones ALTER TABLE necesarias

            let mut result = Vec::new();
            result.push(format!("-- ALTER TABLE SMART for table: {}", operation.target));
            result.push("-- This operation would:".to_string());
            result.push("-- 1. Compare current table schema with new schema".to_string());
            result.push("-- 2. Generate ADD COLUMN for new columns (only if they have default values or are nullable)".to_string());
            result.push("-- 3. Generate DROP COLUMN for removed columns (only if safe - no primary keys, foreign keys, or system columns)".to_string());
            result.push("-- 4. Preserve existing data during schema changes".to_string());

            // Mostrar reglas de validación
            result.push(format!("-- Validation rules: {}", validation_rules));

            // En la implementación real, aquí se generarían las queries ALTER TABLE reales
            // Por ejemplo:
            if let Some(cols) = self.get_columns_from_table_data(&table_data) {
                for (column_key, column) in cols {
                    let column_name = column.name.as_ref().unwrap_or(column_key);

                    // Simular verificación de si la columna existe
                    let column_exists = self.table_columns
                        .get(&operation.target)
                        .map(|cols| cols.contains(column_name))
                        .unwrap_or(false);

                    if !column_exists {
                        // Validar que no se intente agregar columna UUID
                        if column_name.to_lowercase() == "uuid" {
                            result.push(format!("-- Cannot add column '{}': UUID column is automatically managed by the system", column_name));
                            continue;
                        }

                        // Esta es una nueva columna - verificar si se puede agregar
                        let has_default = column.default.is_some() && !column.default.as_ref().unwrap().is_null();
                        let is_nullable = column.nullable.unwrap_or(true);

                        if has_default || is_nullable {
                            // Generar ADD COLUMN
                            let col_def = self.build_column_definition_for_alter(column_name, column, database_type)?;
                            result.push(format!("-- Safe to add: ALTER TABLE {} ADD COLUMN {};", operation.target, col_def));
                        } else {
                            result.push(format!("-- Cannot add column '{}': NOT NULL without default value", column_name));
                        }
                    }
                }
            }

            Ok(result.join("\n"))
        } else {
            Err(anyhow::anyhow!("No data provided for alter_table_smart"))
        }
    }

    fn build_column_definition_for_alter(
        &self,
        column_name: &str,
        column: &ColumnDefinition,
        database_type: &str,
    ) -> Result<String> {
        match database_type {
            "sqlite" => {
                let mut col_def = format!(
                    "{} {}",
                    column_name,
                    self.map_type_to_sqlite(&column.column_type)
                );

                if let Some(nullable) = column.nullable {
                    if !nullable {
                        col_def.push_str(" NOT NULL");
                    }
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default, database_type)));
                    }
                }

                Ok(col_def)
            }
            "mysql" => {
                let mut col_def = format!(
                    "{} {}",
                    column_name,
                    self.map_type_to_mysql(&column.column_type, &column.length)
                );

                if let Some(nullable) = column.nullable {
                    if !nullable {
                        col_def.push_str(" NOT NULL");
                    }
                }

                if let Some(auto_inc) = column.auto_increment {
                    if auto_inc {
                        col_def.push_str(" AUTO_INCREMENT");
                    }
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default, database_type)));
                    }
                }

                Ok(col_def)
            }
            "postgresql" => {
                let mut col_def = format!(
                    "{} {}",
                    column_name,
                    self.map_type_to_postgresql(&column.column_type, &column.length)
                );

                if let Some(nullable) = column.nullable {
                    if !nullable {
                        col_def.push_str(" NOT NULL");
                    }
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default, database_type)));
                    }
                }

                Ok(col_def)
            }
            _ => Err(anyhow::anyhow!("Unsupported database type for column definition: {}", database_type)),
        }
    }

    fn format_default_value(&self, value: &serde_json::Value, database_type: &str) -> String {
        match value {
            serde_json::Value::String(s) => {
                // Funciones SQL especiales que no deben entrecomillarse
                let s_upper = s.to_uppercase();
                match s_upper.as_str() {
                    "CURRENT_TIMESTAMP" | "NOW()" | "CURRENT_DATE" | "CURRENT_TIME"
                    | "NULL" | "TRUE" | "FALSE" => s_upper,
                    _ => format!("'{}'", s.replace("'", "''"))
                }
            },
            serde_json::Value::Number(n) => n.to_string(),
            serde_json::Value::Bool(b) => {
                // PostgreSQL tiene un BOOLEAN de verdad y NO castea de integer a
                // boolean: `DEFAULT 0` sobre una columna boolean revienta el
                // CREATE TABLE con "is of type boolean but default expression is
                // of type integer". MySQL y SQLite no tienen tipo booleano propio
                // (TINYINT(1) / INTEGER) y esperan 1/0. Un unico literal no sirve
                // para los dos mundos, asi que depende del motor.
                match database_type {
                    "postgresql" | "postgres" => if *b { "TRUE" } else { "FALSE" }.to_string(),
                    _ => if *b { "1" } else { "0" }.to_string(),
                }
            },
            serde_json::Value::Null => "NULL".to_string(),
            _ => format!("'{}'", value.to_string().replace("'", "''")),
        }
    }

    fn generate_create_table(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        let table_data: TableData =
            serde_json::from_value(operation.data.clone().unwrap_or_default())
                .map_err(|e| anyhow::anyhow!("Failed to parse table data: {}", e))?;

        // Marcar la tabla como creada y trackear sus columnas
        self.track_table_creation(&operation.target, &table_data);

        match database_type {
            "sqlite" => self.generate_sqlite_create_table(&operation.target, &table_data),
            "mysql" => self.generate_mysql_create_table(&operation.target, &table_data),
            "postgresql" => self.generate_postgresql_create_table(&operation.target, &table_data),
            "mongodb" => self.generate_mongodb_create_collection(&operation.target, &table_data),
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                database_type
            )),
        }
    }

    fn generate_create_table_if_not_exists(
        &mut self,
        operation: &DmlOperation,
        database_type: &str,
    ) -> Result<String> {
        let table_data: TableData =
            serde_json::from_value(operation.data.clone().unwrap_or_default())
                .map_err(|e| anyhow::anyhow!("Failed to parse table data: {}", e))?;

        // Marcar la tabla como creada y trackear sus columnas
        self.track_table_creation(&operation.target, &table_data);

        match database_type {
            "sqlite" => {
                self.generate_sqlite_create_table_if_not_exists(&operation.target, &table_data)
            }
            "mysql" => {
                self.generate_mysql_create_table_if_not_exists(&operation.target, &table_data)
            }
            "postgresql" => {
                self.generate_postgresql_create_table_if_not_exists(&operation.target, &table_data)
            }
            "mongodb" => Ok(format!(
                "// Collection '{}' will be created automatically when first document is inserted",
                operation.target
            )),
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                database_type
            )),
        }
    }

    // Nueva función para trackear la creación de tablas
    fn track_table_creation(&mut self, table_name: &str, table_data: &TableData) {
        self.created_tables.insert(table_name.to_string());

        let mut columns_set = std::collections::HashSet::new();
        if let Some(cols) = self.get_columns_from_table_data(table_data) {
            for (column_key, column) in cols {
                // Usar el name del campo si existe, sino usar la key del HashMap
                let column_name = column.name.as_ref().unwrap_or(column_key);
                columns_set.insert(column_name.clone());
            }
        }
        self.table_columns
            .insert(table_name.to_string(), columns_set);
    }

    // Función auxiliar para obtener las columnas de TableData
    fn get_columns_from_table_data<'a>(
        &self,
        table_data: &'a TableData,
    ) -> Option<&'a HashMap<String, ColumnDefinition>> {
        if let Some(definition) = &table_data.definition {
            if let Some(columns) = &definition.columns {
                return Some(columns);
            }
        }
        table_data.columns.as_ref()
    }

    // Función auxiliar para obtener las constraints de TableData
    fn get_constraints_from_table_data<'a>(
        &self,
        table_data: &'a TableData,
    ) -> Option<&'a serde_json::Value> {
        if let Some(definition) = &table_data.definition {
            if let Some(constraints) = &definition.constraints {
                return Some(constraints);
            }
        }
        table_data.constraints.as_ref()
    }

    fn generate_sqlite_create_table(
        &self,
        table_name: &str,
        table_data: &TableData,
    ) -> Result<String> {
        let mut all_parts = self.build_sqlite_columns(table_data)?;

        // Agregar constraints (foreign keys, unique, etc.)
        if let Some(constraints) = self.get_constraints_from_table_data(table_data) {
            all_parts.extend(self.build_sqlite_constraints(constraints)?);
        }

        Ok(format!(
            "CREATE TABLE {} ({});",
            table_name,
            all_parts.join(", ")
        ))
    }

    fn generate_sqlite_create_table_if_not_exists(
        &self,
        table_name: &str,
        table_data: &TableData,
    ) -> Result<String> {
        let mut all_parts = self.build_sqlite_columns(table_data)?;

        // Agregar constraints (foreign keys, unique, etc.)
        if let Some(constraints) = self.get_constraints_from_table_data(table_data) {
            all_parts.extend(self.build_sqlite_constraints(constraints)?);
        }

        Ok(format!(
            "CREATE TABLE IF NOT EXISTS {} ({});",
            table_name,
            all_parts.join(", ")
        ))
    }

    fn build_sqlite_columns(&self, table_data: &TableData) -> Result<Vec<String>> {
        let mut columns = Vec::new();

        if let Some(cols) = self.get_columns_from_table_data(table_data) {
            for (column_key, column) in cols {
                let column_name = column.name.as_ref().unwrap_or(column_key);

                let base_type = self.map_type_to_sqlite(&column.column_type);
                let mut col_def = format!("{} {}", column_name, base_type);

                // ENUM → TEXT CHECK(col IN ('val1', 'val2'))
                if column.column_type.to_uppercase() == "ENUM" || column.column_type.to_uppercase() == "TEXT" {
                    if let Some(enum_values) = &column.enum_values {
                        if !enum_values.is_empty() {
                            let vals = enum_values.iter()
                                .map(|v| format!("'{}'", v.replace("'", "''")))
                                .collect::<Vec<_>>()
                                .join(", ");
                            col_def.push_str(&format!(" CHECK({} IN ({}))", column_name, vals));
                        }
                    }
                }

                if let Some(primary) = column.primary {
                    if primary {
                        col_def.push_str(" PRIMARY KEY");
                    }
                }

                if let Some(auto_inc) = column.auto_increment {
                    if auto_inc {
                        col_def.push_str(" AUTOINCREMENT");
                    }
                }

                if let Some(nullable) = column.nullable {
                    if !nullable {
                        col_def.push_str(" NOT NULL");
                    }
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        col_def
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default, "sqlite")));
                    }
                }

                columns.push(col_def);
            }
        }

        if columns.is_empty() {
            return Err(anyhow::anyhow!("No columns defined for table"));
        }

        Ok(columns)
    }

    fn build_sqlite_constraints(&self, constraints: &serde_json::Value) -> Result<Vec<String>> {
        let mut constraint_defs = Vec::new();

        // Procesar foreign keys
        if let Some(foreign_keys) = constraints.get("foreign_keys").and_then(|v| v.as_array()) {
            for fk in foreign_keys {
                if let (Some(column), Some(references)) = (
                    fk.get("column").and_then(|v| v.as_str()),
                    fk.get("references").and_then(|v| v.as_object())
                ) {
                    if let (Some(ref_table), Some(ref_column)) = (
                        references.get("table").and_then(|v| v.as_str()),
                        references.get("column").and_then(|v| v.as_str())
                    ) {
                        let mut fk_def = format!(
                            "FOREIGN KEY ({}) REFERENCES {}({})",
                            column, ref_table, ref_column
                        );

                        // Agregar ON DELETE y ON UPDATE si están definidos
                        if let Some(on_delete) = references.get("onDelete").and_then(|v| v.as_str()) {
                            fk_def.push_str(&format!(" ON DELETE {}", on_delete.to_uppercase()));
                        }
                        if let Some(on_update) = references.get("onUpdate").and_then(|v| v.as_str()) {
                            fk_def.push_str(&format!(" ON UPDATE {}", on_update.to_uppercase()));
                        }

                        constraint_defs.push(fk_def);
                    }
                }
            }
        }

        // Procesar unique constraints
        if let Some(unique_constraints) = constraints.get("unique_constraints").and_then(|v| v.as_array()) {
            for unique_col in unique_constraints {
                if let Some(col_name) = unique_col.as_str() {
                    constraint_defs.push(format!("UNIQUE ({})", col_name));
                }
            }
        }

        Ok(constraint_defs)
    }

    // [Resto de métodos permanecen igual con los mismos cambios...]
    fn generate_mysql_create_table(
        &self,
        table_name: &str,
        table_data: &TableData,
    ) -> Result<String> {
        let mut all_parts = self.build_mysql_columns(table_data)?;

        // Agregar constraints (foreign keys, unique, indexes, etc.)
        if let Some(constraints) = self.get_constraints_from_table_data(table_data) {
            all_parts.extend(self.build_mysql_constraints(constraints)?);
        }

        Ok(format!(
            "CREATE TABLE `{}` ({});",
            table_name,
            all_parts.join(", ")
        ))
    }

    fn generate_mysql_create_table_if_not_exists(
        &self,
        table_name: &str,
        table_data: &TableData,
    ) -> Result<String> {
        let mut all_parts = self.build_mysql_columns(table_data)?;

        // Agregar constraints (foreign keys, unique, indexes, etc.)
        if let Some(constraints) = self.get_constraints_from_table_data(table_data) {
            all_parts.extend(self.build_mysql_constraints(constraints)?);
        }

        let query = format!(
            "CREATE TABLE IF NOT EXISTS `{}` ({});",
            table_name,
            all_parts.join(", ")
        );
        eprintln!("DEBUG MySQL CREATE TABLE query: {}", query);
        Ok(query)
    }

    fn build_mysql_columns(&self, table_data: &TableData) -> Result<Vec<String>> {
        let mut columns = Vec::new();

        if let Some(cols) = self.get_columns_from_table_data(table_data) {
            for (column_key, column) in cols {
                let column_name = column.name.as_ref().unwrap_or(column_key);

                // Para ENUM con valores, generar ENUM('val1', 'val2')
                let type_str = if column.column_type.to_uppercase() == "ENUM" {
                    if let Some(enum_values) = &column.enum_values {
                        if !enum_values.is_empty() {
                            let vals = enum_values.iter()
                                .map(|v| format!("'{}'", v.replace("'", "''")))
                                .collect::<Vec<_>>()
                                .join(", ");
                            format!("ENUM({})", vals)
                        } else {
                            self.map_type_to_mysql(&column.column_type, &column.length)
                        }
                    } else {
                        self.map_type_to_mysql(&column.column_type, &column.length)
                    }
                } else {
                    self.map_type_to_mysql(&column.column_type, &column.length)
                };

                let mut col_def = format!("`{}` {}", column_name, type_str);

                let is_auto_increment = column.auto_increment.unwrap_or(false);

                if let Some(nullable) = column.nullable {
                    if !nullable || is_auto_increment {
                        col_def.push_str(" NOT NULL");
                    }
                } else if is_auto_increment {
                    col_def.push_str(" NOT NULL");
                }

                if let Some(primary) = column.primary {
                    if primary {
                        col_def.push_str(" PRIMARY KEY");
                    }
                }

                if is_auto_increment {
                    col_def.push_str(" AUTO_INCREMENT");
                }

                if let Some(default) = &column.default {
                    if !default.is_null() {
                        // MySQL 8 does not support DEFAULT for TEXT/BLOB column types
                        let type_upper = type_str.to_uppercase();
                        let is_no_default_type = matches!(
                            type_upper.as_str(),
                            "TEXT" | "BLOB" | "TINYTEXT" | "MEDIUMTEXT" | "LONGTEXT"
                                | "TINYBLOB" | "MEDIUMBLOB" | "LONGBLOB"
                        );
                        if !is_no_default_type {
                            col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default, "mysql")));
                        }
                    }
                }

                columns.push(col_def);
            }
        }

        if columns.is_empty() {
            return Err(anyhow::anyhow!("No columns defined for table"));
        }

        Ok(columns)
    }

    fn build_mysql_constraints(&self, constraints: &serde_json::Value) -> Result<Vec<String>> {
        let mut constraint_defs = Vec::new();

        // Procesar foreign keys
        if let Some(foreign_keys) = constraints.get("foreign_keys").and_then(|v| v.as_array()) {
            for fk in foreign_keys {
                if let (Some(column), Some(references)) = (
                    fk.get("column").and_then(|v| v.as_str()),
                    fk.get("references").and_then(|v| v.as_object())
                ) {
                    if let (Some(ref_table), Some(ref_column)) = (
                        references.get("table").and_then(|v| v.as_str()),
                        references.get("column").and_then(|v| v.as_str())
                    ) {
                        let mut fk_def = format!(
                            "FOREIGN KEY (`{}`) REFERENCES `{}`(`{}`)",
                            column, ref_table, ref_column
                        );

                        // Agregar ON DELETE y ON UPDATE si están definidos
                        if let Some(on_delete) = references.get("onDelete").and_then(|v| v.as_str()) {
                            fk_def.push_str(&format!(" ON DELETE {}", on_delete.to_uppercase()));
                        }
                        if let Some(on_update) = references.get("onUpdate").and_then(|v| v.as_str()) {
                            fk_def.push_str(&format!(" ON UPDATE {}", on_update.to_uppercase()));
                        }

                        constraint_defs.push(fk_def);
                    }
                }
            }
        }

        // Procesar unique constraints
        if let Some(unique_constraints) = constraints.get("unique_constraints").and_then(|v| v.as_array()) {
            for unique_col in unique_constraints {
                if let Some(col_name) = unique_col.as_str() {
                    constraint_defs.push(format!("UNIQUE (`{}`)", col_name));
                }
            }
        }

        // Procesar indexes (MySQL soporta INDEX en CREATE TABLE)
        if let Some(indexes) = constraints.get("indexes").and_then(|v| v.as_array()) {
            for index in indexes {
                if let Some(index_obj) = index.as_object() {
                    if let (Some(name), Some(columns)) = (
                        index_obj.get("name").and_then(|v| v.as_str()),
                        index_obj.get("columns").and_then(|v| v.as_array())
                    ) {
                        let col_names: Vec<&str> = columns
                            .iter()
                            .filter_map(|c| c.as_str())
                            .collect();

                        if !col_names.is_empty() {
                            let is_unique = index_obj.get("unique")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false);

                            // Escapar nombres de columnas con backticks
                            let escaped_cols: Vec<String> = col_names.iter()
                                .map(|col| format!("`{}`", col))
                                .collect();

                            if is_unique {
                                constraint_defs.push(format!("UNIQUE INDEX `{}` ({})", name, escaped_cols.join(", ")));
                            } else {
                                constraint_defs.push(format!("INDEX `{}` ({})", name, escaped_cols.join(", ")));
                            }
                        }
                    }
                }
            }
        }

        Ok(constraint_defs)
    }

    fn generate_postgresql_create_table(
        &self,
        table_name: &str,
        table_data: &TableData,
    ) -> Result<String> {
        let mut all_parts = self.build_postgresql_columns(table_data)?;

        // Agregar constraints (foreign keys, unique, indexes, etc.)
        if let Some(constraints) = self.get_constraints_from_table_data(table_data) {
            all_parts.extend(self.build_postgresql_constraints(constraints)?);
        }

        Ok(format!(
            "CREATE TABLE {} ({});",
            table_name,
            all_parts.join(", ")
        ))
    }

    fn generate_postgresql_create_table_if_not_exists(
        &self,
        table_name: &str,
        table_data: &TableData,
    ) -> Result<String> {
        let mut all_parts = self.build_postgresql_columns(table_data)?;

        // Agregar constraints (foreign keys, unique, indexes, etc.)
        if let Some(constraints) = self.get_constraints_from_table_data(table_data) {
            all_parts.extend(self.build_postgresql_constraints(constraints)?);
        }

        Ok(format!(
            "CREATE TABLE IF NOT EXISTS {} ({});",
            table_name,
            all_parts.join(", ")
        ))
    }

    fn build_postgresql_columns(&self, table_data: &TableData) -> Result<Vec<String>> {
        let mut columns = Vec::new();

        if let Some(cols) = self.get_columns_from_table_data(table_data) {
            for (column_key, column) in cols {
                let column_name = column.name.as_ref().unwrap_or(column_key);

                // PostgreSQL no tiene AUTO_INCREMENT: `int/bigint + autoincrement` se
                // expresa con SERIAL/BIGSERIAL, que crean su propia secuencia
                // (DEFAULT nextval(...)) e implican NOT NULL. Sin esto, el `id` queda
                // como INTEGER plano sin default → al insertar sin id viola NOT NULL.
                let auto_inc = column.auto_increment.unwrap_or(false);
                let mapped_type = self.map_type_to_postgresql(&column.column_type, &column.length);
                let base_type = if auto_inc {
                    if mapped_type.to_uppercase().contains("BIGINT") {
                        "BIGSERIAL".to_string()
                    } else {
                        "SERIAL".to_string()
                    }
                } else {
                    mapped_type
                };
                let mut col_def = format!("{} {}", column_name, base_type);

                // Agregar CHECK constraint si hay enum_values
                if column.column_type.to_uppercase() == "ENUM" || base_type == "TEXT" {
                    if let Some(enum_values) = &column.enum_values {
                        if !enum_values.is_empty() {
                            let vals = enum_values.iter()
                                .map(|v| format!("'{}'", v.replace("'", "''")))
                                .collect::<Vec<_>>()
                                .join(", ");
                            col_def.push_str(&format!(" CHECK({} IN ({}))", column_name, vals));
                        }
                    }
                }

                // SERIAL/BIGSERIAL ya implican NOT NULL y traen su propio DEFAULT
                // (la secuencia); añadir NOT NULL/DEFAULT sería redundante o entraría
                // en conflicto, así que solo se aplican a columnas NO autoincrement.
                if !auto_inc {
                    if let Some(nullable) = column.nullable {
                        if !nullable {
                            col_def.push_str(" NOT NULL");
                        }
                    }
                }

                if let Some(primary) = column.primary {
                    if primary {
                        col_def.push_str(" PRIMARY KEY");
                    }
                }

                if !auto_inc {
                    if let Some(default) = &column.default {
                        if !default.is_null() {
                            col_def
                                .push_str(&format!(" DEFAULT {}", self.format_default_value(default, "postgresql")));
                        }
                    }
                }

                columns.push(col_def);
            }
        }

        if columns.is_empty() {
            return Err(anyhow::anyhow!("No columns defined for table"));
        }

        Ok(columns)
    }

    fn build_postgresql_constraints(&self, constraints: &serde_json::Value) -> Result<Vec<String>> {
        let mut constraint_defs = Vec::new();

        // Procesar foreign keys
        if let Some(foreign_keys) = constraints.get("foreign_keys").and_then(|v| v.as_array()) {
            for fk in foreign_keys {
                if let (Some(column), Some(references)) = (
                    fk.get("column").and_then(|v| v.as_str()),
                    fk.get("references").and_then(|v| v.as_object())
                ) {
                    if let (Some(ref_table), Some(ref_column)) = (
                        references.get("table").and_then(|v| v.as_str()),
                        references.get("column").and_then(|v| v.as_str())
                    ) {
                        let mut fk_def = format!(
                            "FOREIGN KEY ({}) REFERENCES {}({})",
                            column, ref_table, ref_column
                        );

                        // Agregar ON DELETE y ON UPDATE si están definidos
                        if let Some(on_delete) = references.get("onDelete").and_then(|v| v.as_str()) {
                            fk_def.push_str(&format!(" ON DELETE {}", on_delete.to_uppercase()));
                        }
                        if let Some(on_update) = references.get("onUpdate").and_then(|v| v.as_str()) {
                            fk_def.push_str(&format!(" ON UPDATE {}", on_update.to_uppercase()));
                        }

                        constraint_defs.push(fk_def);
                    }
                }
            }
        }

        // Procesar unique constraints
        if let Some(unique_constraints) = constraints.get("unique_constraints").and_then(|v| v.as_array()) {
            for unique_col in unique_constraints {
                if let Some(col_name) = unique_col.as_str() {
                    constraint_defs.push(format!("UNIQUE ({})", col_name));
                }
            }
        }

        // Para PostgreSQL, los indexes se crean con CREATE INDEX separado, no en CREATE TABLE
        // pero podemos incluirlos como comentario o ignorarlos aquí

        Ok(constraint_defs)
    }

    fn generate_mongodb_create_collection(
        &self,
        collection_name: &str,
        _table_data: &TableData,
    ) -> Result<String> {
        Ok(format!("db.createCollection('{}');", collection_name))
    }

    fn generate_insert(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        match database_type {
            "sqlite" | "mysql" | "postgresql" => {
                if let Some(data) = &operation.data {
                    if let Some(obj) = data.as_object() {
                        let mut columns = Vec::new();
                        let mut values = Vec::new();

                        for (key, value) in obj {
                            columns.push(key.clone());
                            values.push(self.format_value_for_sql(value));
                        }

                        if columns.is_empty() {
                            return Err(anyhow::anyhow!(
                                "No columns provided for insert operation"
                            ));
                        }

                        Ok(format!(
                            "INSERT INTO {} ({}) VALUES ({});",
                            operation.target,
                            columns.join(", "),
                            values.join(", ")
                        ))
                    } else {
                        Err(anyhow::anyhow!("Insert data must be an object"))
                    }
                } else {
                    Err(anyhow::anyhow!("No data provided for insert operation"))
                }
            }
            "mongodb" => {
                if let Some(data) = &operation.data {
                    Ok(format!("db.{}.insertOne({});", operation.target, data))
                } else {
                    Err(anyhow::anyhow!("No data provided for insert operation"))
                }
            }
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                database_type
            )),
        }
    }

    fn format_value_for_sql(&self, value: &serde_json::Value) -> String {
        match value {
            serde_json::Value::String(s) => {
                // Funciones SQL especiales que no deben entrecomillarse
                let s_upper = s.to_uppercase();
                match s_upper.as_str() {
                    "CURRENT_TIMESTAMP" | "NOW()" | "CURRENT_DATE" | "CURRENT_TIME"
                    | "NULL" | "TRUE" | "FALSE" => s_upper,
                    _ => format!("'{}'", s.replace("'", "''"))
                }
            },
            serde_json::Value::Number(n) => n.to_string(),
            serde_json::Value::Bool(b) => {
                // Convertir booleanos a formato SQL apropiado
                if *b { "1" } else { "0" }.to_string()
            },
            serde_json::Value::Null => "NULL".to_string(),
            _ => format!("'{}'", value.to_string().replace("'", "''")),
        }
    }

    fn generate_delete(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        match database_type {
            "sqlite" | "mysql" | "postgresql" => {
                let mut query = format!("DELETE FROM {}", operation.target);

                if let Some(conditions) = &operation.conditions {
                    if let Some(obj) = conditions.as_object() {
                        let mut where_clauses = Vec::new();
                        for (key, value) in obj {
                            if value.is_null() {
                                where_clauses.push(format!("{} IS NULL", key));
                            } else {
                                where_clauses.push(format!(
                                    "{} = {}",
                                    key,
                                    self.format_value_for_sql(value)
                                ));
                            }
                        }
                        if !where_clauses.is_empty() {
                            query.push_str(&format!(" WHERE {}", where_clauses.join(" AND ")));
                        }
                    }
                }

                query.push(';');
                Ok(query)
            }
            "mongodb" => {
                if let Some(conditions) = &operation.conditions {
                    Ok(format!(
                        "db.{}.deleteMany({});",
                        operation.target, conditions
                    ))
                } else {
                    Ok(format!("db.{}.deleteMany({{}});", operation.target))
                }
            }
            _ => Err(anyhow::anyhow!(
                "Unsupported database type: {}",
                database_type
            )),
        }
    }

    fn map_type_to_sqlite(&self, column_type: &str) -> &str {
        match column_type.to_uppercase().as_str() {
            "INT" | "INTEGER" | "BIGINT" => "INTEGER",
            "TEXT" | "VARCHAR" | "STRING" => "TEXT",
            "REAL" | "FLOAT" | "DOUBLE" | "DECIMAL" => "REAL",
            "BLOB" => "BLOB",
            "BOOLEAN" | "BOOL" => "INTEGER",
            _ => "TEXT",
        }
    }

    fn map_type_to_mysql(&self, column_type: &str, length: &Option<String>) -> String {
        let type_upper = column_type.to_uppercase();

        // Si el tipo ya está en formato MySQL nativo, devolverlo tal cual
        // Esto evita re-mapear tipos ya procesados por table_processor
        if type_upper.starts_with("VARCHAR(") ||
           type_upper.starts_with("DECIMAL(") ||
           type_upper.starts_with("TINYINT(") ||
           type_upper == "INT" ||
           type_upper == "BIGINT" ||
           type_upper == "TEXT" ||
           type_upper == "FLOAT" ||
           type_upper == "DOUBLE" ||
           type_upper == "BLOB" ||
           type_upper == "DATE" ||
           type_upper == "DATETIME" ||
           type_upper == "TIMESTAMP" ||
           type_upper == "JSON" {
            return column_type.to_string();
        }

        // Si no está mapeado, aplicar mapeo
        match type_upper.as_str() {
            "INTEGER" => "INT".to_string(),
            "STRING" => {
                if let Some(len) = length {
                    format!("VARCHAR({})", len)
                } else {
                    "VARCHAR(255)".to_string()
                }
            }
            "REAL" => "FLOAT".to_string(),
            "BOOLEAN" | "BOOL" => "TINYINT(1)".to_string(),
            _ => column_type.to_string(), // Mantener tipo original si no se reconoce
        }
    }

    fn map_type_to_postgresql(&self, column_type: &str, length: &Option<String>) -> String {
        let type_upper = column_type.to_uppercase();

        // Si el tipo ya está en formato PostgreSQL nativo, devolverlo tal cual
        if type_upper.starts_with("VARCHAR(") ||
           type_upper.starts_with("DECIMAL(") ||
           type_upper == "INTEGER" ||
           type_upper == "BIGINT" ||
           type_upper == "TEXT" ||
           type_upper == "REAL" ||
           type_upper.starts_with("DOUBLE") ||
           type_upper == "BYTEA" ||
           type_upper == "BOOLEAN" ||
           type_upper == "DATE" ||
           type_upper == "TIMESTAMP" ||
           type_upper == "JSONB" {
            return column_type.to_string();
        }

        // Si no está mapeado, aplicar mapeo
        match type_upper.as_str() {
            "INT" => "INTEGER".to_string(),
            "STRING" => {
                if let Some(len) = length {
                    format!("VARCHAR({})", len)
                } else {
                    "VARCHAR(255)".to_string()
                }
            }
            "FLOAT" => "REAL".to_string(),
            "DOUBLE" => "DOUBLE PRECISION".to_string(),
            "BLOB" => "BYTEA".to_string(),
            "BOOL" => "BOOLEAN".to_string(),
            "DATETIME" => "TIMESTAMP".to_string(),
            "JSON" => "JSONB".to_string(),
            _ => column_type.to_string(),
        }
    }

    // =========================================================================
    // NUEVAS OPERACIONES PARA .alter.cube
    // =========================================================================

    fn generate_rename_table(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No se proporcionaron datos para rename_table"))?;
        let old_name = data.get("last").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta la propiedad 'last' en rename_table"))?;
        let new_name = data.get("new").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta la propiedad 'new' en rename_table"))?;

        match database_type {
            "mysql" => Ok(format!("RENAME TABLE `{}` TO `{}`;", old_name, new_name)),
            "postgresql" | "sqlite" => Ok(format!("ALTER TABLE {} RENAME TO {};", old_name, new_name)),
            "mongodb" => Ok(format!("db.{}.renameCollection(\"{}\");", old_name, new_name)),
            _ => Err(anyhow::anyhow!("Motor de base de datos no soportado: {}", database_type)),
        }
    }

    fn generate_rename_column(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No se proporcionaron datos para rename_column"))?;
        let old_col = data.get("last").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta la propiedad 'last' en rename_column"))?;
        let new_col = data.get("new").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta la propiedad 'new' en rename_column"))?;
        let table = &operation.target;

        match database_type {
            "mysql" => Ok(format!("ALTER TABLE `{}` RENAME COLUMN `{}` TO `{}`;", table, old_col, new_col)),
            "postgresql" => Ok(format!("ALTER TABLE {} RENAME COLUMN {} TO {};", table, old_col, new_col)),
            "sqlite" => Ok(format!("ALTER TABLE {} RENAME COLUMN {} TO {};", table, old_col, new_col)),
            "mongodb" => Ok(format!(
                "db.{}.updateMany({{}}, {{$rename: {{\"{}\":\"{}\"}}}});",
                table, old_col, new_col
            )),
            _ => Err(anyhow::anyhow!("Motor de base de datos no soportado: {}", database_type)),
        }
    }

    fn generate_alter_table_modify_column(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No se proporcionaron datos para alter_table_modify_column"))?;
        let col_name = data.get("column_name").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta 'column_name' en alter_table_modify_column"))?;
        let change = data.get("change").and_then(|v| v.as_str()).unwrap_or("type");
        let new_val = data.get("new").and_then(|v| v.as_str()).unwrap_or("");
        let table = &operation.target;

        match database_type {
            "mysql" => {
                let type_expr = if change == "length" {
                    // Para cambio de longitud necesitaríamos conocer el tipo base
                    // Generamos con VARCHAR como ejemplo documentado
                    format!("VARCHAR({})", new_val)
                } else {
                    self.map_cube_type_to_mysql(new_val)
                };
                Ok(format!("ALTER TABLE `{}` MODIFY COLUMN `{}` {};", table, col_name, type_expr))
            }
            "postgresql" => {
                let type_expr = if change == "length" {
                    format!("VARCHAR({})", new_val)
                } else {
                    self.map_cube_type_to_postgresql(new_val)
                };
                Ok(format!("ALTER TABLE {} ALTER COLUMN {} TYPE {};", table, col_name, type_expr))
            }
            "sqlite" => {
                Err(anyhow::anyhow!(
                    "SQLite no soporta MODIFY COLUMN. Para cambiar {} de la columna '{}' en '{}' actualiza el .table.cube y ejecuta table:refresh (recrea la tabla preservando datos), o usa table:fresh.",
                    change, col_name, table
                ))
            }
            "mongodb" => Ok(format!(
                "-- MongoDB no tiene tipos de columna fijos. Actualiza los documentos manualmente si es necesario."
            )),
            _ => Err(anyhow::anyhow!("Motor de base de datos no soportado: {}", database_type)),
        }
    }

    fn generate_alter_table_change_default(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No se proporcionaron datos para alter_table_change_default"))?;
        let col_name = data.get("column_name").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta 'column_name' en alter_table_change_default"))?;
        let new_val = data.get("new").and_then(|v| v.as_str()).unwrap_or("");
        let table = &operation.target;

        // Si new es vacío o "null", se elimina el default
        let is_drop = new_val.is_empty() || new_val == "null";

        match database_type {
            "mysql" => {
                if is_drop {
                    Ok(format!("ALTER TABLE `{}` ALTER COLUMN `{}` DROP DEFAULT;", table, col_name))
                } else {
                    // MySQL trata '\' como escape: duplicar backslashes y comillas
                    let escaped = new_val.replace('\\', "\\\\").replace('\'', "''");
                    Ok(format!("ALTER TABLE `{}` ALTER COLUMN `{}` SET DEFAULT '{}';", table, col_name, escaped))
                }
            }
            "postgresql" => {
                if is_drop {
                    Ok(format!("ALTER TABLE {} ALTER COLUMN {} DROP DEFAULT;", table, col_name))
                } else {
                    let escaped = new_val.replace('\'', "''");
                    Ok(format!("ALTER TABLE {} ALTER COLUMN {} SET DEFAULT '{}';", table, col_name, escaped))
                }
            }
            "sqlite" => {
                Err(anyhow::anyhow!(
                    "SQLite no soporta ALTER COLUMN SET DEFAULT. Para cambiar el default de '{}' en '{}' usa @deleteColumn + @addColumn en un .alter.cube, o recrea la tabla con table:fresh.",
                    col_name, table
                ))
            }
            "mongodb" => Ok(format!(
                "-- MongoDB no tiene defaults de columna. Maneja los defaults en tu aplicación."
            )),
            _ => Err(anyhow::anyhow!("Motor de base de datos no soportado: {}", database_type)),
        }
    }

    fn generate_alter_table_modify_options(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No se proporcionaron datos para alter_table_modify_options"))?;
        let col_name = data.get("column_name").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta 'column_name' en alter_table_modify_options"))?;
        let table = &operation.target;

        let add_opts: Vec<String> = data.get("add")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let remove_opts: Vec<String> = data.get("remove")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();

        let mut queries = Vec::new();

        // Procesar adiciones de opciones
        for opt in &add_opts {
            let query = match opt.as_str() {
                "unique" => match database_type {
                    "mysql" => format!("ALTER TABLE `{}` ADD UNIQUE INDEX `idx_{}_{}`(`{}`);", table, table, col_name, col_name),
                    "postgresql" => format!("ALTER TABLE {} ADD CONSTRAINT uq_{}_{} UNIQUE ({});", table, table, col_name, col_name),
                    "sqlite" => format!("CREATE UNIQUE INDEX IF NOT EXISTS idx_{}_{} ON {}({});", table, col_name, table, col_name),
                    _ => format!("-- ADD UNIQUE para '{}' en '{}'", col_name, table),
                },
                "index" => match database_type {
                    "mysql" => format!("ALTER TABLE `{}` ADD INDEX `idx_{}_{}`(`{}`);", table, table, col_name, col_name),
                    "postgresql" => format!("CREATE INDEX IF NOT EXISTS idx_{}_{} ON {}({});", table, col_name, table, col_name),
                    "sqlite" => format!("CREATE INDEX IF NOT EXISTS idx_{}_{} ON {}({});", table, col_name, table, col_name),
                    _ => format!("-- ADD INDEX para '{}' en '{}'", col_name, table),
                },
                other => return Err(anyhow::anyhow!(
                    "La opción '{}' no se puede agregar con @changeOptions: requiere MODIFY/ALTER COLUMN con el tipo completo de la columna '{}'. Usa @changeType en el .alter.cube.",
                    other, col_name
                )),
            };
            queries.push(query);
        }

        // Procesar eliminaciones de opciones
        for opt in &remove_opts {
            let query = match opt.as_str() {
                "unique" => match database_type {
                    "mysql" => format!("ALTER TABLE `{}` DROP INDEX `idx_{}_{}`;\n-- O bien: ALTER TABLE `{}` DROP INDEX <nombre_real_del_indice>;", table, table, col_name, table),
                    "postgresql" => format!("ALTER TABLE {} DROP CONSTRAINT uq_{}_{};", table, table, col_name),
                    "sqlite" => format!("DROP INDEX IF EXISTS idx_{}_{};", table, col_name),
                    _ => format!("-- DROP UNIQUE para '{}' en '{}'", col_name, table),
                },
                "index" => match database_type {
                    "mysql" => format!("ALTER TABLE `{}` DROP INDEX `idx_{}_{}`;\n-- O bien: ALTER TABLE `{}` DROP INDEX <nombre_real_del_indice>;", table, table, col_name, table),
                    "postgresql" | "sqlite" => format!("DROP INDEX IF EXISTS idx_{}_{};", table, col_name),
                    _ => format!("-- DROP INDEX para '{}' en '{}'", col_name, table),
                },
                other => return Err(anyhow::anyhow!(
                    "La opción '{}' no se puede eliminar con @changeOptions: requiere MODIFY/ALTER COLUMN con el tipo completo de la columna '{}'. Usa @changeType en el .alter.cube.",
                    other, col_name
                )),
            };
            queries.push(query);
        }

        if queries.is_empty() {
            Ok(format!("-- No se especificaron cambios de opciones para la columna '{}' en '{}'", col_name, table))
        } else {
            Ok(queries.join("\n"))
        }
    }

    fn generate_alter_table_change_enum(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No se proporcionaron datos para alter_table_change_enum"))?;
        let col_name = data.get("column_name").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Falta 'column_name' en alter_table_change_enum"))?;
        let values: Vec<String> = data.get("values")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let table = &operation.target;

        match database_type {
            "mysql" => {
                // MySQL trata '\' como escape: duplicar backslashes y comillas
                let enum_values_sql = values.iter()
                    .map(|v| format!("'{}'", v.replace('\\', "\\\\").replace('\'', "''")))
                    .collect::<Vec<_>>()
                    .join(", ");
                Ok(format!(
                    "ALTER TABLE `{}` MODIFY COLUMN `{}` ENUM({});",
                    table, col_name, enum_values_sql
                ))
            },
            "postgresql" => Err(anyhow::anyhow!(
                "@changeEnumValues no está soportado en PostgreSQL: cambiar un ENUM requiere recrear el tipo (ALTER TYPE). Para la columna '{}' en '{}' hazlo manualmente con ALTER TYPE <tipo_enum> ADD VALUE, o recrea la tabla con table:fresh.",
                col_name, table
            )),
            "sqlite" => Err(anyhow::anyhow!(
                "@changeEnumValues no está soportado en SQLite (no tiene ENUM nativo). Para la columna '{}' en '{}' recrea la tabla con table:fresh, que regenera el CHECK constraint con los valores nuevos.",
                col_name, table
            )),
            "mongodb" => Ok(format!(
                "-- MongoDB no tiene tipos ENUM. Valida los valores en tu aplicación o usa validación de esquema:\n-- db.runCommand({{collMod: '{}', validator: {{$jsonSchema: {{properties: {{'{}': {{enum: [{}]}}}}}}}}}})",
                table, col_name,
                values.iter().map(|v| format!("\"{}\"", v)).collect::<Vec<_>>().join(", ")
            )),
            _ => Err(anyhow::anyhow!("Motor de base de datos no soportado: {}", database_type)),
        }
    }

    // Mapeo de tipos cube → MySQL para alter operations
    fn map_cube_type_to_mysql(&self, cube_type: &str) -> String {
        match cube_type.to_lowercase().as_str() {
            "varchar" => "VARCHAR(255)".to_string(),
            "int" => "INT".to_string(),
            "text" => "TEXT".to_string(),
            "tinyint" => "TINYINT".to_string(),
            "boolean" => "TINYINT(1)".to_string(),
            "date" => "DATE".to_string(),
            "datetime" => "DATETIME".to_string(),
            "timestamp" => "TIMESTAMP".to_string(),
            "decimal" => "DECIMAL(10,2)".to_string(),
            "float" => "FLOAT".to_string(),
            "double" => "DOUBLE".to_string(),
            "json" => "JSON".to_string(),
            other => other.to_uppercase(),
        }
    }

    // Mapeo de tipos cube → PostgreSQL para alter operations
    fn map_cube_type_to_postgresql(&self, cube_type: &str) -> String {
        match cube_type.to_lowercase().as_str() {
            "varchar" => "VARCHAR(255)".to_string(),
            "int" => "INTEGER".to_string(),
            "text" => "TEXT".to_string(),
            "tinyint" => "SMALLINT".to_string(),
            "boolean" => "BOOLEAN".to_string(),
            "date" => "DATE".to_string(),
            "datetime" | "timestamp" => "TIMESTAMP".to_string(),
            "decimal" => "DECIMAL(10,2)".to_string(),
            "float" => "REAL".to_string(),
            "double" => "DOUBLE PRECISION".to_string(),
            "json" => "JSONB".to_string(),
            other => other.to_uppercase(),
        }
    }

    /// `CREATE EXTENSION IF NOT EXISTS vector;` (pgvector). No-op fuera de Postgres.
    fn generate_create_extension(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        if database_type != "postgresql" {
            return Ok(String::new());
        }
        let name = operation
            .data
            .as_ref()
            .and_then(|d| d.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("vector");
        // Solo identificadores simples (evita inyección en DDL).
        if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err(anyhow::anyhow!("Invalid extension name: {}", name));
        }
        Ok(format!("CREATE EXTENSION IF NOT EXISTS {};", name))
    }

    /// Índice ANN de pgvector: `CREATE INDEX ... USING hnsw (col vector_cosine_ops);`
    /// El opclass se deriva de la métrica; el método de `index` (hnsw|ivfflat).
    fn generate_create_vector_index(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        if database_type != "postgresql" {
            return Ok(String::new());
        }
        let data = operation
            .data
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("No data provided for create_vector_index"))?;
        let column = data
            .get("column")
            .and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Missing 'column' in create_vector_index"))?;
        let metric = data.get("metric").and_then(|v| v.as_str()).unwrap_or("cosine");
        let index = data.get("index").and_then(|v| v.as_str()).unwrap_or("hnsw");
        let table = &operation.target;

        let opclass = match metric.to_lowercase().as_str() {
            "euclidean" | "l2" => "vector_l2_ops",
            "dotproduct" | "dot" | "inner" | "ip" => "vector_ip_ops",
            _ => "vector_cosine_ops", // cosine (default)
        };
        let method = if index.eq_ignore_ascii_case("ivfflat") { "ivfflat" } else { "hnsw" };
        let index_name = format!("idx_{}_{}_{}", table, column, method);

        Ok(format!(
            "CREATE INDEX IF NOT EXISTS {} ON {} USING {} ({} {});",
            index_name, table, method, column, opclass
        ))
    }

    fn generate_create_index(&self, operation: &DmlOperation, database_type: &str) -> Result<String> {
        let data = operation.data.as_ref()
            .ok_or_else(|| anyhow::anyhow!("No data provided for create_index operation"))?;

        let index_name = data.get("name").and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("Missing 'name' in create_index data"))?;

        let columns: Vec<&str> = data.get("columns")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|c| c.as_str()).collect())
            .unwrap_or_default();

        if columns.is_empty() {
            return Err(anyhow::anyhow!("create_index requires at least one column"));
        }

        let is_unique = data.get("unique")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let table = &operation.target;
        let unique_kw = if is_unique { "UNIQUE " } else { "" };

        match database_type {
            "mysql" => {
                let escaped_cols: Vec<String> = columns.iter()
                    .map(|c| format!("`{}`", c))
                    .collect();
                Ok(format!(
                    "CREATE {}INDEX IF NOT EXISTS `{}` ON `{}`({});",
                    unique_kw, index_name, table, escaped_cols.join(", ")
                ))
            }
            "postgresql" => {
                let cols_str = columns.join(", ");
                Ok(format!(
                    "CREATE {}INDEX IF NOT EXISTS {} ON {}({});",
                    unique_kw, index_name, table, cols_str
                ))
            }
            "sqlite" => {
                let cols_str = columns.join(", ");
                Ok(format!(
                    "CREATE {}INDEX IF NOT EXISTS {} ON {}({});",
                    unique_kw, index_name, table, cols_str
                ))
            }
            "mongodb" => {
                let doc: Vec<String> = columns.iter()
                    .map(|c| format!("\"{}\": 1", c))
                    .collect();
                let opts = if is_unique {
                    format!(", {{unique: true, name: \"{}\"}}", index_name)
                } else {
                    format!(", {{name: \"{}\"}}", index_name)
                };
                Ok(format!(
                    "db.{}.createIndex({{{}}}{});",
                    table, doc.join(", "), opts
                ))
            }
            _ => Err(anyhow::anyhow!("Unsupported database type: {}", database_type)),
        }
    }

    pub fn separate_operations(
        &self,
        dml_json: &str,
    ) -> Result<(Vec<DmlOperation>, Vec<DmlOperation>)> {
        let operations: Vec<DmlOperation> = serde_json::from_str(dml_json).map_err(|e| {
            anyhow::anyhow!("Failed to parse DML JSON in separate_operations: {}", e)
        })?;

        let mut config_operations = Vec::new();
        let mut regular_operations = Vec::new();

        for operation in operations {
            match operation.target.as_str() {
                "dbcube_metadata_config" | "dbcube_computes_config" | "dbcube_schemas_config" | "dbcube_vectors_config" => {
                    config_operations.push(operation);
                }
                _ => {
                    regular_operations.push(operation);
                }
            }
        }

        Ok((config_operations, regular_operations))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// DML de una tabla con una columna booleana que lleva `defaultValue`.
    fn dml_con_boolean_default(valor: bool) -> String {
        serde_json::json!([{
            "operation": "create_table",
            "target": "engines",
            "data": {
                "definition": {
                    "columns": {
                        "id": { "name": "id", "type": "INTEGER", "nullable": false,
                                "primary": true, "auto_increment": true },
                        "is_available": { "name": "is_available", "type": "BOOLEAN",
                                          "nullable": false, "default": valor }
                    },
                    "constraints": { "primary_keys": ["id"], "foreign_keys": [],
                                     "unique_constraints": [], "indexes": [] }
                },
                "database": "control"
            },
            "conditions": null
        }]).to_string()
    }

    fn sql_para(motor: &str, valor: bool) -> String {
        QueryGenerator::new()
            .generate_queries(&dml_con_boolean_default(valor), motor)
            .expect("la generacion no deberia fallar")
            .join(" ")
    }

    /// PostgreSQL tiene un BOOLEAN real y NO castea integer -> boolean. Emitir
    /// `DEFAULT 0` rompia el CREATE TABLE entero con
    /// "column is of type boolean but default expression is of type integer",
    /// y en `table:refresh` el fallo ademas pasaba desapercibido.
    #[test]
    fn postgresql_emite_true_false_en_defaults_booleanos() {
        let sql = sql_para("postgresql", false);
        assert!(sql.contains("DEFAULT FALSE"), "se esperaba DEFAULT FALSE en: {}", sql);
        assert!(!sql.contains("DEFAULT 0"), "PostgreSQL no admite DEFAULT 0 en boolean: {}", sql);

        let sql = sql_para("postgresql", true);
        assert!(sql.contains("DEFAULT TRUE"), "se esperaba DEFAULT TRUE en: {}", sql);
        assert!(!sql.contains("DEFAULT 1"), "PostgreSQL no admite DEFAULT 1 en boolean: {}", sql);
    }

    /// MySQL y SQLite no tienen tipo booleano propio (TINYINT(1) / INTEGER):
    /// ahi 1/0 es lo correcto y no debe cambiar.
    #[test]
    fn mysql_y_sqlite_siguen_usando_uno_y_cero() {
        for motor in ["mysql", "sqlite"] {
            let sql = sql_para(motor, true);
            assert!(sql.contains("DEFAULT 1"), "{}: se esperaba DEFAULT 1 en: {}", motor, sql);

            let sql = sql_para(motor, false);
            assert!(sql.contains("DEFAULT 0"), "{}: se esperaba DEFAULT 0 en: {}", motor, sql);
        }
    }

    /// El alias corto `postgres` viaja en la config de algunos proyectos; debe
    /// comportarse igual que `postgresql` o el arreglo se cae por un lado.
    #[test]
    fn el_alias_postgres_se_comporta_igual() {
        let generador = QueryGenerator::new();
        assert_eq!(generador.format_default_value(&serde_json::json!(true), "postgres"), "TRUE");
        assert_eq!(generador.format_default_value(&serde_json::json!(false), "postgres"), "FALSE");
        assert_eq!(generador.format_default_value(&serde_json::json!(true), "postgresql"), "TRUE");
    }

    /// Los defaults no booleanos no se tocan: mismo resultado en todos los motores.
    #[test]
    fn los_demas_defaults_no_cambian_por_motor() {
        let g = QueryGenerator::new();
        for motor in ["postgresql", "mysql", "sqlite"] {
            assert_eq!(g.format_default_value(&serde_json::json!(42), motor), "42");
            assert_eq!(g.format_default_value(&serde_json::json!("hola"), motor), "'hola'");
            assert_eq!(g.format_default_value(&serde_json::json!("CURRENT_TIMESTAMP"), motor), "CURRENT_TIMESTAMP");
            assert_eq!(g.format_default_value(&serde_json::json!(null), motor), "NULL");
            // comillas simples escapadas (no romper el SQL ni abrir inyeccion)
            assert_eq!(g.format_default_value(&serde_json::json!("O'Brien"), motor), "'O''Brien'");
        }
    }
}
