'use strict';
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

/** Parser mínimo de .env (sin dependencias); no pisa variables ya definidas. */
function loadEnv(cwd) {
  for (const file of ['.env', '.env.local']) {
    const p = path.join(cwd, file);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const k = m[1];
      let v = m[2].replace(/^["']|["']$/g, '');
      if (process.env[k] === undefined) process.env[k] = v;
    }
  }
}

function readDatabasesFromConfig(cwd) {
  const cjs = path.join(cwd, 'dbcube.config.cjs');
  const js = path.join(cwd, 'dbcube.config.js');
  const file = fs.existsSync(cjs) ? cjs : js;
  if (!fs.existsSync(file)) {
    throw new Error('No se encontró dbcube.config.js en ' + cwd);
  }
  const req = createRequire(path.join(cwd, 'noop.js'));
  try { delete req.cache[req.resolve(file)]; } catch { /* bundled */ }
  const mod = req(file);
  const fn = (mod && mod.default) || mod;
  let captured = {};
  const configObj = { set: (c) => { captured = c || {}; } };
  if (typeof fn === 'function') fn(configObj);
  else if (fn && fn.databases) captured = fn;
  return captured.databases || {};
}

/**
 * Devuelve las bases configuradas como [{ name, type }].
 * Muchos proyectos exportan la config solo bajo NODE_ENV; si la primera lectura
 * viene vacía y NODE_ENV no estaba fijado, se reintenta con 'local'.
 */
function loadDatabases(cwd = process.cwd()) {
  loadEnv(cwd);
  let dbs = readDatabasesFromConfig(cwd);
  if (Object.keys(dbs).length === 0 && !process.env.NODE_ENV) {
    process.env.NODE_ENV = 'local';
    dbs = readDatabasesFromConfig(cwd);
  }
  return Object.entries(dbs).map(([name, cfg]) => ({
    name,
    type: (cfg && cfg.type) || 'unknown',
  }));
}

module.exports = { loadDatabases };
