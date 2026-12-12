export type DatabaseType = 'mysql' | 'sqlite' | 'postgres' | 'postgresql' | 'mongodb';

export interface Column {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  autoIncrement: boolean;
}

export interface TableSchema {
  tableName: string;
  columns: Column[];
}