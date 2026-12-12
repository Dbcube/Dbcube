'use strict';
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const data = require('./data');

/**
 * Editor de esquema del Studio: genera archivos .table.cube / .alter.cube con la
 * gramática EXACTA de Dbcube y los aplica con el schema-engine (vía
 * @dbcube/schema-builder, resuelto desde el proyecto del usuario). Los alters se
 * registran en dbcube/migrations.json reutilizando la lib del CLI.
 */
function requireFromProject(cwd, mod) {
  const req = createRequire(path.join(cwd, 'noop.js'));
  return require(req.resolve(mod));
}

/**
 * Carpeta de destino para cada tipo de archivo que crea el Studio. Todo el
 * source vive bajo dbcube/schema/<kind>/ (tables, seeders, triggers, alters).
 * El engine descubre los .cube recursivamente, así que la subcarpeta no afecta
 * a la ejecución; sólo organiza el proyecto. Crea la carpeta si no existe.
 */
function schemaDir(cwd, kind) {
  const dir = path.join(cwd, 'dbcube', 'schema', kind);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const q = (s) => `"${String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const arr = (a) => `[${(a || []).map(q).join(', ')}]`;

// ── Generadores ──────────────────────────────────────────────────────────────
function genColumn(c, indent = '    ') {
  const i2 = indent + '    ';
  const L = [`${indent}${c.name}: {`, `${i2}type: ${q(c.type)};`];
  if (c.length != null && c.length !== '') L.push(`${i2}length: ${q(c.length)};`);
  if (c.enumValues && c.enumValues.length) L.push(`${i2}enumValues: ${arr(c.enumValues)};`);
  if (c.defaultValue != null && c.defaultValue !== '') L.push(`${i2}defaultValue: ${q(c.defaultValue)};`);
  if (c.options && c.options.length) L.push(`${i2}options: ${arr(c.options)};`);
  if (c.foreign && c.foreign.table) {
    L.push(`${i2}foreign: {`, `${i2}    table: ${q(c.foreign.table)};`, `${i2}    column: ${q(c.foreign.column || 'id')};`, `${i2}};`);
  }
  if (c.description) L.push(`${i2}description: ${q(c.description)};`);
  L.push(`${indent}};`);
  return L.join('\n');
}

function genTableCube(db, name, description, columns) {
  const cols = columns.map((c) => genColumn(c)).join('\n');
  return [
    `@database(${q(db)});`, '',
    '@meta({', `    name: ${q(name)};`,
    description ? `    description: ${q(description)};` : null,
    '});', '',
    '@columns({', cols, '});', '',
  ].filter((x) => x != null).join('\n');
}

/** Convierte una directiva estructurada en su bloque .alter.cube. */
function buildDirective(d) {
  switch (d.kind) {
    case 'addColumn':
      return `@addColumn({\n${(d.columns || []).map((c) => genColumn(c)).join('\n')}\n});`;
    case 'deleteColumn':
      return `@deleteColumn(${q(d.column)});`;
    case 'renameColumn':
      return `@renameColumn({last: ${q(d.last)}; new: ${q(d.new)}});`;
    case 'changeName':
      return `@changeName({last: ${q(d.last)}; new: ${q(d.new)}});`;
    case 'changeType':
      return `@changeType({\n    ${d.column}: {last: ${q(d.last)}; new: ${q(d.new)}};\n});`;
    case 'changeLength':
      return `@changeLength({\n    ${d.column}: {last: ${q(d.last)}; new: ${q(d.new)}};\n});`;
    case 'changeDefault':
      return `@changeDefault({\n    ${d.column}: {last: ${q(d.last)}; new: ${q(d.new)}};\n});`;
    case 'changeOptions':
      return `@changeOptions({\n    ${d.column}: {\n        add: ${arr(d.add)};\n        remove: ${arr(d.remove)};\n    };\n});`;
    case 'changeEnumValues':
      return `@changeEnumValues({\n    ${d.column}: { values: ${arr(d.values)}; };\n});`;
    default:
      throw new Error('Directiva desconocida: ' + d.kind);
  }
}

function genAlterCube(db, table, directives) {
  return [`@database(${q(db)});`, `@table(${q(table)});`, '', directives.map(buildDirective).join('\n\n'), ''].join('\n');
}

// ── Aplicación ───────────────────────────────────────────────────────────────
function clearCaches() { try { require('./cubes').clearCache(); } catch { /* noop */ } }

async function createTable(cwd, db, meta, columns) {
  if (!meta || !meta.name || !/^[A-Za-z_]\w*$/.test(meta.name)) throw new Error('Nombre de tabla inválido');
  if (!columns || !columns.length) throw new Error('La tabla necesita al menos una columna');
  const content = genTableCube(db, meta.name, meta.description, columns);
  // Evita duplicados en CUALQUIER subcarpeta (proyectos viejos tenían los .cube
  // en dbcube/ o dbcube/cubes/): dos definiciones de la misma tabla romperían.
  if (findFileUnder(cwd, `${meta.name}.table.cube`)) throw new Error(`Ya existe ${meta.name}.table.cube`);
  const file = path.join(schemaDir(cwd, 'tables'), `${meta.name}.table.cube`);
  fs.writeFileSync(file, content);
  try {
    const { Schema } = requireFromProject(cwd, '@dbcube/schema-builder');
    const result = await new Schema(db).refreshTables();
    clearCaches();
    return { file: path.relative(cwd, file), content, result };
  } catch (e) {
    throw new Error(`Se generó ${path.basename(file)} pero falló al aplicar: ${e.message}`);
  }
}

function recordMigration(cwd, file) {
  try {
    const lib = requireFromProject(cwd, '@dbcube/cli/src/commands/migrate/lib.js');
    const history = lib.loadHistory();
    const batch = (history.lastBatch || 0) + 1;
    let reverse = null;
    try { const r = lib.buildReverse(fs.readFileSync(file, 'utf8')); reverse = r && r.reverse != null ? r.reverse : null; } catch { /* opcional */ }
    history.applied.push({ file: path.basename(file), hash: lib.hashFile(file), batch, applied_at: new Date().toISOString(), reverse });
    history.lastBatch = batch;
    lib.saveHistory(history);
  } catch { /* historial best-effort */ }
}

async function applyAlter(cwd, db, table, directives, label) {
  if (!directives || !directives.length) throw new Error('Sin cambios que aplicar');
  const content = genAlterCube(db, table, directives);
  const dir = schemaDir(cwd, 'alters');
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const safe = String(label || table).replace(/[^\w-]/g, '-').toLowerCase();
  const base = `${ts}-${safe}.alter.cube`;
  const file = path.join(dir, base);
  fs.writeFileSync(file, content);
  try {
    const { Schema } = requireFromProject(cwd, '@dbcube/schema-builder');
    const result = await new Schema(db).executeAlters([base], {});
    recordMigration(cwd, file);
    clearCaches();
    return { file: base, content, result };
  } catch (e) {
    throw new Error(`Se generó ${base} pero falló al aplicar: ${e.message}`);
  }
}

async function dropTable(cwd, db, table, motor) {
  const m = String(motor).toLowerCase();
  let stmt;
  if (/postgres/.test(m)) stmt = `DROP TABLE IF EXISTS "${table}" CASCADE`;
  else if (m === 'mysql') stmt = `DROP TABLE IF EXISTS \`${table}\``;
  else stmt = `DROP TABLE IF EXISTS "${table}"`;
  const result = /mongo/.test(m)
    ? await data.raw(db, JSON.stringify({ drop: table }))
    : await data.raw(db, stmt, []);
  // borra el .table.cube esté en la subcarpeta que esté (para que fresh no lo recree)
  try {
    const found = findFileUnder(cwd, `${table}.table.cube`);
    if (found) fs.unlinkSync(found);
  } catch { /* opcional */ }
  clearCaches();
  return { ok: true, result };
}

