'use strict';
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

/**
 * Lee las bases configuradas del `dbcube.config.js` del proyecto.
 *
 * IMPORTANTE: no cargamos .env por nuestra cuenta. El propio dbcube.config.js
 * hace su `require('dotenv').config(...)` por rama (NODE_ENV), exactamente como
 * cuando corre la app o el ORM. Si Studio precargara .env/.env.local, dotenv
 * (que NO sobreescribe variables ya definidas) dejaría fijados valores de una
 * rama equivocada (p. ej. la BD local) y el ORM conectaría a la base incorrecta.
 */
function readDatabasesFromConfig(cwd) {
  const cjs = path.join(cwd, 'dbcube.config.cjs');
  const js = path.join(cwd, 'dbcube.config.js');
  const file = fs.existsSync(cjs) ? cjs : js;
  if (!fs.existsSync(file)) {
    throw new Error('No se encontró dbcube.config.js en ' + cwd);
  }
  // Resolver require/dotenv desde el proyecto del usuario.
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

/** Devuelve las bases configuradas como [{ name, type }]. */
function loadDatabases(cwd = process.cwd()) {
  const dbs = readDatabasesFromConfig(cwd);
  const list = Object.entries(dbs).map(([name, cfg]) => ({
    name,
    type: (cfg && cfg.type) || 'unknown',
  }));
  if (!list.length) {
    throw new Error(
      'dbcube.config.js no exportó ninguna base de datos. Tu config depende de NODE_ENV ' +
      '(local/development/production): asegúrate de que NODE_ENV esté seteado (normalmente en tu .env) ' +
      'antes de ejecutar Studio, igual que para tu app.'
    );
  }
  return list;
}

module.exports = { loadDatabases };
