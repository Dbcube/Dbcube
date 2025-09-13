import * as vscode from 'vscode';

interface DbcubeMethod {
    name: string;
    description: string;
    parameters: string[];
    snippet: string;
    returnType: string;
    example: string;
    category: 'query' | 'aggregation' | 'modification' | 'condition';
}

export class DbcubeCompletionProvider implements vscode.CompletionItemProvider {
    private dbcubeMethods: DbcubeMethod[] = [
        // Query methods
        {
            name: 'select',
            description: 'Specify columns to select in a SELECT query',
            parameters: ['fields?: string[]'],
            snippet: 'select([${1:\'column1\', \'column2\'}])',
            returnType: 'Table',
            example: '.select([\'id\', \'name\', \'email\'])',
            category: 'query'
        },
        {
            name: 'where',
            description: 'Add a WHERE condition to the query',
            parameters: ['column: string', 'operator: string', 'value?: any'],
            snippet: 'where(${1:\'column\'}, ${2:\'=\'}, ${3:\'value\'})',
            returnType: 'Table',
            example: '.where(\'age\', \'>\', 25)',
            category: 'condition'
        },
        {
            name: 'orWhere',
            description: 'Add an OR WHERE condition to the query',
            parameters: ['column: string', 'operator: string', 'value?: any'],
            snippet: 'orWhere(${1:\'column\'}, ${2:\'=\'}, ${3:\'value\'})',
            returnType: 'Table',
            example: '.orWhere(\'status\', \'=\', \'active\')',
            category: 'condition'
        },
        {
            name: 'whereNull',
            description: 'Add a WHERE IS NULL condition',
            parameters: ['column: string'],
            snippet: 'whereNull(${1:\'column\'})',
            returnType: 'Table',
            example: '.whereNull(\'deleted_at\')',
            category: 'condition'
        },
        {
            name: 'whereNotNull',
            description: 'Add a WHERE IS NOT NULL condition',
            parameters: ['column: string'],
            snippet: 'whereNotNull(${1:\'column\'})',
            returnType: 'Table',
            example: '.whereNotNull(\'email\')',
            category: 'condition'
        },
        {
            name: 'whereBetween',
            description: 'Add a WHERE BETWEEN condition',
            parameters: ['column: string', 'values: [any, any]'],
            snippet: 'whereBetween(${1:\'column\'}, [${2:min}, ${3:max}])',
            returnType: 'Table',
            example: '.whereBetween(\'age\', [18, 65])',
            category: 'condition'
        },
        {
            name: 'whereIn',
            description: 'Add a WHERE IN condition',
            parameters: ['column: string', 'values: any[]'],
            snippet: 'whereIn(${1:\'column\'}, [${2:\'value1\', \'value2\'}])',
            returnType: 'Table',
            example: '.whereIn(\'status\', [\'active\', \'pending\'])',
            category: 'condition'
        },
        {
            name: 'join',
            description: 'Add an INNER JOIN clause',
            parameters: ['table: string', 'column1: string', 'operator: string', 'column2: string'],
            snippet: 'join(${1:\'table\'}, ${2:\'table1.id\'}, ${3:\'=\'}, ${4:\'table2.id\'})',
            returnType: 'Table',
            example: '.join(\'posts\', \'users.id\', \'=\', \'posts.user_id\')',
            category: 'query'
        },
        {
            name: 'leftJoin',
            description: 'Add a LEFT JOIN clause',
            parameters: ['table: string', 'column1: string', 'operator: string', 'column2: string'],
            snippet: 'leftJoin(${1:\'table\'}, ${2:\'table1.id\'}, ${3:\'=\'}, ${4:\'table2.id\'})',
            returnType: 'Table',
            example: '.leftJoin(\'profiles\', \'users.id\', \'=\', \'profiles.user_id\')',
            category: 'query'
        },
        {
            name: 'rightJoin',
            description: 'Add a RIGHT JOIN clause',
            parameters: ['table: string', 'column1: string', 'operator: string', 'column2: string'],
            snippet: 'rightJoin(${1:\'table\'}, ${2:\'table1.id\'}, ${3:\'=\'}, ${4:\'table2.id\'})',
            returnType: 'Table',
            example: '.rightJoin(\'orders\', \'users.id\', \'=\', \'orders.user_id\')',
            category: 'query'
        },
        {
            name: 'orderBy',
            description: 'Add an ORDER BY clause',
            parameters: ['column: string', 'direction?: \'ASC\' | \'DESC\''],
            snippet: 'orderBy(${1:\'column\'}, ${2:\'ASC\'})',
            returnType: 'Table',
            example: '.orderBy(\'created_at\', \'DESC\')',
            category: 'query'
        },
        {
            name: 'groupBy',
            description: 'Add a GROUP BY clause',
            parameters: ['column: string'],
            snippet: 'groupBy(${1:\'column\'})',
            returnType: 'Table',
            example: '.groupBy(\'department\')',
            category: 'query'
        },
        {
            name: 'limit',
            description: 'Add a LIMIT clause',
            parameters: ['count: number'],
            snippet: 'limit(${1:10})',
            returnType: 'Table',
            example: '.limit(50)',
            category: 'query'
        },
        {
            name: 'page',
            description: 'Add pagination using LIMIT and OFFSET',
            parameters: ['pageNumber: number'],
            snippet: 'page(${1:1})',
            returnType: 'Table',
            example: '.page(2)',
            category: 'query'
        },
        {
            name: 'distinct',
            description: 'Add DISTINCT to the query',
            parameters: [],
            snippet: 'distinct()',
            returnType: 'Table',
            example: '.distinct()',
            category: 'query'
        },
        // Aggregation methods
        {
            name: 'count',
            description: 'Add a COUNT aggregation',
            parameters: ['column?: string'],
            snippet: 'count(${1:\'*\'})',
            returnType: 'Table',
            example: '.count(\'id\')',
            category: 'aggregation'
        },
        {
            name: 'sum',
            description: 'Add a SUM aggregation',
            parameters: ['column: string'],
            snippet: 'sum(${1:\'column\'})',
            returnType: 'Table',
            example: '.sum(\'amount\')',
            category: 'aggregation'
        },
        {
            name: 'avg',
            description: 'Add an AVG aggregation',
            parameters: ['column: string'],
            snippet: 'avg(${1:\'column\'})',
            returnType: 'Table',
            example: '.avg(\'rating\')',
            category: 'aggregation'
        },
        {
            name: 'max',
            description: 'Add a MAX aggregation',
            parameters: ['column: string'],
            snippet: 'max(${1:\'column\'})',
            returnType: 'Table',
            example: '.max(\'created_at\')',
            category: 'aggregation'
        },
        {
            name: 'min',
            description: 'Add a MIN aggregation',
            parameters: ['column: string'],
            snippet: 'min(${1:\'column\'})',
            returnType: 'Table',
            example: '.min(\'price\')',
            category: 'aggregation'
        },
        // Execution methods
        {
            name: 'get',
            description: 'Execute the query and return all matching rows',
            parameters: [],
            snippet: 'get()',
            returnType: 'Promise<DatabaseRecord[]>',
            example: '.get()',
            category: 'query'
        },
        {
            name: 'first',
            description: 'Execute the query and return the first matching row',
            parameters: [],
            snippet: 'first()',
            returnType: 'Promise<DatabaseRecord | null>',
            example: '.first()',
            category: 'query'
        },
        {
            name: 'find',
            description: 'Find a row by a specific column value',
            parameters: ['value: any', 'column?: string'],
            snippet: 'find(${1:value}, ${2:\'id\'})',
            returnType: 'Promise<DatabaseRecord | null>',
            example: '.find(1, \'id\')',
            category: 'query'
        },
        // Modification methods
        {
            name: 'insert',
            description: 'Insert one or more rows into the table',
            parameters: ['data: DatabaseRecord[]'],
            snippet: 'insert([{${1:column: \'value\'}}])',
            returnType: 'Promise<DatabaseRecord[]>',
            example: '.insert([{ name: \'John\', email: \'john@example.com\' }])',
            category: 'modification'
        },
        {
            name: 'update',
            description: 'Update rows based on the defined conditions',
            parameters: ['data: DatabaseRecord'],
            snippet: 'update({${1:column: \'value\'}})',
            returnType: 'Promise<any>',
            example: '.update({ status: \'inactive\' })',
            category: 'modification'
        },
        {
            name: 'delete',
            description: 'Delete rows based on the defined conditions',
            parameters: [],
            snippet: 'delete()',
            returnType: 'Promise<any>',
            example: '.delete()',
            category: 'modification'
        }
    ];

