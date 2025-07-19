import * as sqlite3 from 'sqlite3';
import * as path from 'path';
import fs from 'fs';

const rootPath = path.resolve(process.cwd(), 'dbcube');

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

/**
 * Main class to handle SQLite database connections and queries.
 * Implements the Singleton pattern to ensure a single instance of the connection.
 */
class SQLite {
    private db: sqlite3.Database | null = null;
    private database?: string;
    
    constructor(config: DatabaseConfig) {
        this.database = config.DATABASE;
    }

    ifExist(): Boolean {
        if (this.database) {
            const dbPath = this.database || ':memory:';
            const configPath = path.join(rootPath, dbPath + ".db");
            if (fs.existsSync(configPath)) {
                return true;
            }
        }
        return false;
    }

    async connect(): Promise<sqlite3.Database> {
        if (!this.db) {
            try {
                const dbPath = this.database || ':memory:';
                const configPath = path.join(rootPath, dbPath + ".db");
                
                this.db = new sqlite3.Database(configPath, (err) => {
                    if (err) throw err;
                });
            }
            catch (error) {
                throw error;
            }
        }
        return this.db;
    }

    async disconnect(): Promise<void> {
        if (this.db) {
            return new Promise((resolve, reject) => {
                this.db!.close((err) => {
                    if (err) {
                        return reject(err);
                    }
                    this.db = null;
                    resolve();
                });
            });
        }
    }

    /**
     * Executes a SQL query on the currently set database.
     *
     * @param {string} sqlQuery - The SQL query to execute.
     * @returns {Promise<QueryResult>} - Returns a JSON object with the status, message, and data (if any).
     *
     * @example
     * const result = await db.query('SELECT * FROM users;');
     * console.log(result);
     * // { status: 'success', message: 'Query executed successfully', data: [{ id: 1, name: 'John' }, { id: 2, name: 'Jane' }] }
     *
     * @example
     * const result = await db.query('INVALID SQL QUERY;');
     * console.log(result);
     * // { status: 'error', message: 'SQL syntax error', data: null }
     */
    async query(sqlQuery: string): Promise<QueryResult> {
        // Validar que el parámetro sqlQuery sea una cadena de texto
        if (typeof sqlQuery !== 'string') {
            throw new Error('The SQL query must be a string.');
        }
        
        // Dividir la consulta en comandos individuales (si hay múltiples comandos separados por ';')
        const sqlCommands = sqlQuery.split(';').filter(cmd => cmd.trim().length > 0);
        
        return new Promise((resolve) => {
            try {
                // Verificar si la conexión a la base de datos está disponible
                if (!this.db) {
                    throw new Error('Database connection is not available.');
                }
                
                // Ejecutar cada comando SQL
                const results: any[] = [];
                let commandsProcessed = 0;
                
                // SQLite no soporta múltiples consultas en una sola llamada, así que las ejecutamos en serie
                for (const command of sqlCommands) {
                    const query = `${command};`;
                    
                    // Determinar si la consulta es una SELECT (devuelve resultados) o no
                    const isSelect = query.trim().toLowerCase().startsWith('select');
                    
                    if (isSelect) {
                        this.db.all(query, [], (err: Error | null, rows: any[]) => {
                            if (err) {
                                throw err;
                            }
                            
                            results.push(rows);
                            commandsProcessed++;
                            
                            if (commandsProcessed === sqlCommands.length) {
                                resolve({
                                    status: 'success',
                                    message: 'Query executed successfully',
                                    data: results.length === 1 ? results[0] : results,
                                });
                            }
                        });
                    } else {
                        this.db.run(query, [], function(this: sqlite3.RunResult, err: Error | null) {
                            if (err) {
                                throw err;
                            }
                            
                            results.push({ changes: this.changes, lastID: this.lastID });
                            commandsProcessed++;
                            
                            if (commandsProcessed === sqlCommands.length) {
                                resolve({
                                    status: 'success',
                                    message: 'Query executed successfully',
                                    data: results.length === 1 ? results[0] : results,
                                });
                            }
                        });
                    }
                }
            }
            catch (error) {
                // Manejar errores y devolver la respuesta en formato JSON
                resolve({
                    status: 'error',
                    message: (error as Error).message || 'An error occurred while executing the query.',
                    data: null,
                });
            }
        });
    }

