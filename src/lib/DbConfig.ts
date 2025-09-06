import Database from 'better-sqlite3';
import * as path from 'path';
import fs from 'fs';

const rootPath = path.resolve(process.cwd(), '.dbcube');

interface DatabaseConfig {
    name?: string;
    HOST?: string;
    USER?: string;
    PASSWORD?: string;
    DATABASE?: string;
    PORT?: number;
}

interface QueryResult {
    status: 'success' | 'error';
    message: string;
    data: any | null;
}

interface RunResult {
    changes: number;
    lastID: number;
}

interface ParametrizedQueryResult {
    query: string;
    parameters: any[];
}

class SQLite {
    private db: Database.Database | null = null;
    private database?: string;
    
    constructor(config: DatabaseConfig) {
        this.database = config.DATABASE;
    }

    ifExist(): Boolean {
        if (this.database) {
            const dbPath = this.database || ':memory:';
            const configPath = path.join(rootPath, dbPath + ".db");
            
            // Create .dbcube directory if it doesn't exist
            if (!fs.existsSync(rootPath)) {
                fs.mkdirSync(rootPath, { recursive: true });
            }
            
            if (fs.existsSync(configPath)) {
                return true;
            }
        }
        return false;
    }

    async connect(): Promise<Database.Database> {
        return new Promise((resolve, reject) => {
            try {
                if (!this.db) {
                    const dbPath = this.database || ':memory:';
                    const configPath = path.join(rootPath, dbPath + ".db");
                    
                    // Create .dbcube directory if it doesn't exist
                    if (!fs.existsSync(rootPath)) {
                        fs.mkdirSync(rootPath, { recursive: true });
                    }
                    
                    this.db = new Database(configPath);
                }
                resolve(this.db);
            } catch (error) {
                reject(error);
            }
        });
    }

    async disconnect(): Promise<void> {
        return new Promise((resolve) => {
            if (this.db) {
                this.db.close();
                this.db = null;
            }
            resolve();
        });
    }

    async query(sqlQuery: string): Promise<QueryResult> {
        return new Promise(async (resolve) => {
            try {
                if (typeof sqlQuery !== 'string') {
                    throw new Error('The SQL query must be a string.');
                }
                
                if (!this.db) {
                    await this.connect();
                }
                
                if (!this.db) {
                    throw new Error('Database connection is not available.');
                }
                
                const sqlCommands = sqlQuery.split(';').filter(cmd => cmd.trim().length > 0);
                const results: any[] = [];
                
                for (const command of sqlCommands) {
                    const query = `${command};`;
                    const isSelect = query.trim().toLowerCase().startsWith('select');
                    
                    if (isSelect) {
                        const stmt = this.db.prepare(query);
                        const rows = stmt.all();
                        results.push(rows);
                    } else {
                        const stmt = this.db.prepare(query);
                        const result = stmt.run();
                        results.push({ 
                            changes: result.changes, 
                            lastID: result.lastInsertRowid 
                        });
                    }
                }
                
                resolve({
                    status: 'success',
                    message: 'Query executed successfully',
                    data: results.length === 1 ? results[0] : results,
                });
            } catch (error) {
                resolve({
                    status: 'error',
                    message: (error as Error).message || 'An error occurred while executing the query.',
                    data: null,
                });
            }
        });
    }

    async queryWithParameters(sqlQuery: string, params: any[] = []): Promise<QueryResult> {
        return new Promise(async (resolve) => {
            try {
                if (typeof sqlQuery !== 'string') {
                    throw new Error('The SQL query must be a string.');
                }
                
                if (!Array.isArray(params)) {
                    throw new Error('Parameters must be an array.');
                }
                
                if (!this.db) {
                    await this.connect();
                }
                
                if (!this.db) {
                    throw new Error('Database connection is not available.');
                }
                
                const isSelect = sqlQuery.trim().toLowerCase().startsWith('select');
                const stmt = this.db.prepare(sqlQuery);
                
                if (isSelect) {
                    const rows = stmt.all(...params);
                    resolve({
                        status: 'success',
                        message: 'Query executed successfully',
                        data: rows,
                    });
                } else {
                    const result = stmt.run(...params);
                    resolve({
                        status: 'success',
                        message: 'Query executed successfully',
                        data: { 
                            changes: result.changes, 
                            lastID: result.lastInsertRowid 
                        },
                    });
                }
            } catch (error) {
                console.log(error);
                resolve({
                    status: 'error',
                    message: (error as Error).message || 'An error occurred while executing the query.',
                    data: null,
                });
            }
        });
    }

    convertToParameterizedQuery(sql: string): ParametrizedQueryResult {
        const normalizedSql = sql.replace(/\s+/g, ' ').trim();
        
        const baseQueryMatch = normalizedSql.match(/^(.+?)\s+VALUES\s*\(/i);
        if (!baseQueryMatch) {
            throw new Error('No se pudo encontrar la estructura VALUES en la consulta');
        }
        
        const baseQuery = baseQueryMatch[1];
        
        const valuesStartIndex = normalizedSql.toUpperCase().indexOf('VALUES');
        const valuesSection = normalizedSql.substring(valuesStartIndex);
        const valuesMatch = valuesSection.match(/VALUES\s*\((.+)\)\s*;?\s*$/i);
        if (!valuesMatch) {
            throw new Error('No se pudieron extraer los valores de la consulta');
        }
        
        const valuesString = valuesMatch[1];
        
        function parseValues(str: string): any[] {
            const values: any[] = [];
            let currentValue = '';
            let inQuotes = false;
            let quoteChar = '';
            let inCompute = false;
            let computeDepth = 0;
            
            for (let i = 0; i < str.length; i++) {
                const char = str[i];
                const prevChar = str[i - 1];
                
                if (!inQuotes && str.substring(i, i + 8) === '@compute') {
                    inCompute = true;
                }
                
                if (inCompute && char === '(') {
                    computeDepth++;
                } else if (inCompute && char === ')') {
                    computeDepth--;
                    if (computeDepth === 0) {
                        inCompute = false;
                    }
                }
                
                if (!inCompute && (char === '"' || char === "'") && prevChar !== '\\') {
                    if (!inQuotes) {
                        inQuotes = true;
                        quoteChar = char;
                    } else if (char === quoteChar) {
                        if (str[i + 1] === quoteChar) {
                            currentValue += char + char;
                            i++;
                            continue;
                        } else {
                            inQuotes = false;
                            quoteChar = '';
                        }
                    }
                }
                
                if (!inQuotes && !inCompute && char === ',') {
                    values.push(cleanValue(currentValue.trim()));
                    currentValue = '';
                    continue;
                }
                
                currentValue += char;
            }
            
            if (currentValue.trim()) {
                values.push(cleanValue(currentValue.trim()));
            }
            
            return values;
        }
        
        function cleanValue(value: string): any {
            value = value.trim();
            
            if (value.startsWith('@compute')) {
                return value;
            }
            
            if ((value.startsWith('"') && value.endsWith('"')) || 
                (value.startsWith("'") && value.endsWith("'"))) {
                value = value.slice(1, -1);
                value = value.replace(/''/g, "'").replace(/""/g, '"');
            }
            
            return value;
        }
        
        const parameters = parseValues(valuesString);
        const placeholders = parameters.map(() => '?').join(', ');
        const parametrizedQuery = `${baseQuery} VALUES (${placeholders});`;
        
        return {
            query: parametrizedQuery,
            parameters: parameters
        };
    }
}

export const DbConfig = new SQLite({DATABASE: "config"});
export default DbConfig;