'use strict';

const ui = require('../utils/ui');
const theme = require('../ui/theme');
const renderer = require('../ui/renderer');
const { t } = require('../i18n');

/**
 * Ayuda del CLI. La estructura es DATOS y las descripciones son claves i18n,
 * así `dbcube help --es` sale en español sin duplicar el layout.
 */

const SECTIONS = [
  ['help.section.project', [
    ['init', 'help.init'],
    ['generate', 'help.generate'],
    ['validate', 'help.validate'],
    ['doctor', 'help.doctor'],
    ['dev', 'help.dev'],
    ['studio', 'help.studio'],
  ]],
  ['help.section.database', [
    ['database:create', 'help.databaseCreate'],
    ['run database:create:config', 'help.databaseCreateConfig'],
    ['run database:create:physical', 'help.databaseCreatePhysical'],
  ]],
  ['help.section.tables', [
    ['run table:fresh', 'help.tableFresh'],
    ['run table:refresh', 'help.tableRefresh'],
    ['run table:alter', 'help.tableAlter'],
  ]],
  ['help.section.migrations', [
    ['migrate:status', 'help.migrateStatus'],
    ['migrate:rollback', 'help.migrateRollback'],
    ['run pull [database]', 'help.pull'],
  ]],
  ['help.section.seedersTriggers', [
    ['run seeder:add', 'help.seederAdd'],
    ['run trigger:fresh', 'help.triggerFresh'],
  ]],
  ['help.section.binaries', [
    ['update', 'help.update'],
    ['run download <engine> [ver]', 'help.download'],
  ]],
  ['help.section.utility', [
    ['version, -v', 'help.version'],
    ['help, -h', 'help.help'],
  ]],
];

const FILES = [
  ['dbcube/*.table.cube', 'help.fileTable'],
  ['dbcube/*.alter.cube', 'help.fileAlter'],
  ['dbcube/*.seeder.cube', 'help.fileSeeder'],
  ['dbcube/*.trigger.cube', 'help.fileTrigger'],
  ['dbcube.config.js', 'help.fileConfig'],
];

const EXAMPLES = [
  ['help.exSetup', 'npx dbcube database:create'],
  ['help.exFresh', 'npx dbcube run table:fresh'],
  ['help.exAlter', 'npx dbcube run table:alter'],
  ['help.exSeed', 'npx dbcube run seeder:add'],
  ['help.exSpanish', 'npx dbcube run table:alter --es'],
];

/** Ancho de la columna izquierda (comando), para alinear las descripciones. */
function columnWidth(rows) {
  return rows.reduce((max, [left]) => Math.max(max, left.length), 0) + 2;
}

async function showHelp() {
  try {
    renderer.blank();
    renderer.line(`${theme.brand(theme.title('DBCube'))} ${theme.dim('CLI')}`);
    renderer.line(theme.dim(t('help.tagline')));

    // USAGE
    renderer.blank();
    renderer.line(theme.dim(t('help.usage')));
    renderer.line(`  ${theme.name(t('help.usageLine'))}`);

    // Comandos, alineados en una sola rejilla global.
    const allRows = SECTIONS.flatMap(([, items]) => items);
    const pad = columnWidth(allRows);

    for (const [sectionKey, items] of SECTIONS) {
      renderer.blank();
      renderer.line(theme.dim(t(sectionKey)));
      for (const [cmd, descKey] of items) {
        renderer.line(`  ${theme.brand(cmd.padEnd(pad))}${theme.name(t(descKey))}`);
      }
      if (sectionKey === 'help.section.tables') {
        renderer.line(`  ${' '.repeat(pad)}${theme.dim(t('help.tableAlterOpts'))}`);
      }
      if (sectionKey === 'help.section.binaries') {
        renderer.line(`  ${' '.repeat(pad)}${theme.dim(t('help.engines'))}`);
      }
    }

    // Estructura de archivos
    renderer.blank();
    renderer.line(theme.dim(t('help.section.files')));
    const filePad = columnWidth(FILES);
    for (const [file, descKey] of FILES) {
      renderer.line(`  ${theme.name(file.padEnd(filePad))}${theme.dim(t(descKey))}`);
    }

    // Ejemplos
    renderer.blank();
    renderer.line(theme.dim(t('help.section.examples')));
    for (const [descKey, cmd] of EXAMPLES) {
      renderer.line(`  ${theme.dim('# ' + t(descKey))}`);
      renderer.line(`  ${theme.name(cmd)}`);
    }

    // Idioma
    renderer.blank();
    renderer.line(theme.dim(t('help.langHint')));

    // Más info
    renderer.blank();
    renderer.line(theme.dim(t('help.section.more')));
    renderer.line(`  ${theme.name(t('help.docs').padEnd(16))}${theme.brand('https://github.com/Dbcube/query-builder')}`);
    renderer.line(`  ${theme.name(t('help.issues').padEnd(16))}${theme.brand('https://github.com/Dbcube/query-builder/issues')}`);
    renderer.blank();
  } catch (error) {
    ui.handleError(error);
  }
}

showHelp().catch(ui.handleError);
