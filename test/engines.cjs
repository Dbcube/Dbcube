/**
 * Instalación de engines (utils/engines.js) y `dbcube version`.
 *
 * Sin red: ZIPs construidos aquí mismo y un servidor HTTP local. Cada bloque
 * cubre un fallo real del CLI 2.1.0:
 *   - solo se extraía la primera entrada del ZIP (se perdía el motor embebido);
 *   - el ejecutable se elegía por posición (una .dll primera = instalar la .dll);
 *   - el engine viejo se borraba ANTES de descargar (descarga fallida = sin engine);
 *   - la descarga se daba por buena antes de terminar de escribirse;
 *   - `run download <engine>` pedía un asset `-latest-` inexistente (404);
 *   - una instalación a la que le faltaba el motor embebido figuraba "al día";
 *   - `dbcube version` no listaba paquetes (exports bloquea require.resolve).
 *
 *   node test/engines.cjs
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const engines = require('../src/utils/engines');

let pass = 0, fail = 0;
const results = [];
async function test(name, fn) {
    try { await fn(); results.push(['✔', name]); pass++; }
    catch (e) { results.push(['✘', name, e.message]); fail++; }
}

// ── ZIP mínimo (método STORE) — Node no trae escritor de ZIP ────────────────
function makeZip(entries) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const [name, content] of entries) {
        const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
        const nameBuf = Buffer.from(name);
        const crc = zlib.crc32(data) >>> 0;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
        local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
        locals.push(local, nameBuf, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
        central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += 30 + nameBuf.length + data.length;
    }
    const cdSize = centrals.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

const PLAT = { platform: 'windows', arch: 'x64' };
const tmp = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `dbcube-cli-${label}-`));
const ls = (dir) => fs.readdirSync(dir).filter((f) => !f.startsWith('.')).sort();

// ZIP real del query-engine: ejecutable + motor embebido (addon napi + FFI)
const queryZip = (tag, { libFirst = false } = {}) => {
    const exe = [`query-engine-${tag}-windows-x64.exe`, `EXE ${tag}`];
    const libs = [
        ['query-engine-embedded-windows-x64.dll', `DLL ${tag}`],
        ['query-engine-node-windows-x64.node', `NODE ${tag}`],
    ];
    return makeZip(libFirst ? [...libs, exe] : [exe, ...libs]);
};

// ── Servidor local: assets, manifest, redirecciones y errores ───────────────
function startServer(routes) {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const route = routes[req.url];
            if (!route) { res.writeHead(404); return res.end('not found'); }
            if (route.redirect) { res.writeHead(302, { Location: route.redirect }); return res.end(); }
            if (route.truncate) {
                // Anuncia más bytes de los que manda: descarga incompleta.
                res.writeHead(200, { 'Content-Length': route.body.length + 1000 });
                res.write(route.body);
                return res.destroy();
            }
            res.writeHead(200, { 'Content-Length': route.body.length });
            // Troceado y lento a propósito: si la promesa resolviera antes de
            // escribir todo, el tamaño en disco no cuadraría.
            const body = route.body;
            let i = 0;
            const step = () => {
                if (i >= body.length) return res.end();
                res.write(body.subarray(i, i + 4096));
                i += 4096;
                setImmediate(step);
            };
            step();
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

(async () => {
    const big = Buffer.alloc(3 * 1024 * 1024, 7); // 3 MB
    const server = await startServer({
        '/query-engine/query-engine-v2.1.0-windows-x64.zip': { body: queryZip('v2.1.0') },
        '/query-engine/query-engine-v2.2.0-windows-x64.zip': { body: queryZip('v2.2.0') },
        '/query-engine/query-engine-v9.9.9-windows-x64.zip': { body: queryZip('v9.9.9', { libFirst: true }) },
        '/query-engine/query-engine-v0.0.1-windows-x64.zip': { body: makeZip([['query-engine-node-windows-x64.node', 'x']]) },
        '/query-engine/query-engine-v0.0.2-windows-x64.zip': { body: Buffer.from('esto no es un zip') },
        '/query-engine/query-engine-v0.0.3-windows-x64.zip': { body: queryZip('v0.0.3'), truncate: true },
        '/redir.zip': { redirect: '/query-engine/query-engine-v2.1.0-windows-x64.zip' },
        '/big.bin': { body: big },
        '/manifest.json': { body: Buffer.from(JSON.stringify([{ version: 'v2.2.0' }, { version: 'v2.1.0' }])) },
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const install = (binDir, version, extra = {}) => engines.installEngine('query-engine', version, {
        binDir, platformInfo: PLAT, releaseBase: base, manifestUrl: `${base}/manifest.json`, ...extra,
    });

    console.log('\nCLI — instalación de engines y dbcube version\n');

    await test('instala el ZIP completo: ejecutable versionado + motor embebido', async () => {
        const bin = tmp('full');
        const r = await install(bin, 'v2.1.0');
        assert.deepStrictEqual(ls(bin), [
            'query-engine-embedded-windows-x64.dll',
            'query-engine-node-windows-x64.node',
            'query-engine-v2.1.0-windows-x64.exe',
        ]);
        assert.strictEqual(r.version, 'v2.1.0');
        assert.strictEqual(fs.readFileSync(path.join(bin, 'query-engine-v2.1.0-windows-x64.exe'), 'utf8'), 'EXE v2.1.0');
    });

    await test('elige el ejecutable por NOMBRE aunque la librería vaya primera en el ZIP', async () => {
        const bin = tmp('order');
        await install(bin, 'v9.9.9');
        assert.strictEqual(fs.readFileSync(path.join(bin, 'query-engine-v9.9.9-windows-x64.exe'), 'utf8'), 'EXE v9.9.9');
        assert.strictEqual(fs.readFileSync(path.join(bin, 'query-engine-embedded-windows-x64.dll'), 'utf8'), 'DLL v9.9.9');
    });

    await test('"latest" se resuelve desde el manifest (no pide un asset -latest-)', async () => {
        const bin = tmp('latest');
        const r = await install(bin, 'latest');
        assert.strictEqual(r.version, 'v2.2.0');
        assert.ok(fs.existsSync(path.join(bin, 'query-engine-v2.2.0-windows-x64.exe')));
    });

    await test('acepta la versión con y sin "v"', async () => {
        const bin = tmp('tag');
        assert.strictEqual((await install(bin, '2.1.0')).version, 'v2.1.0');
    });

    await test('actualizar sustituye la versión vieja sin dejar restos', async () => {
        const bin = tmp('swap');
        await install(bin, 'v2.1.0');
        await install(bin, 'v2.2.0');
        assert.deepStrictEqual(ls(bin), [
            'query-engine-embedded-windows-x64.dll',
            'query-engine-node-windows-x64.node',
            'query-engine-v2.2.0-windows-x64.exe',
        ]);
        assert.strictEqual(fs.readFileSync(path.join(bin, 'query-engine-node-windows-x64.node'), 'utf8'), 'NODE v2.2.0');
        assert.strictEqual(engines.getLocalVersion(bin, 'query'), 'v2.2.0');
        assert.deepStrictEqual(fs.readdirSync(bin).filter((f) => f.startsWith('.tmp-')), [], 'quedó un directorio temporal');
    });

    await test('no toca a los ficheros del otro engine', async () => {
        const bin = tmp('other');
        fs.writeFileSync(path.join(bin, 'schema-engine-v2.1.0-windows-x64.exe'), 'SCHEMA');
        await install(bin, 'v2.1.0');
        assert.strictEqual(fs.readFileSync(path.join(bin, 'schema-engine-v2.1.0-windows-x64.exe'), 'utf8'), 'SCHEMA');
    });

    for (const [label, version, why] of [
        ['una versión que no existe (404)', 'v8.8.8', /HTTP 404/],
        ['un ZIP sin ejecutable', 'v0.0.1', /ningún ejecutable/],
        ['un fichero que no es un ZIP', 'v0.0.2', /./],
        ['una descarga cortada a medias', 'v0.0.3', /./],
    ]) {
        await test(`${label}: falla y deja intacta la instalación anterior`, async () => {
            const bin = tmp('safe');
            await install(bin, 'v2.1.0');
            const before = ls(bin).map((f) => [f, fs.readFileSync(path.join(bin, f), 'utf8')]);
            await assert.rejects(install(bin, version), why);
            const after = ls(bin).map((f) => [f, fs.readFileSync(path.join(bin, f), 'utf8')]);
            assert.deepStrictEqual(after, before);
            assert.deepStrictEqual(fs.readdirSync(bin).filter((f) => f.startsWith('.tmp-')), [], 'quedó un directorio temporal');
        });
    }

    await test('sigue redirecciones (GitHub sirve los assets con 302)', async () => {
        const bin = tmp('redir');
        const r = await install(bin, 'v2.1.0', { zipUrl: `${base}/redir.zip` });
        assert.ok(fs.existsSync(path.join(bin, 'query-engine-v2.1.0-windows-x64.exe')));
        assert.strictEqual(r.libs.length, 2);
    });

    await test('la descarga resuelve con el fichero ya escrito entero', async () => {
        const dest = path.join(tmp('dl'), 'big.bin');
        await engines.downloadFile(`${base}/big.bin`, dest);
        assert.strictEqual(fs.statSync(dest).size, big.length);
    });

    await test('detecta una instalación incompleta (ejecutable sin motor embebido)', async () => {
        const bin = tmp('incomplete');
        // Exactamente lo que dejaba el CLI 2.1.0 tras `dbcube update`.
        fs.writeFileSync(path.join(bin, 'query-engine-v2.1.0-windows-x64.exe'), 'EXE');
        const missing = engines.missingEngineFiles(bin, 'query', PLAT);
        assert.deepStrictEqual(missing, [
            'query-engine-node-windows-x64.node',
            'query-engine-embedded-windows-x64.dll',
        ]);
        await install(bin, 'v2.1.0');
        assert.deepStrictEqual(engines.missingEngineFiles(bin, 'query', PLAT), []);
        assert.deepStrictEqual(engines.missingEngineFiles(bin, 'schema', PLAT), ['schema-engine (ejecutable)']);
    });

    await test('comparación de versiones', async () => {
        assert.strictEqual(engines.isNewerVersion(null, 'v2.1.0'), true);
        assert.strictEqual(engines.isNewerVersion('v1.1.1', 'v2.1.0'), true);
        assert.strictEqual(engines.isNewerVersion('v2.1.0', 'v2.1.0'), false);
        assert.strictEqual(engines.isNewerVersion('v2.10.0', 'v2.9.0'), false);
    });

    await test('dbcube version lista los paquetes aunque declaren "exports"', async () => {
        const project = tmp('version');
        const pkgs = {
            'dbcube': '2.1.0', '@dbcube/core': '2.1.0', '@dbcube/query-builder': '2.1.0',
            '@dbcube/schema-builder': '2.1.0', '@dbcube/ai': '2.1.0',
        };
        for (const [name, version] of Object.entries(pkgs)) {
            const dir = path.join(project, 'node_modules', ...name.split('/'));
            fs.mkdirSync(dir, { recursive: true });
            // `exports` sin "./package.json": require.resolve('<pkg>/package.json') lanza.
            fs.writeFileSync(path.join(dir, 'package.json'),
                JSON.stringify({ name, version, exports: { require: './index.cjs' } }));
            fs.writeFileSync(path.join(dir, 'index.cjs'), 'module.exports = {};');
        }
        const bin = path.join(project, '.dbcube', 'bin');
        fs.mkdirSync(bin, { recursive: true });
        fs.writeFileSync(path.join(bin, 'query-engine-v2.1.0-windows-x64.exe'), 'EXE');

        // Se lanza desde un SUBDIRECTORIO: la búsqueda debe subir hasta node_modules.
        const sub = path.join(project, 'src', 'deep');
        fs.mkdirSync(sub, { recursive: true });
        const run = (cwd) => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'commands', 'version.js')], {
            cwd, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
        });

        const out = run(project).stdout.replace(/\x1b\[[0-9;]*m/g, '');
        for (const name of Object.keys(pkgs)) {
            assert.match(out, new RegExp(name.replace(/[/.]/g, '\\$&') + '\\s+v2\\.1\\.0'), `no lista ${name}:\n${out}`);
        }
        assert.match(out, /embedded engine\s+missing/, `no avisa del motor embebido ausente:\n${out}`);

        const outSub = run(sub).stdout.replace(/\x1b\[[0-9;]*m/g, '');
        assert.match(outSub, /@dbcube\/core\s+v2\.1\.0/, `desde un subdirectorio no encuentra los paquetes:\n${outSub}`);
    });

    server.close();

    for (const [mark, name, err] of results) {
        console.log(`  ${mark} ${name}${err ? '\n      ' + err.split('\n').join('\n      ') : ''}`);
    }
    console.log('\n' + (fail === 0 ? `ALL GREEN — ${pass} comprobaciones` : `${fail} FALLO(S) de ${pass + fail}`) + '\n');
    process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('EXCEPCION:', e); process.exit(1); });
