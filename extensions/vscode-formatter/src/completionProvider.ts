import * as vscode from 'vscode';

/**
 * Provides intelligent code completion for .cube files.
 * Offers context-aware suggestions for annotations, properties, values, and JavaScript code.
 */
export class CubeCompletionProvider implements vscode.CompletionItemProvider {
    
    /**
     * Main method that provides completion suggestions based on current context.
     * @param document - The document being edited
     * @param position - Current cursor position
     * @param token - Cancellation token
     * @param context - Completion context information
     * @returns Array of completion items or completion list
     */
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
        
        // Retornar sugerencias basadas en el contexto
        return this.getContextualSuggestions(contextInfo, currentWord, linePrefix, position);
    }

    /**
     * Analyzes the current context to determine appropriate suggestions.
     * @param document - The document being edited
     * @param position - Current cursor position
     * @returns Context information object with various flags and data
     */
    private analyzeContext(document: vscode.TextDocument, position: vscode.Position): ContextInfo {
        const text = document.getText();
        const lines = text.split('\n');
        const currentLine = position.line;
        const currentChar = position.character;
        const lineText = lines[currentLine];
        
        const context: ContextInfo = {
            isAtRootLevel: this.isAtRootLevel(lines, currentLine),
            isInsideAnnotation: this.isInsideAnnotation(lines, currentLine, currentChar),
            isInsideColumnsBlock: this.isInsideColumnsBlock(lines, currentLine),
            isInsideColumnDefinition: this.isInsideColumnDefinition(lines, currentLine, currentChar),
            isInsidePropertyDefinition: this.isInsidePropertyDefinition(lines, currentLine, currentChar),
            isInsideOptionsArray: this.isInsideOptionsArray(lines, currentLine, currentChar),
            isInsideJavaScriptBlock: this.isInsideJavaScriptBlock(lines, currentLine),
            isInsideMetaBlock: this.isInsideMetaBlock(lines, currentLine),
            isInsideTriggerBlock: this.isInsideTriggerBlock(lines, currentLine),
            isInsideComputeBlock: this.isInsideComputeBlock(lines, currentLine),
            currentAnnotation: this.getCurrentAnnotation(lines, currentLine),
            currentProperty: this.getCurrentProperty(lineText, currentChar),
            currentColumn: this.getCurrentColumn(lines, currentLine),
            definedColumns: this.extractDefinedColumns(text),
            isAfterColon: this.isAfterColon(lineText, currentChar),
            isAfterEquals: this.isAfterEquals(lineText, currentChar),
            isInStringValue: this.isInStringValue(lineText, currentChar),
            isInArrayValue: this.isInArrayValue(lineText, currentChar),
            indentationLevel: this.getIndentationLevel(lineText),
            previousLine: currentLine > 0 ? lines[currentLine - 1] : '',
            nextLine: currentLine < lines.length - 1 ? lines[currentLine + 1] : ''
        };
        
        return context;
    }

    /**
     * Generates appropriate completion suggestions based on the analyzed context.
     * @param context - The context information
     * @param currentWord - The word currently being typed
     * @param linePrefix - Text before the cursor on the current line
     * @param position - Current cursor position
     * @returns Array of completion suggestions
     */
    private getContextualSuggestions(context: ContextInfo, currentWord: string, linePrefix: string, position: vscode.Position): vscode.CompletionItem[] {
        const suggestions: vscode.CompletionItem[] = [];

        // 1. SUGERENCIAS A NIVEL RAÍZ (fuera de cualquier bloque)
        if (context.isAtRootLevel && !context.isInsideAnnotation) {
            suggestions.push(...this.getRootLevelSuggestions());
        }

        // 2. SUGERENCIAS PARA ANOTACIONES
        if (context.isInsideAnnotation || linePrefix.trim().startsWith('@')) {
            suggestions.push(...this.getAnnotationSuggestions(context));
        }

        // 3. SUGERENCIAS DENTRO DE @columns
        if (context.isInsideColumnsBlock) {
            if (context.isInsideColumnDefinition) {
                // Dentro de una definición de columna específica
                suggestions.push(...this.getColumnDefinitionSuggestions(context));
            } else if (context.isInsidePropertyDefinition) {
                // Dentro de una propiedad específica
                suggestions.push(...this.getPropertyValueSuggestions(context));
            } else {
                // Nombres de columnas
                suggestions.push(...this.getColumnNameSuggestions(context));
            }
        }

        // 4. SUGERENCIAS DENTRO DE @meta
        if (context.isInsideMetaBlock) {
            suggestions.push(...this.getMetaPropertySuggestions());
        }

        // 5. SUGERENCIAS DENTRO DE TRIGGERS
        if (context.isInsideTriggerBlock) {
            suggestions.push(...this.getTriggerPropertySuggestions());
        }

        // 6. SUGERENCIAS DENTRO DE @compute (JavaScript)
        if (context.isInsideComputeBlock || context.isInsideJavaScriptBlock) {
            suggestions.push(...this.getJavaScriptSuggestions(context));
        }

        // 7. SUGERENCIAS PARA VALORES DE PROPIEDADES
        if (context.isAfterColon || context.isAfterEquals || context.isInStringValue) {
            suggestions.push(...this.getPropertyValueSuggestions(context));
        }

        // 8. SUGERENCIAS PARA ARRAYS (options, etc.)
        if (context.isInArrayValue || context.isInsideOptionsArray) {
            suggestions.push(...this.getArrayValueSuggestions(context));
        }

        // Filtrar sugerencias basadas en la palabra actual
        if (currentWord) {
            return suggestions.filter(item => 
                item.label.toString().toLowerCase().includes(currentWord.toLowerCase())
            );
        }

        return suggestions;
    }

    // === SUGERENCIAS POR CONTEXTO ===

    private getRootLevelSuggestions(): vscode.CompletionItem[] {
        return [
            this.createSuggestion('@database', 'database', 'Database annotation', 'database("${1:database_name}");'),
            this.createSuggestion('@table', 'table', 'Table annotation', 'table("${1:table_name}");'),
            this.createSuggestion('@meta', 'meta', 'Meta information block', 'meta({\n    ${1:name}: "${2:value}";\n});'),
            this.createSuggestion('@columns', 'columns', 'Columns definition block', 'columns({\n    ${1:column_name}: {\n        type: "${2:varchar}";\n        ${3:length: "255";}\n    };\n});'),
            this.createSuggestion('@beforeAdd', 'beforeAdd', 'Before add trigger', 'beforeAdd({\n    name: "${1:trigger_name}";\n    function: (${2:params})=>{\n        ${3:// trigger logic}\n    };\n});'),
            this.createSuggestion('@afterAdd', 'afterAdd', 'After add trigger', 'afterAdd({\n    name: "${1:trigger_name}";\n    function: (${2:params})=>{\n        ${3:// trigger logic}\n    };\n});'),
            this.createSuggestion('@beforeUpdate', 'beforeUpdate', 'Before update trigger', 'beforeUpdate({\n    name: "${1:trigger_name}";\n    function: (${2:params})=>{\n        ${3:// trigger logic}\n    };\n});'),
            this.createSuggestion('@afterUpdate', 'afterUpdate', 'After update trigger', 'afterUpdate({\n    name: "${1:trigger_name}";\n    function: (${2:params})=>{\n        ${3:// trigger logic}\n    };\n});'),
            this.createSuggestion('@beforeDelete', 'beforeDelete', 'Before delete trigger', 'beforeDelete({\n    name: "${1:trigger_name}";\n    function: (${2:params})=>{\n        ${3:// trigger logic}\n    };\n});'),
            this.createSuggestion('@afterDelete', 'afterDelete', 'After delete trigger', 'afterDelete({\n    name: "${1:trigger_name}";\n    function: (${2:params})=>{\n        ${3:// trigger logic}\n    };\n});'),
            this.createSuggestion('@compute', 'compute', 'Computed value', 'compute: @compute(()=>{\n    ${1:// computation logic}\n    return ${2:value};\n});'),
            this.createSuggestion('@changeName', 'changeName', 'Rename the table', 'changeName({last: "${1:oldTableName}"; new: "${2:newTableName}"});'),
            this.createSuggestion('@addColumn', 'addColumn', 'Add a new column', 'addColumn({\n    ${1:column_name}: {\n        type: "${2:varchar}";\n        ${3:length: "255";}\n        options: ["${4:not null}"];\n    };\n});'),
            this.createSuggestion('@deleteColumn', 'deleteColumn', 'Delete a column', 'deleteColumn("${1:column_name}");'),
            this.createSuggestion('@renameColumn', 'renameColumn', 'Rename a column', 'renameColumn({last: "${1:oldColumnName}"; new: "${2:newColumnName}"});'),
            this.createSuggestion('@changeType', 'changeType', 'Change column type', 'changeType({${1:column_name}: {last: "${2:varchar}"; new: "${3:text}"}});'),
            this.createSuggestion('@changeLength', 'changeLength', 'Change column length', 'changeLength({${1:column_name}: {last: "${2:255}"; new: "${3:500}"}});'),
            this.createSuggestion('@changeDefault', 'changeDefault', 'Change column default value', 'changeDefault({${1:column_name}: {last: "${2:oldDefault}"; new: "${3:newDefault}"}});'),
            this.createSuggestion('@changeOptions', 'changeOptions', 'Add or remove column options', 'changeOptions({${1:column_name}: {add: ["${2:unique}"]; remove: ["${3:not null}"]}});'),
            this.createSuggestion('@changeEnumValues', 'changeEnumValues', 'Change enum values of a column', 'changeEnumValues({${1:column_name}: {values: ["${2:val1}", "${3:val2}", "${4:val3}"]}});')
        ];
    }

    private getAnnotationSuggestions(context: ContextInfo): vscode.CompletionItem[] {
        const suggestions: vscode.CompletionItem[] = [];
        
        // Si ya hay una anotación, no sugerir más anotaciones
        if (context.currentAnnotation) {
            return suggestions;
        }

        return [
            this.createSuggestion('database', 'database', 'Database name', 'database("${1:database_name}")'),
            this.createSuggestion('table', 'table', 'Table name', 'table("${1:table_name}")'),
            this.createSuggestion('meta', 'meta', 'Meta information', 'meta({${1:properties}})'),
            this.createSuggestion('columns', 'columns', 'Columns definition', 'columns({${1:column_definitions}})'),
            this.createSuggestion('beforeAdd', 'beforeAdd', 'Before add trigger', 'beforeAdd({${1:trigger_config}})'),
            this.createSuggestion('afterAdd', 'afterAdd', 'After add trigger', 'afterAdd({${1:trigger_config}})'),
            this.createSuggestion('beforeUpdate', 'beforeUpdate', 'Before update trigger', 'beforeUpdate({${1:trigger_config}})'),
            this.createSuggestion('afterUpdate', 'afterUpdate', 'After update trigger', 'afterUpdate({${1:trigger_config}})'),
            this.createSuggestion('beforeDelete', 'beforeDelete', 'Before delete trigger', 'beforeDelete({${1:trigger_config}})'),
            this.createSuggestion('afterDelete', 'afterDelete', 'After delete trigger', 'afterDelete({${1:trigger_config}})'),
            this.createSuggestion('compute', 'compute', 'Computed value', 'compute: @compute(()=>{${1:logic}})'),
            this.createSuggestion('changeName', 'changeName', 'Rename the table', 'changeName({last: "${1:oldName}"; new: "${2:newName}"})'),
            this.createSuggestion('addColumn', 'addColumn', 'Add a new column', 'addColumn({${1:column_definitions}})'),
            this.createSuggestion('deleteColumn', 'deleteColumn', 'Delete a column', 'deleteColumn("${1:column_name}")'),
            this.createSuggestion('renameColumn', 'renameColumn', 'Rename a column', 'renameColumn({last: "${1:oldName}"; new: "${2:newName}"})'),
            this.createSuggestion('changeType', 'changeType', 'Change column type', 'changeType({${1:column_name}: {last: "${2:oldType}"; new: "${3:newType}"}})'),
            this.createSuggestion('changeLength', 'changeLength', 'Change column length', 'changeLength({${1:column_name}: {last: "${2:oldLength}"; new: "${3:newLength}"}})'),
            this.createSuggestion('changeDefault', 'changeDefault', 'Change column default', 'changeDefault({${1:column_name}: {last: "${2:oldDefault}"; new: "${3:newDefault}"}})'),
            this.createSuggestion('changeOptions', 'changeOptions', 'Modify column options', 'changeOptions({${1:column_name}: {add: ["${2:option}"]; remove: ["${3:option}"]}})'),
            this.createSuggestion('changeEnumValues', 'changeEnumValues', 'Change enum values', 'changeEnumValues({${1:column_name}: {values: ["${2:val1}", "${3:val2}"]}})')
        ];
    }

    private getColumnNameSuggestions(context: ContextInfo): vscode.CompletionItem[] {
        const commonColumns = [
            { name: 'column_name', snippet: 'column_name: {\n    type: "int";\n};' },
        ];

        return commonColumns.map(col => 
            this.createSuggestion(col.name, col.name, `Common column: ${col.name}`, col.snippet)
        );
    }

    private getColumnDefinitionSuggestions(context: ContextInfo): vscode.CompletionItem[] {
        return [
            this.createSuggestion('type', 'type', 'Data type of the column', 'type: "${1:varchar}";'),
            this.createSuggestion('length', 'length', 'Length specification', 'length: "${1:255}";'),
            this.createSuggestion('options', 'options', 'Column options array', 'options: ["${1:not null}"];'),
            this.createSuggestion('defaultValue', 'defaultValue', 'Default value', 'defaultValue: "${1:value}";'),
            this.createSuggestion('foreign', 'foreign', 'Foreign key reference', 'foreign: "${1:table.column}";'),
            this.createSuggestion('enumValues', 'enumValues', 'Enum values array', 'enumValues: ["${1:value1}", "${2:value2}"];'),
            this.createSuggestion('description', 'description', 'Column description', 'description: "${1:column description}";'),
            this.createSuggestion('value', 'value', 'Computed value', 'value: @compute(()=>{\n    ${1:// computation logic}\n    return ${2:value};\n});'),
            // ── Vector column properties (type: "vector") ──
            this.createSuggestion('dimension', 'dimension', 'Embedding size (locked). e.g. 1536', 'dimension: ${1:1536};'),
            this.createSuggestion('metric', 'metric', 'Similarity metric', 'metric: "${1:cosine}";'),
            this.createSuggestion('index', 'index', 'Vector index method', 'index: "${1:hnsw}";'),
            this.createSuggestion('from', 'from', 'Source columns to auto-embed', 'from: ["${1:name}"];'),
            this.createSuggestion('model', 'model', 'Embedding model (documents intent)', 'model: "${1:text-embedding-3-small}";'),
            this.createSuggestion('sync', 'sync', 'Auto-embed mode', 'sync: "${1:auto}";')
        ];
    }

    private getPropertyValueSuggestions(context: ContextInfo): vscode.CompletionItem[] {
        const suggestions: vscode.CompletionItem[] = [];

        // Sugerencias específicas según la propiedad
        switch (context.currentProperty) {
            case 'type':
                suggestions.push(
                    this.createSuggestion('varchar', 'varchar', 'Variable length string', 'varchar'),
                    this.createSuggestion('int', 'int', 'Integer number', 'int'),
                    this.createSuggestion('string', 'string', 'String type', 'string'),
                    this.createSuggestion('text', 'text', 'Long text', 'text'),
                    this.createSuggestion('boolean', 'boolean', 'Boolean value', 'boolean'),
                    this.createSuggestion('date', 'date', 'Date only', 'date'),
                    this.createSuggestion('datetime', 'datetime', 'Date and time', 'datetime'),
                    this.createSuggestion('timestamp', 'timestamp', 'Timestamp', 'timestamp'),
                    this.createSuggestion('decimal', 'decimal', 'Decimal number', 'decimal'),
                    this.createSuggestion('float', 'float', 'Floating point', 'float'),
                    this.createSuggestion('double', 'double', 'Double precision', 'double'),
                    this.createSuggestion('json', 'json', 'JSON document', 'json'),
                    this.createSuggestion('vector', 'vector', 'Embedding vector (pgvector) — semantic search', 'vector'),
                    this.createSuggestion('blob', 'blob', 'Binary data (images, files)', 'blob')
                );
                break;

            case 'metric':
                suggestions.push(
                    this.createSuggestion('cosine', 'cosine', 'Cosine similarity (default)', 'cosine'),
                    this.createSuggestion('euclidean', 'euclidean', 'Euclidean (L2) distance', 'euclidean'),
                    this.createSuggestion('dotProduct', 'dotProduct', 'Inner product', 'dotProduct')
                );
                break;

            case 'index':
                suggestions.push(
                    this.createSuggestion('hnsw', 'hnsw', 'HNSW index (default, fast ANN)', 'hnsw'),
                    this.createSuggestion('ivfflat', 'ivfflat', 'IVFFlat index', 'ivfflat'),
                    this.createSuggestion('none', 'none', 'No vector index', 'none')
                );
                break;

            case 'sync':
                suggestions.push(
                    this.createSuggestion('auto', 'auto', 'Auto-embed on insert/update (default with `from`)', 'auto'),
                    this.createSuggestion('manual', 'manual', 'Never auto-embed', 'manual')
                );
                break;

            case 'dimension':
                suggestions.push(
                    this.createSuggestion('1536', '1536', 'OpenAI text-embedding-3-small', '1536'),
                    this.createSuggestion('3072', '3072', 'OpenAI text-embedding-3-large', '3072'),
                    this.createSuggestion('768', '768', 'Ollama nomic-embed-text', '768')
                );
                break;

            case 'length':
                suggestions.push(
                    this.createSuggestion('255', '255', 'Standard varchar length', '255'),
                    this.createSuggestion('100', '100', 'Medium length', '100'),
                    this.createSuggestion('50', '50', 'Short length', '50'),
                    this.createSuggestion('500', '500', 'Long length', '500'),
                    this.createSuggestion('1000', '1000', 'Very long length', '1000'),
                    this.createSuggestion('10,2', '10,2', 'Decimal precision', '10,2'),
                    this.createSuggestion('11', '11', 'Standard int length', '11')
                );
                break;

            case 'defaultValue':
                suggestions.push(
                    this.createSuggestion('active', 'active', 'Active status', 'active'),
                    this.createSuggestion('inactive', 'inactive', 'Inactive status', 'inactive'),
                    this.createSuggestion('0', '0', 'Zero value', '0'),
                    this.createSuggestion('1', '1', 'One value', '1'),
                    this.createSuggestion('true', 'true', 'Boolean true', 'true'),
                    this.createSuggestion('false', 'false', 'Boolean false', 'false'),
                    this.createSuggestion('now()', 'now()', 'Current timestamp', 'now()'),
                    this.createSuggestion('CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP', 'Current timestamp', 'CURRENT_TIMESTAMP')
                );
                break;

            case 'foreign':
                suggestions.push(
                    this.createSuggestion('users.id', 'users.id', 'Reference to users table', 'users.id'),
                    this.createSuggestion('categories.id', 'categories.id', 'Reference to categories table', 'categories.id'),
                    this.createSuggestion('products.id', 'products.id', 'Reference to products table', 'products.id'),
                    this.createSuggestion('orders.id', 'orders.id', 'Reference to orders table', 'orders.id')
                );
                break;

            case 'name':
                suggestions.push(
                    this.createSuggestion('trigger_name', 'trigger_name', 'Trigger name', 'trigger_name'),
                    this.createSuggestion('before_add_trigger', 'before_add_trigger', 'Before add trigger', 'before_add_trigger'),
                    this.createSuggestion('after_add_trigger', 'after_add_trigger', 'After add trigger', 'after_add_trigger'),
                    this.createSuggestion('before_update_trigger', 'before_update_trigger', 'Before update trigger', 'before_update_trigger'),
                    this.createSuggestion('after_update_trigger', 'after_update_trigger', 'After update trigger', 'after_update_trigger'),
                    this.createSuggestion('before_delete_trigger', 'before_delete_trigger', 'Before delete trigger', 'before_delete_trigger'),
                    this.createSuggestion('after_delete_trigger', 'after_delete_trigger', 'After delete trigger', 'after_delete_trigger')
                );
                break;

            case 'function':
                suggestions.push(
                    this.createSuggestion('(data)=>{', 'arrow function', 'Arrow function', '(data)=>{\n    ${1:// trigger logic}\n}'),
                    this.createSuggestion('(data, context)=>{', 'arrow function with context', 'Arrow function with context', '(data, context)=>{\n    ${1:// trigger logic}\n}'),
                    this.createSuggestion('function(data){', 'function declaration', 'Function declaration', 'function(data){\n    ${1:// trigger logic}\n}')
                );
                break;
        }

        return suggestions;
    }

    private getArrayValueSuggestions(context: ContextInfo): vscode.CompletionItem[] {
        const commonOptions = [
            'not null', 'primary', 'autoincrement', 'unique', 'zerofill', 
            'index', 'required', 'unsigned', 'null'
        ];

        return commonOptions.map(option => 
            this.createSuggestion(option, option, `Option: ${option}`, option)
        );
    }

    private getMetaPropertySuggestions(): vscode.CompletionItem[] {
        return [
            this.createSuggestion('name', 'name', 'Table name', 'name: "${1:table_name}";'),
            this.createSuggestion('description', 'description', 'Table description', 'description: "${1:table_description}";'),
            this.createSuggestion('version', 'version', 'Table version', 'version: "${1:1.0}";'),
            this.createSuggestion('author', 'author', 'Table author', 'author: "${1:author_name}";'),
            this.createSuggestion('created', 'created', 'Creation date', 'created: "${1:2024-01-01}";'),
            this.createSuggestion('updated', 'updated', 'Last update date', 'updated: "${1:2024-01-01}";')
        ];
    }

    private getTriggerPropertySuggestions(): vscode.CompletionItem[] {
        return [
            this.createSuggestion('name', 'name', 'Trigger name', 'name: "${1:trigger_name}";'),
            this.createSuggestion('function', 'function', 'Trigger function', 'function: (${1:params})=>{\n    ${2:// trigger logic}\n};'),
            this.createSuggestion('description', 'description', 'Trigger description', 'description: "${1:trigger_description}";'),
            this.createSuggestion('enabled', 'enabled', 'Trigger enabled', 'enabled: ${1:true};'),
            this.createSuggestion('priority', 'priority', 'Trigger priority', 'priority: ${1:1};')
        ];
    }

    private getJavaScriptSuggestions(context: ContextInfo): vscode.CompletionItem[] {
        const suggestions: vscode.CompletionItem[] = [];

        // Variables comunes en triggers
        if (context.isInsideTriggerBlock) {
            suggestions.push(
                this.createSuggestion('data', 'data', 'Trigger data object', 'data'),
                this.createSuggestion('context', 'context', 'Trigger context', 'context'),
                this.createSuggestion('@column', '@column', 'Column reference decorator', '@column(${1:column_name})'),
                this.createSuggestion('return', 'return', 'Return statement', 'return ${1:value};'),
                this.createSuggestion('console.log', 'console.log', 'Console log', 'console.log(${1:message});'),
                this.createSuggestion('if', 'if', 'If statement', 'if (${1:condition}) {\n    ${2:// code}\n}'),
                this.createSuggestion('for', 'for', 'For loop', 'for (let ${1:i} = 0; ${1:i} < ${2:array}.length; ${1:i}++) {\n    ${3:// code}\n}'),
                this.createSuggestion('const', 'const', 'Constant declaration', 'const ${1:variable} = ${2:value};'),
                this.createSuggestion('let', 'let', 'Variable declaration', 'let ${1:variable} = ${2:value};'),
                this.createSuggestion('function', 'function', 'Function declaration', 'function ${1:name}(${2:params}) {\n    ${3:// code}\n}')
            );
        }

        // Referencias a columnas definidas
        if (context.definedColumns.length > 0) {
            context.definedColumns.forEach(col => {
                suggestions.push(
                    this.createSuggestion(`@column(${col})`, `@column(${col})`, `Reference to column: ${col}`, `@column(${col})`)
                );
            });
        }

        return suggestions;
    }

    // === MÉTODOS DE ANÁLISIS DE CONTEXTO ===

    private isAtRootLevel(lines: string[], currentLine: number): boolean {
        let braceCount = 0;
        for (let i = 0; i <= currentLine; i++) {
            const line = lines[i];
            braceCount += (line.match(/\{/g) || []).length;
            braceCount -= (line.match(/\}/g) || []).length;
        }
        return braceCount === 0;
    }

    private isInsideAnnotation(lines: string[], currentLine: number, currentChar: number): boolean {
        for (let i = currentLine; i >= 0; i--) {
            const line = lines[i];
            if (line.includes('@')) {
                return true;
            }
            if (line.trim() === '' || line.trim().startsWith('//')) {
                continue;
            }
            break;
        }
        return false;
    }

    private isInsideColumnsBlock(lines: string[], currentLine: number): boolean {
        let insideColumns = false;
        let braceCount = 0;
        
        for (let i = 0; i <= currentLine; i++) {
            const line = lines[i];
            if (line.includes('@columns')) {
                insideColumns = true;
                braceCount = 0;
            }
            
            if (insideColumns) {
                braceCount += (line.match(/\{/g) || []).length;
                braceCount -= (line.match(/\}/g) || []).length;
                
                if (braceCount === 0 && i < currentLine) {
                    insideColumns = false;
                }
            }
        }
        
        return insideColumns && braceCount > 0;
    }

    private isInsideColumnDefinition(lines: string[], currentLine: number, currentChar: number): boolean {
        if (!this.isInsideColumnsBlock(lines, currentLine)) {
            return false;
        }

        // Buscar hacia atrás para encontrar el inicio de la definición de columna
        for (let i = currentLine; i >= 0; i--) {
            const line = lines[i];
            if (/^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*\{/.test(line)) {
                return true;
            }
            if (line.includes('@columns')) {
                break;
            }
        }
        return false;
    }

    private isInsidePropertyDefinition(lines: string[], currentLine: number, currentChar: number): boolean {
        if (!this.isInsideColumnDefinition(lines, currentLine, currentChar)) {
            return false;
        }

        const lineText = lines[currentLine];
        const beforeCursor = lineText.substring(0, currentChar);
        
        // Verificar si estamos después de un dos puntos en una propiedad
        return /\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*$/.test(beforeCursor.trim());
    }

    private isInsideOptionsArray(lines: string[], currentLine: number, currentChar: number): boolean {
        const lineText = lines[currentLine];
        const beforeCursor = lineText.substring(0, currentChar);
        
        // Verificar si estamos dentro de un array de opciones
        const openBrackets = (beforeCursor.match(/\[/g) || []).length;
        const closeBrackets = (beforeCursor.match(/\]/g) || []).length;
        
        return openBrackets > closeBrackets && lineText.includes('options:');
    }

    private isInsideJavaScriptBlock(lines: string[], currentLine: number): boolean {
        let insideJS = false;
        let braceCount = 0;
        
        for (let i = 0; i <= currentLine; i++) {
            const line = lines[i];
            if (line.includes('@compute') || (line.includes('function:') && line.includes('=>'))) {
                insideJS = true;
                braceCount = 0;
            }
            
            if (insideJS) {
                braceCount += (line.match(/\{/g) || []).length;
                braceCount -= (line.match(/\}/g) || []).length;
                
                if (braceCount === 0 && i < currentLine) {
                    insideJS = false;
                }
            }
        }
        
        return insideJS && braceCount > 0;
    }

    private isInsideMetaBlock(lines: string[], currentLine: number): boolean {
        let insideMeta = false;
        let braceCount = 0;
        
        for (let i = 0; i <= currentLine; i++) {
            const line = lines[i];
            if (line.includes('@meta')) {
                insideMeta = true;
                braceCount = 0;
            }
            
            if (insideMeta) {
                braceCount += (line.match(/\{/g) || []).length;
                braceCount -= (line.match(/\}/g) || []).length;
                
                if (braceCount === 0 && i < currentLine) {
                    insideMeta = false;
                }
            }
        }
        
        return insideMeta && braceCount > 0;
    }

    private isInsideTriggerBlock(lines: string[], currentLine: number): boolean {
        const triggerAnnotations = ['@beforeAdd', '@afterAdd', '@beforeUpdate', '@afterUpdate', '@beforeDelete', '@afterDelete'];
        
        for (let i = 0; i <= currentLine; i++) {
            const line = lines[i];
            if (triggerAnnotations.some(annotation => line.includes(annotation))) {
                let braceCount = 0;
                for (let j = i; j <= currentLine; j++) {
                    const currentLine = lines[j];
                    braceCount += (currentLine.match(/\{/g) || []).length;
                    braceCount -= (currentLine.match(/\}/g) || []).length;
                }
                return braceCount > 0;
            }
        }
        return false;
    }

    private isInsideComputeBlock(lines: string[], currentLine: number): boolean {
        for (let i = 0; i <= currentLine; i++) {
            const line = lines[i];
            if (line.includes('@compute')) {
                let braceCount = 0;
                for (let j = i; j <= currentLine; j++) {
                    const currentLine = lines[j];
                    braceCount += (currentLine.match(/\{/g) || []).length;
                    braceCount -= (currentLine.match(/\}/g) || []).length;
                }
                return braceCount > 0;
            }
        }
        return false;
    }

    private getCurrentAnnotation(lines: string[], currentLine: number): string | null {
        for (let i = currentLine; i >= 0; i--) {
            const line = lines[i];
            const match = line.match(/@(\w+)/);
            if (match) {
                return match[1];
            }
        }
        return null;
    }

    private getCurrentProperty(lineText: string, currentChar: number): string | null {
        const beforeCursor = lineText.substring(0, currentChar);
        const match = beforeCursor.match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*$/);
        return match ? match[1] : null;
    }

    private getCurrentColumn(lines: string[], currentLine: number): string | null {
        for (let i = currentLine; i >= 0; i--) {
            const line = lines[i];
            const match = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*\{/);
            if (match) {
                return match[1];
            }
        }
        return null;
    }

    private extractDefinedColumns(text: string): string[] {
        const columns: string[] = [];
        const lines = text.split('\n');
        
        let insideColumns = false;
        let braceCount = 0;
        
        for (const line of lines) {
            if (line.includes('@columns')) {
                insideColumns = true;
                braceCount = 0;
            }
            
            if (insideColumns) {
                braceCount += (line.match(/\{/g) || []).length;
                braceCount -= (line.match(/\}/g) || []).length;
                
                const columnDefMatch = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*\{/);
                if (columnDefMatch) {
                    columns.push(columnDefMatch[1]);
                }
                
                if (braceCount === 0) {
                    insideColumns = false;
                }
            }
        }
        
        return columns;
    }

    private isAfterColon(lineText: string, currentChar: number): boolean {
        const beforeCursor = lineText.substring(0, currentChar);
        return /\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*$/.test(beforeCursor.trim());
    }

    private isAfterEquals(lineText: string, currentChar: number): boolean {
        const beforeCursor = lineText.substring(0, currentChar);
        return /\s*[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*$/.test(beforeCursor.trim());
    }

    private isInStringValue(lineText: string, currentChar: number): boolean {
        const beforeCursor = lineText.substring(0, currentChar);
        const afterCursor = lineText.substring(currentChar);
        
        const quotesBefore = (beforeCursor.match(/"/g) || []).length;
        const quotesAfter = (afterCursor.match(/"/g) || []).length;
        
        return quotesBefore % 2 === 1 && quotesAfter % 2 === 1;
    }

    private isInArrayValue(lineText: string, currentChar: number): boolean {
        const beforeCursor = lineText.substring(0, currentChar);
        const afterCursor = lineText.substring(currentChar);
        
        const openBrackets = (beforeCursor.match(/\[/g) || []).length;
        const closeBrackets = (afterCursor.match(/\]/g) || []).length;
        
        return openBrackets > closeBrackets;
    }

    private getIndentationLevel(lineText: string): number {
        const match = lineText.match(/^(\s*)/);
        return match ? match[1].length : 0;
    }

    private createSuggestion(label: string, insertText: string, detail: string, snippet?: string): vscode.CompletionItem {
        const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Field);
        item.detail = detail;
        item.documentation = new vscode.MarkdownString(`**${detail}**`);
        
        if (snippet) {
            item.insertText = new vscode.SnippetString(snippet);
        } else {
            item.insertText = insertText;
        }
        
        return item;
    }
}

interface ContextInfo {
    isAtRootLevel: boolean;
    isInsideAnnotation: boolean;
    isInsideColumnsBlock: boolean;
    isInsideColumnDefinition: boolean;
    isInsidePropertyDefinition: boolean;
    isInsideOptionsArray: boolean;
    isInsideJavaScriptBlock: boolean;
    isInsideMetaBlock: boolean;
    isInsideTriggerBlock: boolean;
    isInsideComputeBlock: boolean;
    currentAnnotation: string | null;
    currentProperty: string | null;
    currentColumn: string | null;
    definedColumns: string[];
    isAfterColon: boolean;
    isAfterEquals: boolean;
    isInStringValue: boolean;
    isInArrayValue: boolean;
    indentationLevel: number;
    previousLine: string;
    nextLine: string;
}