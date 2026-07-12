'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const url = require('url');
const data = require('./data');
const schema = require('./schema');
const store = require('./store');
const { loadDatabases } = require('./config');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

function send(res, status, body, headers = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json' : (headers['Content-Type'] || 'text/plain'), ...headers });
  res.end(payload);
}
function ok(res, obj) { send(res, 200, obj); }
function fail(res, e, status = 500) { send(res, status, { error: String(e && e.message || e) }); }

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
  });
}

function serveStatic(req, res) {
  let p = decodeURIComponent(url.parse(req.url).pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file)) {
    // SPA fallback
    return send(res, 200, fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')), { 'Content-Type': MIME['.html'] });
  }
  send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
}

async function triggers(name, type) {
  const m = String(type).toLowerCase();
  try {
    if (m === 'postgres' || m === 'postgresql')
      return await data.raw(name, `SELECT trigger_name name, event_manipulation event, event_object_table "table", action_timing timing, action_statement statement FROM information_schema.triggers WHERE trigger_schema='public' ORDER BY event_object_table, trigger_name`);
    if (m === 'mysql')
      return await data.raw(name, `SELECT TRIGGER_NAME name, EVENT_MANIPULATION event, EVENT_OBJECT_TABLE 'table', ACTION_TIMING timing, ACTION_STATEMENT statement FROM information_schema.triggers WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY EVENT_OBJECT_TABLE, TRIGGER_NAME`);
    if (m === 'sqlite') {
      const rows = await data.raw(name, `SELECT name, tbl_name 'table', sql statement FROM sqlite_master WHERE type='trigger'`);
      return rows.map(r => ({ name: r.name, table: r.table, event: '', timing: '', statement: r.statement }));
    }
  } catch (e) { return { error: String(e.message) }; }
  return [];
}

