'use strict';

/**
 * Descarga e instalación de los engines de Rust — compartido por
 * `dbcube update` y `dbcube run download`.
 *
 * Antes cada comando tenía su propia copia de esta lógica, y las dos fallaban
 * de la misma forma:
 *
 *  - Extraían SOLO la primera entrada del ZIP. El ZIP del query-engine trae
 *    además el motor embebido (`query-engine-embedded-*.{dll,so,dylib}` y el
 *    addon `query-engine-node-*.node`), que se descartaba: sin él, cada consulta
 *    iba por el daemon TCP en vez de ejecutarse dentro del propio proceso.
 *  - Elegían el ejecutable POR POSICIÓN. Si el ZIP trae una librería primero,
 *    se instalaba la librería como ejecutable (SIGSEGV al lanzarla). core ya
 *    corrigió esto eligiendo por nombre; aquí se aplica el mismo criterio.
 *  - Borraban el engine instalado ANTES de descargar el nuevo: una descarga
 *    fallida dejaba el proyecto sin engine.
 *  - Daban la descarga por terminada al acabar la respuesta HTTP, no cuando el
 *    fichero terminaba de escribirse, así que la extracción podía leer un ZIP a
 *    medio volcar.
 *  - `run download <engine>` sin versión pedía un asset `-latest-` que no existe
 *    en las releases (404 siempre). La versión vigente sale del manifest.
 */

const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const os = require('os');
const unzipper = require('unzipper');

const ENGINE_PREFIX = {
    'query-engine': 'query',
    'schema-engine': 'schema',
};

const MANIFEST_URLS = {
    'query-engine': 'https://raw.githubusercontent.com/Dbcube/binaries/main/query-engines.json',
    'schema-engine': 'https://raw.githubusercontent.com/Dbcube/binaries/main/schema-engines.json',
};

const RELEASE_BASE = 'https://github.com/Dbcube/binaries/releases/download';

const PLATFORM_MAP = { win32: 'windows', linux: 'linux', darwin: 'macos' };
const ARCH_MAP = { x64: 'x64', arm64: 'arm64' };

function getPlatformInfo() {
    const platform = PLATFORM_MAP[process.platform];
    const arch = ARCH_MAP[process.arch];
    if (!platform || !arch) {
        throw new Error(`Plataforma no soportada: ${process.platform} ${process.arch}`);
    }
    return { platform, arch };
}

/** Mismo orden de búsqueda que core (EmbeddedEngine.findFile / Binary). */
function getBinDir(cwd = process.cwd()) {
    const candidates = [
        path.resolve(cwd, '.dbcube', 'bin'),
        path.resolve(cwd, 'node_modules', '.dbcube', 'bin'),
    ];
    for (const dir of candidates) {
        try {
            fs.mkdirSync(dir, { recursive: true });
            return dir;
        } catch {
            continue;
        }
    }
    const fallback = path.join(os.tmpdir(), '.dbcube', 'bin');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
}

/** Normaliza '2.1.0' | 'v2.1.0' -> 'v2.1.0'. */
function toTag(version) {
    return String(version).startsWith('v') ? String(version) : `v${version}`;
}

/** Librerías del motor embebido: se instalan con su propio nombre, sin versión. */
function isEmbeddedLib(basename) {
    return /-(embedded|node)-/.test(basename) || /\.(so|dll|dylib|node)$/i.test(basename);
}

function executableName(prefix, tag, platform, arch) {
    const base = `${prefix}-engine-${tag}-${platform}-${arch}`;
    return platform === 'windows' ? `${base}.exe` : base;
}

/** Versión instalada de un engine, leída del nombre del ejecutable (null si no hay). */
function getLocalVersion(binDir, prefix) {
    try {
        const pattern = new RegExp(`^${prefix}-engine-(v\\d+\\.\\d+\\.\\d+)-`);
        for (const f of fs.readdirSync(binDir)) {
            if (isEmbeddedLib(f)) continue;
            const m = f.match(pattern);
            if (m) return m[1];
        }
    } catch { /* no existe el directorio */ }
    return null;
}

/**
 * Ficheros que faltan para que la instalación de un engine esté completa.
 * El query-engine necesita, además del ejecutable, el motor embebido (addon napi
 * y librería FFI) con los nombres exactos que busca core/EmbeddedEngine. Una
 * instalación hecha con el CLI 2.1.0 tiene el ejecutable pero no esto.
 */
function missingEngineFiles(binDir, prefix, { platform, arch } = getPlatformInfo()) {
    const missing = [];
    if (!getLocalVersion(binDir, prefix)) missing.push(`${prefix}-engine (ejecutable)`);
    if (prefix === 'query') {
        const ext = platform === 'windows' ? 'dll' : platform === 'macos' ? 'dylib' : 'so';
        for (const name of [
            `query-engine-node-${platform}-${arch}.node`,
            `query-engine-embedded-${platform}-${arch}.${ext}`,
        ]) {
            if (!fs.existsSync(path.join(binDir, name))) missing.push(name);
        }
    }
    return missing;
}

