#!/usr/bin/env node
const ui = require('../../utils/ui');
const theme = require('../../ui/theme');
const renderer = require('../../ui/renderer');
const { t } = require('../../i18n');
const { select } = require('@inquirer/prompts');
const engines = require('../../utils/engines');

// Uso: dbcube run download                       (interactivo)
//      dbcube run download query-engine          (última versión, según el manifest)
//      dbcube run download query-engine v2.1.0   (versión fijada)
const args = process.argv.slice(2);

/**
 * Descarga e instala un engine. La lógica real vive en utils/engines.js,
 * compartida con `dbcube update`: resuelve "latest" desde el manifest, instala
 * el ZIP completo (ejecutable + motor embebido) y no toca la instalación actual
 * hasta que la nueva está lista.
 */
async function downloadBinary(engineType, version) {
    const label = `${engineType} ${version}`;
    renderer.taskStart(label);

    try {
        const result = await engines.installEngine(engineType, version, {
            onProgress: (progress) => renderer.taskProgress(`${progress.percentage.toFixed(0)}%`),
            onPhase: (phase) => {
                if (phase === 'extract') renderer.taskProgress(t('update.extracting'));
            },
        });
        renderer.taskDone(`${engineType} ${result.version}`);
    } catch (error) {
        renderer.taskFail(label);
        renderer.line(`  ${theme.dim(error.message)}`);
        process.exit(1);
    }
}

function unsupported(engineType) {
    ui.error(t('download.unsupported', { engine: engineType }), [
        t('download.availableEngines', { list: Object.keys(engines.ENGINE_PREFIX).join(', ') }),
    ]);
    process.exit(1);
}

async function interactiveMode() {
    renderer.section(t('download.title'));

    const engineType = await select({
        message: t('download.selectEngine'),
        choices: Object.keys(engines.ENGINE_PREFIX).map((name) => ({ name, value: name })),
    });

    const version = await select({
        message: t('download.selectVersion'),
        choices: [{ name: t('download.latest'), value: 'latest' }],
    });

    await downloadBinary(engineType, version);
}

async function main() {
    if (args.length === 0) {
        await interactiveMode();
    } else if (args.length === 1) {
        const engineType = args[0];
        if (!engines.ENGINE_PREFIX[engineType]) unsupported(engineType);
        renderer.section(t('download.title'));
        await downloadBinary(engineType, 'latest');
    } else if (args.length === 2) {
        const [engineType, version] = args;
        if (!engines.ENGINE_PREFIX[engineType]) unsupported(engineType);
        renderer.section(t('download.title'));
        await downloadBinary(engineType, version);
    } else {
        ui.error(t('download.tooManyArgs'));
        renderer.line(theme.dim(t('download.usage')));
        for (const usage of [
            'dbcube run download',
            'dbcube run download schema-engine',
            'dbcube run download schema-engine v2.1.0',
        ]) {
            renderer.line(`  ${theme.name(usage)}`);
        }
        renderer.blank();
        process.exit(1);
    }
}

main().catch(ui.handleError);
