const fs = require('fs');
const path = require('path');
const ConfigFileUtils = require('../../utils/ConfigFileUtils');
const ui = require('../../utils/ui');
const theme = require('../../ui/theme');
const renderer = require('../../ui/renderer');
const { t } = require('../../i18n');
const { Engine } = require('@dbcube/schema-builder');

/** Busca un .table.cube por nombre base en cualquier subcarpeta de dbcube/. */
function findCubeUnder(cubesDir, basename) {
    let found = null;
    const walk = (d) => {
        if (found) return;
        let entries;
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (found) break;
            const p = path.join(d, e.name);
            if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); }
            else if (e.name === basename) found = p;
        }
    };
    walk(cubesDir);
    return found;
}

/**
 * dbcube run pull [database] — Introspects an EXISTING database and generates
 * .table.cube files from its real schema. The migration path for legacy projects.
 */
const SQL_TYPE_MAP = {
    'int': 'int', 'integer': 'int', 'bigint': 'bigint', 'tinyint': 'tinyint', 'smallint': 'int',
    'character varying': 'varchar', 'varchar': 'varchar', 'char': 'varchar', 'character': 'varchar',
    'text': 'text', 'longtext': 'text', 'mediumtext': 'text',
    'decimal': 'decimal', 'numeric': 'decimal', 'float': 'float', 'real': 'float',
    'double': 'double', 'double precision': 'double',
    'boolean': 'boolean', 'bool': 'boolean',
    'date': 'date', 'datetime': 'datetime',
    'timestamp': 'timestamp', 'timestamp without time zone': 'timestamp', 'timestamp with time zone': 'timestamp',
    'json': 'json', 'jsonb': 'json', 'enum': 'enum', 'uuid': 'varchar', 'blob': 'text',
};

async function raw(engine, sql) {
    const res = await engine.run('query_engine', ['--action', 'raw', '--query', sql, '--params', '[]']);
    if (res.status !== 200) throw new Error(res.message);
    return res.data || [];
}