/** true si remote es estrictamente más nueva que local. */
function isNewerVersion(localVersion, remoteVersion) {
    if (!localVersion) return true;
    const a = localVersion.replace(/^v/, '').split('.').map(Number);
    const b = remoteVersion.replace(/^v/, '').split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        if (b[i] > a[i]) return true;
        if (b[i] < a[i]) return false;
    }
    return false;
}

/** GET con redirecciones. Devuelve la respuesta 200 o rechaza. */
function request(url, { timeoutMs = 30000, redirects = 5 } = {}) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('http://') ? http : https;
        const req = client.get(url, (res) => {
            if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                res.resume();
                if (redirects <= 0) return reject(new Error('Demasiadas redirecciones'));
                const next = new URL(res.headers.location, url).toString();
                return request(next, { timeoutMs, redirects: redirects - 1 }).then(resolve, reject);
            }
            if (res.statusCode !== 200) {
                res.resume();
                const err = new Error(`HTTP ${res.statusCode}: ${url}`);
                err.statusCode = res.statusCode;
                return reject(err);
            }
            resolve(res);
        });
        req.setTimeout(timeoutMs, () => req.destroy(new Error('Tiempo de espera agotado en la descarga')));
        req.on('error', reject);
    });
}

/** Versión vigente de un engine según el manifest público (primera entrada). */
async function fetchLatestVersion(engineType, { manifestUrl } = {}) {
    const url = manifestUrl || MANIFEST_URLS[engineType];
    if (!url) throw new Error(`Engine no soportado: ${engineType}`);
    const res = await request(url);
    let body = '';
    for await (const chunk of res) body += chunk;
    const versions = JSON.parse(body);
    if (!Array.isArray(versions) || !versions[0] || !versions[0].version) {
        throw new Error(`Manifest sin versiones: ${url}`);
    }
    return toTag(versions[0].version);
}

/**
 * Descarga a disco. Resuelve cuando el fichero está COMPLETAMENTE escrito
 * (evento 'finish' del stream de escritura), no cuando acaba la respuesta.
 */
async function downloadFile(url, outputPath, onProgress) {
    const res = await request(url);
    const total = parseInt(res.headers['content-length'] || '0', 10);
    let received = 0;

    await new Promise((resolve, reject) => {
        const file = fs.createWriteStream(outputPath);
        res.on('data', (chunk) => {
            received += chunk.length;
            if (total > 0 && onProgress) {
                onProgress({ downloaded: received, total, percentage: (received / total) * 100 });
            }
        });
        res.on('error', reject);
        file.on('error', reject);
        file.on('finish', resolve);
        res.pipe(file); // pipe respeta la contrapresión; file.write a pelo no
    }).catch((err) => {
        safeUnlink(outputPath);
        throw err;
    });

    const written = fs.statSync(outputPath).size;
    if (total > 0 && written !== total) {
        safeUnlink(outputPath);
        throw new Error(`Descarga incompleta: ${written} de ${total} bytes`);
    }
}

/**
 * Extrae el ZIP en un directorio de preparación. El ejecutable es la ÚNICA
 * entrada que no es una librería embebida, esté donde esté dentro del ZIP.
 * Devuelve { executable, libs } con rutas dentro de stageDir.
 */
function extractToStage(zipPath, stageDir) {
    return new Promise((resolve, reject) => {
        const executables = [];
        const libs = [];
        const writes = [];

        fs.createReadStream(zipPath)
            .pipe(unzipper.Parse())
            .on('entry', (entry) => {
                const base = path.basename(entry.path);
                if (entry.type !== 'File' || !base || base.startsWith('.')) {
                    entry.autodrain();
                    return;
                }
                const target = path.join(stageDir, base);
                (isEmbeddedLib(base) ? libs : executables).push(target);
                writes.push(new Promise((res, rej) => {
                    const out = fs.createWriteStream(target);
                    out.on('finish', res);
                    out.on('error', rej);
                    entry.on('error', rej);
                    entry.pipe(out);
                }));
            })
            .on('error', reject)
            .on('close', () => {
                Promise.all(writes).then(() => {
                    if (executables.length === 0) {
                        return reject(new Error('El ZIP no contiene ningún ejecutable (solo librerías): ZIP mal empaquetado'));
                    }
                    if (executables.length > 1) {
                        return reject(new Error(`El ZIP contiene varios ejecutables: ${executables.map((p) => path.basename(p)).join(', ')}`));
                    }
                    resolve({ executable: executables[0], libs });
                }, reject);
            });
    });
}

