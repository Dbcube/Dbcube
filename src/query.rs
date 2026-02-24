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
                            format!(" DEFAULT {}", self.format_default_value(default))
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
                        col_def
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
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
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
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
                    "sqlite" => {
                        Ok(format!("-- SQLite requiere recrear la tabla para eliminar columnas\n-- DROP COLUMN {} FROM {}", column_name, operation.target))
                    }
                    "mysql" | "postgresql" => Ok(format!(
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
                        col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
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
                        col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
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
                        col_def.push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
                    }
                }

                Ok(col_def)
            }
            _ => Err(anyhow::anyhow!("Unsupported database type for column definition: {}", database_type)),
        }
    }

    fn format_default_value(&self, value: &serde_json::Value) -> String {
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
                // MySQL/SQLite: 0 o 1 para TINYINT/INTEGER
                // PostgreSQL soporta TRUE/FALSE directamente
                if *b { "1" } else { "0" }.to_string()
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
                // Usar el name del campo si existe, sino usar la key del HashMap
                let column_name = column.name.as_ref().unwrap_or(column_key);

                let mut col_def = format!(
                    "{} {}",
                    column_name,
                    self.map_type_to_sqlite(&column.column_type)
                );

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
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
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
                // Usar el name del campo si existe, sino usar la key del HashMap
                let column_name = column.name.as_ref().unwrap_or(column_key);

                let mut col_def = format!(
                    "`{}` {}",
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
                        col_def
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
                    }
                }

                eprintln!("DEBUG MySQL column definition: {}", col_def);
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
                // Usar el name del campo si existe, sino usar la key del HashMap
                let column_name = column.name.as_ref().unwrap_or(column_key);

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
                            .push_str(&format!(" DEFAULT {}", self.format_default_value(default)));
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
                "dbcube_metadata_config" | "dbcube_computes_config" | "dbcube_schemas_config" => {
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