async function introspect(engine, dbName, motor) {
    const tables = {}; // name -> { columns: [], pks: Set, fks: {col: {table, column}} }

    if (motor === 'sqlite') {
        const rows = await raw(engine, `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'dbcube_%'`);
        for (const r of rows) {
            const t = r.name;
            const cols = await raw(engine, `PRAGMA table_info(${t})`);
            const fkRows = await raw(engine, `PRAGMA foreign_key_list(${t})`);
            const fks = {};
            for (const fk of fkRows) fks[fk.from] = { table: fk.table, column: fk.to || 'id' };
            tables[t] = {
                columns: cols.map(c => ({
                    name: c.name,
                    dataType: String(c.type || 'text').toLowerCase().replace(/\(.*\)/, '').trim(),
                    length: (String(c.type || '').match(/\((\d+(,\d+)?)\)/) || [])[1] || null,
                    nullable: c.notnull == 0,
                    defaultValue: c.dflt_value,
                    isPk: c.pk > 0,
                    autoinc: c.pk > 0 && /int/i.test(String(c.type)),
                    enumValues: null,
                })),
                fks,
            };
        }
    } else if (motor === 'mysql') {
        const cols = await raw(engine, `SELECT TABLE_NAME tn, COLUMN_NAME cn, DATA_TYPE dt, CHARACTER_MAXIMUM_LENGTH len, NUMERIC_PRECISION np, NUMERIC_SCALE ns, IS_NULLABLE nullable, COLUMN_DEFAULT dv, COLUMN_KEY ck, EXTRA extra, COLUMN_TYPE ct FROM information_schema.columns WHERE table_schema = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION`);
        const fkRows = await raw(engine, `SELECT TABLE_NAME tn, COLUMN_NAME cn, REFERENCED_TABLE_NAME rt, REFERENCED_COLUMN_NAME rc FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`);
        for (const c of cols) {
            const t = c.tn;
            if (String(t).startsWith('dbcube_')) continue;
            tables[t] = tables[t] || { columns: [], fks: {} };
            let enumValues = null;
            if (c.dt === 'enum' && c.ct) {
                enumValues = [...String(c.ct).matchAll(/'((?:[^']|'')*)'/g)].map(m => m[1]);
            }
            tables[t].columns.push({
                name: c.cn,
                dataType: String(c.dt).toLowerCase(),
                length: c.len ?? (c.np != null && c.ns != null && c.dt === 'decimal' ? `${c.np},${c.ns}` : null),
                nullable: c.nullable === 'YES',
                defaultValue: c.dv,
                isPk: c.ck === 'PRI',
                autoinc: /auto_increment/i.test(c.extra || ''),
                enumValues,
            });
        }
        for (const fk of fkRows) {
            if (!tables[fk.tn]) continue;
            tables[fk.tn].fks[fk.cn] = { table: fk.rt, column: fk.rc };
        }
    } else if (motor === 'postgres' || motor === 'postgresql') {
        const cols = await raw(engine, `SELECT c.table_name tn, c.column_name cn, c.data_type dt, c.character_maximum_length len, c.numeric_precision np, c.numeric_scale ns, c.is_nullable nullable, c.column_default dv FROM information_schema.columns c WHERE c.table_schema = 'public' ORDER BY c.table_name, c.ordinal_position`);
        const pkRows = await raw(engine, `SELECT kcu.table_name tn, kcu.column_name cn FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'`);
        const fkRows = await raw(engine, `SELECT kcu.table_name tn, kcu.column_name cn, ccu.table_name rt, ccu.column_name rc FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`);
        const pks = new Set(pkRows.map(r => `${r.tn}.${r.cn}`));
        for (const c of cols) {
            const t = c.tn;
            if (String(t).startsWith('dbcube_')) continue;
            tables[t] = tables[t] || { columns: [], fks: {} };
            tables[t].columns.push({
                name: c.cn,
                dataType: String(c.dt).toLowerCase(),
                length: c.len ?? (c.np != null && c.ns != null && /numeric|decimal/.test(c.dt) ? `${c.np},${c.ns}` : null),
                nullable: c.nullable === 'YES',
                defaultValue: c.dv,
                isPk: pks.has(`${t}.${c.cn}`),
                autoinc: /nextval\(/.test(c.dv || ''),
                enumValues: null,
            });
        }
        for (const fk of fkRows) {
            if (!tables[fk.tn]) continue;
            tables[fk.tn].fks[fk.cn] = { table: fk.rt, column: fk.rc };
        }
    } else if (motor === 'mongodb') {
        // Introspección por muestreo: MongoDB no tiene esquema fijo, así que
        // se infieren los tipos de los primeros 50 documentos por colección.
        const listRes = await raw(engine, JSON.stringify({ listCollections: 1, nameOnly: true }));
        const batch = listRes?.[0]?.cursor?.firstBatch ?? [];
        const collections = batch
            .map(c => c.name)
            .filter(n => n && !n.startsWith('system.') && !n.startsWith('dbcube_'));

        for (const coll of collections) {
            const findRes = await raw(engine, JSON.stringify({ find: coll, limit: 50 }));
            const docs = findRes?.[0]?.cursor?.firstBatch ?? [];

            // campo -> { types: Set, seen: n, nullSeen: bool }
            const fields = new Map();
            for (const doc of docs) {
                for (const [key, value] of Object.entries(doc)) {
                    if (key === '_id') continue; // gestionado por MongoDB
                    let f = fields.get(key);
                    if (!f) { f = { types: new Set(), seen: 0, nullSeen: false }; fields.set(key, f); }
                    f.seen++;
                    if (value === null) { f.nullSeen = true; continue; }
                    f.types.add(inferMongoCubeType(value));
                }
            }

            tables[coll] = {
                columns: [...fields.entries()].map(([name, f]) => {
                    const types = [...f.types];
                    const dataType = types.length === 1 ? types[0] : 'json'; // tipos mixtos → json
                    return {
                        name,
                        dataType,
                        length: dataType === 'varchar' ? '255' : null,
                        nullable: f.nullSeen || f.seen < docs.length,
                        defaultValue: null,
                        isPk: false,
                        autoinc: false,
                        enumValues: null,
                    };
                }),
                fks: {},
            };
        }
    } else {
        throw new Error(`pull is not supported yet for motor '${motor}' (mysql, postgresql, sqlite, mongodb available)`);
    }

    return tables;
}

function inferMongoCubeType(value) {
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'double';
    if (typeof value === 'string') {
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return 'datetime';
        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date';
        return 'varchar';
    }
    // BSON dates llegan como {$date: ...} al serializar a JSON
    if (value && typeof value === 'object' && '$date' in value) return 'datetime';
    return 'json'; // objetos anidados y arrays
}