function safeUnlink(p) {
    try { fs.unlinkSync(p); } catch { /* ya no existe o está bloqueado */ }
}

/** Ficheros de un engine en binDir: ejecutables versionados, libs y restos. */
function engineFiles(binDir, prefix) {
    try {
        return fs.readdirSync(binDir).filter((f) => f.startsWith(`${prefix}-engine-`));
    } catch {
        return [];
    }
}

/**
 * Sustituye la instalación de un engine por lo preparado en stage.
 *
 * En Windows no se puede BORRAR una .dll/.node/.exe cargada por otro proceso
 * (p. ej. un daemon vivo), pero sí RENOMBRARLA. Por eso lo viejo se aparta con
 * un sufijo `.old-<ts>` antes de mover lo nuevo, y después se intenta borrar;
 * si sigue en uso se queda apartado y se limpia en la próxima instalación.
 */
function swapIntoBinDir({ binDir, prefix, stage, executableTarget }) {
    const stamp = Date.now();

    // Restos de instalaciones anteriores que no se pudieron borrar entonces.
    for (const f of engineFiles(binDir, prefix)) {
        if (/\.old-\d+$/.test(f)) safeUnlink(path.join(binDir, f));
    }

    const moved = [];
    for (const f of engineFiles(binDir, prefix)) {
        if (/\.old-\d+$/.test(f)) continue;
        const from = path.join(binDir, f);
        const aside = `${from}.old-${stamp}`;
        fs.renameSync(from, aside);
        moved.push(aside);
    }

    const installed = [];
    try {
        const exeDest = path.join(binDir, executableTarget);
        fs.renameSync(stage.executable, exeDest);
        if (process.platform !== 'win32') fs.chmodSync(exeDest, 0o755);
        installed.push(exeDest);

        for (const lib of stage.libs) {
            const dest = path.join(binDir, path.basename(lib));
            fs.renameSync(lib, dest);
            installed.push(dest);
        }
    } catch (err) {
        // Deshacer: quitar lo nuevo y devolver lo viejo a su sitio.
        for (const p of installed) safeUnlink(p);
        for (const aside of moved) {
            try { fs.renameSync(aside, aside.replace(/\.old-\d+$/, '')); } catch { /* seguirá apartado */ }
        }
        throw err;
    }

    for (const aside of moved) safeUnlink(aside);
    return installed;
}

/**
 * Descarga e instala un engine. Nada del engine actual se toca hasta que el ZIP
 * nuevo está descargado y extraído entero sin errores.
 *
 * @param {string} engineType 'query-engine' | 'schema-engine'
 * @param {string} version    'latest' | '2.1.0' | 'v2.1.0'
 * @returns {Promise<{ version: string, executable: string, libs: string[] }>}
 */
async function installEngine(engineType, version = 'latest', options = {}) {
    const prefix = ENGINE_PREFIX[engineType];
    if (!prefix) throw new Error(`Engine no soportado: ${engineType}`);

    const { platform, arch } = options.platformInfo || getPlatformInfo();
    const binDir = options.binDir || getBinDir();
    const tag = version === 'latest'
        ? await fetchLatestVersion(engineType, { manifestUrl: options.manifestUrl })
        : toTag(version);

    const zipName = `${prefix}-engine-${tag}-${platform}-${arch}.zip`;
    const url = options.zipUrl || `${options.releaseBase || RELEASE_BASE}/${prefix}-engine/${zipName}`;

    // La preparación vive DENTRO de binDir, no en os.tmpdir(): renameSync no
    // cruza unidades (EXDEV), y es habitual tener el temporal en C: y el
    // proyecto en otra. El prefijo con punto no casa con `<prefix>-engine-*`.
    const work = fs.mkdtempSync(path.join(binDir, `.tmp-${prefix}-`));
    const zipPath = path.join(work, zipName);
    const stageDir = path.join(work, 'stage');
    fs.mkdirSync(stageDir);

    try {
        if (options.onPhase) options.onPhase('download', tag);
        await downloadFile(url, zipPath, options.onProgress);

        if (options.onPhase) options.onPhase('extract', tag);
        const stage = await extractToStage(zipPath, stageDir);

        const installed = swapIntoBinDir({
            binDir,
            prefix,
            stage,
            executableTarget: executableName(prefix, tag, platform, arch),
        });

        return {
            version: tag,
            executable: installed[0],
            libs: installed.slice(1),
        };
    } finally {
        fs.rmSync(work, { recursive: true, force: true });
    }
}

module.exports = {
    ENGINE_PREFIX,
    MANIFEST_URLS,
    getPlatformInfo,
    getBinDir,
    getLocalVersion,
    isNewerVersion,
    missingEngineFiles,
    isEmbeddedLib,
    executableName,
    fetchLatestVersion,
    downloadFile,
    extractToStage,
    installEngine,
};
