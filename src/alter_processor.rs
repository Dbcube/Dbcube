use regex::Regex;
use serde_json::json;
use std::collections::HashMap;
use std::fs;

use crate::table_processor::{ColumnProcessor, DMLAction, FieldProperties};

pub struct AlterProcessor {
    column_processor: ColumnProcessor,
}

impl AlterProcessor {
    pub fn new() -> Self {
        AlterProcessor {
            column_processor: ColumnProcessor::new(),
        }
    }

    pub fn process(&self, file_path: &str, db_type: &str, database_ref: &str) -> Result<Vec<DMLAction>, String> {
        let content = fs::read_to_string(file_path)
            .map_err(|e| format!("Error leyendo archivo alter {}: {}", file_path, e))?;
        self.parse_alter_content(&content, db_type, database_ref)
    }

    fn parse_alter_content(&self, content: &str, _db_type: &str, _database_ref: &str) -> Result<Vec<DMLAction>, String> {
        let mut dml_actions = Vec::new();

        // Extraer base de datos
        let db_regex = Regex::new(r#"@database\s*\(\s*"([^"]+)"\s*\)\s*;"#).unwrap();
        db_regex.captures(content)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta la anotación @database en el archivo .alter.cube".to_string())?;

        // Extraer tabla objetivo
        let table_regex = Regex::new(r#"@table\s*\(\s*"([^"]+)"\s*\)\s*;"#).unwrap();
        let table = table_regex.captures(content)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta la anotación @table en el archivo .alter.cube".to_string())?;

        // Procesar directivas en orden de aparición
        let chars: Vec<char> = content.chars().collect();
        let mut i = 0;

        while i < chars.len() {
            if chars[i] == '@' {
                // Leer nombre de la anotación
                let mut ann_name = String::new();
                let mut j = i + 1;
                while j < chars.len() && (chars[j].is_alphanumeric()) {
                    ann_name.push(chars[j]);
                    j += 1;
                }

                // Saltar espacios en blanco
                while j < chars.len() && chars[j].is_whitespace() {
                    j += 1;
                }

                match ann_name.as_str() {
                    "changeName" => {
                        // @changeName({last: "oldName"; new: "newName"});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (last_name, new_name) = self.parse_last_new_pair(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "rename_table".to_string(),
                                target: last_name.clone(),
                                data: json!({ "last": last_name, "new": new_name }),
                                conditions: None,
                            });
                        }
                    }
                    "addColumn" => {
                        // @addColumn({ col_name: { type: "..."; ... }; });
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let col_actions = self.parse_add_column_arg(&arg, &table)?;
                            dml_actions.extend(col_actions);
                        }
                    }
                    "deleteColumn" => {
                        // @deleteColumn("col_name");
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let col_name = self.extract_quoted_string(&arg);
                            dml_actions.push(DMLAction {
                                operation: "alter_table_drop_column".to_string(),
                                target: table.clone(),
                                data: json!({ "column_name": col_name }),
                                conditions: None,
                            });
                        }
                    }
                    "renameColumn" => {
                        // @renameColumn({last: "oldName"; new: "newName"});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (last_col, new_col) = self.parse_last_new_pair(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "rename_column".to_string(),
                                target: table.clone(),
                                data: json!({ "last": last_col, "new": new_col }),
                                conditions: None,
                            });
                        }
                    }
                    "changeType" => {
                        // @changeType({col_name: {last: "varchar"; new: "text"}});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (col_name, changes) = self.parse_column_key_change(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "alter_table_modify_column".to_string(),
                                target: table.clone(),
                                data: json!({
                                    "column_name": col_name,
                                    "change": "type",
                                    "last": changes.get("last").cloned().unwrap_or_default(),
                                    "new": changes.get("new").cloned().unwrap_or_default()
                                }),
                                conditions: None,
                            });
                        }
                    }
                    "changeLength" => {
                        // @changeLength({col_name: {last: "255"; new: "500"}});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (col_name, changes) = self.parse_column_key_change(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "alter_table_modify_column".to_string(),
                                target: table.clone(),
                                data: json!({
                                    "column_name": col_name,
                                    "change": "length",
                                    "last": changes.get("last").cloned().unwrap_or_default(),
                                    "new": changes.get("new").cloned().unwrap_or_default()
                                }),
                                conditions: None,
                            });
                        }
                    }
                    "changeDefault" => {
                        // @changeDefault({col_name: {last: "oldVal"; new: "newVal"}});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (col_name, changes) = self.parse_column_key_change(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "alter_table_change_default".to_string(),
                                target: table.clone(),
                                data: json!({
                                    "column_name": col_name,
                                    "last": changes.get("last").cloned().unwrap_or_default(),
                                    "new": changes.get("new").cloned().unwrap_or_default()
                                }),
                                conditions: None,
                            });
                        }
                    }
                    "changeOptions" => {
                        // @changeOptions({col_name: {add: ["unique"]; remove: ["not null"]}});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (col_name, add_opts, remove_opts) = self.parse_options_change(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "alter_table_modify_options".to_string(),
                                target: table.clone(),
                                data: json!({
                                    "column_name": col_name,
                                    "add": add_opts,
                                    "remove": remove_opts
                                }),
                                conditions: None,
                            });
                        }
                    }
                    "changeEnumValues" => {
                        // @changeEnumValues({col_name: {values: ["v1", "v2", "v3"]}});
                        if j < chars.len() && chars[j] == '(' {
                            let arg = self.extract_paren_content(&chars, &mut j)?;
                            let (col_name, values) = self.parse_enum_change(&arg)?;
                            dml_actions.push(DMLAction {
                                operation: "alter_table_change_enum".to_string(),
                                target: table.clone(),
                                data: json!({ "column_name": col_name, "values": values }),
                                conditions: None,
                            });
                        }
                    }
                    // Ignorar anotaciones conocidas que no son de alter
                    "database" | "table" => {}
                    _ => {}
                }

                i = j;
            } else {
                i += 1;
            }
        }

        Ok(dml_actions)
    }

    // Extrae el contenido dentro de paréntesis (balanceados), avanzando el índice
    fn extract_paren_content(&self, chars: &[char], i: &mut usize) -> Result<String, String> {
        if *i >= chars.len() || chars[*i] != '(' {
            return Err("Se esperaba un paréntesis de apertura '('".to_string());
        }
        *i += 1;
        let mut content = String::new();
        let mut depth = 1;

        while *i < chars.len() && depth > 0 {
            match chars[*i] {
                '(' => { depth += 1; content.push(chars[*i]); }
                ')' => {
                    depth -= 1;
                    if depth > 0 { content.push(chars[*i]); }
                }
                c => { content.push(c); }
            }
            *i += 1;
        }

        // Saltar punto y coma y espacios opcionales
        while *i < chars.len() && (chars[*i] == ';' || chars[*i].is_whitespace()) {
            *i += 1;
        }

        Ok(content)
    }

    // Extrae el string entre comillas de un contenido como "\"nombre\""
    fn extract_quoted_string(&self, content: &str) -> String {
        let re = Regex::new(r#"["']([^"']+)["']"#).unwrap();
        re.captures(content.trim())
            .map(|c| c[1].to_string())
            .unwrap_or_else(|| content.trim().to_string())
    }

    // Parsea {last: "oldVal"; new: "newVal"}
    fn parse_last_new_pair(&self, content: &str) -> Result<(String, String), String> {
        let inner = self.strip_outer_braces(content);
        let last_re = Regex::new(r#"last\s*:\s*"([^"]+)""#).unwrap();
        let new_re = Regex::new(r#"new\s*:\s*"([^"]+)""#).unwrap();

        let last = last_re.captures(&inner)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta la propiedad 'last' en la directiva".to_string())?;
        let new = new_re.captures(&inner)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta la propiedad 'new' en la directiva".to_string())?;
        Ok((last, new))
    }

    // Elimina llaves externas: "{content}" → "content"
    fn strip_outer_braces(&self, content: &str) -> String {
        let trimmed = content.trim();
        if trimmed.starts_with('{') && trimmed.ends_with('}') {
            trimmed[1..trimmed.len() - 1].to_string()
        } else {
            trimmed.to_string()
        }
    }

    // Parsea {col_name: {last: "oldVal"; new: "newVal"}}
    fn parse_column_key_change(&self, content: &str) -> Result<(String, HashMap<String, String>), String> {
        let inner = self.strip_outer_braces(content);

        let col_re = Regex::new(r"^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:").unwrap();
        let col_name = col_re.captures(&inner)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta el nombre de columna en la directiva".to_string())?;

        let colon_pos = inner.find(':')
            .ok_or_else(|| "Falta ':' después del nombre de columna".to_string())?;
        let value_str = self.strip_outer_braces(inner[colon_pos + 1..].trim());

        let last_re = Regex::new(r#"last\s*:\s*"([^"]+)""#).unwrap();
        let new_re = Regex::new(r#"new\s*:\s*"([^"]+)""#).unwrap();

        let mut changes = HashMap::new();
        if let Some(c) = last_re.captures(&value_str) {
            changes.insert("last".to_string(), c[1].to_string());
        }
        if let Some(c) = new_re.captures(&value_str) {
            changes.insert("new".to_string(), c[1].to_string());
        }

        Ok((col_name, changes))
    }

    // Parsea {col_name: {add: ["opt1"]; remove: ["opt2"]}}
    fn parse_options_change(&self, content: &str) -> Result<(String, Vec<String>, Vec<String>), String> {
        let inner = self.strip_outer_braces(content);

        let col_re = Regex::new(r"^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:").unwrap();
        let col_name = col_re.captures(&inner)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta el nombre de columna en changeOptions".to_string())?;

        let colon_pos = inner.find(':')
            .ok_or_else(|| "Falta ':' después del nombre de columna".to_string())?;
        let value_str = inner[colon_pos + 1..].trim();

        let add_re = Regex::new(r"add\s*:\s*\[([^\]]*)\]").unwrap();
        let remove_re = Regex::new(r"remove\s*:\s*\[([^\]]*)\]").unwrap();

        let add_opts = add_re.captures(value_str)
            .map(|c| self.extract_string_array(&c[1]))
            .unwrap_or_default();
        let remove_opts = remove_re.captures(value_str)
            .map(|c| self.extract_string_array(&c[1]))
            .unwrap_or_default();

        Ok((col_name, add_opts, remove_opts))
    }

    // Parsea {col_name: {values: ["v1", "v2"]}}
    fn parse_enum_change(&self, content: &str) -> Result<(String, Vec<String>), String> {
        let inner = self.strip_outer_braces(content);

        let col_re = Regex::new(r"^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:").unwrap();
        let col_name = col_re.captures(&inner)
            .map(|c| c[1].to_string())
            .ok_or_else(|| "Falta el nombre de columna en changeEnumValues".to_string())?;

        let colon_pos = inner.find(':')
            .ok_or_else(|| "Falta ':' después del nombre de columna".to_string())?;
        let value_str = inner[colon_pos + 1..].trim();

        let values_re = Regex::new(r"values\s*:\s*\[([^\]]*)\]").unwrap();
        let values = values_re.captures(value_str)
            .map(|c| self.extract_string_array(&c[1]))
            .unwrap_or_default();

        Ok((col_name, values))
    }

    // Extrae un array de strings: "val1", "val2" → vec!["val1", "val2"]
    fn extract_string_array(&self, content: &str) -> Vec<String> {
        let re = Regex::new(r#""([^"]+)""#).unwrap();
        re.captures_iter(content).map(|c| c[1].to_string()).collect()
    }

    // Parsea el argumento de @addColumn: { col_name: { type: "..."; ... }; }
    fn parse_add_column_arg(&self, content: &str, table: &str) -> Result<Vec<DMLAction>, String> {
        let inner = self.strip_outer_braces(content);
        let columns = self.column_processor.parse_columns_from_definition(&inner)?;

        let mut actions = Vec::new();
        for (col_name, props) in columns {
            let nullable = !props.options.as_ref()
                .map_or(false, |opts| opts.iter().any(|o| o.as_str() == "not null"));
            let is_primary = props.primary.as_deref() == Some("true")
                || props.options.as_ref()
                    .map_or(false, |opts| opts.iter().any(|o| o.as_str() == "primary"));
            let is_autoincrement = props.auto_increment.as_deref() == Some("true")
                || props.options.as_ref()
                    .map_or(false, |opts| opts.iter().any(|o| o.as_str() == "autoincrement"));

            actions.push(DMLAction {
                operation: "alter_table_add_column".to_string(),
                target: table.to_string(),
                data: json!({
                    "column": {
                        "name": col_name,
                        "type": props.field_type.unwrap_or_else(|| "varchar".to_string()),
                        "nullable": nullable,
                        "default": props.default_value,
                        "length": props.length,
                        "primary": is_primary,
                        "auto_increment": is_autoincrement
                    },
                    "if_not_exists": false
                }),
                conditions: None,
            });
        }

        Ok(actions)
    }
}