function renderCube(dbName, tableName, table) {
    let out = `@database("${dbName}");\n\n`;
    out += `@meta({\n    name: "${tableName}";\n    description: "Imported from existing database by dbcube pull";\n});\n\n`;
    out += `@columns({\n`;

    // uuid la genera y gestiona DBCube automáticamente: declararla en un
    // .cube es un error de validación, así que se excluye del cube generado
    const columns = table.columns.filter(c => c.name !== 'uuid' && c.name !== '_id');

    for (const col of columns) {
        const cubeType = SQL_TYPE_MAP[col.dataType] || 'varchar';
        out += `    ${col.name}: {\n`;
        out += `        type: "${cubeType === 'enum' && !col.enumValues ? 'varchar' : cubeType}";\n`;
        if (col.length && ['varchar', 'decimal'].includes(cubeType)) {
            out += `        length: "${col.length}";\n`;
        } else if (cubeType === 'varchar' && !col.length) {
            out += `        length: "255";\n`;
        }
        if (cubeType === 'enum' && col.enumValues && col.enumValues.length > 0) {
            out += `        enumValues: [${col.enumValues.map(v => `"${v}"`).join(', ')}];\n`;
        }
        const options = [];
        if (col.isPk) options.push('"primary"');
        if (col.autoinc) options.push('"autoincrement"');
        if (!col.nullable && !col.isPk) options.push('"not null"');
        if (options.length > 0) out += `        options: [${options.join(', ')}];\n`;
        if (col.defaultValue != null && !col.autoinc && !/nextval|CURRENT_TIMESTAMP/i.test(String(col.defaultValue))) {
            const dv = String(col.defaultValue).replace(/^'(.*)'(::.*)?$/, '$1');
            out += `        defaultValue: "${dv}";\n`;
        }
        const fk = table.fks[col.name];
        if (fk) {
            out += `        foreign: {\n            table: "${fk.table}";\n            column: "${fk.column}";\n        };\n`;
        }
        out += `    };\n`;
    }
    out += `});\n`;
    return out;
}

async function main() {
    const targetDb = process.argv[2];
    const configured = await ConfigFileUtils.getConfiguredDatabases();
    const dbs = targetDb ? configured.filter(d => d.name === targetDb) : configured;

    if (dbs.length === 0) {
        ui.error(
            targetDb ? `Database '${targetDb}' is not configured in dbcube.config.js`
                     : 'No databases configured in dbcube.config.js',
            ['Run: npx dbcube run database:create']
        );
        process.exit(1);
    }

    const cubesDir = path.join(process.cwd(), 'dbcube');
    // Las tablas introspectadas van a dbcube/schema/tables/.
    const tablesDir = path.join(cubesDir, 'schema', 'tables');
    fs.mkdirSync(tablesDir, { recursive: true });

    for (const db of dbs) {
        renderer.operationStart('pull.title', db.name, db.type);

        const engine = new Engine(db.name);
        const tables = await introspect(engine, db.name, db.type);
        const names = Object.keys(tables);

        if (names.length === 0) {
            renderer.line(theme.warn(t('pull.noTables')));
            renderer.blank();
            continue;
        }

        let written = 0;
        const notes = [];
        for (const name of names) {
            renderer.taskStart(name);
            const cube = renderCube(db.name, name, tables[name]);
            const base = `${name}.table.cube`;
            // Respeta un cube existente en CUALQUIER subcarpeta: no lo pisa.
            const existing = findCubeUnder(cubesDir, base);
            if (existing) {
                const backup = existing + '.pulled';
                fs.writeFileSync(backup, cube, 'utf8');
                renderer.taskSkip(name);
                notes.push(t('pull.exists', { table: name, backup: path.basename(backup) }));
            } else {
                fs.writeFileSync(path.join(tablesDir, base), cube, 'utf8');
                renderer.taskDone(name);
                written++;
            }
        }

        renderer.blank();
        renderer.line(theme.ok(t('pull.written', { count: written })));
        for (const note of notes) renderer.line(`  ${theme.dim(note)}`);
        renderer.blank();
    }

    renderer.line(theme.dim(t('pull.complete')));
    renderer.blank();
    process.exit(0);
}

main().catch(ui.handleError);
