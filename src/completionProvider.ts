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
        
        // Annotation completions
        if (linePrefix.endsWith('@') || /^@\w*$/.test(linePrefix.trim())) {
            return this.getAnnotationCompletions();
        }

        // Property completions inside annotations
        if (this.isInsideAnnotation(document, position)) {
            const annotationType = this.getAnnotationType(document, position);
            
            switch (annotationType) {
                case 'columns':
                    return this.getColumnPropertyCompletions(document, position);
                case 'meta':
                    return this.getMetaPropertyCompletions();
                case 'dataset':
                    return this.getDatasetCompletions();
                case 'fields':
                    return this.getFieldsCompletions();
                default:
                    if (annotationType?.includes('Add') || annotationType?.includes('Update') || annotationType?.includes('Delete')) {
                        return this.getTriggerPropertyCompletions();
                    }
                    return [];
            }
        }

        // Type completions
        if (linePrefix.includes('type:')) {
            return this.getDataTypeCompletions();
        }

        // Options completions
        if (linePrefix.includes('options:')) {
            return this.getOptionsCompletions();
        }

        return [];
    }

    private getAnnotationCompletions(): vscode.CompletionItem[] {
        return [
            this.createAnnotationCompletion('database', 'Define database connection'),
            this.createAnnotationCompletion('table', 'Define target table'),
            this.createAnnotationCompletion('meta', 'Define table metadata'),
            this.createAnnotationCompletion('columns', 'Define table columns'),
            this.createAnnotationCompletion('fields', 'Define seeder fields'),
            this.createAnnotationCompletion('dataset', 'Define seeder data'),
            this.createAnnotationCompletion('beforeAdd', 'Trigger before insert'),
            this.createAnnotationCompletion('afterAdd', 'Trigger after insert'),
            this.createAnnotationCompletion('beforeUpdate', 'Trigger before update'),
            this.createAnnotationCompletion('afterUpdate', 'Trigger after update'),
            this.createAnnotationCompletion('beforeDelete', 'Trigger before delete'),
            this.createAnnotationCompletion('afterDelete', 'Trigger after delete'),
            this.createAnnotationCompletion('compute', 'Computed field'),
            this.createAnnotationCompletion('column', 'Reference column')
        ];
    }

    private createAnnotationCompletion(name: string, description: string): vscode.CompletionItem {
        const item = new vscode.CompletionItem(`@${name}`, vscode.CompletionItemKind.Keyword);
        item.detail = 'Cube annotation';
        item.documentation = new vscode.MarkdownString(description);
        item.insertText = new vscode.SnippetString(`@${name}($1)`);
        return item;
    }

    private getColumnPropertyCompletions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
        const completions: vscode.CompletionItem[] = [];
        
        // Column name completion
        if (this.isColumnNamePosition(document, position)) {
            return [
                this.createPropertyCompletion('id', 'Primary key column', 'id: {\n\ttype: "int";\n\toptions: ["primary", "autoincrement"];\n};'),
                this.createPropertyCompletion('name', 'Name field', 'name: {\n\ttype: "varchar";\n\tlength: "255";\n\toptions: ["not null"];\n};'),
                this.createPropertyCompletion('email', 'Email field', 'email: {\n\ttype: "varchar";\n\tlength: "255";\n\toptions: ["not null", "unique"];\n};'),
                this.createPropertyCompletion('created_at', 'Created timestamp', 'created_at: {\n\ttype: "timestamp";\n\toptions: ["not null"];\n};'),
                this.createPropertyCompletion('updated_at', 'Updated timestamp', 'updated_at: {\n\ttype: "timestamp";\n\toptions: ["not null"];\n};')
            ];
        }

        // Property completions inside column definition
        completions.push(
            this.createPropertyCompletion('type', 'Column data type', 'type: "${1:varchar}";'),
            this.createPropertyCompletion('length', 'Column length', 'length: "${1:255}";'),
            this.createPropertyCompletion('options', 'Column constraints', 'options: ["${1:not null}"];'),
            this.createPropertyCompletion('default', 'Default value', 'default: "${1:value}";'),
            this.createPropertyCompletion('value', 'Computed value', 'value: @compute(() => {\n\t${1:return value;}\n});')
        );

        return completions;
    }

    private getMetaPropertyCompletions(): vscode.CompletionItem[] {
        return [
            this.createPropertyCompletion('name', 'Table name', 'name: "${1:table_name}";'),
            this.createPropertyCompletion('description', 'Table description', 'description: "${1:Table description}";')
        ];
    }

    private getTriggerPropertyCompletions(): vscode.CompletionItem[] {
        return [
            this.createPropertyCompletion('name', 'Trigger name', 'name: "${1:trigger_name}";'),
            this.createPropertyCompletion('description', 'Trigger description', 'description: "${1:Trigger description}";'),
            this.createPropertyCompletion('function', 'Trigger function', 'function: ({db, oldData, newData, gdb}) => {\n\t${1:// Trigger logic}\n\tconsole.log(newData);\n};')
        ];
    }

    private getDatasetCompletions(): vscode.CompletionItem[] {
        return [
            this.createPropertyCompletion('data-row', 'Data row', '("${1:value1}", "${2:value2}"),')
        ];
    }

    private getFieldsCompletions(): vscode.CompletionItem[] {
        return [
            this.createPropertyCompletion('field', 'Field name', '"${1:field_name}"')
        ];
    }

    private getDataTypeCompletions(): vscode.CompletionItem[] {
        return [
            this.createTypeCompletion('varchar', 'Variable character'),
            this.createTypeCompletion('int', 'Integer'),
            this.createTypeCompletion('string', 'String'),
            this.createTypeCompletion('text', 'Text'),
            this.createTypeCompletion('boolean', 'Boolean'),
            this.createTypeCompletion('date', 'Date'),
            this.createTypeCompletion('datetime', 'DateTime'),
            this.createTypeCompletion('timestamp', 'Timestamp'),
            this.createTypeCompletion('decimal', 'Decimal'),
            this.createTypeCompletion('float', 'Float'),
            this.createTypeCompletion('double', 'Double')
        ];
    }

    private getOptionsCompletions(): vscode.CompletionItem[] {
        return [
            this.createOptionCompletion('primary', 'Primary key'),
            this.createOptionCompletion('autoincrement', 'Auto increment'),
            this.createOptionCompletion('not null', 'Not null constraint'),
            this.createOptionCompletion('null', 'Nullable'),
            this.createOptionCompletion('unique', 'Unique constraint'),
            this.createOptionCompletion('index', 'Create index')
        ];
    }

    private createPropertyCompletion(name: string, description: string, insertText?: string): vscode.CompletionItem {
        const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Property);
        item.detail = 'Cube property';
        item.documentation = new vscode.MarkdownString(description);
        item.insertText = new vscode.SnippetString(insertText || `${name}: "$1";`);
        return item;
    }

    private createTypeCompletion(type: string, description: string): vscode.CompletionItem {
        const item = new vscode.CompletionItem(type, vscode.CompletionItemKind.TypeParameter);
        item.detail = 'Data type';
        item.documentation = new vscode.MarkdownString(description);
        item.insertText = `"${type}"`;
        return item;
    }

    private createOptionCompletion(option: string, description: string): vscode.CompletionItem {
        const item = new vscode.CompletionItem(option, vscode.CompletionItemKind.Value);
        item.detail = 'Column option';
        item.documentation = new vscode.MarkdownString(description);
        item.insertText = `"${option}"`;
        return item;
    }

    private isInsideAnnotation(document: vscode.TextDocument, position: vscode.Position): boolean {
        // Look backwards for the nearest annotation opening
        for (let i = position.line; i >= 0; i--) {
            const line = document.lineAt(i).text;
            
            if (line.includes('});') && i < position.line) {
                return false; // Found closing before opening
            }
            
            if (line.includes('@') && line.includes('({')) {
                return true; // Found opening annotation
            }
        }
        return false;
    }

    private getAnnotationType(document: vscode.TextDocument, position: vscode.Position): string | null {
        // Look backwards for the nearest annotation
        for (let i = position.line; i >= 0; i--) {
            const line = document.lineAt(i).text;
            const match = line.match(/@(\w+)\s*\(/);
            if (match) {
                return match[1];
            }
        }
        return null;
    }

    private isColumnNamePosition(document: vscode.TextDocument, position: vscode.Position): boolean {
        const lineText = document.lineAt(position).text;
        const beforeCursor = lineText.substring(0, position.character).trim();
        
        // Check if we're at the start of a column definition
        return beforeCursor.endsWith('{') || 
               (beforeCursor === '' && this.isInsideColumnsAnnotation(document, position));
    }

    private isInsideColumnsAnnotation(document: vscode.TextDocument, position: vscode.Position): boolean {
        return this.getAnnotationType(document, position) === 'columns';
    }
}