'use strict';
/**
 * Capa de datos de Dbcube Studio.
 *
 * Se apoya en el ORM `dbcube` (el mismo que usa el usuario) para que TODO —
 * lectura, escritura, introspección— funcione igual en PostgreSQL, MySQL,
 * SQLite y MongoDB sin código específico en la UI. La introspección de esquema
 * reutiliza las queries verificadas del comando `dbcube run pull`.
 */

let ormRef = null;
function orm() {
  if (ormRef) return ormRef;
  // Resolver `dbcube` desde el proyecto del usuario (cwd), no desde el paquete.
  const { createRequire } = require('module');
  const path = require('path');
  const req = createRequire(path.join(process.cwd(), 'noop.js'));
  let mod;
  try {
    mod = req('dbcube');
  } catch (e) {
    throw new Error(
      "No se pudo cargar 'dbcube' desde tu proyecto. Instálalo con `npm install dbcube`.\n" + e.message
    );
  }
  ormRef = mod;
  return mod;
}

const { loadCubeForeigns } = require('./cubes');

const connections = new Map(); // name -> Database

function getDb(name) {
  if (connections.has(name)) return connections.get(name);
  const mod = orm();
  let db;
  if (mod.dbcube && typeof mod.dbcube.database === 'function') {
    db = mod.dbcube.database(name);
  } else if (mod.Dbcube) {
    const inst = new mod.Dbcube();
    db = inst.database(name);
  } else if (typeof mod.database === 'function') {
    db = mod.database(name);
  } else {
    throw new Error("La API de 'dbcube' no expone database(); actualiza dbcube.");
  }
  connections.set(name, db);
  return db;
}

/** Ejecuta SQL crudo (o un command document de Mongo) y devuelve filas. */
async function raw(name, query, params = []) {
  const db = getDb(name);
  const res = await db.raw(query, params);
  return Array.isArray(res) ? res : (res && res.data) || res || [];
}

// ──────────────────────────────────────────────────────────────────────────
// INTROSPECCIÓN (portada de cli/src/commands/run/pull.js — queries verificadas)
// ──────────────────────────────────────────────────────────────────────────
const SYS_PREFIX = /^(dbcube_|sqlite_|pg_|system\.)/i;

function inferMongoType(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'double';
  if (typeof v === 'boolean') return 'boolean';
  if (v instanceof Date) return 'timestamp';
  if (Array.isArray(v) || (v && typeof v === 'object')) return 'json';
  return 'varchar';
}