// ── SEEDERS ──────────────────────────────────────────────────────────────────
function seedVal(v) {
  if (v === null || v === undefined || v === '') return 'null';
  const s = String(v);
  if (/^-?\d+(\.\d+)?$/.test(s)) return s;
  if (s === 'true' || s === 'false') return s;
  return q(s);
}
function genSeederCube(db, table, fields, rows) {
  const ds = (rows || []).map((r) => `    (${fields.map((f, i) => seedVal(r[i])).join(', ')})`).join(',\n');
  return [`@database(${q(db)});`, `@table(${q(table)});`, '', `@fields(${fields.map(q).join(', ')});`, '', '@dataset(', ds, ');', ''].join('\n');
}
function splitCsv(s) {
  const out = []; let cur = '', qc = null;
  for (let i = 0; i < s.length; i++) { const c = s[i];
    if (qc) { if (c === qc) qc = null; else cur += c; }
    else if (c === '"' || c === "'") qc = c;
    else if (c === ',') { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim());
  return out.map((v) => (v === 'null' ? '' : v));
}
function parseSeeder(text) {
  const db = (text.match(/@database\s*\(\s*["']([^"']+)["']/) || [])[1] || '';
  const table = (text.match(/@table\s*\(\s*["']([^"']+)["']/) || [])[1] || '';
  const fm = text.match(/@fields\s*\(([\s\S]*?)\)\s*;/);
  const fields = fm ? [...fm[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]) : [];
  const dm = text.match(/@dataset\s*\(([\s\S]*)\)\s*;/);
  const rows = dm ? [...dm[1].matchAll(/\(([^()]*)\)/g)].map((m) => splitCsv(m[1])) : [];
  return { db, table, fields, rows };
}
// Busca un archivo por nombre base en cualquier subcarpeta de dbcube/.
function findFileUnder(cwd, basename) {
  let found = null;
  const walk = (d) => { if (found) return; let e; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const x of e) { if (found) break; const p = path.join(d, x.name); if (x.isDirectory()) { if (x.name !== 'node_modules') walk(p); } else if (x.name === basename) found = p; } };
  walk(path.join(cwd, 'dbcube'));
  return found;
}
function seederFilePath(cwd, table, file) {
  // Al editar, respeta la ubicación existente del archivo (esté donde esté).
  if (file) { const found = findFileUnder(cwd, file); if (found) return found; }
  // Nuevo seeder: bajo dbcube/schema/seeders/.
  return path.join(schemaDir(cwd, 'seeders'), `${table}.seeder.cube`);
}
function readSeeder(cwd, file) {
  const p = seederFilePath(cwd, null, file);
  return parseSeeder(fs.readFileSync(p, 'utf8'));
}
function deleteSeeder(cwd, file) {
  const p = findFileUnder(cwd, file);
  if (p) fs.unlinkSync(p);
  clearCaches();
  return { ok: true };
}
function saveSeeder(cwd, db, table, fields, rows, file) {
  if (!table || !fields || !fields.length) throw new Error('Seeder necesita tabla y campos');
  const content = genSeederCube(db, table, fields, rows || []);
  const p = seederFilePath(cwd, table, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return { file: path.basename(p), content };
}
async function runSeeder(cwd, db, name) {
  const { Schema } = requireFromProject(cwd, '@dbcube/schema-builder');
  return new Schema(db).executeSeeders(name || undefined);
}

// ── TRIGGERS (JS de Dbcube) ──────────────────────────────────────────────────
const TRIGGER_TYPES = ['beforeAdd', 'afterAdd', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'];
function genTriggerCube(db, table, triggers) {
  const blocks = (triggers || []).map((t) => `@${t.type}({
    name: ${q(t.name)};
    description: ${q(t.description || '')};
    function: ({db, oldData, newData, gdb}) => {
${(t.fn || '').replace(/\r\n/g, '\n')}
    };
});`).join('\n\n');
  return [`@database(${q(db)});`, `@table(${q(table)});`, '', blocks, ''].join('\n');
}
function parseTriggerFile(text) {
  const db = (text.match(/@database\s*\(\s*["']([^"']+)["']/) || [])[1] || '';
  const table = (text.match(/@table\s*\(\s*["']([^"']+)["']/) || [])[1] || '';
  const triggers = [];
  const re = new RegExp('@(' + TRIGGER_TYPES.join('|') + ')\\s*\\(', 'g');
  let m;
  while ((m = re.exec(text))) {
    const type = m[1];
    const rest = text.slice(m.index);
    const name = (rest.match(/name\s*:\s*["']([^"']+)["']/) || [])[1] || '';
    const description = (rest.match(/description\s*:\s*["']([^"']*)["']/) || [])[1] || '';
    // Cuerpo de la función: emparejamos llaves desde `=> {`.
    let fn = '';
    const fnm = rest.match(/function\s*:\s*\([^)]*\)\s*=>\s*\{/);
    if (fnm) {
      const bodyStart = m.index + fnm.index + fnm[0].length;
      let depth = 1, i = bodyStart;
      for (; i < text.length && depth > 0; i++) { const c = text[i]; if (c === '{') depth++; else if (c === '}') depth--; }
      fn = text.slice(bodyStart, i - 1).replace(/^\n/, '').replace(/\s+$/, '');
    }
    triggers.push({ type, name, description, fn });
  }
  return { db, table, triggers };
}
function listCubeTriggers(cwd, db) {
  const out = [];
  const walk = (d) => { let e; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const x of e) { const p = path.join(d, x.name); if (x.isDirectory()) { if (x.name !== 'node_modules') walk(p); } else if (x.name.endsWith('.trigger.cube')) { let t; try { t = fs.readFileSync(p, 'utf8'); } catch { continue; } const info = parseTriggerFile(t); if (!db || !info.db || info.db === db) out.push({ file: x.name, table: info.table, content: t, triggers: info.triggers }); } } };
  walk(path.join(cwd, 'dbcube'));
  return out;
}
function saveTrigger(cwd, db, table, triggers, file) {
  if (!table || !triggers || !triggers.length) throw new Error('Trigger necesita tabla y al menos un handler');
  const content = genTriggerCube(db, table, triggers);
  // Al editar un trigger existente, respeta su ubicación actual (recursivo).
  // Nuevo trigger: bajo dbcube/schema/triggers/.
  let p;
  if (file) {
    p = findFileUnder(cwd, path.basename(file)) || path.join(schemaDir(cwd, 'triggers'), path.basename(file));
  } else {
    p = path.join(schemaDir(cwd, 'triggers'), `${table}-${triggers[0].name}.trigger.cube`);
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return { file: path.basename(p), content };
}
async function applyTriggers(cwd, db) {
  const { Schema } = requireFromProject(cwd, '@dbcube/schema-builder');
  return new Schema(db).executeTriggers();
}
async function deleteTrigger(cwd, db, file) {
  const p = findFileUnder(cwd, file);
  if (p) fs.unlinkSync(p);
  clearCaches();
  // Re-registra los triggers restantes en el engine (des-registra el borrado).
  try { const { Schema } = requireFromProject(cwd, '@dbcube/schema-builder'); await new Schema(db).executeTriggers(); } catch { /* best effort */ }
  return { ok: true };
}

module.exports = {
  genTableCube, genAlterCube, buildDirective, createTable, applyAlter, dropTable,
  genSeederCube, parseSeeder, readSeeder, saveSeeder, runSeeder, deleteSeeder,
  genTriggerCube, TRIGGER_TYPES, listCubeTriggers, saveTrigger, applyTriggers, deleteTrigger,
};