    private operators = [
        '=', '!=', '<>', '>', '<', '>=', '<=', 
        'LIKE', 'NOT LIKE', 'IN', 'NOT IN', 
        'BETWEEN', 'NOT BETWEEN', 'IS NULL', 'IS NOT NULL'
    ];

    provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.CompletionContext
    ): vscode.CompletionItem[] | Thenable<vscode.CompletionItem[]> {
        const line = document.lineAt(position).text;
        const linePrefix = line.substring(0, position.character);

        // Check if we're in a DBCube method chain context
        const isDbcubeContext = this.isDbcubeContext(linePrefix);
        
        if (!isDbcubeContext && !linePrefix.includes('.table(')) {
            return [];
        }

        const completions: vscode.CompletionItem[] = [];

        // Add method completions
        this.dbcubeMethods.forEach(method => {
            const completion = new vscode.CompletionItem(method.name, vscode.CompletionItemKind.Method);
            completion.insertText = new vscode.SnippetString(method.snippet);
            completion.documentation = new vscode.MarkdownString(this.createMethodDocumentation(method));
            completion.detail = `${method.returnType} - ${method.description}`;
            completion.sortText = this.getSortText(method.category);
            
            // Add different icons based on category
            switch (method.category) {
                case 'condition':
                    completion.kind = vscode.CompletionItemKind.Operator;
                    break;
                case 'aggregation':
                    completion.kind = vscode.CompletionItemKind.Function;
                    break;
                case 'modification':
                    completion.kind = vscode.CompletionItemKind.Event;
                    break;
                default:
                    completion.kind = vscode.CompletionItemKind.Method;
            }

            completions.push(completion);
        });

        // Add operator completions if we're in a where context
        if (linePrefix.includes('where(') && context.triggerCharacter === '"' || context.triggerCharacter === "'") {
            this.operators.forEach(operator => {
                const completion = new vscode.CompletionItem(operator, vscode.CompletionItemKind.Operator);
                completion.insertText = operator;
                completion.documentation = `SQL operator: ${operator}`;
                completions.push(completion);
            });
        }

        return completions;
    }

    private isDbcubeContext(linePrefix: string): boolean {
        return linePrefix.includes('db.table(') || 
               linePrefix.includes('.table(') ||
               !!linePrefix.match(/\.(select|where|orderBy|limit|join|get|first|insert|update|delete)/);
    }

    private getSortText(category: string): string {
        // Sort order: conditions first, then query, aggregation, modification
        const order = {
            'condition': '1',
            'query': '2', 
            'aggregation': '3',
            'modification': '4'
        };
        return order[category as keyof typeof order] || '5';
    }

    private createMethodDocumentation(method: DbcubeMethod): string {
        return `
**${method.name}** - ${method.description}

**Parameters:**
${method.parameters.map(param => `- \`${param}\``).join('\\n')}

**Returns:** \`${method.returnType}\`

**Example:**
\`\`\`typescript
db.table('users')${method.example}
\`\`\`
        `.trim();
    }
}