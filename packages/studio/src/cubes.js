'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Lee las llaves foráneas declaradas en los archivos `.table.cube` del proyecto.
 * Es la fuente de INTENCIÓN de FKs de Dbcube: aunque la base física no tenga la
 * constraint (p. ej. se creó sin FKs), el `.cube` sí la define, y Studio la usa
 * para pintar relaciones en el visualizer y mostrar selects al editar.
 *
 * Devuelve: { [tableName]: { [column]: { table, column } } }  (global por nombre
 * de tabla; los nombres de tabla suelen ser únicos en un proyecto).
 */
function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); }
    else if (e.isFile() && e.name.endsWith('.table.cube')) out.push(p);
  }
}

function tableNameOf(text, file) {
  const m = text.match(/@meta\s*\(\s*\{[\s\S]*?name\s*:\s*["']([^"']+)["']/);
  if (m) return m[1];
  const t = text.match(/@table\s*\(\s*["']([^"']+)["']/);
  if (t) return t[1];
  return path.basename(file).replace(/\.table\.cube$/, '');
}

/** Encuentra cada bloque `foreign: { table; column }` y la columna que lo contiene. */
function parseForeigns(text) {
  const fks = {};
  const re = /foreign\s*:\s*\{\s*table\s*:\s*["']([^"']+)["']\s*[;,]?\s*column\s*:\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(0, m.index);
    const cols = [...before.matchAll(/([A-Za-z_]\w*)\s*:\s*\{/g)];
    const col = cols.length ? cols[cols.length - 1][1] : null;
    if (col) fks[col] = { table: m[1], column: m[2] };
  }
  return fks;
}

let cache = null; let cacheKey = null;
function loadCubeForeigns(cwd = process.cwd()) {
  if (cache && cacheKey === cwd) return cache;
  const dir = path.join(cwd, 'dbcube');
  const files = [];
  walk(dir, files);
  const map = {};
  for (const f of files) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const fks = parseForeigns(text);
    if (Object.keys(fks).length) map[tableNameOf(text, f)] = fks;
  }
  cache = map; cacheKey = cwd;
  return map;
}

function clearCache() { cache = null; cacheKey = null; }

module.exports = { loadCubeForeigns, clearCache };
