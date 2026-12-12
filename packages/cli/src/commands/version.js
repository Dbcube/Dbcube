const path = require('path');
const fs = require('fs');
const chalk = require('chalk');
const ui = require('../utils/ui');
const { missingEngineFiles } = require('../utils/engines');

/**
 * dbcube version — CLI, packages, engine binaries, and environment info.
 */
function readVersion(pkgPath) {
    try {
        return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
    } catch {
        return null;
    }
}

/**
 * package.json de un paquete instalado, buscando en node_modules desde `fromDir`
 * hacia arriba (como hace Node al resolver).
 *
 * No se usa require.resolve('<pkg>/package.json'): los paquetes de Dbcube
 * declaran `exports` y no exponen ./package.json, así que esa llamada lanza
 * ERR_PACKAGE_PATH_NOT_EXPORTED y el comando no mostraba ninguna versión.
 */
function findInstalledPackageJson(pkg, fromDir = process.cwd()) {
    let dir = path.resolve(fromDir);
    for (;;) {
        const candidate = path.join(dir, 'node_modules', ...pkg.split('/'), 'package.json');
        if (fs.existsSync(candidate)) return candidate;
        const parent = path.dirname(dir);
        if (parent === dir) return null;
        dir = parent;
    }
}

function findEngineVersions() {
    const binDir = path.join(process.cwd(), '.dbcube', 'bin');
    const engines = {};
    try {
        for (const f of fs.readdirSync(binDir)) {
            const m = f.match(/^(query-engine|schema-engine)-v([\d.]+)-/);
            if (m) engines[m[1]] = `v${m[2]}`;
        }
    } catch { /* no binaries downloaded yet */ }
    return engines;
}

async function showVersion() {
    try {
        const cliVersion = readVersion(path.join(__dirname, '../../package.json'));
        const row = (label, value, dim = false) =>
            console.log(`  ${chalk.gray(label.padEnd(16))} ${dim ? chalk.gray(value) : chalk.white(value)}`);

        console.log('');
        console.log(`  ${ui.brand('◆ DBCube CLI')} ${chalk.bold('v' + cliVersion)}`);
        console.log(`  ${chalk.gray('─'.repeat(40))}`);

        // Local package versions (when resolvable from the project)
        const localPkgs = [
            'dbcube', '@dbcube/query-builder', '@dbcube/schema-builder', '@dbcube/core',
            '@dbcube/ai', '@dbcube/vector', '@dbcube/rag',
        ];
        for (const pkg of localPkgs) {
            const pkgJson = findInstalledPackageJson(pkg);
            const v = pkgJson && readVersion(pkgJson);
            if (v) row(pkg, 'v' + v);
        }

        const engines = findEngineVersions();
        for (const [name, v] of Object.entries(engines)) {
            row(name, `${v} ${chalk.gray('(rust)')}`);
        }
        // Sin el motor embebido las consultas van por el daemon TCP: conviene verlo.
        if (engines['query-engine']) {
            const missing = missingEngineFiles(path.join(process.cwd(), '.dbcube', 'bin'), 'query');
            row('embedded engine', missing.length === 0
                ? 'installed'
                : `missing — run ${chalk.cyan('npx dbcube update')}`, missing.length === 0);
        }

        console.log(`  ${chalk.gray('─'.repeat(40))}`);
        row('node', process.version, true);
        row('platform', `${process.platform}-${process.arch}`, true);
        console.log('');
    } catch (error) {
        ui.handleError(error);
    }
}

showVersion().catch(ui.handleError);
