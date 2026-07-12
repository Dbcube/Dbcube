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
  const dir = path.join(cwd, 'dbcube', 'cubes');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${meta.name}.table.cube`);
  if (fs.existsSync(file)) throw new Error(`Ya existe ${meta.name}.table.cube`);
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
  const dir = path.join(cwd, 'dbcube');
  fs.mkdirSync(dir, { recursive: true });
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
  // borra el .table.cube si existe (para que fresh no lo recree)
  try {
    const f1 = path.join(cwd, 'dbcube', 'cubes', `${table}.table.cube`);
    const f2 = path.join(cwd, 'dbcube', `${table}.table.cube`);
    for (const f of [f1, f2]) if (fs.existsSync(f)) fs.unlinkSync(f);
  } catch { /* opcional */ }
  clearCaches();
  return { ok: true, result };
}

module.exports = { genTableCube, genAlterCube, buildDirective, createTable, applyAlter, dropTable };
