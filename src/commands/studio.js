const path = require('path');
const chalk = require('chalk');
const { createRequire } = require('module');
const { spawn } = require('child_process');
const ConfigFileUtils = require('./../../utils/ConfigFileUtils');
const ui = require('./../../utils/ui');

/**
 * dbcube studio [--port 9944] [--host 127.0.0.1] [--no-open]
 * Levanta Dbcube Studio: una GUI local para explorar y editar tus bases de
 * datos (tablas, CRUD, llaves foráneas, triggers, esquema, migraciones).
 *
 * Studio es un paquete SEPARADO (`@dbcube/studio`) que se instala aparte
 * (`npm install -D @dbcube/studio`). El CLI solo lo invoca; NO lo empaqueta.
 */
function resolveStudio() {
  // 1) El paquete instalado en el proyecto del usuario (lo normal).
  try {
    const req = createRequire(path.join(process.cwd(), 'noop.js'));
    return require(req.resolve('@dbcube/studio'));
  } catch (_) { /* no instalado en el proyecto */ }
  // 2) Instalado junto al CLI (resolución estándar).
  try { return require('@dbcube/studio'); } catch (_) { /* nope */ }
  // 3) Desarrollo dentro del monorepo (paquete hermano).
  try { return require(path.join(__dirname, '../../../studio/src/server.js')); } catch (_) { /* nope */ }
  return null;
}

function studioNotInstalled() {
  console.log('');
  console.log(`  ${chalk.yellow.bold('Dbcube Studio no está instalado.')}`);
  console.log('');
  console.log(`  ${chalk.gray('Instálalo una vez en tu proyecto:')}`);
  console.log(`    ${chalk.white('npm install -D @dbcube/studio')}`);
  console.log('');
  console.log(`  ${chalk.gray('Luego ejecútalo con:')} ${chalk.white('npx dbcube studio')}`);
  console.log(`  ${chalk.gray('O sin instalar nada:')}   ${chalk.white('npx @dbcube/studio')}`);
  console.log('');
  process.exit(1);
}

function openBrowser(target) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', target] : [target];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch (_) { /* best effort */ }
}

function flag(name, def) {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('-') ? process.argv[i + 1] : def;
}

async function main() {
  try {
    const databases = await ConfigFileUtils.getConfiguredDatabases();
    if (!databases || !databases.length) {
      ui.error('No configured databases found in dbcube.config.js.');
      process.exit(1);
    }

    const studio = resolveStudio();
    if (!studio || typeof studio.start !== 'function') return studioNotInstalled();
    const { start } = studio;
    const info = await start({
      cwd: process.cwd(),
      databases,
      port: Number(flag('--port', process.env.DBCUBE_STUDIO_PORT || 9944)),
      host: flag('--host', '127.0.0.1'),
    });

    console.log('');
    console.log(`  ${chalk.cyan.bold('🧊 Dbcube Studio')}`);
    console.log(`  ${chalk.gray('─────────────────────────────')}`);
    console.log(`  ${chalk.green('▲')}  Running at   ${chalk.bold(info.url)}`);
    console.log(`  ${chalk.gray('   Databases:  ')}${info.databases.map(d => `${d.name} (${d.type})`).join(', ')}`);
    console.log(`  ${chalk.gray('   Press Ctrl+C to stop')}`);
    console.log('');

    if (!process.argv.includes('--no-open')) openBrowser(info.url);
  } catch (error) {
    ui.handleError(error);
  }
}

main().catch(ui.handleError);
