use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fmt;
use std::fs;

// Estructura para representar cambios en el esquema
#[derive(Debug)]
struct SchemaChanges {
    columns_to_add: Vec<(String, FieldProperties)>,
    columns_to_remove: Vec<String>,
    columns_to_modify: Vec<(String, FieldProperties)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DMLAction {
    pub operation: String,
    pub target: String,
    pub data: Value,
    pub conditions: Option<Value>,
}

impl fmt::Display for DMLAction {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} on {} with data: {}",
            self.operation, self.target, self.data
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FieldProperties {
    pub field_type: Option<String>,
    pub length: Option<String>,
    pub required: Option<String>,
    pub primary: Option<String>,
    pub auto_increment: Option<String>,
    pub unique: Option<String>,
    pub index: Option<String>,
    pub unsigned: Option<String>,
    pub zerofill: Option<String>,
    pub options: Option<Vec<String>>,
    pub enum_values: Option<Vec<String>>,
    pub default_value: Option<String>,
    pub foreign: Option<HashMap<String, String>>,
    pub value: Option<String>,
    pub comment: Option<String>,
    pub nullable: Option<String>,
    // ── Columnas vectoriales (Data + AI ORM) — aditivo ──
    pub dimension: Option<String>,
    pub metric: Option<String>,
    pub vector_index: Option<String>,
    pub embed_from: Option<Vec<String>>,
    pub model: Option<String>,
    pub sync: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ParsedSchema {
    pub database: String,
    pub table: String,
    pub column: HashMap<String, FieldProperties>,
    pub table_description: String,
    pub indexes: Vec<serde_json::Value>,
}

pub struct ColumnProcessor {
    type_mapper: TypeMapper,
    compute_manager: ComputeManager,
}

impl ColumnProcessor {
    pub fn new() -> Self {
        ColumnProcessor {
            type_mapper: TypeMapper::new(),
            compute_manager: ComputeManager::new(),
        }
    }

    pub fn process(
        &self,
        file_path: &str,
        db_type: &str,
        database_ref: &str,
        mode: &str,
    ) -> Result<Vec<DMLAction>, String> {
        let parsed_schema = self.parse_column_from_file(file_path)?;

        match mode {
            "fresh" => self.generate_fresh_queries_dml(&parsed_schema, db_type, database_ref),
            "refresh" => self.generate_refresh_queries_dml(&parsed_schema, db_type, database_ref),
            _ => Err(format!("Modo no soportado: {}", mode)),
        }
    }

    /// Método público para que AlterProcessor pueda parsear definiciones de columnas sin contexto de archivo completo.
    /// Recibe el contenido interno de los campos (sin @columns({...})) y devuelve el mapa de columnas.
    pub fn parse_columns_from_definition(&self, content: &str) -> Result<HashMap<String, FieldProperties>, String> {
        let fields = self.extract_fields(content)?;
        let mut column = HashMap::new();
        for field in fields {
            let field_props = self.extract_field_properties(&field.content)?;
            column.insert(field.name, field_props);
        }
        Ok(column)
    }

    pub fn parse_column_from_file(&self, file_path: &str) -> Result<ParsedSchema, String> {
        let content = fs::read_to_string(file_path)
            .map_err(|e| format!("Error leyendo archivo {}: {}", file_path, e))?;

        self.parse_column(&content)
    }

    pub fn parse_column(&self, content: &str) -> Result<ParsedSchema, String> {
        let mut database = String::new();
        let mut table = String::new();
        let mut table_description = String::new();

        // Extraer nombre de la base de datos
        let db_regex = Regex::new(r#"@database\("([^"]+)"\);"#).unwrap();
        if let Some(captures) = db_regex.captures(content) {
            database = captures[1].to_string();
        }

        // Extraer nombre de la tabla y descripcion.
        //
        // Se lee primero el bloque @meta entero y luego cada propiedad por
        // separado. Antes un unico regex exigia name Y description seguidos y en
        // ese orden: un `@meta({ name: "x"; });` legitimo (description es
        // opcional) no casaba, el nombre se quedaba vacio y el motor acababa
        // generando `CREATE TABLE  (...)` -> "syntax error at or near (".
        let meta_regex = Regex::new(r#"(?s)@meta\s*\(\s*\{(.*?)\}\s*\)\s*;"#).unwrap();
        if let Some(captures) = meta_regex.captures(content) {
            let meta_body = captures[1].to_string();

            let name_regex = Regex::new(r#"(?s)\bname\s*:\s*"([^"]*)""#).unwrap();
            if let Some(name_captures) = name_regex.captures(&meta_body) {
                table = name_captures[1].trim().to_string();
            }

            let description_regex = Regex::new(r#"(?s)\bdescription\s*:\s*"([^"]*)""#).unwrap();
            if let Some(description_captures) = description_regex.captures(&meta_body) {
                table_description = description_captures[1].to_string();
            }
        }

        // Sin nombre no hay tabla que crear. Fallar aqui, con el fichero delante,
        // en vez de emitir un CREATE TABLE sin nombre que solo revienta al llegar
        // a la base con un error de sintaxis que no señala a nada.
        if table.is_empty() {
            return Err(
                "Error: falta el nombre de la tabla. Declara @meta({ name: \"mi_tabla\"; }); en el .cube."
                    .to_string(),
            );
        }

        // Extraer columnas
        let column = self.extract_columns(content)?;

        // Validar que no exista una columna llamada 'uuid'
        if column.contains_key("uuid") {
            return Err("Error: No se puede definir una columna llamada 'uuid'. La columna UUID es generada automáticamente por el sistema.".to_string());
        }

        // Extraer indexes definidos con @indexes({...})
        let indexes = self.parse_indexes(content);

        Ok(ParsedSchema {
            database,
            table,
            column,
            table_description,
            indexes,
        })
    }

    fn parse_indexes(&self, content: &str) -> Vec<serde_json::Value> {
        let mut indexes = Vec::new();

        let indexes_start = match content.find("@indexes({") {
            Some(pos) => pos,
            None => return indexes,
        };

        let mut open_braces = 0;
        let mut indexes_content = String::new();
        let mut i = indexes_start + 10; // after '@indexes({'

        let chars: Vec<char> = content.chars().collect();
        while i < chars.len() {
            match chars[i] {
                '{' => open_braces += 1,
                '}' => {
                    if open_braces == 0 {
                        break;
                    }
                    open_braces -= 1;
                }
                _ => {}
            }
            indexes_content.push(chars[i]);
            i += 1;
        }

        let fields = match self.extract_fields(&indexes_content) {
            Ok(f) => f,
            Err(_) => return indexes,
        };

        for field in fields {
            let columns = self.extract_index_columns(&field.content);
            let unique = self.extract_index_unique(&field.content);

            indexes.push(json!({
                "name": field.name,
                "columns": columns,
                "unique": unique,
                "type": "BTREE"
            }));
        }

        indexes
    }

    fn extract_index_columns(&self, content: &str) -> Vec<String> {
        let col_regex = Regex::new(r#"columns\s*:\s*(\[[^\]]*\])"#).unwrap();
        if let Some(cap) = col_regex.captures(content) {
            return self.parse_array_value(&cap[1]);
        }
        Vec::new()
    }

    fn extract_index_unique(&self, content: &str) -> bool {
        let unique_regex = Regex::new(r#"unique\s*:\s*(true|false)"#).unwrap();
        if let Some(cap) = unique_regex.captures(content) {
            return &cap[1] == "true";
        }
        false
    }

    fn extract_columns(&self, content: &str) -> Result<HashMap<String, FieldProperties>, String> {
        let mut column = HashMap::new();

        // Buscar el inicio de @columns({
        let column_start = content
            .find("@columns({")
            .ok_or("No se encontró @columns({ en el contenido")?;

        let mut open_braces = 0;
        let mut column_content = String::new();
        let mut i = column_start + 10; // Posición después de '@columns({'

        let chars: Vec<char> = content.chars().collect();
        while i < chars.len() {
            match chars[i] {
                '{' => open_braces += 1,
                '}' => {
                    if open_braces == 0 {
                        if i + 1 < chars.len() && chars[i + 1] == ')' {
                            // Terminamos aquí
                        }
                        break;
                    }
                    open_braces -= 1;
                }
                _ => {}
            }
            column_content.push(chars[i]);
            i += 1;
        }

        // Procesar el contenido del esquema
        let fields = self.extract_fields(&column_content)?;

        for field in fields {
            let field_props = self.extract_field_properties(&field.content)?;

            // Validar nombres de columnas reservados
            if field.name.to_lowercase() == "uuid" {
                return Err(format!("Error: No se puede definir una columna llamada '{}'. La columna UUID es generada automáticamente por el sistema.", field.name));
            }

            column.insert(field.name, field_props);
        }

        Ok(column)
    }

    fn extract_fields(&self, column_definition: &str) -> Result<Vec<FieldMatch>, String> {
        let mut fields = Vec::new();
        let mut i = 0;
        let chars: Vec<char> = column_definition.chars().collect();

        while i < chars.len() {
            // Buscar el siguiente nombre de campo
            let remaining: String = chars[i..].iter().collect();
            let field_regex = Regex::new(r"^\s*(\w+)\s*:\s*\{").unwrap();

            if let Some(captures) = field_regex.captures(&remaining) {
                let field_name = captures[1].to_string();
                let field_start = i + captures.get(0).unwrap().end();

                // Encontrar el contenido del campo balanceando llaves
                let mut brace_count = 1;
                let mut j = field_start;
                let mut field_content = String::new();

                while j < chars.len() && brace_count > 0 {
                    match chars[j] {
                        '{' => brace_count += 1,
                        '}' => brace_count -= 1,
                        _ => {}
                    }

                    if brace_count > 0 {
                        field_content.push(chars[j]);
                    }
                    j += 1;
                }

                fields.push(FieldMatch {
                    name: field_name,
                    content: field_content,
                });

                i = j;
            } else {
                i += 1;
            }
        }

        Ok(fields)
    }

    // FUNCIÓN CORREGIDA: Ahora maneja correctamente los valores complejos como @compute
    fn extract_field_properties(&self, field_content: &str) -> Result<FieldProperties, String> {
        let mut props = FieldProperties {
            field_type: None,
            length: None,
            required: None,
            primary: None,
            auto_increment: None,
            unique: None,
            index: None,
            unsigned: None,
            zerofill: None,
            options: None,
            enum_values: None,
            default_value: None,
            foreign: None,
            value: None,
            comment: None,
            nullable: None,
            dimension: None,
            metric: None,
            vector_index: None,
            embed_from: None,
            model: None,
            sync: None,
        };

        // Procesar el contenido caracter por caracter para manejar correctamente
        // los valores complejos que pueden contener puntos y comas internos
        let chars: Vec<char> = field_content.chars().collect();
        let mut i = 0;

        while i < chars.len() {
            // Saltear espacios en blanco
            while i < chars.len() && chars[i].is_whitespace() {
                i += 1;
            }

            if i >= chars.len() {
                break;
            }

            // Buscar el nombre de la propiedad
            let mut prop_name = String::new();
            while i < chars.len() && (chars[i].is_alphanumeric() || chars[i] == '_') {
                prop_name.push(chars[i]);
                i += 1;
            }

            if prop_name.is_empty() {
                i += 1;
                continue;
            }

            // Saltear espacios y buscar ':'
            while i < chars.len() && chars[i].is_whitespace() {
                i += 1;
            }

            if i >= chars.len() || chars[i] != ':' {
                i += 1;
                continue;
            }

            i += 1; // Saltar el ':'

            // Saltear espacios después del ':'
            while i < chars.len() && chars[i].is_whitespace() {
                i += 1;
            }

            if i >= chars.len() {
                break;
            }

            // Extraer el valor de la propiedad
            let prop_value = self.extract_property_value(&chars, &mut i)?;

            // Asignar el valor a la propiedad correspondiente
            match prop_name.as_str() {
                "type" => props.field_type = Some(self.clean_string_value(&prop_value)),
                "length" => {
                    let length_val = self.clean_string_value(&prop_value);
                    props.length = Some(length_val);
                }
                "required" => props.required = Some(self.clean_string_value(&prop_value)),
                "primary" => props.primary = Some(self.clean_string_value(&prop_value)),
                "autoIncrement" => {
                    props.auto_increment = Some(self.clean_string_value(&prop_value))
                }
                "unique" => props.unique = Some(self.clean_string_value(&prop_value)),
                "index" => props.index = Some(self.clean_string_value(&prop_value)),
                "unsigned" => props.unsigned = Some(self.clean_string_value(&prop_value)),
                "zerofill" => props.zerofill = Some(self.clean_string_value(&prop_value)),
                "options" => {
                    let options_arr = self.parse_array_value(&prop_value);
                    props.options = Some(options_arr.clone());
                    self.process_options(&options_arr, &mut props);
                }
                "enumValues" => props.enum_values = Some(self.parse_array_value(&prop_value)),
                "defaultValue" => props.default_value = Some(self.clean_string_value(&prop_value)),
                "value" => props.value = Some(prop_value), // Mantener valor original para @compute
                "comment" => props.comment = Some(self.clean_string_value(&prop_value)),
                "nullable" => props.nullable = Some(self.clean_string_value(&prop_value)),
                "foreign" => props.foreign = Some(self.parse_object_value(&prop_value)),
                // ── Propiedades de columna vectorial (Data + AI ORM) ──
                "dimension" => props.dimension = Some(self.clean_string_value(&prop_value)),
                "metric" => props.metric = Some(self.clean_string_value(&prop_value)),
                // `index` en una columna vector es HNSW/IVFFlat; se guarda aparte
                // para no chocar con el `index` booleano de columnas normales.
                "index" if props.field_type.as_deref() == Some("vector") => {
                    props.vector_index = Some(self.clean_string_value(&prop_value))
                }
                "from" => props.embed_from = Some(self.parse_array_value(&prop_value)),
                "model" => props.model = Some(self.clean_string_value(&prop_value)),
                "sync" => props.sync = Some(self.clean_string_value(&prop_value)),
                _ => {}
            }
        }

        Ok(props)
    }

    // NUEVA FUNCIÓN: Extrae correctamente el valor de una propiedad manejando estructuras complejas
    fn extract_property_value(&self, chars: &[char], i: &mut usize) -> Result<String, String> {
        let mut value = String::new();
        let mut paren_count = 0;
        let mut brace_count = 0;
        let mut bracket_count = 0;
        let mut in_string = false;
        let mut string_char = '\0';
        let mut escape_next = false;

        while *i < chars.len() {
            let ch = chars[*i];

            if escape_next {
                value.push(ch);
                escape_next = false;
                *i += 1;
                continue;
            }

            if ch == '\\' && in_string {
                value.push(ch);
                escape_next = true;
                *i += 1;
                continue;
            }

            if !in_string && (ch == '"' || ch == '\'') {
                in_string = true;
                string_char = ch;
                value.push(ch);
                *i += 1;
                continue;
            }

            if in_string && ch == string_char {
                in_string = false;
                value.push(ch);
                *i += 1;
                continue;
            }

            if !in_string {
                match ch {
                    '(' => paren_count += 1,
                    ')' => {
                        if paren_count > 0 {
                            paren_count -= 1;
                        }
                    }
                    '{' => brace_count += 1,
                    '}' => {
                        if brace_count > 0 {
                            brace_count -= 1;
                        }
                    }
                    '[' => bracket_count += 1,
                    ']' => {
                        if bracket_count > 0 {
                            bracket_count -= 1;
                        }
                    }
                    ';' => {
                        // Solo terminar en ';' si no estamos dentro de estructuras anidadas
                        if paren_count == 0 && brace_count == 0 && bracket_count == 0 {
                            *i += 1; // Saltar el ';'
                            break;
                        }
                    }
                    _ => {}
                }
            }

            value.push(ch);
            *i += 1;
        }

        Ok(value.trim().to_string())
    }

    // Nueva función para procesar opciones
    fn process_options(&self, options: &[String], props: &mut FieldProperties) {
        for option in options {
            match option.to_lowercase().as_str() {
                "primary" => props.primary = Some("true".to_string()),
                "autoincrement" | "auto_increment" => {
                    props.auto_increment = Some("true".to_string())
                }
                "unique" => props.unique = Some("true".to_string()),
                "index" => props.index = Some("true".to_string()),
                "not null" => props.nullable = Some("false".to_string()),
                "null" => props.nullable = Some("true".to_string()),
                "unsigned" => props.unsigned = Some("true".to_string()),
                "zerofill" => props.zerofill = Some("true".to_string()),
                _ => {}
            }
        }
    }

    fn clean_string_value(&self, value: &str) -> String {
        let trimmed = value.trim();
        if (trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\''))
        {
            trimmed[1..trimmed.len() - 1].to_string()
        } else {
            trimmed.to_string()
        }
    }

    fn parse_array_value(&self, value: &str) -> Vec<String> {
        let mut result = Vec::new();
        let trimmed = value.trim();

        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            let inner = &trimmed[1..trimmed.len() - 1];
            for item in inner.split(',') {
                let clean_item = self.clean_string_value(item.trim());
                if !clean_item.is_empty() {
                    result.push(clean_item);
                }
            }
        }

        result
    }

    fn parse_object_value(&self, value: &str) -> HashMap<String, String> {
        let mut result = HashMap::new();
        let trimmed = value.trim();

        if trimmed.starts_with('{') && trimmed.ends_with('}') {
            let inner = &trimmed[1..trimmed.len() - 1];
            let prop_regex = Regex::new(r"(\w+)\s*:\s*([^;,}]+)[;,}]?").unwrap();

            for captures in prop_regex.captures_iter(inner) {
                let key = captures[1].to_string();
                let val = self.clean_string_value(&captures[2]);
                result.insert(key, val);
            }
        }

        result
    }

    // Función para detectar si una columna puede ser eliminada de forma segura
    fn can_remove_column_safely(&self, column_name: &str, field_props: &FieldProperties) -> Result<bool, String> {
        // No se puede eliminar si es clave primaria
        if field_props.primary == Some("true".to_string()) {
            return Ok(false);
        }

        // No se puede eliminar si tiene foreign key (otras tablas la referencian)
        // Esta validación se debería hacer consultando la base de datos real
        // Por ahora, asumimos que si tiene foreign key no se puede eliminar
        if field_props.foreign.is_some() {
            return Ok(false);
        }

        // No se puede eliminar la columna uuid (es requerida por el sistema)
        if column_name == "uuid" {
            return Ok(false);
        }

        Ok(true)
    }

    // Función para detectar si una columna puede ser agregada de forma segura
    fn can_add_column_safely(&self, field_props: &FieldProperties) -> Result<bool, String> {
        // Solo se puede agregar si tiene un valor por defecto o es nullable
        let has_default = field_props.default_value.is_some();
        let is_nullable = match &field_props.nullable {
            Some(nullable) => nullable == "true",
            None => {
                // Verificar en opciones si no está explícitamente definido
                if let Some(options) = &field_props.options {
                    !options.iter().any(|opt| opt.to_lowercase() == "not null")
                } else {
                    true // Por defecto es nullable
                }
            }
        };

        Ok(has_default || is_nullable)
    }

    // Función para comparar esquemas y detectar cambios
    fn detect_schema_changes(
        &self,
        current_columns: &HashMap<String, FieldProperties>,
        new_columns: &HashMap<String, FieldProperties>
    ) -> SchemaChanges {
        let mut changes = SchemaChanges {
            columns_to_add: Vec::new(),
            columns_to_remove: Vec::new(),
            columns_to_modify: Vec::new(),
        };

        // Detectar columnas a agregar
        for (name, props) in new_columns {
            if !current_columns.contains_key(name) {
                changes.columns_to_add.push((name.clone(), props.clone()));
            }
        }

        // Detectar columnas a eliminar
        for (name, _props) in current_columns {
            if !new_columns.contains_key(name) {
                changes.columns_to_remove.push(name.clone());
            }
        }

        // Detectar columnas a modificar (por ahora, solo detectamos pero no implementamos)
        // Esta funcionalidad se puede agregar en el futuro

        changes
    }

    fn generate_refresh_queries_dml(
        &self,
        schema: &ParsedSchema,
        db_type: &str,
        database_ref: &str,
    ) -> Result<Vec<DMLAction>, String> {
        let mut dml_actions = Vec::new();

        // 0. Extensión pgvector si hay columnas vectoriales (antes de crear la tabla)
        let (vec_ext, vec_indexes) = self.generate_vector_actions(schema, db_type);
        dml_actions.extend(vec_ext);

        // 1. Eliminar tabla si existe
        dml_actions.push(DMLAction {
            operation: "drop_table".to_string(),
            target: schema.table.clone(),
            data: json!({
                "if_exists": true
            }),
            conditions: None,
        });

        // 2. Crear tabla
        let table_definition = self.build_table_definition(&schema.column, db_type)?;
        dml_actions.push(DMLAction {
            operation: "create_table".to_string(),
            target: schema.table.clone(),
            data: json!({
                "definition": table_definition,
                "database": schema.database,
                "description": schema.table_description
            }),
            conditions: None,
        });

        // 2b. Índices vectoriales (HNSW/IVFFlat) tras crear la tabla
        dml_actions.extend(vec_indexes);

        // 3. Crear tabla de metadata si no existe
        dml_actions.push(DMLAction {
            operation: "create_table_if_not_exists".to_string(),
            target: "dbcube_metadata_config".to_string(),
            data: json!({
                "definition": {
                    "columns": {
                        "id": {"type": "INTEGER", "primary": true, "auto_increment": true, "nullable": false},
                        "name": {"type": "TEXT", "nullable": false},
                        "description": {"type": "TEXT", "nullable": true},
                        "database_ref": {"type": "TEXT", "nullable": true},
                        "type": {"type": "TEXT", "nullable": false}
                    },
                    "constraints": {
                        "primary_keys": ["id"],
                        "foreign_keys": [],
                        "unique_constraints": [],
                        "indexes": []
                    }
                }
            }),
            conditions: None,
        });

        // 4. Limpiar metadata
        dml_actions.push(DMLAction {
            operation: "delete".to_string(),
            target: "dbcube_metadata_config".to_string(),
            data: json!({}),
            conditions: Some(json!({
                "name": schema.table
            })),
        });

        // 5. Registrar en metadata
        dml_actions.push(DMLAction {
            operation: "insert".to_string(),
            target: "dbcube_metadata_config".to_string(),
            data: json!({
                "name": schema.table,
                "description": schema.table_description,
                "database_ref": database_ref,
                "type": "table"
            }),
            conditions: None,
        });

        // 6. Crear indexes definidos con @indexes
        for index in &schema.indexes {
            dml_actions.push(DMLAction {
                operation: "create_index".to_string(),
                target: schema.table.clone(),
                data: index.clone(),
                conditions: None,
            });
        }

        // 7. Manejar computes
        let compute_actions =
            self.generate_compute_dml(&schema.table, &schema.column, &database_ref)?;
        dml_actions.extend(compute_actions);

        // Persistir metadata de columnas vectoriales (auto-embed + search)
        let vector_config_actions =
            self.generate_vector_config_dml(&schema.table, &schema.column, &database_ref)?;
        dml_actions.extend(vector_config_actions);

        Ok(dml_actions)
    }

    fn generate_fresh_queries_dml(
        &self,
        schema: &ParsedSchema,
        db_type: &str,
        database_ref: &str,
    ) -> Result<Vec<DMLAction>, String> {
        let mut dml_actions = Vec::new();

        // 0. Extensión pgvector si hay columnas vectoriales (antes de crear la tabla)
        let (vec_ext, vec_indexes) = self.generate_vector_actions(schema, db_type);
        dml_actions.extend(vec_ext);

        // 1. Crear tabla si no existe
        let table_definition = self.build_table_definition(&schema.column, db_type)?;
        dml_actions.push(DMLAction {
            operation: "create_table_if_not_exists".to_string(),
            target: schema.table.clone(),
            data: json!({
                "definition": table_definition,
                "database": schema.database,
                "description": schema.table_description
            }),
            conditions: None,
        });

        // 1b. Índices vectoriales (HNSW/IVFFlat) tras crear la tabla
        dml_actions.extend(vec_indexes);

        // 2. Crear tabla de metadata si no existe
        dml_actions.push(DMLAction {
            operation: "create_table_if_not_exists".to_string(),
            target: "dbcube_metadata_config".to_string(),
            data: json!({
                "definition": {
                    "columns": {
                        "id": {"type": "INTEGER", "primary": true, "auto_increment": true, "nullable": false},
                        "name": {"type": "TEXT", "nullable": false},
                        "description": {"type": "TEXT", "nullable": true},
                        "database_ref": {"type": "TEXT", "nullable": true},
                        "type": {"type": "TEXT", "nullable": false}
                    },
                    "constraints": {
                        "primary_keys": ["id"],
                        "foreign_keys": [],
                        "unique_constraints": [],
                        "indexes": []
                    }
                }
            }),
            conditions: None,
        });

        // 3. Limpiar metadata
        dml_actions.push(DMLAction {
            operation: "delete".to_string(),
            target: "dbcube_metadata_config".to_string(),
            data: json!({}),
            conditions: Some(json!({
                "name": schema.table
            })),
        });

        // 4. Registrar en metadata
        dml_actions.push(DMLAction {
            operation: "insert".to_string(),
            target: "dbcube_metadata_config".to_string(),
            data: json!({
                "name": schema.table,
                "description": schema.table_description,
                "database_ref": database_ref,
                "type": "table"
            }),
            conditions: None,
        });

        // 3. Crear indexes definidos con @indexes
        for index in &schema.indexes {
            dml_actions.push(DMLAction {
                operation: "create_index".to_string(),
                target: schema.table.clone(),
                data: index.clone(),
                conditions: None,
            });
        }

        // 4. Actualizar computes
        let compute_actions =
            self.generate_compute_dml(&schema.table, &schema.column, &database_ref)?;
        dml_actions.extend(compute_actions);

        // Persistir metadata de columnas vectoriales (auto-embed + search)
        let vector_config_actions =
            self.generate_vector_config_dml(&schema.table, &schema.column, &database_ref)?;
        dml_actions.extend(vector_config_actions);

        Ok(dml_actions)
    }

    fn build_table_definition(
        &self,
        columns: &HashMap<String, FieldProperties>,
        db_type: &str,
    ) -> Result<Value, String> {
        let mut table_columns = json!({});
        let mut primary_keys = Vec::new();
        let mut foreign_keys = Vec::new();
        let mut unique_constraints = Vec::new();
        let mut indexes = Vec::new();

        // Agregar columna UUID automáticamente a todas las tablas
        let uuid_column_def = self.build_uuid_column_definition(db_type)?;
        table_columns["uuid"] = uuid_column_def;

        // Agregar índice único para UUID
        indexes.push(json!({
            "name": "idx_uuid",
            "columns": ["uuid"],
            "type": "BTREE",
            "unique": true
        }));

        for (field_name, field_props) in columns {
            // Solo procesar columnas que no sean computes
            if field_props.field_type.is_some() && field_props.value.is_none() {
                let column_def = self.build_column_definition(field_name, field_props, db_type)?;
                table_columns[field_name] = column_def;

                // Recopilar constraints
                if field_props.primary == Some("true".to_string()) {
                    primary_keys.push(field_name.clone());
                }

                if field_props.unique == Some("true".to_string()) {
                    unique_constraints.push(field_name.clone());
                }

                if field_props.index == Some("true".to_string()) {
                    indexes.push(json!({
                        "name": format!("idx_{}", field_name),
                        "columns": [field_name],
                        "type": "BTREE"
                    }));
                }

                if let Some(foreign) = &field_props.foreign {
                    foreign_keys.push(json!({
                        "column": field_name,
                        "references": foreign
                    }));
                }
            }
        }

        Ok(json!({
            "columns": table_columns,
            "constraints": {
                "primary_keys": primary_keys,
                "foreign_keys": foreign_keys,
                "unique_constraints": unique_constraints,
                "indexes": indexes
            }
        }))
    }

    /// Acciones extra para columnas vectoriales (pgvector): la extensión y un
    /// índice HNSW/IVFFlat por columna. Devuelve (extensión, índices) para
    /// colocarlos antes/después del CREATE TABLE. No-op fuera de Postgres.
    fn generate_vector_actions(
        &self,
        schema: &ParsedSchema,
        db_type: &str,
    ) -> (Vec<DMLAction>, Vec<DMLAction>) {
        let mut ext = Vec::new();
        let mut indexes = Vec::new();
        if db_type != "postgresql" {
            return (ext, indexes);
        }
        let mut vec_cols: Vec<(&String, &FieldProperties)> = schema
            .column
            .iter()
            .filter(|(_, p)| p.field_type.as_deref() == Some("vector"))
            .collect();
        if vec_cols.is_empty() {
            return (ext, indexes);
        }
        vec_cols.sort_by(|a, b| a.0.cmp(b.0)); // orden determinista entre corridas

        ext.push(DMLAction {
            operation: "create_extension".to_string(),
            target: "vector".to_string(),
            data: json!({ "name": "vector" }),
            conditions: None,
        });

        for (name, props) in vec_cols {
            let index_type = props.vector_index.as_deref().unwrap_or("hnsw");
            if index_type.eq_ignore_ascii_case("none") {
                continue;
            }
            indexes.push(DMLAction {
                operation: "create_vector_index".to_string(),
                target: schema.table.clone(),
                data: json!({
                    "column": name,
                    "metric": props.metric.as_deref().unwrap_or("cosine"),
                    "index": index_type,
                }),
                conditions: None,
            });
        }
        (ext, indexes)
    }

    fn build_column_definition(
        &self,
        field_name: &str,
        field_props: &FieldProperties,
        db_type: &str,
    ) -> Result<Value, String> {
        let mut column_def = json!({
            "name": field_name,
            "type": field_props.field_type.as_ref().unwrap_or(&"TEXT".to_string()),
            "nullable": true,
            "default": null
        });

        // Mapear tipo
        if let Some(field_type) = &field_props.field_type {
            let mapped_type =
                self.type_mapper
                    .map_type(field_type, db_type, field_props.length.as_deref());
            column_def["type"] = json!(mapped_type);
        }

        // ── Columna VECTORIAL (Data + AI ORM) — pgvector, aditivo ──
        // `type: "vector"` → `vector(dimension)` + metadatos que aguas abajo
        // generan el índice HNSW y el auto-embed. Solo Postgres/pgvector; en
        // otros motores las columnas vectoriales viven en un driver externo
        // (Qdrant…) declarado en dbcube.config.js, no en la tabla.
        if field_props.field_type.as_deref() == Some("vector") {
            if db_type != "postgresql" {
                return Err(format!(
                    "Vector column '{}' needs Postgres + pgvector. For {} use an external vector \
                     backend (e.g. driver \"qdrant\") in dbcube.config.js instead of an in-table column.",
                    field_name, db_type
                ));
            }
            let dim = field_props.dimension.as_deref().ok_or_else(|| {
                format!("Vector column '{}' requires 'dimension' (e.g. dimension: 1536).", field_name)
            })?;
            let dim_num: u32 = dim.trim().parse().map_err(|_| {
                format!("Vector column '{}': dimension must be a positive integer, got '{}'.", field_name, dim)
            })?;
            column_def["type"] = json!(format!("vector({})", dim_num));
            column_def["is_vector"] = json!(true);
            column_def["dimension"] = json!(dim_num);
            column_def["metric"] = json!(field_props.metric.as_deref().unwrap_or("cosine"));
            column_def["vector_index"] = json!(field_props.vector_index.as_deref().unwrap_or("hnsw"));
            if let Some(from) = &field_props.embed_from {
                column_def["embed_from"] = json!(from);
            }
            if let Some(model) = &field_props.model {
                column_def["model"] = json!(model);
            }
            column_def["sync"] = json!(field_props.sync.as_deref().unwrap_or(
                if field_props.embed_from.is_some() { "auto" } else { "manual" }
            ));
        }

        // Longitud
        if let Some(length) = &field_props.length {
            column_def["length"] = json!(length);
        }

        // Nullable - determinar basado en opciones o propiedades
        let is_nullable = match &field_props.nullable {
            Some(nullable) => nullable == "true",
            None => {
                // Verificar en opciones
                if let Some(options) = &field_props.options {
                    !options.iter().any(|opt| opt.to_lowercase() == "not null")
                } else {
                    true
                }
            }
        };
        column_def["nullable"] = json!(is_nullable);

        // Valor por defecto
        if let Some(default_value) = &field_props.default_value {
            // Manejar valores especiales
            let val_lower = default_value.to_lowercase();
            match val_lower.as_str() {
                "current_timestamp" | "now()" | "current_date" | "current_time" => {
                    column_def["default"] = json!(default_value.to_uppercase())
                },
                "true" => column_def["default"] = json!(true),
                "false" => column_def["default"] = json!(false),
                "null" => column_def["default"] = json!(null),
                val if val.parse::<i64>().is_ok() => {
                    column_def["default"] = json!(val.parse::<i64>().unwrap())
                }
                val if val.parse::<f64>().is_ok() => {
                    column_def["default"] = json!(val.parse::<f64>().unwrap())
                }
                _ => column_def["default"] = json!(default_value),
            }
        }

        // Propiedades especiales
        if field_props.primary == Some("true".to_string()) {
            column_def["primary"] = json!(true);
        }

        if field_props.auto_increment == Some("true".to_string()) {
            column_def["auto_increment"] = json!(true);
        }

        if field_props.unique == Some("true".to_string()) {
            column_def["unique"] = json!(true);
        }

        if field_props.unsigned == Some("true".to_string()) {
            column_def["unsigned"] = json!(true);
        }

        // Enum values
        if let Some(enum_values) = &field_props.enum_values {
            column_def["enum_values"] = json!(enum_values);
        }

        // Foreign key
        if let Some(foreign) = &field_props.foreign {
            column_def["foreign"] = json!(foreign);
        }

        // Comentario
        if let Some(comment) = &field_props.comment {
            column_def["comment"] = json!(comment);
        }

        Ok(column_def)
    }

    fn build_uuid_column_definition(&self, db_type: &str) -> Result<Value, String> {
        let column_def = json!({
            "name": "uuid",
            "type": self.type_mapper.map_type("string", db_type, Some("36")),
            "nullable": false,
            "unique": true,
            "default": null
        });

        Ok(column_def)
    }

    fn generate_compute_dml(
        &self,
        table: &str,
        columns: &HashMap<String, FieldProperties>,
        database_ref: &str,
    ) -> Result<Vec<DMLAction>, String> {
        let mut dml_actions = Vec::new();

        // Crear tabla de computes si no existe
        dml_actions.push(DMLAction {
            operation: "create_table_if_not_exists".to_string(),
            target: "dbcube_computes_config".to_string(),
            data: json!({
                "definition": {
                    "columns": {
                        "id": {"type": "INTEGER", "primary": true, "auto_increment": true, "nullable": false},
                        "table_ref": {"type": "TEXT", "nullable": false},
                        "column": {"type": "TEXT", "nullable": false},
                        "database_ref": {"type": "TEXT", "nullable": false},
                        "type": {"type": "TEXT", "nullable": false},
                        "instruction": {"type": "TEXT", "nullable": false}
                    },
                    "constraints": {
                        "primary_keys": ["id"],
                        "foreign_keys": [],
                        "unique_constraints": [],
                        "indexes": []
                    }
                }
            }),
            conditions: None,
        });

        // Limpiar computes existentes para esta tabla
        dml_actions.push(DMLAction {
            operation: "delete".to_string(),
            target: "dbcube_computes_config".to_string(),
            data: json!({}),
            conditions: Some(json!({
                "table_ref": table
            })),
        });

        // Insertar nuevos computes
        for (field_name, field_props) in columns {
            if let Some(value) = &field_props.value {
                if value.contains("@compute") {
                    dml_actions.push(DMLAction {
                        operation: "insert".to_string(),
                        target: "dbcube_computes_config".to_string(),
                        data: json!({
                            "table_ref": table,
                            "column": field_name,
                            "database_ref": database_ref,
                            "type": field_props.field_type.as_ref().unwrap_or(&"string".to_string()),
                            "instruction": value
                        }),
                        conditions: None,
                    });
                }
            }
        }

        Ok(dml_actions)
    }

    /// Persiste la metadata de las columnas VECTORIALES en `dbcube_vectors_config`
    /// (config.db) para que el query-builder haga auto-embed en insert/update y
    /// busque sobre la columna. Espejo exacto de `generate_compute_dml`.
    fn generate_vector_config_dml(
        &self,
        table: &str,
        columns: &HashMap<String, FieldProperties>,
        database_ref: &str,
    ) -> Result<Vec<DMLAction>, String> {
        let mut dml_actions = Vec::new();

        dml_actions.push(DMLAction {
            operation: "create_table_if_not_exists".to_string(),
            target: "dbcube_vectors_config".to_string(),
            data: json!({
                "definition": {
                    "columns": {
                        "id": {"type": "INTEGER", "primary": true, "auto_increment": true, "nullable": false},
                        "table_ref": {"type": "TEXT", "nullable": false},
                        "column": {"type": "TEXT", "nullable": false},
                        "database_ref": {"type": "TEXT", "nullable": false},
                        "dimension": {"type": "INTEGER", "nullable": false},
                        "metric": {"type": "TEXT", "nullable": false},
                        "index_type": {"type": "TEXT", "nullable": true},
                        "embed_from": {"type": "TEXT", "nullable": true},
                        "model": {"type": "TEXT", "nullable": true},
                        "sync": {"type": "TEXT", "nullable": false}
                    },
                    "constraints": {
                        "primary_keys": ["id"],
                        "foreign_keys": [],
                        "unique_constraints": [],
                        "indexes": []
                    }
                }
            }),
            conditions: None,
        });

        // Limpiar la config vectorial existente de esta tabla
        dml_actions.push(DMLAction {
            operation: "delete".to_string(),
            target: "dbcube_vectors_config".to_string(),
            data: json!({}),
            conditions: Some(json!({ "table_ref": table })),
        });

        // Insertar una fila por columna vectorial
        for (field_name, props) in columns {
            if props.field_type.as_deref() != Some("vector") {
                continue;
            }
            let embed_from = props
                .embed_from
                .as_ref()
                .map(|arr| serde_json::to_string(arr).unwrap_or_else(|_| "[]".to_string()));
            let sync = props.sync.clone().unwrap_or_else(|| {
                if props.embed_from.is_some() { "auto".to_string() } else { "manual".to_string() }
            });
            dml_actions.push(DMLAction {
                operation: "insert".to_string(),
                target: "dbcube_vectors_config".to_string(),
                data: json!({
                    "table_ref": table,
                    "column": field_name,
                    "database_ref": database_ref,
                    "dimension": props.dimension.as_deref().and_then(|d| d.trim().parse::<i64>().ok()).unwrap_or(0),
                    "metric": props.metric.as_deref().unwrap_or("cosine"),
                    "index_type": props.vector_index.as_deref().unwrap_or("hnsw"),
                    "embed_from": embed_from,
                    "model": props.model,
                    "sync": sync
                }),
                conditions: None,
            });
        }

        Ok(dml_actions)
    }
}

#[derive(Debug)]
struct FieldMatch {
    name: String,
    content: String,
}

struct TypeMapper;

impl TypeMapper {
    fn new() -> Self {
        TypeMapper
    }

    fn map_type(&self, type_name: &str, db_type: &str, length: Option<&str>) -> String {
        match db_type.to_lowercase().as_str() {
            "mysql" => self.map_mysql_type(type_name, length),
            "postgresql" => self.map_postgresql_type(type_name, length),
            "sqlite" => self.map_sqlite_type(type_name, length),
            "mongodb" => self.map_mongodb_type(type_name, length),
            _ => type_name.to_string(),
        }
    }

    fn map_mysql_type(&self, type_name: &str, length: Option<&str>) -> String {
        match type_name.to_lowercase().as_str() {
            "string" | "varchar" => format!("VARCHAR({})", length.unwrap_or("255")),
            "text" => "TEXT".to_string(),
            "int" | "integer" => "INT".to_string(),
            "bigint" => "BIGINT".to_string(),
            "float" => "FLOAT".to_string(),
            "double" => "DOUBLE".to_string(),
            "decimal" => {
                if let Some(len) = length {
                    format!("DECIMAL({})", len)
                } else {
                    "DECIMAL(10,2)".to_string()
                }
            }
            "tinyint" => "TINYINT".to_string(),
            "boolean" | "bool" => "TINYINT(1)".to_string(),
            "date" => "DATE".to_string(),
            "datetime" => "DATETIME".to_string(),
            "timestamp" => "TIMESTAMP".to_string(),
            "json" => "JSON".to_string(),
            "enum" => "ENUM".to_string(),
            _ => type_name.to_uppercase(),
        }
    }

    fn map_postgresql_type(&self, type_name: &str, length: Option<&str>) -> String {
        match type_name.to_lowercase().as_str() {
            "string" | "varchar" => format!("VARCHAR({})", length.unwrap_or("255")),
            "text" => "TEXT".to_string(),
            "int" | "integer" => "INTEGER".to_string(),
            "bigint" => "BIGINT".to_string(),
            "float" => "REAL".to_string(),
            "double" => "DOUBLE PRECISION".to_string(),
            "decimal" => {
                if let Some(len) = length {
                    format!("DECIMAL({})", len)
                } else {
                    "DECIMAL(10,2)".to_string()
                }
            }
            "tinyint" => "SMALLINT".to_string(),
            "boolean" | "bool" => "BOOLEAN".to_string(),
            "date" => "DATE".to_string(),
            "datetime" => "TIMESTAMP".to_string(),
            "timestamp" => "TIMESTAMP".to_string(),
            "json" => "JSONB".to_string(),
            "enum" => "TEXT".to_string(), // PostgreSQL maneja enums de forma diferente
            _ => type_name.to_uppercase(),
        }
    }

    fn map_sqlite_type(&self, type_name: &str, _length: Option<&str>) -> String {
        match type_name.to_lowercase().as_str() {
            "string" | "varchar" | "text" => "TEXT".to_string(),
            "int" | "integer" | "bigint" | "tinyint" => "INTEGER".to_string(),
            "float" | "double" | "decimal" => "REAL".to_string(),
            "boolean" | "bool" => "INTEGER".to_string(),
            "date" | "datetime" | "timestamp" => "TEXT".to_string(),
            "json" => "TEXT".to_string(),
            "enum" => "TEXT".to_string(),
            _ => "TEXT".to_string(),
        }
    }

    fn map_mongodb_type(&self, type_name: &str, _length: Option<&str>) -> String {
        match type_name.to_lowercase().as_str() {
            "string" | "varchar" | "text" => "String".to_string(),
            "int" | "integer" | "tinyint" => "Int32".to_string(),
            "bigint" => "Int64".to_string(),
            "float" | "double" => "Double".to_string(),
            "decimal" => "Decimal128".to_string(),
            "boolean" | "bool" => "Boolean".to_string(),
            "date" | "datetime" | "timestamp" => "Date".to_string(),
            "json" => "Object".to_string(),
            "enum" => "String".to_string(),
            _ => "Mixed".to_string(),
        }
    }
}

struct ComputeManager;

impl ComputeManager {
    fn new() -> Self {
        ComputeManager
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const COLUMNS: &str = r#"
@columns({
  id: { type: "int"; options: ["primary", "autoincrement"]; };
});
"#;

    fn parse(meta: &str) -> Result<ParsedSchema, String> {
        let contenido = format!("@database(\"app\");\n{}\n{}", meta, COLUMNS);
        ColumnProcessor::new().parse_column(&contenido)
    }

    /// `description` es opcional. Cuando el regex exigia name Y description
    /// seguidos, un @meta con solo el nombre no casaba: el nombre se quedaba
    /// vacio y se acababa generando `CREATE TABLE  (...)`, que PostgreSQL
    /// rechaza con "syntax error at or near (" sin decir de que tabla habla.
    #[test]
    fn meta_sin_description_conserva_el_nombre() {
        let esquema = parse(r#"@meta({ name: "solo_nombre"; });"#).expect("deberia parsear");
        assert_eq!(esquema.table, "solo_nombre");
        assert_eq!(esquema.table_description, "");
    }

    #[test]
    fn meta_con_description_sigue_funcionando() {
        let esquema = parse(r#"@meta({ name: "users"; description: "Cuentas"; });"#)
            .expect("deberia parsear");
        assert_eq!(esquema.table, "users");
        assert_eq!(esquema.table_description, "Cuentas");
    }

    /// El orden de las propiedades no deberia importar.
    #[test]
    fn meta_admite_las_propiedades_en_cualquier_orden() {
        let esquema = parse(r#"@meta({ description: "Cuentas"; name: "users"; });"#)
            .expect("deberia parsear");
        assert_eq!(esquema.table, "users");
        assert_eq!(esquema.table_description, "Cuentas");
    }

    /// Multilinea, que es como se escribe en la practica.
    #[test]
    fn meta_multilinea() {
        let esquema = parse("@meta({\n    name: \"products\";\n    description: \"Catalogo\";\n});")
            .expect("deberia parsear");
        assert_eq!(esquema.table, "products");
        assert_eq!(esquema.table_description, "Catalogo");
    }

    /// Sin nombre no hay tabla: mejor fallar con el fichero delante que emitir
    /// un CREATE TABLE sin nombre y que el error salte en la base de datos.
    #[test]
    fn sin_nombre_falla_con_mensaje_util() {
        let error = parse(r#"@meta({ description: "sin nombre"; });"#)
            .expect_err("deberia fallar");
        assert!(error.contains("nombre"), "mensaje poco claro: {}", error);

        let error = ColumnProcessor::new()
            .parse_column(&format!("@database(\"app\");\n{}", COLUMNS))
            .expect_err("sin @meta deberia fallar");
        assert!(error.contains("nombre"), "mensaje poco claro: {}", error);
    }
}
