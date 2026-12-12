export interface DataObject {
    [key: string]: any;
}
  
export interface ComputedFieldConfig {
    id: number;
    table_ref: string;
    column: string;
    type: 'string' | 'number' | 'boolean' | 'date' | 'object';
    instruction: string;
    database_ref: string;
    created_at: string;
    updated_at: string;
}
  
export type DataType = 'string' | 'number' | 'boolean' | 'date' | 'object';