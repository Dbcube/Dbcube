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
 * dbcube run table:refresh [--all | --database <name>]
 * No destructivo. Si hay varias bases configuradas, deja elegir interactivamente
 * sobre cuál(es) aplicar (o --all / --database <name> para saltarse el selector).
 */
async function main() {
  try {
    const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();
    const targetDatabases = await selectDatabases(configuredDatabases, { actionLabel: 'refresh' });

    if (targetDatabases.length === 0) {
      renderer.blank();
      renderer.line(theme.warn(t('fresh.noDatabase')));
      renderer.blank();
      return;
    }

    // Para que la cabecera muestre "tienda (postgresql)".
    reporter.setDatabaseTypes(
      Object.fromEntries(targetDatabases.map((d) => [d.name, d.type]))
    );

    for (const config of targetDatabases) {
      const schema = new Schema(config.name);
      await schema.refreshTables();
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