async function introspect(name, motor, cwd = process.cwd()) {
  const m = String(motor).toLowerCase();
  const tables = {}; // t -> { columns:[], fks:{col:{table,column}}, pk:[] }

  if (m === 'sqlite') {
    const rows = await raw(name, `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'dbcube_%'`);
    for (const r of rows) {
      const t = r.name;
      const cols = await raw(name, `PRAGMA table_info(${t})`);
      const fkRows = await raw(name, `PRAGMA foreign_key_list(${t})`);
      const fks = {};
      for (const fk of fkRows) fks[fk.from] = { table: fk.table, column: fk.to || 'id' };
      tables[t] = {
        fks,
        pk: cols.filter(c => c.pk > 0).map(c => c.name),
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
      };
    }
  } else if (m === 'mysql') {
    const cols = await raw(name, `SELECT TABLE_NAME tn, COLUMN_NAME cn, DATA_TYPE dt, CHARACTER_MAXIMUM_LENGTH len, NUMERIC_PRECISION np, NUMERIC_SCALE ns, IS_NULLABLE nullable, COLUMN_DEFAULT dv, COLUMN_KEY ck, EXTRA extra, COLUMN_TYPE ct FROM information_schema.columns WHERE table_schema = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION`);
    const fkRows = await raw(name, `SELECT TABLE_NAME tn, COLUMN_NAME cn, REFERENCED_TABLE_NAME rt, REFERENCED_COLUMN_NAME rc FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`);
    for (const c of cols) {
      const t = c.tn;
      if (SYS_PREFIX.test(t)) continue;
      tables[t] = tables[t] || { columns: [], fks: {}, pk: [] };
      let enumValues = null;
      if (c.dt === 'enum' && c.ct) enumValues = [...String(c.ct).matchAll(/'((?:[^']|'')*)'/g)].map(x => x[1]);
      if (c.ck === 'PRI') tables[t].pk.push(c.cn);
      tables[t].columns.push({
        name: c.cn, dataType: String(c.dt).toLowerCase(),
        length: c.len ?? (c.np != null && c.ns != null && c.dt === 'decimal' ? `${c.np},${c.ns}` : null),
        nullable: c.nullable === 'YES', defaultValue: c.dv, isPk: c.ck === 'PRI',
        autoinc: /auto_increment/i.test(c.extra || ''), enumValues,
      });
    }
    for (const fk of fkRows) { if (tables[fk.tn]) tables[fk.tn].fks[fk.cn] = { table: fk.rt, column: fk.rc }; }
  } else if (m === 'postgres' || m === 'postgresql') {
    const cols = await raw(name, `SELECT c.table_name tn, c.column_name cn, c.data_type dt, c.character_maximum_length len, c.numeric_precision np, c.numeric_scale ns, c.is_nullable nullable, c.column_default dv FROM information_schema.columns c WHERE c.table_schema = 'public' ORDER BY c.table_name, c.ordinal_position`);
    const pkRows = await raw(name, `SELECT kcu.table_name tn, kcu.column_name cn FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'`);
    const fkRows = await raw(name, `SELECT kcu.table_name tn, kcu.column_name cn, ccu.table_name rt, ccu.column_name rc FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`);
    const pks = new Set(pkRows.map(r => `${r.tn}.${r.cn}`));
    for (const c of cols) {
      const t = c.tn;
      if (SYS_PREFIX.test(t)) continue;
      tables[t] = tables[t] || { columns: [], fks: {}, pk: [] };
      const isPk = pks.has(`${t}.${c.cn}`);
      if (isPk) tables[t].pk.push(c.cn);
      tables[t].columns.push({
        name: c.cn, dataType: String(c.dt).toLowerCase(),
        length: c.len ?? (c.np != null && c.ns != null && /numeric|decimal/.test(c.dt) ? `${c.np},${c.ns}` : null),
        nullable: c.nullable === 'YES', defaultValue: c.dv, isPk,
        autoinc: /nextval\(/.test(c.dv || ''), enumValues: null,
      });
    }
    for (const fk of fkRows) { if (tables[fk.tn]) tables[fk.tn].fks[fk.cn] = { table: fk.rt, column: fk.rc }; }
  } else if (m === 'mongodb' || m === 'mongo') {
    const listRes = await raw(name, JSON.stringify({ listCollections: 1, nameOnly: true }));
    const batch = listRes?.[0]?.cursor?.firstBatch ?? [];
    const collections = batch.map(c => c.name).filter(n => n && !SYS_PREFIX.test(n));
    for (const coll of collections) {
      const findRes = await raw(name, JSON.stringify({ find: coll, limit: 50 }));
      const docs = findRes?.[0]?.cursor?.firstBatch ?? [];
      const fields = new Map();
      for (const doc of docs) {
        for (const [k, v] of Object.entries(doc)) {
          if (k === '_id') continue;
          let f = fields.get(k);
          if (!f) { f = { types: new Set(), seen: 0, nullSeen: false }; fields.set(k, f); }
          f.seen++;
          if (v === null) { f.nullSeen = true; continue; }
          f.types.add(inferMongoType(v));
        }
      }
      tables[coll] = {
        fks: {}, pk: ['_id'],
        columns: [{ name: '_id', dataType: 'objectid', length: null, nullable: false, defaultValue: null, isPk: true, autoinc: false, enumValues: null },
          ...[...fields.entries()].map(([n, f]) => {
            const types = [...f.types];
            return { name: n, dataType: types.length === 1 ? types[0] : 'json', length: null,
              nullable: f.nullSeen || f.seen < docs.length, defaultValue: null, isPk: false, autoinc: false, enumValues: null };
          })],
      };
    }
  } else {
    throw new Error('Motor no soportado por Studio: ' + motor);
  }

  // Fusiona las FKs declaradas en los .cube (fuente de intención). La constraint
  // física de la base gana; el .cube rellena las que la base no tenga.
  const cubeFks = loadCubeForeigns(cwd);
  for (const [tn, t] of Object.entries(tables)) {
    const declared = cubeFks[tn];
    if (!declared) continue;
    t.fks = t.fks || {};
    for (const [col, ref] of Object.entries(declared)) {
      if (!t.fks[col] && t.columns.some(c => c.name === col)) t.fks[col] = ref;
    }
  }

  return Object.entries(tables).map(([tn, t]) => ({ name: tn, ...t }));
}

// Cache corto de introspección por base (evita martillar information_schema).
const introCache = new Map();
async function introspectCached(name, motor, cwd) {
  const hit = introCache.get(name);
  if (hit && Date.now() - hit.at < 15000) return hit.tables;
  const tables = await introspect(name, motor, cwd);
  introCache.set(name, { at: Date.now(), tables });
  return tables;
}

