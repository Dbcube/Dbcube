import * as vscode from 'vscode';

export class CubeCompletionProvider implements vscode.CompletionItemProvider {
    
    provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.CompletionContext
    ): vscode.ProviderResult<vscode.CompletionItem[] | vscode.CompletionList> {
        
        const lineText = document.lineAt(position).text;
        const linePrefix = lineText.substring(0, position.character);
        const wordRange = document.getWordRangeAtPosition(position);
        const currentWord = wordRange ? document.getText(wordRange) : '';
        
        // Análisis del contexto actual
        const contextInfo = this.analyzeContext(document, position);
        
        // Completado de anotaciones (@)
        if (linePrefix.endsWith('@') || /^@\w*$/.test(linePrefix.trim())) {
            return this.getAnnotationCompletions(contextInfo);
        }

        // Completado dentro de bloques de anotaciones
        if (contextInfo.isInsideAnnotation) {
            return this.getAnnotationBlockCompletions(contextInfo, document, position);
        }

        // Completado de tipos de datos
        if (this.isTypeContext(linePrefix, contextInfo)) {
            return this.getDataTypeCompletions();
        }

        // Completado de opciones de columnas
        if (this.isOptionsContext(linePrefix, contextInfo)) {
            return this.getOptionsCompletions();
        }

        // Completado de propiedades
        if (this.isPropertyContext(linePrefix, contextInfo)) {
            return this.getPropertyCompletions(contextInfo);
        }

        // Completado de nombres de columnas
        if (this.isColumnNameContext(contextInfo)) {
            return this.getColumnNameCompletions();
        }

        // Completado de funciones JavaScript
        if (contextInfo.isInsideJavaScript) {
            return this.getJavaScriptCompletions();
        }

        // Completado de valores por defecto
        if (this.isDefaultValueContext(linePrefix, contextInfo)) {
            return this.getDefaultValueCompletions();
        }

        // Completado de templates completos
        if (this.isTemplateContext(linePrefix)) {
            return this.getTemplateCompletions();
        }

        return [];
    }

    private analyzeContext(document: vscode.TextDocument, position: vscode.Position): ContextInfo {
        const context: ContextInfo = {
            isInsideAnnotation: false,
            annotationType: null,
            isInsideColumns: false,
            isInsideMeta: false,
            isInsideTrigger: false,
            isInsideJavaScript: false,
            isInsideDataset: false,
            isInsideFields: false,
            currentLine: document.lineAt(position).text,
            previousLines: [],
            nextLines: []
        };

        // Analizar líneas anteriores
        for (let i = Math.max(0, position.line - 5); i < position.line; i++) {
            context.previousLines.push(document.lineAt(i).text);
        }

        // Analizar líneas siguientes
        for (let i = position.line + 1; i < Math.min(document.lineCount, position.line + 5); i++) {
            context.nextLines.push(document.lineAt(i).text);
        }

        // Detectar tipo de anotación
        for (let i = position.line; i >= 0; i--) {
            const line = document.lineAt(i).text;
            
            // Buscar cierre de anotación
            if (line.includes('});') && i < position.line) {
                break;
            }
            
            // Buscar apertura de anotación
            const annotationMatch = line.match(/@(\w+)\s*\(/);
            if (annotationMatch) {
                context.isInsideAnnotation = true;
                context.annotationType = annotationMatch[1];
                
                switch (annotationMatch[1]) {
                    case 'columns':
                        context.isInsideColumns = true;
                        break;
                    case 'meta':
                        context.isInsideMeta = true;
                        break;
                    case 'dataset':
                        context.isInsideDataset = true;
                        break;
                    case 'fields':
                        context.isInsideFields = true;
                        break;
                    default:
                        if (annotationMatch[1].includes('Add') || 
                            annotationMatch[1].includes('Update') || 
                            annotationMatch[1].includes('Delete')) {
                            context.isInsideTrigger = true;
                        }
                        break;
                }
                break;
            }
        }

        // Detectar si estamos dentro de JavaScript
        context.isInsideJavaScript = this.isInsideJavaScriptBlock(document, position);

        return context;
    }

    private isInsideJavaScriptBlock(document: vscode.TextDocument, position: vscode.Position): boolean {
        for (let i = position.line; i >= 0; i--) {
            const line = document.lineAt(i).text;
            
            if (line.includes('});') && i < position.line) {
                return false;
            }
            
            if (line.includes('=>') && line.includes('{')) {
                return true;
            }
        }
        return false;
    }

    private getAnnotationCompletions(contextInfo: ContextInfo): vscode.CompletionItem[] {
        const completions: vscode.CompletionItem[] = [];

        // Anotaciones básicas
        const basicAnnotations = [
            { name: 'database', description: 'Define database connection', snippet: '@database("${1:database_name}");' },
            { name: 'table', description: 'Define target table', snippet: '@table("${1:table_name}");' },
            { name: 'meta', description: 'Define table metadata', snippet: '@meta({\n\tname: "${1:table_name}";\n\tdescription: "${2:table_description}";\n});' },
            { name: 'columns', description: 'Define table columns', snippet: '@columns({\n\t${1:id}: {\n\t\ttype: "int";\n\t\toptions: ["primary", "autoincrement"];\n\t};\n});' },
            { name: 'fields', description: 'Define seeder fields', snippet: '@fields("${1:field1}", "${2:field2}");' },
            { name: 'dataset', description: 'Define seeder data', snippet: '@dataset(\n\t("${1:value1}", "${2:value2}"),\n\t("${3:value3}", "${4:value4}")\n);' }
        ];

        // Anotaciones de triggers
        const triggerAnnotations = [
            { name: 'beforeAdd', description: 'Trigger before insert', snippet: '@beforeAdd({\n\tname: "${1:trigger_name}";\n\tdescription: "${2:trigger_description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${3:// Trigger logic}\n\t\tconsole.log(newData);\n\t};\n});' },
            { name: 'afterAdd', description: 'Trigger after insert', snippet: '@afterAdd({\n\tname: "${1:trigger_name}";\n\tdescription: "${2:trigger_description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${3:// Trigger logic}\n\t\tconsole.log(newData);\n\t};\n});' },
            { name: 'beforeUpdate', description: 'Trigger before update', snippet: '@beforeUpdate({\n\tname: "${1:trigger_name}";\n\tdescription: "${2:trigger_description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${3:// Trigger logic}\n\t\tconsole.log(oldData, newData);\n\t};\n});' },
            { name: 'afterUpdate', description: 'Trigger after update', snippet: '@afterUpdate({\n\tname: "${1:trigger_name}";\n\tdescription: "${2:trigger_description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${3:// Trigger logic}\n\t\tconsole.log(oldData, newData);\n\t};\n});' },
            { name: 'beforeDelete', description: 'Trigger before delete', snippet: '@beforeDelete({\n\tname: "${1:trigger_name}";\n\tdescription: "${2:trigger_description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${3:// Trigger logic}\n\t\tconsole.log(oldData);\n\t};\n});' },
            { name: 'afterDelete', description: 'Trigger after delete', snippet: '@afterDelete({\n\tname: "${1:trigger_name}";\n\tdescription: "${2:trigger_description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${3:// Trigger logic}\n\t\tconsole.log(oldData);\n\t};\n});' }
        ];

        // Anotaciones especiales
        const specialAnnotations = [
            { name: 'compute', description: 'Computed field', snippet: '@compute(() => {\n\t${1:// Computation logic}\n\treturn ${2:value};\n});' },
            { name: 'column', description: 'Reference column', snippet: '@column(${1:column_name})' }
        ];

        // Agregar todas las anotaciones
        [...basicAnnotations, ...triggerAnnotations, ...specialAnnotations].forEach(annotation => {
            const item = new vscode.CompletionItem(`@${annotation.name}`, vscode.CompletionItemKind.Keyword);
            item.detail = 'Cube annotation';
            item.documentation = new vscode.MarkdownString(annotation.description);
            item.insertText = new vscode.SnippetString(annotation.snippet);
            item.sortText = annotation.name;
            completions.push(item);
        });

        return completions;
    }

    private getAnnotationBlockCompletions(contextInfo: ContextInfo, document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
        const completions: vscode.CompletionItem[] = [];

        if (contextInfo.isInsideColumns) {
            // Completado de nombres de columnas comunes
            const commonColumns = [
                { name: 'column_name', snippet: 'column_name: {\n\ttype: "varchar";\n\tlength: "255";\n\toptions: ["not null"];\n};' },
            ];

            commonColumns.forEach(column => {
                const item = new vscode.CompletionItem(column.name, vscode.CompletionItemKind.Field);
                item.detail = 'Common column';
                item.documentation = new vscode.MarkdownString(`Common column definition for ${column.name}`);
                item.insertText = new vscode.SnippetString(column.snippet);
                completions.push(item);
            });

            // Propiedades de columnas
            const columnProperties = [
                { name: 'type', snippet: 'type: "${1:varchar}";' },
                { name: 'length', snippet: 'length: "${1:255}";' },
                { name: 'options', snippet: 'options: ["${1:not null}"];' },
                { name: 'default', snippet: 'default: "${1:value}";' },
                { name: 'value', snippet: 'value: @compute(() => {\n\t${1:return value;}\n});' }
            ];

            columnProperties.forEach(prop => {
                const item = new vscode.CompletionItem(prop.name, vscode.CompletionItemKind.Property);
                item.detail = 'Column property';
                item.documentation = new vscode.MarkdownString(`Property for column definition`);
                item.insertText = new vscode.SnippetString(prop.snippet);
                completions.push(item);
            });
        }

        if (contextInfo.isInsideMeta) {
            const metaProperties = [
                { name: 'name', snippet: 'name: "${1:table_name}";' },
                { name: 'description', snippet: 'description: "${1:Table description}";' }
            ];

            metaProperties.forEach(prop => {
                const item = new vscode.CompletionItem(prop.name, vscode.CompletionItemKind.Property);
                item.detail = 'Meta property';
                item.documentation = new vscode.MarkdownString(`Meta property for table definition`);
                item.insertText = new vscode.SnippetString(prop.snippet);
                completions.push(item);
            });
        }

        if (contextInfo.isInsideTrigger) {
            const triggerProperties = [
                { name: 'name', snippet: 'name: "${1:trigger_name}";' },
                { name: 'description', snippet: 'description: "${1:Trigger description}";' },
                { name: 'function', snippet: 'function: ({db, oldData, newData, gdb}) => {\n\t${1:// Trigger logic}\n\tconsole.log(newData);\n};' }
            ];

            triggerProperties.forEach(prop => {
                const item = new vscode.CompletionItem(prop.name, vscode.CompletionItemKind.Property);
                item.detail = 'Trigger property';
                item.documentation = new vscode.MarkdownString(`Property for trigger definition`);
                item.insertText = new vscode.SnippetString(prop.snippet);
                completions.push(item);
            });
        }

        if (contextInfo.isInsideDataset) {
            const datasetExamples = [
                { name: 'user-data', snippet: '("John Doe", "john@example.com", "password123"),\n("Jane Smith", "jane@example.com", "password456"),' },
                { name: 'product-data', snippet: '("Product 1", "Description 1", 29.99),\n("Product 2", "Description 2", 49.99),' }
            ];

            datasetExamples.forEach(example => {
                const item = new vscode.CompletionItem(example.name, vscode.CompletionItemKind.Snippet);
                item.detail = 'Dataset example';
                item.documentation = new vscode.MarkdownString(`Example dataset for ${example.name}`);
                item.insertText = new vscode.SnippetString(example.snippet);
                completions.push(item);
            });
        }

        return completions;
    }

    private getDataTypeCompletions(): vscode.CompletionItem[] {
        const dataTypes = [
            { name: 'varchar', description: 'Variable-length character string', usage: 'Requires length specification' },
            { name: 'int', description: 'Integer number type', usage: 'Stores whole numbers' },
            { name: 'string', description: 'String data type for text', usage: 'General text storage' },
            { name: 'text', description: 'Large text data type', usage: 'For storing long text content' },
            { name: 'boolean', description: 'Boolean true/false values', usage: 'Stores true or false' },
            { name: 'date', description: 'Date without time information', usage: 'Stores YYYY-MM-DD format' },
            { name: 'datetime', description: 'Date and time information', usage: 'Stores date and time' },
            { name: 'timestamp', description: 'Timestamp with timezone', usage: 'Auto-updating timestamp' },
            { name: 'decimal', description: 'Fixed-point decimal number', usage: 'For precise decimal calculations' },
            { name: 'float', description: 'Single-precision floating point', usage: 'For approximate decimal values' },
            { name: 'double', description: 'Double-precision floating point', usage: 'For high-precision decimal values' },
            { name: 'json', description: 'JSON data type', usage: 'Stores JSON objects' },
            { name: 'blob', description: 'Binary large object', usage: 'Stores binary data' }
        ];

        return dataTypes.map(type => {
            const item = new vscode.CompletionItem(type.name, vscode.CompletionItemKind.TypeParameter);
            item.detail = 'Data type';
            item.documentation = new vscode.MarkdownString(`${type.description}\n\n**Usage:** ${type.usage}`);
            item.insertText = `"${type.name}"`;
            return item;
        });
    }

    private getOptionsCompletions(): vscode.CompletionItem[] {
        const options = [
            { name: 'primary', description: 'Primary key constraint' },
            { name: 'autoincrement', description: 'Auto-incrementing value' },
            { name: 'not null', description: 'Not null constraint' },
            { name: 'null', description: 'Nullable field' },
            { name: 'unique', description: 'Unique constraint' },
            { name: 'index', description: 'Database index' },
            { name: 'foreign key', description: 'Foreign key constraint' },
            { name: 'check', description: 'Check constraint' },
            { name: 'default', description: 'Default value constraint' }
        ];

        return options.map(option => {
            const item = new vscode.CompletionItem(option.name, vscode.CompletionItemKind.Value);
            item.detail = 'Column option';
            item.documentation = new vscode.MarkdownString(option.description);
            item.insertText = `"${option.name}"`;
            return item;
        });
    }

    private getPropertyCompletions(contextInfo: ContextInfo): vscode.CompletionItem[] {
        const properties = [
            { name: 'type', description: 'Specifies the column data type' },
            { name: 'length', description: 'Defines the maximum length for character types' },
            { name: 'options', description: 'Array of column constraints and options' },
            { name: 'default', description: 'Default value for the column' },
            { name: 'value', description: 'Computed value using @compute function' },
            { name: 'name', description: 'Name identifier for tables, triggers, etc.' },
            { name: 'description', description: 'Human-readable description' },
            { name: 'function', description: 'JavaScript function for trigger logic' }
        ];

        return properties.map(prop => {
            const item = new vscode.CompletionItem(prop.name, vscode.CompletionItemKind.Property);
            item.detail = 'Property';
            item.documentation = new vscode.MarkdownString(prop.description);
            item.insertText = `${prop.name}: `;
            return item;
        });
    }

    private getColumnNameCompletions(): vscode.CompletionItem[] {
        const commonColumns = [
            'id', 'name', 'title', 'description', 'email', 'password', 'username',
            'first_name', 'last_name', 'phone', 'address', 'city', 'country',
            'created_at', 'updated_at', 'deleted_at', 'status', 'active',
            'price', 'cost', 'quantity', 'stock', 'category', 'tags',
            'image', 'file', 'url', 'slug', 'code', 'reference'
        ];

        return commonColumns.map(column => {
            const item = new vscode.CompletionItem(column, vscode.CompletionItemKind.Field);
            item.detail = 'Column name';
            item.documentation = new vscode.MarkdownString(`Common column name: ${column}`);
            item.insertText = `${column}: {\n\ttype: "varchar";\n\tlength: "255";\n\toptions: ["not null"];\n};`;
            return item;
        });
    }

    private getJavaScriptCompletions(): vscode.CompletionItem[] {
        const jsCompletions = [
            { name: 'console.log', description: 'Log to console', snippet: 'console.log(${1:message});' },
            { name: 'console.error', description: 'Log error to console', snippet: 'console.error(${1:error});' },
            { name: 'return', description: 'Return statement', snippet: 'return ${1:value};' },
            { name: 'if', description: 'If statement', snippet: 'if (${1:condition}) {\n\t${2:// code}\n}' },
            { name: 'for', description: 'For loop', snippet: 'for (let ${1:i} = 0; ${1:i} < ${2:array}.length; ${1:i}++) {\n\t${3:// code}\n}' },
            { name: 'forEach', description: 'ForEach loop', snippet: '${1:array}.forEach((${2:item}) => {\n\t${3:// code}\n});' },
            { name: 'map', description: 'Map function', snippet: '${1:array}.map((${2:item}) => {\n\treturn ${3:item};\n});' },
            { name: 'filter', description: 'Filter function', snippet: '${1:array}.filter((${2:item}) => {\n\treturn ${3:condition};\n});' }
        ];

        return jsCompletions.map(comp => {
            const item = new vscode.CompletionItem(comp.name, vscode.CompletionItemKind.Function);
            item.detail = 'JavaScript';
            item.documentation = new vscode.MarkdownString(comp.description);
            item.insertText = new vscode.SnippetString(comp.snippet);
            return item;
        });
    }

    private getDefaultValueCompletions(): vscode.CompletionItem[] {
        const defaultValues = [
            { value: '""', description: 'Empty string' },
            { value: '0', description: 'Zero' },
            { value: 'null', description: 'Null value' },
            { value: 'true', description: 'Boolean true' },
            { value: 'false', description: 'Boolean false' },
            { value: 'CURRENT_TIMESTAMP', description: 'Current timestamp' },
            { value: 'CURRENT_DATE', description: 'Current date' },
            { value: 'active', description: 'Active status' },
            { value: 'pending', description: 'Pending status' },
            { value: '0.00', description: 'Zero decimal' }
        ];

        return defaultValues.map(dv => {
            const item = new vscode.CompletionItem(dv.value, vscode.CompletionItemKind.Value);
            item.detail = 'Default value';
            item.documentation = new vscode.MarkdownString(dv.description);
            item.insertText = `"${dv.value}"`;
            return item;
        });
    }

    private getTemplateCompletions(): vscode.CompletionItem[] {
        const templates = [
            {
                name: 'Complete Table',
                description: 'Complete table definition with all common fields',
                snippet: '@database("${1:database_name}");\n\n@meta({\n\tname: "${2:table_name}";\n\tdescription: "${3:Table description}";\n});\n\n@columns({\n\tid: {\n\t\ttype: "int";\n\t\toptions: ["primary", "autoincrement"];\n\t};\n\tname: {\n\t\ttype: "varchar";\n\t\tlength: "255";\n\t\toptions: ["not null"];\n\t};\n\temail: {\n\t\ttype: "varchar";\n\t\tlength: "255";\n\t\toptions: ["not null", "unique"];\n\t};\n\tcreated_at: {\n\t\ttype: "timestamp";\n\t\toptions: ["not null"];\n\t};\n\tupdated_at: {\n\t\ttype: "timestamp";\n\t\toptions: ["not null"];\n\t};\n});'
            },
            {
                name: 'Complete Seeder',
                description: 'Complete seeder definition',
                snippet: '@database("${1:database_name}");\n@table("${2:table_name}");\n\n@fields("${3:field1}", "${4:field2}", "${5:field3}");\n\n@dataset(\n\t("${6:value1}", "${7:value2}", "${8:value3}"),\n\t("${9:value4}", "${10:value5}", "${11:value6}")\n);'
            },
            {
                name: 'Complete Trigger',
                description: 'Complete trigger definition',
                snippet: '@database("${1:database_name}");\n@table("${2:table_name}");\n\n@${3|beforeAdd,afterAdd,beforeUpdate,afterUpdate,beforeDelete,afterDelete|}({\n\tname: "${4:trigger_name}";\n\tdescription: "${5:Trigger description}";\n\tfunction: ({db, oldData, newData, gdb}) => {\n\t\t${6:// Trigger logic here}\n\t\tconsole.log("Trigger executed:", newData);\n\t};\n});'
            }
        ];

        return templates.map(template => {
            const item = new vscode.CompletionItem(template.name, vscode.CompletionItemKind.Snippet);
            item.detail = 'Template';
            item.documentation = new vscode.MarkdownString(template.description);
            item.insertText = new vscode.SnippetString(template.snippet);
            return item;
        });
    }

    // Métodos de detección de contexto
    private isTypeContext(linePrefix: string, contextInfo: ContextInfo): boolean {
        return linePrefix.includes('type:') || 
               (contextInfo.isInsideColumns && linePrefix.trim().endsWith(':'));
    }

    private isOptionsContext(linePrefix: string, contextInfo: ContextInfo): boolean {
        return linePrefix.includes('options:') || 
               (contextInfo.isInsideColumns && linePrefix.includes('['));
    }

    private isPropertyContext(linePrefix: string, contextInfo: ContextInfo): boolean {
        return contextInfo.isInsideAnnotation && 
               !contextInfo.isInsideColumns && 
               linePrefix.trim().endsWith(':');
    }

    private isColumnNameContext(contextInfo: ContextInfo): boolean {
        return contextInfo.isInsideColumns && 
               contextInfo.currentLine.trim().endsWith('{');
    }

    private isDefaultValueContext(linePrefix: string, contextInfo: ContextInfo): boolean {
        return linePrefix.includes('default:') || 
               (contextInfo.isInsideColumns && linePrefix.includes('default'));
    }

    private isTemplateContext(linePrefix: string): boolean {
        return linePrefix.trim() === '' || 
               linePrefix.trim().startsWith('//');
    }
}

interface ContextInfo {
    isInsideAnnotation: boolean;
    annotationType: string | null;
    isInsideColumns: boolean;
    isInsideMeta: boolean;
    isInsideTrigger: boolean;
    isInsideJavaScript: boolean;
    isInsideDataset: boolean;
    isInsideFields: boolean;
    currentLine: string;
    previousLines: string[];
    nextLines: string[];
}