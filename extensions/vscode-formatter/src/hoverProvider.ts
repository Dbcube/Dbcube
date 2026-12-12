import * as vscode from 'vscode';

/**
 * Provides hover information for .cube language elements.
 * Shows detailed documentation for annotations, data types, properties, and options.
 */
export class CubeHoverProvider implements vscode.HoverProvider {
    
    /**
     * Provides hover information for the word at the given position.
     * @param document - The document containing the hover target
     * @param position - The position of the cursor
     * @param token - Cancellation token
     * @returns Hover information or null if no hover is available
     */
    provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.Hover> {
        
        const range = document.getWordRangeAtPosition(position);
        if (!range) {
            return null;
        }

        const word = document.getText(range);
        const line = document.lineAt(position).text;

        // Check if it's an annotation
        if (line.includes(`@${word}`) || word.startsWith('@')) {
            return this.getAnnotationHover(word.replace('@', ''));
        }

        // Check if it's a data type
        if (this.isDataType(word)) {
            return this.getDataTypeHover(word);
        }

        // Check if it's a column option
        if (this.isColumnOption(word)) {
            return this.getColumnOptionHover(word);
        }

        // Check if it's a property
        if (this.isProperty(word)) {
            return this.getPropertyHover(word);
        }

        return null;
    }

    /**
     * Creates hover information for cube annotations.
     * @param annotation - The annotation name (without @)
     * @returns Hover object with annotation documentation
     */
    private getAnnotationHover(annotation: string): vscode.Hover | null {
        const hoverInfo = this.getAnnotationInfo(annotation);
        if (!hoverInfo) {
            return null;
        }

        const markdown = new vscode.MarkdownString();
        markdown.appendCodeblock(`@${annotation}`, 'cube');
        markdown.appendMarkdown(`**${hoverInfo.description}**\n\n`);
        
        if (hoverInfo.syntax) {
            markdown.appendMarkdown(`**Syntax:**\n\n`);
            markdown.appendCodeblock(hoverInfo.syntax, 'cube');
        }

        if (hoverInfo.example) {
            markdown.appendMarkdown(`**Example:**\n\n`);
            markdown.appendCodeblock(hoverInfo.example, 'cube');
        }

        return new vscode.Hover(markdown);
    }

    /**
     * Creates hover information for data types.
     * @param dataType - The data type name
     * @returns Hover object with data type documentation
     */
    private getDataTypeHover(dataType: string): vscode.Hover | null {
        const typeInfo = this.getDataTypeInfo(dataType);
        if (!typeInfo) {
            return null;
        }

        const markdown = new vscode.MarkdownString();
        markdown.appendCodeblock(dataType, 'cube');
        markdown.appendMarkdown(`**${typeInfo.description}**\n\n`);
        
        if (typeInfo.usage) {
            markdown.appendMarkdown(`**Usage:** ${typeInfo.usage}\n\n`);
        }

        if (typeInfo.example) {
            markdown.appendMarkdown(`**Example:**\n\n`);
            markdown.appendCodeblock(typeInfo.example, 'cube');
        }

        return new vscode.Hover(markdown);
    }

    private getColumnOptionHover(option: string): vscode.Hover | null {
        const optionInfo = this.getColumnOptionInfo(option);
        if (!optionInfo) {
            return null;
        }

        const markdown = new vscode.MarkdownString();
        markdown.appendCodeblock(option, 'cube');
        markdown.appendMarkdown(`**${optionInfo.description}**\n\n`);
        
        if (optionInfo.usage) {
            markdown.appendMarkdown(`**Usage:** ${optionInfo.usage}\n\n`);
        }

        return new vscode.Hover(markdown);
    }

    private getPropertyHover(property: string): vscode.Hover | null {
        const propertyInfo = this.getPropertyInfo(property);
        if (!propertyInfo) {
            return null;
        }

        const markdown = new vscode.MarkdownString();
        markdown.appendCodeblock(property, 'cube');
        markdown.appendMarkdown(`**${propertyInfo.description}**\n\n`);

        return new vscode.Hover(markdown);
    }

