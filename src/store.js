'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Consultas guardadas del Studio, con GRUPOS/SUBCARPETAS, persistidas en:
 *   .dbcube/studio/queries.json  → { folders: string[], queries: [...] }
 * Cada folder es una ruta "A/B/C". Cada query lleva `folder` (ruta o "").
 */
const file = (cwd) => path.join(cwd, '.dbcube', 'studio', 'queries.json');

function read(cwd) {
  try {
    const raw = JSON.parse(fs.readFileSync(file(cwd), 'utf8'));
    if (Array.isArray(raw)) return { folders: [], queries: raw };            // migración v1
    return { folders: raw.folders || [], queries: raw.queries || [] };
  } catch { return { folders: [], queries: [] }; }
}
function write(cwd, d) {
  const f = file(cwd);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(d, null, 2));
}
function ensureFolder(d, p) {
  if (!p) return;
  let acc = '';
  for (const part of p.split('/')) { acc = acc ? acc + '/' + part : part; if (!d.folders.includes(acc)) d.folders.push(acc); }
}

function list(cwd) { return read(cwd); }

function saveQuery(cwd, q) {
  const d = read(cwd);
  const id = q.id || ('q' + Date.now().toString(36));
  const item = {
    id,
    name: String(q.name || 'Untitled').slice(0, 80),
    db: q.db || null,
    sql: String(q.sql || ''),
    folder: String(q.folder || ''),
    updatedAt: new Date().toISOString(),
  };
  const i = d.queries.findIndex((x) => x.id === id);
  if (i >= 0) d.queries[i] = item; else d.queries.unshift(item);
  ensureFolder(d, item.folder);
  write(cwd, d);
  return item;
}

function updateQuery(cwd, id, patch) {
  const d = read(cwd);
  const q = d.queries.find((x) => x.id === id);
  if (!q) throw new Error('Query not found');
  if (patch.name != null) q.name = String(patch.name).slice(0, 80);
  if (patch.sql != null) q.sql = String(patch.sql);
  if (patch.folder != null) { q.folder = String(patch.folder); ensureFolder(d, q.folder); }
  q.updatedAt = new Date().toISOString();
  write(cwd, d);
  return q;
}

function removeQuery(cwd, id) {
  const d = read(cwd);
  d.queries = d.queries.filter((x) => x.id !== id);
  write(cwd, d);
  return { ok: true };
}

function createFolder(cwd, p) {
  const d = read(cwd);
  ensureFolder(d, String(p || '').trim());
  write(cwd, d);
  return { ok: true, folders: d.folders };
}

function renameFolder(cwd, oldPath, newPath) {
  const d = read(cwd);
  const under = (f) => f === oldPath || f.startsWith(oldPath + '/');
  d.folders = [...new Set(d.folders.map((f) => under(f) ? newPath + f.slice(oldPath.length) : f))];
  for (const q of d.queries) if (under(q.folder)) q.folder = newPath + q.folder.slice(oldPath.length);
  write(cwd, d);
  return { ok: true };
}

function deleteFolder(cwd, p) {
  const d = read(cwd);
  const under = (f) => f === p || f.startsWith(p + '/');
  d.folders = d.folders.filter((f) => !under(f));
  for (const q of d.queries) if (under(q.folder)) q.folder = '';   // reparent a root (sin perder queries)
  write(cwd, d);
  return { ok: true };
}

module.exports = { list, saveQuery, updateQuery, removeQuery, createFolder, renameFolder, deleteFolder };