    /**
     * Executes a SQL query with parameters on the currently set database.
     *
     * @param {string} sqlQuery - The SQL query to execute with placeholders (?).
     * @param {any[]} params - Array of parameters to bind to the query placeholders.
     * @returns {Promise<QueryResult>} - Returns a JSON object with the status, message, and data (if any).
     *
     * @example
     * const result = await db.queryWithParameters('INSERT INTO users (name, email) VALUES (?, ?)', ['John', 'john@example.com']);
     * console.log(result);
     * // { status: 'success', message: 'Query executed successfully', data: { changes: 1, lastID: 3 } }
     */
    async queryWithParameters(sqlQuery: string, params: any[] = []): Promise<QueryResult> {
        // Validar que el parámetro sqlQuery sea una cadena de texto
        if (typeof sqlQuery !== 'string') {
            throw new Error('The SQL query must be a string.');
        }
        
        // Validar que params sea un array
        if (!Array.isArray(params)) {
            throw new Error('Parameters must be an array.');
        }
        
        return new Promise((resolve) => {
            try {
                // Verificar si la conexión a la base de datos está disponible
                if (!this.db) {
                    throw new Error('Database connection is not available.');
                }
                
                // Determinar si la consulta es una SELECT (devuelve resultados) o no
                const isSelect = sqlQuery.trim().toLowerCase().startsWith('select');
                
                if (isSelect) {
                    this.db.all(sqlQuery, params, (err: Error | null, rows: any[]) => {
                        if (err) {
                            throw err;
                        }
                        
                        resolve({
                            status: 'success',
                            message: 'Query executed successfully',
                            data: rows,
                        });
                    });
                } else {
                    this.db.run(sqlQuery, params, function(this: sqlite3.RunResult, err: Error | null) {
                        if (err) {
                            throw err;
                        }
                        
                        resolve({
                            status: 'success',
                            message: 'Query executed successfully',
                            data: { changes: this.changes, lastID: this.lastID },
                        });
                    });
                }
            }
            catch (error) {
                // Manejar errores y devolver la respuesta en formato JSON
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
        // Normalizar la consulta SQL (eliminar saltos de línea y espacios extra)
        const normalizedSql = sql.replace(/\s+/g, ' ').trim();
        
        // Extraer la parte de la consulta base (antes de VALUES)
        const baseQueryMatch = normalizedSql.match(/^(.+?)\s+VALUES\s*\(/i);
        if (!baseQueryMatch) {
            throw new Error('No se pudo encontrar la estructura VALUES en la consulta');
        }
        
        const baseQuery = baseQueryMatch[1];
        
        // Extraer los valores entre paréntesis (manejo mejorado para contenido complejo)
        const valuesStartIndex = normalizedSql.toUpperCase().indexOf('VALUES');
        const valuesSection = normalizedSql.substring(valuesStartIndex);
        const valuesMatch = valuesSection.match(/VALUES\s*\((.+)\)\s*;?\s*$/i);
        if (!valuesMatch) {
            throw new Error('No se pudieron extraer los valores de la consulta');
        }
        
        const valuesString = valuesMatch[1];
        
        // Función para parsear los valores considerando @compute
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
                
                // Detectar inicio de @compute
                if (!inQuotes && str.substring(i, i + 8) === '@compute') {
                    inCompute = true;
                }
                
                // Contar paréntesis dentro de @compute
                if (inCompute && char === '(') {
                    computeDepth++;
                } else if (inCompute && char === ')') {
                    computeDepth--;
                    if (computeDepth === 0) {
                        inCompute = false;
                    }
                }
                
                // Manejo de comillas
                if (!inCompute && (char === '"' || char === "'") && prevChar !== '\\') {
                    if (!inQuotes) {
                        inQuotes = true;
                        quoteChar = char;
                    } else if (char === quoteChar) {
                        // Verificar si es una comilla escapada (doble comilla)
                        if (str[i + 1] === quoteChar) {
                            currentValue += char + char;
                            i++; // Saltar la siguiente comilla
                            continue;
                        } else {
                            inQuotes = false;
                            quoteChar = '';
                        }
                    }
                }
                
                // Detectar separador de valores (coma)
                if (!inQuotes && !inCompute && char === ',') {
                    values.push(cleanValue(currentValue.trim()));
                    currentValue = '';
                    continue;
                }
                
                currentValue += char;
            }
            
            // Agregar el último valor
            if (currentValue.trim()) {
                values.push(cleanValue(currentValue.trim()));
            }
            
            return values;
        }
        
        // Función para limpiar y procesar cada valor
        function cleanValue(value: string): any {
            value = value.trim();
            
            // Si es un @compute, no quitar comillas externas
            if (value.startsWith('@compute')) {
                return value;
            }
            
            // Quitar comillas externas para otros valores
            if ((value.startsWith('"') && value.endsWith('"')) || 
                (value.startsWith("'") && value.endsWith("'"))) {
                value = value.slice(1, -1);
                
                // Desescapar comillas dobles
                value = value.replace(/''/g, "'").replace(/""/g, '"');
            }
            
            return value;
        }
        
        // Parsear los valores
        const parameters = parseValues(valuesString);
        
        // Crear la consulta parametrizada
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