'use strict';

const fs = require('fs');
const path = require('path');
const ui = require('../utils/ui');
const theme = require('../ui/theme');
const renderer = require('../ui/renderer');
const { t } = require('../i18n');
const { CubeValidator } = require('@dbcube/schema-builder');

/**
 * dbcube validate — Valida todos los .cube de dbcube/ sin ejecutar nada.
 * Sale con código 1 si alguno es inválido (apto para CI).
 */
function collectCubeFiles(dir, acc = []) {
    if (!fs.existsSync(dir)) return acc;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!['triggers', 'logs', 'node_modules'].includes(entry.name)) collectCubeFiles(full, acc);
        } else if (entry.name.endsWith('.cube')) {
            acc.push(full);
        }
    }
    return acc;
}

async function main() {
    const cubesDir = path.join(process.cwd(), 'dbcube');
    const files = collectCubeFiles(cubesDir);

    if (files.length === 0) {
        renderer.blank();
        renderer.line(theme.warn(t('validate.noFiles')));
        renderer.blank();
        process.exit(0);
    }

    renderer.section(t('validate.title'), t('validate.count', { count: files.length }));

    const validator = new CubeValidator();
    const failures = [];

    for (const file of files) {
        const rel = path.relative(cubesDir, file);
        renderer.taskStart(rel);

        let result;
        try {
            result = validator.validateCubeFile(file);
        } catch (e) {
            result = { isValid: false, errors: [{ error: e.message, lineNumber: 1 }] };
        }

        if (result.isValid) {
            renderer.taskDone(rel);
        } else {
            renderer.taskFail(rel);
            for (const err of result.errors) {
                failures.push({
                    itemName: rel,
                    error: err.error,
                    filePath: file,
                    lineNumber: err.lineNumber,
                });
            }
        }
    }

    const failedFiles = new Set(failures.map((f) => f.itemName)).size;

    renderer.operationEnd({
        startTime: Date.now(),
        successCount: files.length - failedFiles,
        errorCount: failedFiles,
        totalProcessed: files.length,
        processedItems: [],
        operationName: 'VALIDATE',
        okKey: 'validate.valid',
        failKey: 'validate.invalid',
        databaseName: '',
        errors: failures,
    });

    if (failedFiles > 0) process.exit(1);
}

main().catch(ui.handleError);