function seeders(cwd, db) {
  const out = [];
  const parse = (p) => {
    let t; try { t = fs.readFileSync(p, 'utf8'); } catch { return; }
    const dbm = (t.match(/@database\s*\(\s*["']([^"']+)["']/) || [])[1];
    if (db && dbm && dbm !== db) return;
    const table = (t.match(/@table\s*\(\s*["']([^"']+)["']/) || [])[1] || path.basename(p).replace(/\.seeder\.cube$/, '');
    const fm = t.match(/@fields\s*\(([^)]*)\)/);
    const fields = fm ? [...fm[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]) : [];
    const dm = t.match(/@dataset\s*\(([\s\S]*)\)\s*;/);
    const rowCount = dm ? (dm[1].match(/\(/g) || []).length : 0;
    out.push({ file: path.basename(p), table, fields, rowCount });
  };
  const walk = (d) => { let e; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const x of e) { const p = path.join(d, x.name); if (x.isDirectory()) { if (x.name !== 'node_modules') walk(p); } else if (x.name.endsWith('.seeder.cube')) parse(p); } };
  walk(path.join(cwd, 'dbcube'));
  return out;
}

function migrations(cwd) {
  const out = { applied: [], files: [] };
  try {
    const mig = path.join(cwd, 'dbcube', 'migrations.json');
    if (fs.existsSync(mig)) out.applied = JSON.parse(fs.readFileSync(mig, 'utf8')).applied || [];
  } catch { /* ignore */ }
  try {
    const dir = path.join(cwd, 'dbcube');
    if (fs.existsSync(dir)) out.files = fs.readdirSync(dir).filter(f => f.endsWith('.alter.cube'));
  } catch { /* ignore */ }
  return out;
}

async function handleApi(req, res, parts, query, cwd, databases) {
  // parts: ['api', ...]
  const [, section, name, sub, table, subsub] = parts;
  if (section === 'databases') return ok(res, databases);

  // Consulta CRUZADA entre bases: evalúa JS con db('name')/gdb sobre TODAS las
  // bases configuradas (SQL + Mongo vía el ORM). Es una herramienta local sobre
  // tus propias bases, por eso el eval es aceptable (como la consola SQL).
  if (section === 'cross' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const dbFn = (n) => data.getDb(n);
      const gdb = { database: (n) => data.getDb(n) };
      const fn = new AsyncFunction('db', 'gdb', 'databases', b.code || '');
      const out = await fn(dbFn, gdb, databases.map((d) => d.name));
      const rows = Array.isArray(out) ? out : (out && typeof out === 'object' ? [out] : (out == null ? [] : [{ value: out }]));
      const columns = rows.length && rows[0] && typeof rows[0] === 'object' ? Object.keys(rows[0]) : [];
      return ok(res, { rows, columns, count: rows.length });
    } catch (e) { return ok(res, { error: String(e.message) }); }
  }

  // Consultas guardadas (a nivel proyecto) con grupos/subcarpetas.
  if (section === 'queries') {
    if (name === 'folder') {
      if (req.method === 'POST') { const b = await readBody(req); return ok(res, store.createFolder(cwd, b.path)); }
      if (req.method === 'PATCH') { const b = await readBody(req); return ok(res, store.renameFolder(cwd, b.path, b.newPath)); }
      if (req.method === 'DELETE') return ok(res, store.deleteFolder(cwd, query.path));
    } else if (name) {
      if (req.method === 'PATCH') return ok(res, store.updateQuery(cwd, name, await readBody(req)));
      if (req.method === 'DELETE') return ok(res, store.removeQuery(cwd, name));
    } else {
      if (req.method === 'GET') return ok(res, store.list(cwd));
      if (req.method === 'POST') return ok(res, store.saveQuery(cwd, await readBody(req)));
    }
  }

  if (section === 'db' && name) {
    if (sub === 'tables' && !table) return ok(res, await data.introspect(name, typeOf(databases, name), cwd));
    if (sub === 'tables' && table && !subsub) {
      const all = await data.introspect(name, typeOf(databases, name), cwd);
      const t = all.find(x => x.name === table);
      return t ? ok(res, t) : fail(res, 'tabla no encontrada', 404);
    }
    if (sub === 'tables' && table && subsub === 'rows') {
      if (req.method === 'GET') {
        const filters = query.filters ? JSON.parse(query.filters) : [];
        return ok(res, await data.listRows(name, table, { limit: query.limit, offset: query.offset, orderBy: query.orderBy, dir: query.dir, filters }));
      }
      const body = await readBody(req);
      if (req.method === 'POST') return ok(res, await data.insertRow(name, table, body.values || {}));
      if (req.method === 'PATCH') return ok(res, await data.updateRow(name, table, body.pk || {}, body.values || {}));
      if (req.method === 'DELETE') return ok(res, await data.deleteRow(name, table, body.pk || {}));
    }
    if (sub === 'fk-options') return ok(res, await data.fkOptions(name, query.table, query.column, query.label, { search: query.search, value: query.value, limit: query.limit, motor: typeOf(databases, name), cwd }));
    if (sub === 'ref') return ok(res, await data.refRow(name, query.table, query.column, query.value));
    if (sub === 'query' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const out = await data.raw(name, b.sql, []);
        const rows = Array.isArray(out) ? out : (out && typeof out === 'object' ? [out] : []);
        const columns = rows.length && rows[0] && typeof rows[0] === 'object' ? Object.keys(rows[0]) : [];
        // Editabilidad: SELECT de UNA sola tabla (sin JOIN) con PK presente en el resultado.
        let source = null, pk = [], fks = {}, colMeta = {}, editable = false;
        const sql = String(b.sql || '');
        const m = /\bfrom\s+["'`[]?([A-Za-z_][\w$]*)/i.exec(sql);
        if (m && /^\s*select\b/i.test(sql) && !/\bjoin\b/i.test(sql)) {
          source = m[1];
          try {
            const tables = await data.introspectCached(name, typeOf(databases, name), cwd);
            const t = tables.find((x) => x.name === source);
            if (t) {
              pk = t.pk || []; fks = t.fks || {};
              for (const c of t.columns) colMeta[c.name] = { dataType: c.dataType, enumValues: c.enumValues, isPk: c.isPk };
              editable = pk.length > 0 && pk.every((p) => columns.includes(p));
            }
          } catch { /* sin metadata → resultado de solo lectura */ }
        }
        return ok(res, { rows, columns, count: rows.length, source, pk, fks, colMeta, editable });
      } catch (e) { return ok(res, { error: String(e.message) }); }
    }
    if (sub === 'triggers') return ok(res, await triggers(name, typeOf(databases, name)));
    if (sub === 'seeders') {
      if (!table && req.method === 'GET') return ok(res, seeders(cwd, name));
      if (table === 'run' && req.method === 'POST') { const b = await readBody(req); return ok(res, await schema.runSeeder(cwd, name, b.name)); }
      if (table && table !== 'run' && req.method === 'GET') return ok(res, schema.readSeeder(cwd, table));
      if (!table && req.method === 'POST') { const b = await readBody(req); return ok(res, schema.saveSeeder(cwd, name, b.table, b.fields, b.rows, b.file)); }
    }
    if (sub === 'cube-triggers') {
      if (table === 'apply' && req.method === 'POST') return ok(res, await schema.applyTriggers(cwd, name));
      if (req.method === 'GET') return ok(res, schema.listCubeTriggers(cwd, name));
      if (req.method === 'POST') { const b = await readBody(req); return ok(res, schema.saveTrigger(cwd, name, b.table, b.triggers, b.file)); }
    }
    if (sub === 'migrations') return ok(res, migrations(cwd));
    if (sub === 'schema') {
      // Visualizer: GET /api/db/:name/schema
      if (!table && req.method === 'GET') {
        const tables = await data.introspect(name, typeOf(databases, name), cwd);
        const edges = [];
        for (const t of tables) for (const [col, fk] of Object.entries(t.fks || {})) edges.push({ from: t.name, fromColumn: col, to: fk.table, toColumn: fk.column });
        return ok(res, { tables, edges });
      }
      // Crear tabla: POST /api/db/:name/schema/table  { meta, columns }
      if (table === 'table' && !subsub && req.method === 'POST') {
        const b = await readBody(req);
        return ok(res, await schema.createTable(cwd, name, b.meta || {}, b.columns || []));
      }
      // Eliminar tabla: DELETE /api/db/:name/schema/table/:table
      if (table === 'table' && subsub && req.method === 'DELETE') {
        return ok(res, await schema.dropTable(cwd, name, subsub, typeOf(databases, name)));
      }
      // Aplicar alter: POST /api/db/:name/schema/alter  { table, directives, label }
      if (table === 'alter' && req.method === 'POST') {
        const b = await readBody(req);
        return ok(res, await schema.applyAlter(cwd, name, b.table, b.directives || [], b.label));
      }
      // Vista previa (sin aplicar): POST /api/db/:name/schema/preview
      if (table === 'preview' && req.method === 'POST') {
        const b = await readBody(req);
        const content = b.kind === 'table'
          ? schema.genTableCube(name, (b.meta || {}).name, (b.meta || {}).description, b.columns || [])
          : schema.genAlterCube(name, b.table, b.directives || []);
        return ok(res, { content });
      }
    }
    if (sub === 'raw' && req.method === 'POST') {
      const body = await readBody(req);
      return ok(res, await data.raw(name, body.query, body.params || []));
    }
  }
  return fail(res, 'ruta no encontrada', 404);
}