    private getAnnotationInfo(annotation: string): any | null {
        const annotations: { [key: string]: any } = {
            'database': {
                description: 'Defines the database connection',
                syntax: '@database("database_name");',
                example: '@database("my_app_db");'
            },
            'table': {
                description: 'Specifies the target table for operations',
                syntax: '@table("table_name");',
                example: '@table("users");'
            },
            'meta': {
                description: 'Defines table metadata including name and description',
                syntax: '@meta({\n    name: "table_name";\n    description: "description";\n});',
                example: '@meta({\n    name: "users";\n    description: "User accounts table";\n});'
            },
            'columns': {
                description: 'Defines the table column structure',
                syntax: '@columns({\n    column_name: {\n        type: "data_type";\n        options: ["constraints"];\n    };\n});',
                example: '@columns({\n    id: {\n        type: "int";\n        options: ["primary", "autoincrement"];\n    };\n    name: {\n        type: "varchar";\n        length: "255";\n        options: ["not null"];\n    };\n});'
            },
            'fields': {
                description: 'Specifies the fields for seeder data',
                syntax: '@fields("field1", "field2", ...);',
                example: '@fields("name", "email", "age");'
            },
            'dataset': {
                description: 'Provides the actual data for seeding',
                syntax: '@dataset(\n    ("value1", "value2"),\n    ("value3", "value4")\n);',
                example: '@dataset(\n    ("John Doe", "john@example.com", 25),\n    ("Jane Smith", "jane@example.com", 30)\n);'
            },
            'beforeAdd': {
                description: 'Trigger executed before inserting a record',
                syntax: '@beforeAdd({\n    name: "trigger_name";\n    description: "description";\n    function: ({db, oldData, newData, gdb}) => {\n        // logic\n    };\n});',
                example: '@beforeAdd({\n    name: "validateUser";\n    description: "Validate user data before insert";\n    function: ({db, oldData, newData, gdb}) => {\n        console.log("Validating:", newData);\n    };\n});'
            },
            'afterAdd': {
                description: 'Trigger executed after inserting a record',
                syntax: '@afterAdd({\n    name: "trigger_name";\n    description: "description";\n    function: ({db, oldData, newData, gdb}) => {\n        // logic\n    };\n});'
            },
            'beforeUpdate': {
                description: 'Trigger executed before updating a record',
                syntax: '@beforeUpdate({\n    name: "trigger_name";\n    description: "description";\n    function: ({db, oldData, newData, gdb}) => {\n        // logic\n    };\n});'
            },
            'afterUpdate': {
                description: 'Trigger executed after updating a record',
                syntax: '@afterUpdate({\n    name: "trigger_name";\n    description: "description";\n    function: ({db, oldData, newData, gdb}) => {\n        // logic\n    };\n});'
            },
            'beforeDelete': {
                description: 'Trigger executed before deleting a record',
                syntax: '@beforeDelete({\n    name: "trigger_name";\n    description: "description";\n    function: ({db, oldData, newData, gdb}) => {\n        // logic\n    };\n});'
            },
            'afterDelete': {
                description: 'Trigger executed after deleting a record',
                syntax: '@afterDelete({\n    name: "trigger_name";\n    description: "description";\n    function: ({db, oldData, newData, gdb}) => {\n        // logic\n    };\n});'
            },
            'compute': {
                description: 'Creates a computed field with dynamic value',
                syntax: '@compute(() => {\n    // computation logic\n    return value;\n});',
                example: '@compute(() => {\n    const name = @column(name) + " " + @column(last_name);\n    return name;\n});'
            },
            'column': {
                description: 'References another column in computed fields',
                syntax: '@column(column_name)',
                example: '@column(first_name)'
            }
        };

        return annotations[annotation] || null;
    }

