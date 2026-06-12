import { Table } from "../lib/Database";
import { ChildProcess } from 'child_process';

export interface JoinCondition {
    column1: string;
    operator: string;
    column2: string;
}

export interface Join {
    type: 'INNER' | 'LEFT' | 'RIGHT';
    table: string;
    on: JoinCondition;
}

export interface WhereCondition {
    column: string;
    operator: string;
    value?: any;
    type: 'AND' | 'OR';
    isGroup: boolean;
}

export interface GroupedWhereCondition {
    type: 'AND' | 'OR';
    isGroup: true;
    conditions: WhereCondition[];
}

export interface OrderBy {
    column: string;
    direction: 'ASC' | 'DESC';
}

export interface Aggregation {
    type: 'COUNT' | 'SUM' | 'AVG' | 'MAX' | 'MIN';
    column: string;
    alias: string;
}

export interface DML {
    type: 'select' | 'insert' | 'update' | 'delete' | 'columns';
    database: string;
    table: string;
    columns: string[];
    requestedFields?: string[];
    computedFieldsNeeded?: any[];
    distinct: boolean;
    joins: Join[];
    where: (WhereCondition | GroupedWhereCondition)[];
    orderBy: OrderBy[];
    groupBy: string[];
    limit: number | null;
    offset: number | null;
    data: any[] | Record<string, any> | null;
    aggregation: Aggregation | null;
    having?: (WhereCondition | GroupedWhereCondition)[];
}

export interface PaginatedResult<T = DatabaseRecord> {
    items: T[];
    page: number;
    perPage: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
}

export interface RelationOptions {
    /** Child/related table name (defaults to the relation name) */
    table?: string;
    /** FK column on the related table (hasMany) or on this table (belongsTo) */
    foreignKey?: string;
    /** Key on the parent table (defaults to 'id') */
    localKey?: string;
    /** 'many' attaches an array (hasMany), 'one' attaches a single record (belongsTo) */
    type?: 'many' | 'one';
}
export interface ConnectionResult {
    code: number;
    stdout: string;
    stderr: string;
}

export interface DatabasePool {
    process: ChildProcess;
    connected: boolean;
    connectionTime: Date;
    queries: number;
}

export type WhereCallback = (query: Table<DatabaseRecord>) => void;
export type DatabaseRecord = Record<string, any>;

/** Result row returned by write operations (update/delete/truncate/upsert). */
export interface MutationInfo {
    affectedRows?: number;
    affected_rows?: number;
    lastInsertId?: number | string;
    [key: string]: unknown;
}

/** A computed-field definition loaded from dbcube_computes_config. */
export interface ComputedFieldConfig {
    column: string;
    type: string;
    instruction: string;
    table_ref?: string;
    database_ref?: string;
    [key: string]: unknown;
}

/** A runtime-trigger definition loaded from dbcube_triggers_config. */
export interface TriggerConfig {
    type: string;
    table_ref: string;
    database_ref: string;
    name?: string;
    description?: string;
    [key: string]: unknown;
}