// ──────────────────────────────────────────────────────────────────────────
// CRUD (vía query builder del ORM → uniforme para SQL y Mongo)
// ──────────────────────────────────────────────────────────────────────────
async function listRows(name, table, { limit = 50, offset = 0, orderBy, dir = 'ASC', filters = [] } = {}) {
  const db = getDb(name);
  let q = db.table(table);
  for (const f of filters) {
    if (f.op === 'IS NULL' || f.op === 'IS NOT NULL') q = q.where(f.column, f.op);
    else q = q.where(f.column, f.op || '=', f.value);
  }
  if (orderBy) q = q.orderBy(orderBy, String(dir).toUpperCase() === 'DESC' ? 'DESC' : 'ASC');
  const rows = await q.limit(Number(limit)).offset(Number(offset)).get();
  let total = null;
  try { total = await db.table(table).count(); } catch { /* count opcional */ }
  return { rows: rows || [], total };
}

async function insertRow(name, table, values) {
  const db = getDb(name);
  return db.table(table).insert([values]);
}

async function updateRow(name, table, pk, values) {
  const db = getDb(name);
  let q = db.table(table);
  for (const [col, val] of Object.entries(pk)) q = q.where(col, '=', val);
  return q.update(values);
}

async function deleteRow(name, table, pk) {
  const db = getDb(name);
  let q = db.table(table);
  for (const [col, val] of Object.entries(pk)) q = q.where(col, '=', val);
  return q.delete();
}

const maybeNum = (v) => (typeof v === 'string' && /^-?\d+$/.test(v) ? parseInt(v, 10) : v);

/**
 * Opciones de una llave foránea con BÚSQUEDA en servidor (no trae toda la tabla,
 * así funciona con 35k+ registros):
 *  - value → resuelve una fila exacta (para mostrar la etiqueta del valor actual).
 *  - search → filtra por la columna de etiqueta con LIKE.
 *  - sin nada → primeras `limit` filas.
 */
async function fkOptions(name, refTable, refColumn, labelColumn, opts = {}) {
  const db = getDb(name);
  const { search, value, limit = 25, motor, cwd } = opts;

  // Columnas de la tabla referenciada → para buscar por CUALQUIERA (no solo name).
  let refCols = [];
  try { const ts = await introspectCached(name, motor, cwd); const t = ts.find(x => x.name === refTable); if (t) refCols = t.columns; } catch { refCols = []; }
  const isText = (c) => /char|text|uuid|enum|string|varchar/.test(c.dataType);
  const textCols = refCols.filter(isText).map(c => c.name);
  const pkCols = refCols.filter(c => c.isPk).map(c => c.name);
  // Columnas de preview para la etiqueta legible (PK primero, luego texto, luego lo que haya).
  const preview = [];
  for (const c of pkCols) if (!preview.includes(c)) preview.push(c);
  for (const c of textCols) { if (preview.length >= 3) break; if (c !== refColumn && !preview.includes(c)) preview.push(c); }
  if (preview.length < 2) for (const c of refCols) { if (preview.length >= 2) break; if (!preview.includes(c.name)) preview.push(c.name); }
  const selCols = [...new Set([refColumn, ...preview])];

  const applyValue = (q) => q.where(refColumn, '=', maybeNum(value));
  const applySearch = (q) => q.whereGroup((g) => {
    let first = true;
    const add = (col, op, val) => { if (first) { g.where(col, op, val); first = false; } else g.orWhere(col, op, val); };
    const s = String(search);
    for (const col of textCols) add(col, 'LIKE', `%${s}%`);            // texto → LIKE
    if (/^-?\d+$/.test(s)) for (const col of [refColumn, ...pkCols]) add(col, '=', parseInt(s, 10)); // numérico → PK exacta (evita LIKE sobre int en Postgres)
    if (first) add(refColumn, '=', maybeNum(s));                        // último recurso: match exacto
  });

  const fetch = async (apply, useSel) => {
    try { let q = db.table(refTable); if (apply) q = apply(q); if (useSel) q = q.select(selCols); return (await q.limit(Number(limit)).get()) || []; }
    catch { try { let q = db.table(refTable); if (apply) q = apply(q); return (await q.limit(Number(limit)).get()) || []; } catch { return []; } }
  };

  let rows;
  if (value !== undefined && value !== null && value !== '') rows = await fetch(applyValue, true);
  else if (search) rows = await fetch(applySearch, true);
  else rows = await fetch(null, true);

  return rows.map(r => {
    const parts = preview.map(c => r[c]).filter(v => v != null && v !== '').map(String);
    return { value: r[refColumn], label: parts.length ? parts.join(' · ') : String(r[refColumn]), row: r };
  });
}

/** Fila COMPLETA de una referencia FK (para ver su JSON como en Prisma Studio). */
async function refRow(name, refTable, refColumn, value) {
  const db = getDb(name);
  try { return await db.table(refTable).where(refColumn, '=', maybeNum(value)).first(); }
  catch (e) { return { error: String(e.message) }; }
}

module.exports = { getDb, raw, introspect, introspectCached, listRows, insertRow, updateRow, deleteRow, fkOptions, refRow };
