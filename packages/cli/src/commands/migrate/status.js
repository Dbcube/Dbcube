'use strict';

const path = require('path');
const ui = require('../../utils/ui');
const theme = require('../../ui/theme');
const renderer = require('../../ui/renderer');
const { t } = require('../../i18n');
const { loadHistory, hashFile, collectAlterFiles } = require('./lib');

/**
 * dbcube migrate:status — Muestra las migraciones .alter.cube aplicadas y pendientes.
 */
async function main() {
    const history = loadHistory();
    const files = collectAlterFiles();
    const appliedByFile = new Map(history.applied.map(a => [a.file, a]));

    renderer.section(t('migrate.statusTitle'));

    if (history.applied.length === 0 && files.length === 0) {
        renderer.line(theme.dim(t('migrate.none')));
        renderer.blank();
        return;
    }

    if (history.applied.length > 0) {
        renderer.line(theme.dim(t('migrate.applied')));
        for (const a of history.applied) {
            const reversible = a.reverse ? t('migrate.reversible') : t('migrate.irreversible');
            renderer.line(
                `  ${theme.ok('OK')}  ${theme.name(a.file)}  ${theme.dim(`batch ${a.batch} — ${a.applied_at} — ${reversible}`)}`
            );
        }
    }

    const pending = [];
    const modified = [];
    for (const f of files) {
        const base = path.basename(f);
        const applied = appliedByFile.get(base);
        if (!applied) pending.push(base);
        else if (applied.hash !== hashFile(f)) modified.push(base);
    }

    if (pending.length > 0) {
        renderer.blank();
        renderer.line(theme.dim(t('migrate.pending')));
        for (const p of pending) {
            renderer.line(`  ${theme.warn('--')}  ${theme.name(p)}`);
        }
        renderer.blank();
        renderer.line(theme.dim(t('migrate.applyWith', { command: 'npx dbcube run table:alter' })));
    } else {
        renderer.blank();
        renderer.line(theme.ok(t('alter.noPending')));
    }

    if (modified.length > 0) {
        renderer.blank();
        renderer.line(theme.fail(t('migrate.modified')));
        for (const m of modified) {
            renderer.line(`  ${theme.fail('!')}   ${theme.name(m)} ${theme.dim(t('migrate.modifiedHint'))}`);
        }
    }

    renderer.blank();
}

main().catch(ui.handleError);
