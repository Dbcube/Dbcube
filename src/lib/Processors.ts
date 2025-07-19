import { ComputedFieldConfig, DataObject, DataType } from "../@types/DataObject";
import DbConfig from "./DbConfig";

export class ComputedFieldProcessor {

    static async getComputedFields(name: string): Promise<any[]> {
        let computedFields = [];
        if(DbConfig.ifExist()){
            await DbConfig.connect()
            try {
                // Verificar si la tabla computes existe antes de intentar acceder a ella
                const tableExistsQuery = `SELECT name FROM sqlite_master WHERE type='table' AND name='dbcube_computes_config'`;
                const tableExistsResult = await DbConfig.query(tableExistsQuery);
                
                if (tableExistsResult.status === 'success' && tableExistsResult.data && tableExistsResult.data.length > 0) {
                    const queryComputes = await DbConfig.query(`SELECT * FROM dbcube_computes_config WHERE database_ref='${name}'`);
                    computedFields = queryComputes.data;
                } else {
                    // La tabla no existe, inicializar como array vacío
                    computedFields = [];
                }
            } catch (error) {
                console.error('Error fetching computed fields:', error);
                computedFields = [];
            }
            await DbConfig.disconnect()
        }
        
        return computedFields;
    }

    /**
     * Processes computed field instruction and returns the computed value
     * @param instruction - The @compute instruction
     * @param rowData - The row data containing column values
     * @returns The computed value or null if there's an error
     */
    static processInstruction(instruction: string, rowData: Record<string, any>): any {
        try {
            // Remove @compute wrapper and extract the function content
            const functionMatch = instruction.match(/@compute\s*\(\s*\(\s*\)\s*=>\s*{([\s\S]*?)}\s*\)/);
            
            if (!functionMatch) {
                throw new Error('Invalid @compute instruction format');
            }

            let functionBody: string = functionMatch[1].trim();

            // Clean up the function body - remove trailing semicolon if present
            if (functionBody.endsWith(';')) {
                functionBody = functionBody.slice(0, -1).trim();
            }

            // Replace @column(columnName) with actual values
            functionBody = functionBody.replace(/@column\(([^)]+)\)/g, (_match, columnName: string) => {
                const cleanColumnName = columnName.trim().replace(/['"]/g, '');
                const value = rowData[cleanColumnName];

                if (value === null || value === undefined) {
                    return 'null';
                } else if (typeof value === 'string') {
                    return `"${value.replace(/"/g, '\\"')}"`;
                } else if (typeof value === 'number' || typeof value === 'boolean') {
                    return value.toString();
                } else if (value instanceof Date) {
                    return `new Date("${value.toISOString()}")`;
                } else {
                    return JSON.stringify(value);
                }
            });

            // Create and execute the function
            const computeFunction = new Function(functionBody);
            return computeFunction();
        } catch (error) {
            console.error('Error processing computed field:', error);
            return null;
        }
    }

    /**
     * Extracts column dependencies from a computed field instruction
     * @param instruction - The @compute instruction
     * @returns Array of column names that this computed field depends on
     */
    static extractDependencies(instruction: string): string[] {
        const dependencies: string[] = [];
        const columnMatches = instruction.match(/@column\(([^)]+)\)/g);

        if (columnMatches) {
            for (const match of columnMatches) {
                const innerMatch = match.match(/@column\(([^)]+)\)/);
                if (innerMatch) {
                    const columnName = innerMatch[1].trim().replace(/['"]/g, '');
                    if (!dependencies.includes(columnName)) {
                        dependencies.push(columnName);
                    }
                }
            }
        }

        return dependencies;
    }

    /**
     * Adds computed fields to an array of data objects based on configuration array
     * @param data - Array of data objects
     * @param computedConfigs - Array of computed field configurations
     * @returns Array with the new computed fields added
     */
    static computedFields<T extends DataObject>(
        data: T[], 
        computedConfigs: ComputedFieldConfig[]
    ): T[] {
        
        return data.map((item, index) => {
        let processedItem: any = { ...item };
    
        // Procesar cada configuración de campo computado
        computedConfigs.forEach((config) => {
            try {
                const { column: fieldName, type, instruction } = config;
        
                // Reemplazar @column(fieldName) con el valor real del objeto
                let processedExpression = instruction.replace(
                    /@column\(([^)]+)\)/g, 
                    (match, columnName) => {
                    // Remover comillas si las tiene
                    const cleanColumnName = columnName.replace(/['"]/g, '');
                    const value = processedItem[cleanColumnName];
                    
                    // Convertir el valor a string seguro para la evaluación
                    if (typeof value === 'string') {
                        return `"${value}"`;
                    } else if (value === null || value === undefined) {
                        return 'null';
                    } else {
                        return String(value);
                    }
                    }
                );
        
                // Extraer la función dentro de @compute
                const computeMatch = processedExpression.match(/@compute\s*\(\s*\(\s*\)\s*=>\s*\{(.*)\}\s*\)/s);
                if (!computeMatch) {
                    throw new Error(`Formato de @compute inválido para campo ${fieldName}`);
                }
        
                const functionBody = computeMatch[1];
                
                // Crear y ejecutar la función
                const computeFunction = new Function(functionBody);
                let result = computeFunction();
        
                // Aplicar conversión de tipo
                result = convertToType(result, type as DataType);
        
                // Agregar el nuevo campo al objeto procesado
                processedItem[fieldName] = result;
    
            } catch (error) {
                console.error(`Error procesando campo ${config.column} en item ${index}:`, error);
                // En caso de error, asignar null al campo
                processedItem[config.column] = null;
            }
        });
    
        return processedItem;
        });
    }
}

// Utils
function convertToType(value: any, type: DataType): any {
    switch (type) {
      case 'string':
        return String(value);
      case 'number':
        const num = Number(value);
        return isNaN(num) ? 0 : num;
      case 'boolean':
        return Boolean(value);
      case 'date':
        return value instanceof Date ? value : new Date(value);
      case 'object':
        return value;
      default:
        return value;
    }
  }