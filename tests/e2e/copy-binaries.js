/**
 * Copia los binarios compilados de los engines a .dbcube/bin con el nombre
 * versionado que Binary.get espera (query-engine-vX.Y.Z-<plat>-<arch>[.exe]).
 * Uso: node copy-binaries.js [version]   (default: v1.0.0)
 */
const fs = require('fs');
const path = require('path');

const version = process.argv[2] || 'v1.0.0';
const plat = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const ext = plat === 'windows' ? '.exe' : '';

const binDir = path.join(__dirname, '.dbcube', 'bin');
fs.mkdirSync(binDir, { recursive: true });

for (const engine of ['query', 'schema']) {
    const src = path.join(__dirname, '..', '..', 'engines', `${engine}-engine`, 'binaries', `${engine}-engine-${plat}-${arch}${ext}`);
    const dst = path.join(binDir, `${engine}-engine-${version}-${plat}-${arch}${ext}`);
    if (!fs.existsSync(src)) {
        console.error(`❌ No existe ${src} — compila el engine primero (ver engines/README.md)`);
        process.exit(1);
    }
    fs.copyFileSync(src, dst);
    console.log(`✅ ${path.basename(src)} → .dbcube/bin/${path.basename(dst)}`);
}