    private getDataTypeInfo(dataType: string): any | null {
        const types: { [key: string]: any } = {
            'vector': {
                description: 'Embedding vector (pgvector) — enables semantic search on the table',
                usage: 'Requires `dimension`. Add `from: [...]` to auto-embed those columns on insert/update. PostgreSQL + pgvector only.',
                example: 'embedding: {\n    type: "vector";\n    dimension: 1536;\n    metric: "cosine";\n    from: ["name", "description"];\n};'
            },
            'blob': {
                description: 'Binary data (images, files, audio)',
                usage: 'Stored as BYTEA (Postgres) / BLOB. Pair with a vector column + `via` for multimodal (roadmap).',
                example: 'type: "blob";'
            },
            'varchar': {
                description: 'Variable-length character string',
                usage: 'Requires a length specification',
                example: 'type: "varchar";\nlength: "255";'
            },
            'int': {
                description: 'Integer number type',
                usage: 'Stores whole numbers',
                example: 'type: "int";'
            },
            'string': {
                description: 'String data type for text',
                usage: 'General text storage',
                example: 'type: "string";'
            },
            'text': {
                description: 'Large text data type',
                usage: 'For storing long text content',
                example: 'type: "text";'
            },
            'boolean': {
                description: 'Boolean true/false values',
                usage: 'Stores true or false',
                example: 'type: "boolean";'
            },
            'date': {
                description: 'Date without time information',
                usage: 'Stores YYYY-MM-DD format',
                example: 'type: "date";'
            },
            'datetime': {
                description: 'Date and time information',
                usage: 'Stores date and time',
                example: 'type: "datetime";'
            },
            'timestamp': {
                description: 'Timestamp with timezone',
                usage: 'Auto-updating timestamp',
                example: 'type: "timestamp";'
            },
            'decimal': {
                description: 'Fixed-point decimal number',
                usage: 'For precise decimal calculations',
                example: 'type: "decimal";'
            },
            'float': {
                description: 'Single-precision floating point',
                usage: 'For approximate decimal values',
                example: 'type: "float";'
            },
            'double': {
                description: 'Double-precision floating point',
                usage: 'For high-precision decimal values',
                example: 'type: "double";'
            }
        };

        return types[dataType] || null;
    }

    private getColumnOptionInfo(option: string): any | null {
        const options: { [key: string]: any } = {
            'primary': {
                description: 'Primary key constraint',
                usage: 'Uniquely identifies each record'
            },
            'autoincrement': {
                description: 'Auto-incrementing value',
                usage: 'Automatically generates sequential numbers'
            },
            'not null': {
                description: 'Not null constraint',
                usage: 'Field cannot be empty'
            },
            'null': {
                description: 'Nullable field',
                usage: 'Field can be empty'
            },
            'unique': {
                description: 'Unique constraint',
                usage: 'Values must be unique across all records'
            },
            'index': {
                description: 'Database index',
                usage: 'Creates index for faster queries'
            }
        };

        return options[option] || null;
    }

    private getPropertyInfo(property: string): any | null {
        const properties: { [key: string]: any } = {
            'type': {
                description: 'Specifies the column data type'
            },
            'length': {
                description: 'Defines the maximum length for character types'
            },
            'options': {
                description: 'Array of column constraints and options'
            },
            'defaultValue': {
                description: 'Default value for the column'
            },
            'value': {
                description: 'Computed value using @compute function'
            },
            'name': {
                description: 'Name identifier for tables, triggers, etc.'
            },
            'description': {
                description: 'Human-readable description'
            },
            'function': {
                description: 'JavaScript function for trigger logic'
            }
        };

        return properties[property] || null;
    }

    private isDataType(word: string): boolean {
        const dataTypes = ['varchar', 'int', 'string', 'text', 'boolean', 'date', 'datetime', 'timestamp', 'decimal', 'float', 'double', 'json', 'vector', 'blob'];
        return dataTypes.includes(word);
    }

    private isColumnOption(word: string): boolean {
        const options = ['primary', 'autoincrement', 'not null', 'null', 'unique', 'index'];
        return options.includes(word) || word === 'not null';
    }

    private isProperty(word: string): boolean {
        const properties = ['type', 'length', 'options', 'defaultValue', 'value', 'name', 'description', 'function'];
        return properties.includes(word);
    }
}