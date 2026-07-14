'use strict';

const fs = require('fs');
const path = require('path');
const ConfigFileUtils = require('../utils/ConfigFileUtils');
const ui = require('../utils/ui');
const theme = require('../ui/theme');
const renderer = require('../ui/renderer');
const { t } = require('../i18n');

/**
 * dbcube init — Prepara un proyecto DBCube nuevo:
 * dbcube.config.js + .env + dbcube/ con una tabla de ejemplo en
 * dbcube/schema/tables/.
 */
function hasAnyCube(dir) {
    let found = false;
    const walk = (d) => {
        if (found) return;
        let entries;
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (found) break;
            const p = path.join(d, e.name);
            if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); }
            else if (e.name.endsWith('.cube')) found = true;
        }
    };
    walk(dir);
    return found;
}

async function main() {
    const root = process.cwd();
    renderer.section(t('init.title'));

    // 1. dbcube.config.(js|cjs)
    const configPath = ConfigFileUtils.getConfigPath();
    const configName = path.basename(configPath);
    if (fs.existsSync(configPath)) {
        renderer.line(`  ${theme.dim('-')}  ${theme.dim(t('init.configExists', { name: configName }))}`);
    } else {
        ConfigFileUtils.crearArchivoConfig(configPath);
        renderer.line(`  ${theme.ok('OK')}  ${theme.name(t('init.configCreated', { name: configName }))}`);
    }

    // 2. dbcube/
    const cubesDir = path.join(root, 'dbcube');
    if (!fs.existsSync(cubesDir)) {
        fs.mkdirSync(cubesDir, { recursive: true });
        renderer.line(`  ${theme.ok('OK')}  ${theme.name(t('init.dirCreated'))}`);
    } else {
        renderer.line(`  ${theme.dim('-')}  ${theme.dim(t('init.dirExists'))}`);
    }

    // 3. Tabla de ejemplo → dbcube/schema/tables/
    const tablesDir = path.join(cubesDir, 'schema', 'tables');
    const relExample = 'dbcube/schema/tables/example.table.cube';
    if (!hasAnyCube(cubesDir)) {
        fs.mkdirSync(tablesDir, { recursive: true });
        fs.writeFileSync(path.join(tablesDir, 'example.table.cube'), `@database("local");

@meta({
    name: "example";
    description: "Example table - rename or delete this file";
});

@columns({
    id: {
        type: "int";
        options: ["primary", "autoincrement"];
    };
    name: {
        type: "varchar";
        length: "255";
        options: ["not null"];
    };
    created_at: {
        type: "timestamp";
        options: ["not null"];
    };
});
`, 'utf8');
        renderer.line(`  ${theme.ok('OK')}  ${theme.name(t('init.exampleCreated', { path: relExample }))}`);
    }

    // 4. .gitignore
    const gitignorePath = path.join(root, '.gitignore');
    const entries = ['.dbcube/', 'dbcube/triggers/', 'dbcube/logs/', '.env'];
    let gitignore = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
    const missing = entries.filter(e => !gitignore.split('\n').some(l => l.trim() === e));
    if (missing.length > 0) {
        gitignore += (gitignore.endsWith('\n') || gitignore === '' ? '' : '\n') + '\n# DBCube\n' + missing.join('\n') + '\n';
        fs.writeFileSync(gitignorePath, gitignore, 'utf8');
        renderer.line(`  ${theme.ok('OK')}  ${theme.name(t('init.gitignore'))}`);
    }

    // Siguientes pasos
    renderer.blank();
    renderer.line(theme.dim(t('init.nextSteps')));
    renderer.line(`  ${theme.name('1.')} ${theme.name(t('init.step1'))}`);
    renderer.line(`  ${theme.name('2.')} ${theme.name(t('init.step2', { path: relExample }))}`);
    renderer.line(`  ${theme.name('3.')} ${theme.name(t('init.step3'))}`);
    renderer.line(`  ${theme.name('4.')} ${theme.name(t('init.step4'))}`);
    renderer.blank();
}

main().catch(ui.handleError);
