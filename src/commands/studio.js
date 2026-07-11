const path = require('path');
const chalk = require('chalk');
const { spawn } = require('child_process');
const ConfigFileUtils = require('./../../utils/ConfigFileUtils');
const ui = require('./../../utils/ui');

/**
 * dbcube studio [--port 9944] [--host 127.0.0.1] [--no-open]
 * Levanta Dbcube Studio: una GUI local para explorar y editar tus bases de
 * datos (tablas, CRUD, llaves foráneas, triggers, esquema, migraciones).
 */
function resolveStudio() {
  // Publicado: @dbcube/studio es dependencia del CLI. En el monorepo: hermano.
  try { return require('@dbcube/studio'); }
  catch (_) { return require(path.join(__dirname, '../../../studio/src/server.js')); }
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

    const { start } = resolveStudio();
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
