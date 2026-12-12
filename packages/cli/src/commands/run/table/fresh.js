'use strict';

const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');
const { selectDatabases } = require('./../../../utils/selectDatabases');
const ui = require('./../../../utils/ui');
const theme = require('./../../../ui/theme');
const renderer = require('./../../../ui/renderer');
const reporter = require('./../../../ui/reporter');
const { t } = require('./../../../i18n');

/**
 * dbcube run table:fresh [--seeder] [--force] [--all | --database <name>]
 * DESTRUCTIVO: dropea y recrea todas las tablas desde los .table.cube.
 * Si hay varias bases configuradas, deja elegir interactivamente sobre cuál(es)
 * aplicar (o --all / --database <name> para saltarse el selector).
 * Pide confirmación ESCRITA (el nombre de la base de datos) salvo con --force.
 */
async function confirmDestruction(databases) {
  const { input } = require('@inquirer/prompts');

  renderer.blank();
  renderer.line(theme.fail(theme.title(t('fresh.destructive'))));
  renderer.blank();
  renderer.line(theme.name(t('fresh.willDrop')));
  renderer.line(theme.fail(t('fresh.dataLost')));
  for (const db of databases) {
    renderer.line(`  ${theme.strong(db.name)} ${theme.dim(`(${db.type})`)}`);
  }
  renderer.blank();
  renderer.line(theme.dim(t('fresh.useRefresh', { command: 'npx dbcube run table:refresh' })));
  renderer.blank();

  const expected = databases.length === 1 ? databases[0].name : 'all';
  const answer = await input({
    message: t('fresh.confirm', { name: expected }),
  });

  return answer.trim() === expected;
}

async function main() {
  try {
    const args = process.argv.slice(2);
    const runSeeders = args.includes('--seeder');
    const force = args.includes('--force') || args.includes('-y') || args.includes('--yes');

    const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();

    // Elegir sobre qué base(s) correr (selector interactivo si hay más de una).
    const targetDatabases = await selectDatabases(configuredDatabases, {
      actionLabel: 'FRESH (drop & recreate)',
      nonInteractive: force,
    });

    if (targetDatabases.length === 0) {
      renderer.blank();
      renderer.line(theme.warn(t('fresh.noDatabase')));
      renderer.blank();
      process.exit(0);
    }

    if (!force) {
      if (!process.stdin.isTTY) {
        ui.error(t('fresh.needsConfirm'), [t('fresh.nonInteractive', { flag: '--force' })]);
        process.exit(1);
      }
      const confirmed = await confirmDestruction(targetDatabases);
      if (!confirmed) {
        ui.aborted();
        process.exit(0);
      }
    }

    // Para que la cabecera muestre "tienda (postgresql)".
    reporter.setDatabaseTypes(
      Object.fromEntries(targetDatabases.map((d) => [d.name, d.type]))
    );

    for (const config of targetDatabases) {
      const schema = new Schema(config.name);
      await schema.freshTables();
      if (runSeeders) {
        await schema.executeSeeders();
      }
    }
  } catch (error) {
    if (error.name === 'ExitPromptError') {
      ui.aborted();
      process.exit(0);
    }
    ui.handleError(error);
  }
}

main().catch(ui.handleError);
