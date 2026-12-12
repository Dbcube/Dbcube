'use strict';

const fs = require('fs');
const path = require('path');
const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('../../utils/ConfigFileUtils');
const ui = require('../../utils/ui');
const theme = require('../../ui/theme');
const renderer = require('../../ui/renderer');
const reporter = require('../../ui/reporter');
const { t } = require('../../i18n');
const { loadHistory, saveHistory } = require('./lib');

/**
 * dbcube migrate:rollback — Revierte el último lote aplicado de migraciones
 * .alter.cube usando las directivas inversas guardadas al aplicarlas.
 */
async function main() {
    const history = loadHistory();
    if (history.applied.length === 0 || history.lastBatch === 0) {
        renderer.blank();
        renderer.line(theme.warn(t('rollback.nothing')));
        renderer.blank();
        return;
    }

    const batch = history.lastBatch;
    const toRevert = history.applied.filter(a => a.batch === batch);

    const blocked = toRevert.filter(a => !a.reverse);
    if (blocked.length > 0) {
        ui.error(
            t('rollback.cannot', { batch }),
            [
                ...blocked.map(b => t('rollback.irreversibleFile', { file: b.file })),
                t('rollback.manualHint'),
            ]
        );
        process.exit(1);
    }

    renderer.section(t('rollback.rolling', { batch }));

    const cubesDir = path.join(process.cwd(), 'dbcube');
    const tempFiles = [];

    try {
        // Escribimos los archivos inversos (orden inverso: el último aplicado se
        // revierte primero).
        for (const entry of [...toRevert].reverse()) {
            const tempName = `__rollback_${Date.now()}_${entry.file}`;
            const tempPath = path.join(cubesDir, tempName);
            fs.writeFileSync(tempPath, entry.reverse, 'utf8');
            tempFiles.push({ tempName, tempPath, entry });
        }

        const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();

        reporter.setDatabaseTypes(
            Object.fromEntries(configuredDatabases.map(d => [d.name, d.type]))
        );

        for (const config of configuredDatabases) {
            const schema = new Schema(config.name);
            try {
                await schema.executeAlters(tempFiles.map(f => f.tempName));
            } catch (e) {
                if (!String(e.message).includes('no .alter.cube files')) throw e;
            }
        }

        // Quitamos del historial las entradas revertidas.
        history.applied = history.applied.filter(a => a.batch !== batch);
        history.lastBatch = history.applied.reduce((max, a) => Math.max(max, a.batch), 0);
        saveHistory(history);

        renderer.line(theme.ok(t('rollback.done', { batch })));
        renderer.line(theme.dim(t('rollback.updateCubes')));
        renderer.blank();
    } finally {
        for (const file of tempFiles) {
            try { fs.unlinkSync(file.tempPath); } catch { /* already gone */ }
        }
    }
}

main().catch(ui.handleError);
