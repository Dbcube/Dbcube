const chalk = require('chalk');
const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');
const { selectDatabases, parseDbSelection } = require('./../../../utils/selectDatabases');
const ui = require('./../../../utils/ui');

/**
 * dbcube run seeder:add [name] [--all | --database <name>]
 * Si hay varias bases configuradas, deja elegir interactivamente sobre cuál(es)
 * sembrar (o --all / --database <name> para saltarse el selector).
 */
async function main() {
  try {
    // `rest` excluye los valores de --database/-d para no confundirlos con el
    // nombre posicional del seeder.
    const { rest } = parseDbSelection(process.argv.slice(2));
    const seederName = rest.find(a => !a.startsWith('-'));

    const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();
    const targetDatabases = await selectDatabases(configuredDatabases, { actionLabel: 'seed' });

    if (targetDatabases.length === 0) {
      console.log(`\n${chalk.yellow('No database selected.')} ${chalk.gray('Nothing to do.')}\n`);
      return;
    }

    for (const config of targetDatabases) {
      const schema = new Schema(config.name);
      await schema.executeSeeders(seederName);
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
