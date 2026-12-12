import * as vscode from 'vscode';

interface MethodSignature {
    label: string;
    documentation: string;
    parameters: Array<{
        label: string;
        documentation: string;
    }>;
}

export class DbcubeSignatureProvider implements vscode.SignatureHelpProvider {
    private signatures: { [key: string]: MethodSignature[] } = {
        'where': [
            {
                label: 'where(column: string, operator: "IS NULL" | "IS NOT NULL"): Table',
                documentation: 'Add a WHERE IS NULL or IS NOT NULL condition',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to check for NULL values'
                    },
                    {
                        label: 'operator: "IS NULL" | "IS NOT NULL"',
                        documentation: 'NULL check operator'
                    }
                ]
            },
            {
                label: 'where(column: string, operator: string, value: any): Table',
                documentation: 'Add a WHERE condition with a comparison operator',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to filter by'
                    },
                    {
                        label: 'operator: string',
                        documentation: 'Comparison operator: =, !=, <>, >, <, >=, <=, LIKE, NOT LIKE, IN, NOT IN, BETWEEN, NOT BETWEEN'
                    },
                    {
                        label: 'value: any',
                        documentation: 'The value to compare against'
                    }
                ]
            }
        ],
        'orWhere': [
            {
                label: 'orWhere(column: string, operator: "IS NULL" | "IS NOT NULL"): Table',
                documentation: 'Add an OR WHERE IS NULL or IS NOT NULL condition',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to check for NULL values'
                    },
                    {
                        label: 'operator: "IS NULL" | "IS NOT NULL"',
                        documentation: 'NULL check operator'
                    }
                ]
            },
            {
                label: 'orWhere(column: string, operator: string, value: any): Table',
                documentation: 'Add an OR WHERE condition with a comparison operator',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to filter by'
                    },
                    {
                        label: 'operator: string',
                        documentation: 'Comparison operator: =, !=, <>, >, <, >=, <=, LIKE, NOT LIKE, IN, NOT IN, BETWEEN, NOT BETWEEN'
                    },
                    {
                        label: 'value: any',
                        documentation: 'The value to compare against'
                    }
                ]
            }
        ],
        'select': [
            {
                label: 'select(fields?: string[]): Table',
                documentation: 'Specify columns to select. If no fields provided, selects all columns.',
                parameters: [
                    {
                        label: 'fields?: string[]',
                        documentation: 'Optional array of column names to select. Example: [\'id\', \'name\', \'email\']'
                    }
                ]
            }
        ],
        'orderBy': [
            {
                label: 'orderBy(column: string, direction?: "ASC" | "DESC"): Table',
                documentation: 'Add an ORDER BY clause to sort results',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to sort by'
                    },
                    {
                        label: 'direction?: "ASC" | "DESC"',
                        documentation: 'Sort direction: ASC (ascending, default) or DESC (descending)'
                    }
                ]
            }
        ],
        'limit': [
            {
                label: 'limit(count: number): Table',
                documentation: 'Limit the number of rows returned',
                parameters: [
                    {
                        label: 'count: number',
                        documentation: 'Maximum number of rows to return'
                    }
                ]
            }
        ],
        'join': [
            {
                label: 'join(table: string, column1: string, operator: string, column2: string): Table',
                documentation: 'Add an INNER JOIN clause',
                parameters: [
                    {
                        label: 'table: string',
                        documentation: 'The table to join'
                    },
                    {
                        label: 'column1: string',
                        documentation: 'Column from the current table (e.g., "users.id")'
                    },
                    {
                        label: 'operator: string',
                        documentation: 'Join operator, typically "="'
                    },
                    {
                        label: 'column2: string',
                        documentation: 'Column from the joined table (e.g., "posts.user_id")'
                    }
                ]
            }
        ],
        'leftJoin': [
            {
                label: 'leftJoin(table: string, column1: string, operator: string, column2: string): Table',
                documentation: 'Add a LEFT JOIN clause',
                parameters: [
                    {
                        label: 'table: string',
                        documentation: 'The table to join'
                    },
                    {
                        label: 'column1: string',
                        documentation: 'Column from the current table'
                    },
                    {
                        label: 'operator: string',
                        documentation: 'Join operator, typically "="'
                    },
                    {
                        label: 'column2: string',
                        documentation: 'Column from the joined table'
                    }
                ]
            }
        ],
        'rightJoin': [
            {
                label: 'rightJoin(table: string, column1: string, operator: string, column2: string): Table',
                documentation: 'Add a RIGHT JOIN clause',
                parameters: [
                    {
                        label: 'table: string',
                        documentation: 'The table to join'
                    },
                    {
                        label: 'column1: string',
                        documentation: 'Column from the current table'
                    },
                    {
                        label: 'operator: string',
                        documentation: 'Join operator, typically "="'
                    },
                    {
                        label: 'column2: string',
                        documentation: 'Column from the joined table'
                    }
                ]
            }
        ],
        'insert': [
            {
                label: 'insert(data: DatabaseRecord[]): Promise<DatabaseRecord[]>',
                documentation: 'Insert one or more rows into the table',
                parameters: [
                    {
                        label: 'data: DatabaseRecord[]',
                        documentation: 'Array of objects representing the rows to insert. Example: [{ name: "John", email: "john@example.com" }]'
                    }
                ]
            }
        ],
        'update': [
            {
                label: 'update(data: DatabaseRecord): Promise<any>',
                documentation: 'Update rows based on WHERE conditions',
                parameters: [
                    {
                        label: 'data: DatabaseRecord',
                        documentation: 'Object with key-value pairs of fields to update. Example: { name: "John Updated", status: "active" }'
                    }
                ]
            }
        ],
        'find': [
            {
                label: 'find(value: any, column?: string): Promise<DatabaseRecord | null>',
                documentation: 'Find a row by a specific column value',
                parameters: [
                    {
                        label: 'value: any',
                        documentation: 'The value to search for'
                    },
                    {
                        label: 'column?: string',
                        documentation: 'The column to search in (defaults to "id")'
                    }
                ]
            }
        ],
        'whereBetween': [
            {
                label: 'whereBetween(column: string, values: [any, any]): Table',
                documentation: 'Add a WHERE BETWEEN condition',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to filter'
                    },
                    {
                        label: 'values: [any, any]',
                        documentation: 'Array with two values [min, max]. Example: [18, 65]'
                    }
                ]
            }
        ],
        'whereIn': [
            {
                label: 'whereIn(column: string, values: any[]): Table',
                documentation: 'Add a WHERE IN condition',
                parameters: [
                    {
                        label: 'column: string',
                        documentation: 'The column name to filter'
                    },
                    {
                        label: 'values: any[]',
                        documentation: 'Array of values to match. Example: [\'active\', \'pending\', \'verified\']'
                    }
                ]
            }
        ],
        'whereGroup': [
            {
                label: 'whereGroup(callback: (query: Table) => void): Table',
                documentation: 'Group conditions inside parentheses: ( ... OR ... )',
                parameters: [
                    {
                        label: 'callback: (query: Table) => void',
                        documentation: 'Chain where/orWhere on the provided query builder'
                    }
                ]
            }
        ],
        'batch': [
            {
                label: 'batch(builder: (b: Database) => void): Promise<MutationInfo[][]>',
                documentation: 'Run queued writes atomically in one round-trip (no reads inside)',
                parameters: [
                    {
                        label: 'builder: (b: Database) => void',
                        documentation: 'Queue writes on b.table(...); they commit atomically'
                    }
                ]
            }
        ],
        'useComputes': [
            {
                label: 'useComputes(): Promise<Database>',
                documentation: 'Enable computed columns for subsequent queries (await the result)',
                parameters: []
            }
        ],
        'useTriggers': [
            {
                label: 'useTriggers(): Promise<Database>',
                documentation: 'Enable triggers for subsequent queries (await the result)',
                parameters: []
            }
        ]
    };

    provideSignatureHelp(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.SignatureHelpContext
    ): vscode.ProviderResult<vscode.SignatureHelp> {
        const line = document.lineAt(position).text;
        const textBeforePosition = line.substring(0, position.character);
        
        // Find the method being called
        const methodMatch = textBeforePosition.match(/\.(\w+)\s*\(/g);
        if (!methodMatch) {
            return null;
        }

        // Get the last method call
        const lastMethodCall = methodMatch[methodMatch.length - 1];
        const methodName = lastMethodCall.replace(/[.\s\(]/g, '');
        
        const signatures = this.signatures[methodName];
        if (!signatures) {
            return null;
        }

        // Count parameters to determine active parameter
        const methodStart = textBeforePosition.lastIndexOf(lastMethodCall);
        const afterMethodStart = textBeforePosition.substring(methodStart + lastMethodCall.length);
        const parameterCount = afterMethodStart.split(',').length - 1;

        const signatureHelp = new vscode.SignatureHelp();
        signatureHelp.signatures = signatures.map(sig => {
            const vscodeSignature = new vscode.SignatureInformation(sig.label, sig.documentation);
            vscodeSignature.parameters = sig.parameters.map(param => 
                new vscode.ParameterInformation(param.label, param.documentation)
            );
            return vscodeSignature;
        });

        // Set active signature based on parameter count
        signatureHelp.activeSignature = this.getActiveSignature(methodName, parameterCount);
        signatureHelp.activeParameter = Math.min(parameterCount, signatures[signatureHelp.activeSignature]?.parameters.length - 1 || 0);

        return signatureHelp;
    }

    private getActiveSignature(methodName: string, parameterCount: number): number {
        const signatures = this.signatures[methodName];
        if (!signatures) {
            return 0;
        }

        // For where and orWhere, choose signature based on parameter count
        if ((methodName === 'where' || methodName === 'orWhere')) {
            // If we have 2 parameters, it might be the IS NULL/IS NOT NULL version
            // If we have 3+ parameters, it's definitely the comparison version
            if (parameterCount >= 2) {
                return 1; // The version with value parameter
            }
            return 0; // The IS NULL version
        }

        // For other methods, just return the first (and usually only) signature
        return 0;
    }
}