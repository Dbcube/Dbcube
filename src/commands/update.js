#!/usr/bin/env node
const ui = require('../utils/ui');
const theme = require('../ui/theme');
const renderer = require('../ui/renderer');
const { t } = require('../i18n');
const engines = require('../utils/engines');

const BINARIES = ['query-engine', 'schema-engine'];

/**
 * Actualiza un engine. El progreso se dibuja en la ÚNICA línea viva del
 * renderer (nada de spinners paralelos que se pisen entre sí).
 *
 * La instalación (descarga, extracción completa y sustitución segura) vive en
 * utils/engines.js, compartida con `run download`.
 */
async function updateBinary(engineType, remoteVersion) {
    const label = `${engineType} ${remoteVersion}`;
    renderer.taskStart(label);

    try {
        await engines.installEngine(engineType, remoteVersion, {
            onProgress: (progress) => renderer.taskProgress(`${progress.percentage.toFixed(0)}%`),
            onPhase: (phase) => {
                if (phase === 'extract') renderer.taskProgress(t('update.extracting'));
            },
        });
        renderer.taskDone(label);
        return true;
    } catch (error) {
        renderer.taskFail(label);
        renderer.line(`  ${theme.dim(error.message)}`);
        return false;
    }
}

async function main() {
    const binDir = engines.getBinDir();

    renderer.section(t('update.title'));

    const updates = [];

    for (const engineType of BINARIES) {
        renderer.taskStart(engineType);
        try {
            const prefix = engines.ENGINE_PREFIX[engineType];
            const localVersion = engines.getLocalVersion(binDir, prefix);
            const remoteVersion = await engines.fetchLatestVersion(engineType);

            // Una versión al día puede estar mal instalada: el CLI 2.1.0 dejaba el
            // query-engine sin su motor embebido. Eso también cuenta como pendiente.
            const newer = engines.isNewerVersion(localVersion, remoteVersion);
            const missing = localVersion && !newer ? engines.missingEngineFiles(binDir, prefix) : [];
            const needsUpdate = newer || missing.length > 0;

            updates.push({ engineType, localVersion, remoteVersion, needsUpdate });

            renderer.release();
            let label;
            if (newer) {
                label = t('update.available', {
                    engine: engineType,
                    local: localVersion || t('update.notInstalled'),
                    remote: remoteVersion,
                });
            } else if (missing.length > 0) {
                label = t('update.incomplete', {
                    engine: engineType,
                    version: localVersion,
                    missing: missing.join(', '),
                });
            } else {
                label = t('update.current', { engine: engineType, version: localVersion });
            }
            renderer.line(needsUpdate ? theme.name(label) : theme.dim(label));
        } catch (error) {
            renderer.release();
            renderer.line(theme.warn(t('update.checkFailed', { engine: engineType, message: error.message })));
        }
    }

    const pending = updates.filter((u) => u.needsUpdate);

    if (pending.length === 0) {
        renderer.blank();
        renderer.line(theme.ok(t('update.upToDate')));
        renderer.blank();
        return;
    }

    renderer.section(t('update.updating'));

    let successCount = 0;
    let failCount = 0;

    for (const update of pending) {
        const ok = await updateBinary(update.engineType, update.remoteVersion);
        if (ok) successCount++;
        else failCount++;
    }

    renderer.blank();
    if (failCount === 0) {
        renderer.line(theme.ok(t('update.done', { count: successCount })));
        renderer.blank();
    } else if (successCount > 0) {
        renderer.line(theme.warn(t('update.partial', { ok: successCount, total: pending.length })));
        renderer.blank();
        process.exit(1);
    } else {
        renderer.line(theme.fail(t('update.none')));
        renderer.blank();
        process.exit(1);
    }
}

main().catch(ui.handleError);
