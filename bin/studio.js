#!/usr/bin/env node
'use strict';
const { spawn } = require('child_process');
const { start } = require('../src/server');

function arg(flag, def) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('-') ? process.argv[i + 1] : def;
}
const hasFlag = (f) => process.argv.includes(f);

function openBrowser(target) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', target] : [target];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* best effort */ }
}

(async () => {
  const C = { c: '\x1b[36m', g: '\x1b[32m', d: '\x1b[90m', b: '\x1b[1m', x: '\x1b[0m' };
  try {
    const info = await start({
      port: Number(arg('--port', process.env.DBCUBE_STUDIO_PORT || 9944)),
      host: arg('--host', '127.0.0.1'),
    });
    console.log('');
    console.log(`  ${C.c}${C.b}🧊 Dbcube Studio${C.x}`);
    console.log(`  ${C.d}─────────────────────────────${C.x}`);
    console.log(`  ${C.g}▲${C.x}  Running at   ${C.b}${info.url}${C.x}`);
    console.log(`  ${C.d}   Databases:  ${info.databases.map(d => `${d.name} (${d.type})`).join(', ')}${C.x}`);
    console.log(`  ${C.d}   Press Ctrl+C to stop${C.x}`);
    console.log('');
    if (!hasFlag('--no-open')) openBrowser(info.url);
  } catch (e) {
    console.error(`\n  \x1b[31m✖ No se pudo iniciar Dbcube Studio:${C.x} ${e.message}\n`);
    console.error(`  ${C.d}Asegúrate de correrlo dentro de un proyecto con dbcube.config.js y \`dbcube\` instalado.${C.x}\n`);
    process.exit(1);
  }
})();
