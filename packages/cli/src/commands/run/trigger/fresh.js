const chalk = require('chalk');
const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');
const { selectDatabases } = require('./../../../utils/selectDatabases');
const ui = require('./../../../utils/ui');

/**
 * dbcube run trigger:fresh [--all | --database <name>]
 * Si hay varias bases configuradas, deja elegir interactivamente sobre cuál(es)
 * recrear los triggers (o --all / --database <name> para saltarse el selector).
 */
async function main() {
  try {
    const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();
    const targetDatabases = await selectDatabases(configuredDatabases, { actionLabel: 'recreate triggers on' });

    if (targetDatabases.length === 0) {
      console.log(`\n${chalk.yellow('No database selected.')} ${chalk.gray('Nothing to do.')}\n`);
      return;
    }

    for (const config of targetDatabases) {
      const schema = new Schema(config.name);
      await schema.executeTriggers();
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
