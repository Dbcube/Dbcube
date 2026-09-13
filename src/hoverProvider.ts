import * as vscode from 'vscode';

interface MethodDocumentation {
    name: string;
    description: string;
    parameters: Array<{
        name: string;
        type: string;
        description: string;
        optional?: boolean;
    }>;
    returns: {
        type: string;
        description: string;
    };
    examples: Array<{
        title: string;
        code: string;
        description?: string;
    }>;
    notes?: string[];
}

export class DbcubeHoverProvider implements vscode.HoverProvider {
    private methodDocs: { [key: string]: MethodDocumentation } = {
        'search': {
            name: 'search',
            description: 'Data + AI: semantic search. Embeds the text and ranks rows by similarity on the table\'s vector column. Returns your full rows. Combine with .where() for hybrid search.',
            parameters: [
                { name: 'text', type: 'string', description: 'The query text to embed and search for' }
            ],
            returns: { type: 'Table', description: 'Chainable — call .topK()/.minScore()/.withScore() then .get()' },
            examples: [
                { title: 'Hybrid semantic search', code: `const results = await db.table('products')\n  .where('price', '<', 100)\n  .search('silent gaming mouse')\n  .topK(10).withScore()\n  .get();` }
            ]
        },
        'answer': {
            name: 'answer',
            description: 'Data + AI (RAG): retrieves the most relevant document chunks, grounds the model on them, and returns the answer with cited sources.',
            parameters: [
                { name: 'question', type: 'string', description: 'The question to answer from the collection' }
            ],
            returns: { type: 'Promise<{ answer: string; sources: Source[] }>', description: 'The grounded answer and the sources used' },
            examples: [
                { title: 'Answer with sources', code: `const { answer, sources } = await db.table('docs')\n  .answer('How do migrations work?');` }
            ]
        },
        'chat': {
            name: 'chat',
            description: 'Data + AI (RAG): starts a stateful conversation over the collection. Each ask() retrieves fresh context and keeps history.',
            parameters: [],
            returns: { type: 'ChatSession', description: 'Session with .ask(question), .messages and .reset()' },
            examples: [
                { title: 'Conversation with memory', code: `const chat = db.table('docs').chat();\nawait chat.ask('How do I create a relation?');\nawait chat.ask('And the pivot table?');` }
            ]
        },
        'import': {
            name: 'import',
            description: 'Data + AI (RAG): imports a file (txt/md/html/csv/pdf/docx), extracts its text, chunks, embeds and stores it. PDF/DOCX need pdf-parse/mammoth.',
            parameters: [
                { name: 'filePath', type: 'string', description: 'Path to the file to import' },
                { name: 'options', type: '{ metadata? }', description: 'Optional metadata attached to every chunk', optional: true }
            ],
            returns: { type: 'Promise<{ source: string; chunks: number }>', description: 'The source name and number of chunks stored' },
            examples: [
                { title: 'Import a PDF', code: `await db.table('docs').import('./manual.pdf');` }
            ]
        },
        'importDirectory': {
            name: 'importDirectory',
            description: 'Data + AI (RAG): imports every supported file in a folder (recursive). Unsupported files are listed in `skipped`, not thrown.',
            parameters: [
                { name: 'dirPath', type: 'string', description: 'Folder to import' },
                { name: 'options', type: '{ recursive?, metadata? }', description: 'Recurse (default true) and per-chunk metadata', optional: true }
            ],
            returns: { type: 'Promise<{ files, chunks, skipped, imported }>', description: 'Summary of the import' },
            examples: [
                { title: 'Import a whole folder', code: `const res = await db.table('docs').importDirectory('./docs');` }
            ]
        },
        'add': {
            name: 'add',
            description: 'Data + AI (RAG): chunks, embeds and stores raw text in the collection.',
            parameters: [
                { name: 'text', type: 'string', description: 'The text to ingest' },
                { name: 'options', type: '{ source?, metadata? }', description: 'Stable source id and filterable metadata', optional: true }
            ],
            returns: { type: 'Promise<number>', description: 'Number of chunks stored' },
            examples: [
                { title: 'Add text', code: `await db.table('docs').add(text, { source: 'manual.md' });` }
            ]
        },
        'similarTo': {
            name: 'similarTo',
            description: 'Data + AI: finds rows similar to an existing one (excludes itself), using its vector.',
            parameters: [
                { name: 'id', type: 'string | number', description: 'The id of the reference row' }
            ],
            returns: { type: 'Table', description: 'Chainable — call .topK() then .get()' },
            examples: [
                { title: 'Related rows', code: `const related = await db.table('products').similarTo(id).topK(5).get();` }
            ]
        },
        'reEmbed': {
            name: 'reEmbed',
            description: 'Data + AI: rebuilds the vector column\'s embeddings (backfill). Scope with .where().',
            parameters: [],
            returns: { type: 'Promise<number>', description: 'Number of rows re-embedded' },
            examples: [
                { title: 'Backfill after adding a column', code: `await db.table('products').reEmbed();` }
            ]
        },
        'select': {
            name: 'select',
            description: 'Specifies the columns to select in a SELECT query. If no columns are provided, selects all columns (*).',
            parameters: [
                {
                    name: 'fields',
                    type: 'string[]',
                    description: 'Array of column names to select',
                    optional: true
                }
            ],
            returns: {
                type: 'Table',
                description: 'Returns the current Table instance for method chaining'
            },
            examples: [
                {
                    title: 'Select specific columns',
                    code: `const users = await db.table('users')
  .select(['id', 'name', 'email'])
  .get();`
                },
                {
                    title: 'Select all columns',
                    code: `const users = await db.table('users')
  .select()
  .get();`
                }
            ]
        },
        'where': {
            name: 'where',
            description: 'Adds a WHERE condition to the query. Supports various operators including IS NULL and IS NOT NULL.',
            parameters: [
                {
                    name: 'column',
                    type: 'string',
                    description: 'The column name to filter by'
                },
                {
                    name: 'operator',
                    type: 'string',
                    description: 'Comparison operator (=, !=, <>, >, <, >=, <=, LIKE, NOT LIKE, IN, NOT IN, BETWEEN, NOT BETWEEN, IS NULL, IS NOT NULL)'
                },
                {
                    name: 'value',
                    type: 'any',
                    description: 'The value to compare against (optional for IS NULL/IS NOT NULL)',
                    optional: true
                }
            ],
            returns: {
                type: 'Table',
                description: 'Returns the current Table instance for method chaining'
            },
            examples: [
                {
                    title: 'Basic equality condition',
                    code: `const users = await db.table('users')
  .where('status', '=', 'active')
  .get();`
                },
                {
                    title: 'Numeric comparison',
                    code: `const users = await db.table('users')
  .where('age', '>', 18)
  .get();`
                },
                {
                    title: 'NULL check (no third parameter)',
                    code: `const users = await db.table('users')
  .where('deleted_at', 'IS NULL')
  .get();`
                },
                {
                    title: 'Multiple conditions',
                    code: `const users = await db.table('users')
  .where('age', '>=', 18)
  .where('status', '=', 'active')
  .get();`
                }
            ],
            notes: [
                'When using IS NULL or IS NOT NULL operators, the third parameter (value) is optional',
                'Multiple where() calls are combined with AND logic'
            ]
        },
        'orWhere': {
            name: 'orWhere',
            description: 'Adds an OR WHERE condition to the query. Must be used after an initial where() call.',
            parameters: [
                {
                    name: 'column',
                    type: 'string',
                    description: 'The column name to filter by'
                },
                {
                    name: 'operator',
                    type: 'string',
                    description: 'Comparison operator (=, !=, <>, >, <, >=, <=, LIKE, NOT LIKE, IN, NOT IN, BETWEEN, NOT BETWEEN, IS NULL, IS NOT NULL)'
                },
                {
                    name: 'value',
                    type: 'any',
                    description: 'The value to compare against (optional for IS NULL/IS NOT NULL)',
                    optional: true
                }
            ],
            returns: {
                type: 'Table',
                description: 'Returns the current Table instance for method chaining'
            },
            examples: [
                {
                    title: 'OR condition',
                    code: `const users = await db.table('users')
  .where('role', '=', 'admin')
  .orWhere('role', '=', 'moderator')
  .get();`
                },
                {
                    title: 'OR with NULL check',
                    code: `const users = await db.table('users')
  .where('email', '=', 'john@example.com')
  .orWhere('phone', 'IS NOT NULL')
  .get();`
                }
            ],
            notes: [
                'Must be used after an initial where() condition',
                'Creates OR logic between conditions'
            ]
        },
        'orderBy': {
            name: 'orderBy',
            description: 'Adds an ORDER BY clause to sort the query results.',
            parameters: [
                {
                    name: 'column',
                    type: 'string',
                    description: 'The column name to sort by'
                },
                {
                    name: 'direction',
                    type: "'ASC' | 'DESC'",
                    description: 'Sort direction: ASC (ascending) or DESC (descending)',
                    optional: true
                }
            ],
            returns: {
                type: 'Table',
                description: 'Returns the current Table instance for method chaining'
            },
            examples: [
                {
                    title: 'Sort ascending (default)',
                    code: `const users = await db.table('users')
  .orderBy('name')
  .get();`
                },
                {
                    title: 'Sort descending',
                    code: `const users = await db.table('users')
  .orderBy('created_at', 'DESC')
  .get();`
                },
                {
                    title: 'Multiple sort columns',
                    code: `const users = await db.table('users')
  .orderBy('department')
  .orderBy('name', 'ASC')
  .get();`
                }
            ]
        },
        'limit': {
            name: 'limit',
            description: 'Adds a LIMIT clause to restrict the number of rows returned.',
            parameters: [
                {
                    name: 'count',
                    type: 'number',
                    description: 'Maximum number of rows to return'
                }
            ],
            returns: {
                type: 'Table',
                description: 'Returns the current Table instance for method chaining'
            },
            examples: [
                {
                    title: 'Limit results',
                    code: `const users = await db.table('users')
  .limit(10)
  .get();`
                },
                {
                    title: 'Top 5 users by creation date',
                    code: `const recentUsers = await db.table('users')
  .orderBy('created_at', 'DESC')
  .limit(5)
  .get();`
                }
            ]
        },
        'get': {
            name: 'get',
            description: 'Executes the query and returns all matching rows as an array.',
            parameters: [],
            returns: {
                type: 'Promise<DatabaseRecord[]>',
                description: 'Promise that resolves to an array of database records'
            },
            examples: [
                {
                    title: 'Get all users',
                    code: `const users = await db.table('users').get();
console.log(users); // Array of user objects`
                },
                {
                    title: 'Get with conditions',
                    code: `const activeUsers = await db.table('users')
  .where('status', '=', 'active')
  .orderBy('name')
  .get();`
                }
            ]
        },
        'first': {
            name: 'first',
            description: 'Executes the query and returns only the first matching row, or null if no rows match.',
            parameters: [],
            returns: {
                type: 'Promise<DatabaseRecord | null>',
                description: 'Promise that resolves to a single database record or null'
            },
            examples: [
                {
                    title: 'Get first user',
                    code: `const user = await db.table('users').first();
if (user) {
  console.log(user.name);
}`
                },
                {
                    title: 'Get user by email',
                    code: `const user = await db.table('users')
  .where('email', '=', 'john@example.com')
  .first();`
                }
            ]
        },
        'insert': {
            name: 'insert',
            description: 'Inserts one or more rows into the table.',
            parameters: [
                {
                    name: 'data',
                    type: 'DatabaseRecord[]',
                    description: 'Array of objects representing the rows to insert'
                }
            ],
            returns: {
                type: 'Promise<DatabaseRecord[]>',
                description: 'Promise that resolves to the inserted records with generated IDs'
            },
            examples: [
                {
                    title: 'Insert single user',
                    code: `const newUser = await db.table('users')
  .insert([{
    name: 'John Doe',
    email: 'john@example.com',
    age: 30
  }]);`
                },
                {
                    title: 'Insert multiple users',
                    code: `const newUsers = await db.table('users')
  .insert([
    { name: 'Alice', email: 'alice@example.com' },
    { name: 'Bob', email: 'bob@example.com' }
  ]);`
                }
            ]
        },
        'update': {
            name: 'update',
            description: 'Updates rows in the table based on the previously defined WHERE conditions.',
            parameters: [
                {
                    name: 'data',
                    type: 'DatabaseRecord',
                    description: 'Object with key-value pairs representing the fields to update'
                }
            ],
            returns: {
                type: 'Promise<any>',
                description: 'Promise that resolves to the update operation result'
            },
            examples: [
                {
                    title: 'Update user by ID',
                    code: `const result = await db.table('users')
  .where('id', '=', 1)
  .update({
    name: 'John Updated',
    email: 'john.updated@example.com'
  });`
                },
                {
                    title: 'Bulk update by condition',
                    code: `const result = await db.table('users')
  .where('status', '=', 'pending')
  .update({ status: 'active' });`
                }
            ],
            notes: [
                'Always use WHERE conditions to avoid updating all rows',
                'Returns information about affected rows'
            ]
        },
        'delete': {
            name: 'delete',
            description: 'Deletes rows from the table based on the previously defined WHERE conditions.',
            parameters: [],
            returns: {
                type: 'Promise<any>',
                description: 'Promise that resolves to the delete operation result'
            },
            examples: [
                {
                    title: 'Delete user by ID',
                    code: `const result = await db.table('users')
  .where('id', '=', 1)
  .delete();`
                },
                {
                    title: 'Delete inactive users',
                    code: `const result = await db.table('users')
  .where('status', '=', 'inactive')
  .where('last_login', '<', '2023-01-01')
  .delete();`
                }
            ],
            notes: [
                '⚠️ Always use WHERE conditions to avoid deleting all rows',
                'Returns information about affected rows'
            ]
        },
        'whereGroup': {
            name: 'whereGroup',
            description: 'Groups conditions inside parentheses, e.g. ( age < 40 OR age > 80 ). The callback receives a query builder on which you chain where/orWhere.',
            parameters: [
                {
                    name: 'callback',
                    type: '(query: Table) => void',
                    description: 'Builds the grouped conditions'
                }
            ],
            returns: {
                type: 'Table',
                description: 'Returns the current Table instance for method chaining'
            },
            examples: [
                {
                    title: 'Parenthesized OR group',
                    code: `const users = await db.table('users')
  .whereGroup(query => {
    query.where('age', '<', 40).orWhere('age', '>', 80);
  })
  .get();`
                }
            ]
        },
        'batch': {
            name: 'batch',
            description: 'Runs queued writes as a single atomic batch: begin + all writes + commit in ONE round-trip. Fastest transaction path; no reads inside. Called on the Database, not a Table.',
            parameters: [
                {
                    name: 'builder',
                    type: '(b: Database) => void',
                    description: 'Queue writes on b.table(...); they run atomically'
                }
            ],
            returns: {
                type: 'Promise<MutationInfo[][]>',
                description: 'Resolves with per-statement mutation info once committed'
            },
            examples: [
                {
                    title: 'Atomic transfer',
                    code: `await db.batch((b) => {
  b.table('users').where('id', '=', 1).decrement('balance', 200);
  b.table('users').where('id', '=', 2).increment('balance', 200);
});`
                }
            ],
            notes: [
                'Use batch for pure writes (no reads). Use transaction() when you must read intermediate results and branch.',
                'Works on MySQL, PostgreSQL, SQLite and MongoDB (Mongo needs a replica set).'
            ]
        },
        'useComputes': {
            name: 'useComputes',
            description: 'Enables computed columns for subsequent queries on the returned Database.',
            parameters: [],
            returns: {
                type: 'Promise<Database>',
                description: 'A Database with computed columns enabled (await it)'
            },
            examples: [
                {
                    title: 'Enable computed columns',
                    code: `const db2 = await db.useComputes();
const rows = await db2.table('users').get();`
                }
            ]
        },
        'useTriggers': {
            name: 'useTriggers',
            description: 'Enables triggers for subsequent queries on the returned Database.',
            parameters: [],
            returns: {
                type: 'Promise<Database>',
                description: 'A Database with triggers enabled (await it)'
            },
            examples: [
                {
                    title: 'Enable triggers',
                    code: `const db2 = await db.useTriggers();
await db2.table('users').insert([{ name: 'Ada' }]);`
                }
            ]
        }
    };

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
        