function typeOf(databases, name) {
  const d = databases.find(x => x.name === name);
  if (!d) throw new Error("Base de datos '" + name + "' no está en dbcube.config.js");
  return d.type;
}

function findFreePort(start, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    let port = start;
    const tryPort = () => {
      const tester = net.createServer();
      tester.once('error', (err) => {
        tester.close();
        if (err.code === 'EADDRINUSE' && port < start + 50) { port++; tryPort(); }
        else reject(err);
      });
      tester.once('listening', () => tester.close(() => resolve(port)));
      tester.listen(port, host);
    };
    tryPort();
  });
}

async function start(options = {}) {
  const cwd = options.cwd || process.cwd();
  const host = options.host || '127.0.0.1';
  const startPort = options.port || 9944;
  const databases = options.databases && options.databases.length ? options.databases : loadDatabases(cwd);
  if (!databases.length) throw new Error('No hay bases de datos en dbcube.config.js');

  const server = http.createServer(async (req, res) => {
    try {
      const parsed = url.parse(req.url, true);
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts[0] === 'api') return await handleApi(req, res, parts, parsed.query, cwd, databases);
      return serveStatic(req, res);
    } catch (e) { fail(res, e); }
  });

  const port = await findFreePort(startPort, host);
  await new Promise((r) => server.listen(port, host, r));
  return { server, port, host, databases, url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}` };
}

module.exports = { start };
