import * as vscode from 'vscode';

interface DbcubeMethod {
    name: string;
    description: string;
    parameters: string[];
    snippet: string;
    returnType: string;
    example: string;
    category: 'query' | 'aggregation' | 'modification' | 'condition' | 'ai';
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
            name: 'whereNotIn',
            description: 'Add a WHERE NOT IN condition',
            parameters: ['column: string', 'values: any[]'],
            snippet: 'whereNotIn(${1:\'column\'}, [${2:\'value1\', \'value2\'}])',
            returnType: 'Table',
            example: '.whereNotIn(\'status\', [\'banned\', \'deleted\'])',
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
        },
        {
            name: 'upsert',
            description: 'Insert rows, updating them on conflict (ON DUPLICATE KEY / ON CONFLICT). Conflict keys need a UNIQUE or PRIMARY KEY constraint.',
            parameters: ['data: object[]', 'conflictKeys: string[]', 'updateColumns?: string[]'],
            snippet: 'upsert([{ ${1:key}: ${2:\'value\'} }], [\'${1:key}\'])',
            returnType: 'Promise<any>',
            example: '.upsert([{ key: \'theme\', value: \'dark\' }], [\'key\'])',
            category: 'modification'
        },
        {
            name: 'increment',
            description: 'Atomically increment a numeric column: SET col = col + n. Requires a WHERE condition.',
            parameters: ['column: string', 'amount?: number', 'extra?: object'],
            snippet: 'increment(${1:\'column\'}, ${2:1})',
            returnType: 'Promise<any>',
            example: '.where(\'id\', \'=\', 5).increment(\'views\', 1)',
            category: 'modification'
        },
        {
            name: 'decrement',
            description: 'Atomically decrement a numeric column: SET col = col - n. Requires a WHERE condition.',
            parameters: ['column: string', 'amount?: number', 'extra?: object'],
            snippet: 'decrement(${1:\'column\'}, ${2:1})',
            returnType: 'Promise<any>',
            example: '.where(\'id\', \'=\', 5).decrement(\'stock\', 1)',
            category: 'modification'
        },
        {
            name: 'truncate',
            description: 'Delete ALL rows from the table — the only write allowed without a WHERE condition.',
            parameters: [],
            snippet: 'truncate()',
            returnType: 'Promise<any>',
            example: '.truncate()',
            category: 'modification'
        },
        {
            name: 'exists',
            description: 'Cheap existence check: SELECT 1 ... LIMIT 1 → boolean.',
            parameters: [],
            snippet: 'exists()',
            returnType: 'Promise<boolean>',
            example: '.where(\'email\', \'=\', email).exists()',
            category: 'query'
        },
        {
            name: 'paginate',
            description: 'One-call pagination: returns { items, page, perPage, total, totalPages, hasNext, hasPrev }.',
            parameters: ['page?: number', 'perPage?: number'],
            snippet: 'paginate(${1:1}, ${2:20})',
            returnType: 'Promise<PaginatedResult>',
            example: '.orderBy(\'id\', \'ASC\').paginate(2, 25)',
            category: 'query'
        },
        {
            name: 'chunk',
            description: 'Process all matching rows in batches with flat memory. Return false from the callback to stop early.',
            parameters: ['size: number', 'callback: (rows, page) => void | boolean'],
            snippet: 'chunk(${1:500}, async (rows) => {\n\t${2:// process rows}\n})',
            returnType: 'Promise<void>',
            example: '.orderBy(\'id\', \'ASC\').chunk(500, async (rows) => { ... })',
            category: 'query'
        },
        {
            name: 'offset',
            description: 'Set an explicit OFFSET for the query.',
            parameters: ['number: number'],
            snippet: 'offset(${1:0})',
            returnType: 'Table',
            example: '.limit(50).offset(100)',
            category: 'query'
        },
        {
            name: 'having',
            description: 'Add a HAVING condition to filter grouped results.',
            parameters: ['column: string', 'operator: string', 'value?: any'],
            snippet: 'having(${1:\'alias\'}, ${2:\'>\'}, ${3:value})',
            returnType: 'Table',
            example: '.groupBy(\'user_id\').having(\'order_count\', \'>\', 5)',
            category: 'aggregation'
        },
        {
            name: 'selectRaw',
            description: 'Append raw expressions to the SELECT list (aggregates, functions, aliases). Pairs with groupBy/having.',
            parameters: ['expressions: string[]'],
            snippet: 'selectRaw([${1:\'COUNT(*) AS n\'}])',
            returnType: 'Table',
            example: '.selectRaw([\'COUNT(*) AS n\', \'SUM(amount) AS total\'])',
            category: 'aggregation'
        },
        {
            name: 'with',
            description: 'Eager-load a relation (resolved from .cube foreign keys) with ONE batched query — no N+1.',
            parameters: ['relation: string', 'options?: { table?, foreignKey?, localKey?, type? }'],
            snippet: 'with(${1:\'relation\'})',
            returnType: 'Table',
            example: '.with(\'orders\')  // users[0].orders = [...]',
            category: 'query'
        },
        {
            name: 'raw',
            description: 'Execute raw SQL with bound parameters (on Database, not Table). SQL-injection safe.',
            parameters: ['query: string', 'params?: any[]'],
            snippet: 'raw(${1:\'SELECT * FROM users WHERE age > ?\'}, [${2:25}])',
            returnType: 'Promise<any>',
            example: 'db.raw(\'SELECT * FROM users WHERE age > ?\', [25])',
            category: 'query'
        },
        {
            name: 'transaction',
            description: 'Run a callback inside an atomic transaction (on Database, not Table). Throws → automatic ROLLBACK.',
            parameters: ['callback: (trx: Database) => Promise<T>'],
            snippet: 'transaction(async (trx) => {\n\t${1:// operations via trx}\n})',
            returnType: 'Promise<T>',
            example: 'db.transaction(async (trx) => { await trx.table(\'a\').update(...); })',
            category: 'modification'
        },
        {
            name: 'batch',
            description: 'Run queued writes as ONE atomic batch (begin + writes + commit in a single round-trip). No reads inside. On Database, not Table.',
            parameters: ['builder: (b: Database) => void'],
            snippet: 'batch((b) => {\n\t${1:// b.table(\'users\').where(\'id\', \'=\', 1).increment(\'n\', 1);}\n})',
            returnType: 'Promise<MutationInfo[][]>',
            example: 'db.batch((b) => { b.table(\'users\').where(\'id\',\'=\',1).decrement(\'balance\',200); })',
            category: 'modification'
        },
        {
            name: 'whereGroup',
            description: 'Group conditions inside parentheses: ( ... OR ... ). The callback receives a query builder.',
            parameters: ['callback: (query: Table) => void'],
            snippet: 'whereGroup((query) => {\n\tquery.where(${1:\'column\'}, ${2:\'<\'}, ${3:value}).orWhere(${4:\'column\'}, ${5:\'>\'}, ${6:value});\n})',
            returnType: 'Table',
            example: '.whereGroup(q => { q.where(\'age\',\'<\',40).orWhere(\'age\',\'>\',80); })',
            category: 'condition'
        },
        {
            name: 'useComputes',
            description: 'Enable computed columns for subsequent queries. Returns a Database (await it).',
            parameters: [],
            snippet: 'useComputes()',
            returnType: 'Promise<Database>',
            example: 'const db2 = await db.useComputes();',
            category: 'query'
        },
        {
            name: 'useTriggers',
            description: 'Enable triggers for subsequent queries. Returns a Database (await it).',
            parameters: [],
            snippet: 'useTriggers()',
            returnType: 'Promise<Database>',
            example: 'const db2 = await db.useTriggers();',
            category: 'query'
        },
        // ── Data + AI: vector search (on a table with a vector column) ──
        {
            name: 'search',
            description: 'Semantic search: embed the text and rank rows by similarity. Combine with .where() for hybrid.',
            parameters: ['text: string'],
            snippet: 'search(${1:\'query text\'})',
            returnType: 'Table',
            example: '.where(\'price\', \'<\', 100).search(\'gaming mouse\').topK(10).get()',
            category: 'ai'
        },
        {
            name: 'vector',
            description: 'Semantic search with a precomputed embedding.',
            parameters: ['embedding: number[]'],
            snippet: 'vector(${1:embedding})',
            returnType: 'Table',
            example: '.vector(embedding).topK(5).get()',
            category: 'ai'
        },
        {
            name: 'similarTo',
            description: 'Find rows similar to an existing one (excludes itself).',
            parameters: ['id: string | number'],
            snippet: 'similarTo(${1:id})',
            returnType: 'Table',
            example: '.similarTo(productId).topK(5).get()',
            category: 'ai'
        },
        {
            name: 'topK',
            description: 'Limit results by similarity (default 10).',
            parameters: ['k: number'],
            snippet: 'topK(${1:10})',
            returnType: 'Table',
            example: '.search(\'...\').topK(20).get()',
            category: 'ai'
        },
        {
            name: 'minScore',
            description: 'Drop matches below this normalized score (higher = more similar).',
            parameters: ['score: number'],
            snippet: 'minScore(${1:0.75})',
            returnType: 'Table',
            example: '.search(\'...\').minScore(0.8).get()',
            category: 'ai'
        },
        {
            name: 'metric',
            description: 'Override the similarity metric for this query (if the backend allows).',
            parameters: ['metric: "cosine" | "euclidean" | "dotProduct"'],
            snippet: 'metric(${1:\'cosine\'})',
            returnType: 'Table',
            example: '.search(\'...\').metric(\'euclidean\').get()',
            category: 'ai'
        },
        {
            name: 'withScore',
            description: 'Include the similarity `score` field on each returned row.',
            parameters: [],
            snippet: 'withScore()',
            returnType: 'Table',
            example: '.search(\'...\').withScore().get()',
            category: 'ai'
        },
        {
            name: 'reEmbed',
            description: 'Rebuild the vector column\'s embeddings (backfill). Scope with .where().',
            parameters: [],
            snippet: 'reEmbed()',
            returnType: 'Promise<number>',
            example: 'await db.table(\'products\').reEmbed();',
            category: 'ai'
        },
        // ── Data + AI: RAG (documents) ──
        {
            name: 'add',
            description: 'RAG: chunk, embed and store text in the collection. Returns chunk count.',
            parameters: ['text: string', 'options?: { source?, metadata? }'],
            snippet: 'add(${1:text}, { source: ${2:\'doc.md\'} })',
            returnType: 'Promise<number>',
            example: 'await db.table(\'docs\').add(text, { source: \'manual.md\' });',
            category: 'ai'
        },
        {
            name: 'import',
            description: 'RAG: import a file (txt/md/html/csv/pdf/docx) into the collection.',
            parameters: ['filePath: string', 'options?: { metadata? }'],
            snippet: 'import(${1:\'./manual.pdf\'})',
            returnType: 'Promise<{ source, chunks }>',
            example: 'await db.table(\'docs\').import(\'./manual.pdf\');',
            category: 'ai'
        },
        {
            name: 'importDirectory',
            description: 'RAG: import every supported file in a folder (recursive).',
            parameters: ['dirPath: string', 'options?: { recursive?, metadata? }'],
            snippet: 'importDirectory(${1:\'./docs\'})',
            returnType: 'Promise<{ files, chunks, skipped, imported }>',
            example: 'await db.table(\'docs\').importDirectory(\'./docs\');',
            category: 'ai'
        },
        {
            name: 'answer',
            description: 'RAG: retrieve context and answer the question, with cited sources.',
            parameters: ['question: string'],
            snippet: 'answer(${1:\'question\'})',
            returnType: 'Promise<{ answer, sources }>',
            example: 'const { answer, sources } = await db.table(\'docs\').answer(\'How do migrations work?\');',
            category: 'ai'
        },
        {
            name: 'chat',
            description: 'RAG: start a stateful conversation over the collection (.ask/.messages/.reset).',
            parameters: [],
            snippet: 'chat()',
            returnType: 'ChatSession',
            example: 'const chat = db.table(\'docs\').chat();\nawait chat.ask(\'...\');',
            category: 'ai'
        },
        {
            name: 'clearEmbeddings',
            description: 'RAG: drop all vectors stored for this collection.',
            parameters: [],
            snippet: 'clearEmbeddings()',
            returnType: 'Promise<void>',
            example: 'await db.table(\'docs\').clearEmbeddings();',
            category: 'ai'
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

        // Check if we're in a Dbcube method chain context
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