        // Check if we're in a Dbcube context
        if (!this.isDbcubeContext(line)) {
            return null;
        }

        const methodDoc = this.methodDocs[word];
        if (!methodDoc) {
            return null;
        }

        const markdown = new vscode.MarkdownString();
        markdown.isTrusted = true;

        // Method signature
        const params = methodDoc.parameters
            .map(p => `${p.name}${p.optional ? '?' : ''}: ${p.type}`)
            .join(', ');
        
        markdown.appendCodeblock(`${methodDoc.name}(${params}): ${methodDoc.returns.type}`, 'typescript');
        
        // Description
        markdown.appendMarkdown(`\\n**${methodDoc.description}**\\n\\n`);
        
        // Parameters
        if (methodDoc.parameters.length > 0) {
            markdown.appendMarkdown('**Parameters:**\\n');
            methodDoc.parameters.forEach(param => {
                const optional = param.optional ? ' *(optional)*' : '';
                markdown.appendMarkdown(`- \`${param.name}\`: \`${param.type}\`${optional} - ${param.description}\\n`);
            });
            markdown.appendMarkdown('\\n');
        }
        
        // Returns
        markdown.appendMarkdown(`**Returns:** \`${methodDoc.returns.type}\` - ${methodDoc.returns.description}\\n\\n`);
        
        // Examples
        if (methodDoc.examples.length > 0) {
            markdown.appendMarkdown('**Examples:**\\n');
            methodDoc.examples.forEach((example, index) => {
                if (methodDoc.examples.length > 1) {
                    markdown.appendMarkdown(`\\n*${example.title}:*\\n`);
                }
                markdown.appendCodeblock(example.code, 'typescript');
                if (example.description) {
                    markdown.appendMarkdown(`${example.description}\\n`);
                }
            });
        }
        
        // Notes
        if (methodDoc.notes && methodDoc.notes.length > 0) {
            markdown.appendMarkdown('\\n**Notes:**\\n');
            methodDoc.notes.forEach(note => {
                markdown.appendMarkdown(`- ${note}\\n`);
            });
        }

        return new vscode.Hover(markdown, range);
    }

    private isDbcubeContext(line: string): boolean {
        return line.includes('db.table(') || 
               line.includes('.table(') ||
               !!line.match(/\.(select|where|orderBy|limit|join|get|first|insert|update|delete|orWhere|whereNull|whereNotNull)/);
    }
}