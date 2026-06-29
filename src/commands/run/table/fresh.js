const chalk = require('chalk');
const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');
const { selectDatabases } = require('./../../../utils/selectDatabases');
const ui = require('./../../../utils/ui');

/**
 * dbcube run table:fresh [--seeder] [--force] [--all | --database <name>]
 * DESTRUCTIVO: dropea y recrea todas las tablas desde los .table.cube.
 * Si hay varias bases configuradas, deja elegir interactivamente sobre cuál(es)
 * aplicar (o --all / --database <name> para saltarse el selector).
 * Pide confirmación ESCRITA (el nombre de la base de datos) salvo con --force.
 */
async function confirmDestruction(databases) {
  const { input } = require('@inquirer/prompts');

  console.log('');
  console.log(`  ${chalk.bgRed.white.bold(' ⚠ DESTRUCTIVE OPERATION ')}`);
  console.log('');
  console.log(`  ${chalk.red('table:fresh will DROP and recreate ALL tables.')}`);
  console.log(`  ${chalk.red.bold('ALL DATA WILL BE PERMANENTLY LOST')} in:`);
  for (const db of databases) {
    console.log(`    ${chalk.yellow('•')} ${chalk.bold(db.name)} ${chalk.gray(`(${db.type})`)}`);
  }
  console.log('');
  console.log(`  ${chalk.gray('To update schemas WITHOUT losing data use:')} ${chalk.white('npx dbcube run table:refresh')}`);
  console.log('');

  const expected = databases.length === 1 ? databases[0].name : 'all';
  const answer = await input({
    message: `Type ${chalk.bold(expected)} to confirm (anything else aborts):`,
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
    // Con --force se asume no interactivo: usa --all/--database o todas.
    const targetDatabases = await selectDatabases(configuredDatabases, {
      actionLabel: 'FRESH (drop & recreate)',
      nonInteractive: force,
    });

    if (targetDatabases.length === 0) {
      console.log(`\n${chalk.yellow('No database selected.')} ${chalk.gray('Nothing to do.')}\n`);
      process.exit(0);
    }

    if (!force) {
      if (!process.stdin.isTTY) {
        console.error(`\n${chalk.red('❌ table:fresh is destructive and needs confirmation.')}`);
        console.error(`${chalk.gray('Non-interactive environment detected — pass')} ${chalk.white('--force')} ${chalk.gray('to proceed (e.g. in CI).')}\n`);
        process.exit(1);
      }
      const confirmed = await confirmDestruction(targetDatabases);
      if (!confirmed) {
        console.log(`\n${chalk.yellow('Aborted.')} ${chalk.gray('No changes were made.')}\n`);
        process.exit(0);
      }
    }

    for (const config of targetDatabases) {
      const schema = new Schema(config.name);
      await schema.freshTables();
      if (runSeeders) {
        await schema.executeSeeders();
      }
    }
  } catch (error) {
    if (error.name === 'ExitPromptError') {
      console.log(`\n${chalk.yellow('Aborted.')} ${chalk.gray('No changes were made.')}\n`);
      process.exit(0);
    }
    ui.handleError(error);
  }
}

main().catch(ui.handleError);
