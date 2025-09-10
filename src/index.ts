import { Dbcube } from './lib/Dbcube';
import { Database, Table } from '@dbcube/query-builder';

// Re-export the types directly from the definition
export { 
    Dbcube,
    Database,
    Table
};

// Export types using interface definitions for better compatibility
export type DatabaseRecord = Record<string, any>;
export type WhereCallback = (query: Table) => void;