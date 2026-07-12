'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Consultas guardadas del Studio, persistidas en el proyecto:
 *   .dbcube/studio/queries.json
 * (viaja con el repo si lo commiteas; si no, queda local).
 */
const file = (cwd) => path.join(cwd, '.dbcube', 'studio', 'queries.json');

function list(cwd) {
  try { return JSON.parse(fs.readFileSync(file(cwd), 'utf8')); }
  catch { return []; }
}

function write(cwd, arr) {
  const f = file(cwd);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(arr, null, 2));
}

function save(cwd, q) {
  const l = list(cwd);
  const id = q.id || ('q' + Date.now().toString(36));
  const item = {
    id,
    name: String(q.name || 'Untitled').slice(0, 80),
    db: q.db || null,
    sql: String(q.sql || ''),
    updatedAt: new Date().toISOString(),
  };
  const i = l.findIndex((x) => x.id === id);
  if (i >= 0) l[i] = item; else l.unshift(item);
  write(cwd, l);
  return item;
}

function remove(cwd, id) {
  write(cwd, list(cwd).filter((x) => x.id !== id));
  return { ok: true };
}

module.exports = { list, save, remove };
