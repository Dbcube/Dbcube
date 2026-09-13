/**
 * `dbcube update` y `dbcube run download` contra las releases REALES de GitHub.
 *
 * Necesita red. Comprueba lo que de verdad importa al usuario: que tras
 * instalar, el motor embebido está en `.dbcube/bin` con el nombre que busca
 * core y que el addon napi carga — es decir, que las consultas NO caen al
 * daemon TCP.
 *
 *   node test/integration/update-real.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.resolve(__dirname, '..', '..', 'src', 'index.js');
const PLAT = { win32: 'windows', linux: 'linux', darwin: 'macos' }[process.platform];
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';
const EXT = { windows: 'dll', macos: 'dylib', linux: 'so' }[PLAT];
const NODE_ADDON = `query-engine-node-${PLAT}-${ARCH}.node`;
const FFI_LIB = `query-engine-embedded-${PLAT}-${ARCH}.${EXT}`;

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
    if (cond) { console.log('  ✔ ' + label); pass++; }
    else { console.log('  ✘ ' + label + (detail ? '\n      ' + String(detail).split('\n').join('\n      ') : '')); fail++; }
};

function cli(cwd, ...args) {
    const r = spawnSync(process.execPath, [CLI, ...args], {
        cwd, encoding: 'utf8', timeout: 300000,
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).replace(/\x1b\[[0-9;]*m/g, '') };
}

/** El mismo criterio que core/EmbeddedEngine para aceptar el addon. */
function addonLoads(file) {
    try { return typeof require(file).connect === 'function'; }
    catch (e) { return e.message; }
}

console.log(`\nCLI — update / run download contra GitHub (${PLAT}-${ARCH})\n`);

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'dbcube-update-real-'));
fs.writeFileSync(path.join(project, 'package.json'), '{"name":"update-real","private":true}');
const bin = path.join(project, '.dbcube', 'bin');

try {
    // 1. Instalación desde cero
    let r = cli(project, 'update');
    ok(r.code === 0, 'dbcube update termina sin error', r.out);
    const files = fs.existsSync(bin) ? fs.readdirSync(bin) : [];
    const exe = files.find((f) => /^query-engine-v\d+\.\d+\.\d+-/.test(f));
    ok(!!exe, 'instala el ejecutable versionado del query-engine', files.join(', '));
    ok(files.includes(NODE_ADDON), `instala el addon napi (${NODE_ADDON})`, files.join(', '));
    ok(files.includes(FFI_LIB), `instala la librería FFI (${FFI_LIB})`, files.join(', '));
    ok(files.some((f) => /^schema-engine-v\d+\.\d+\.\d+-/.test(f)), 'instala el schema-engine', files.join(', '));
    if (files.includes(NODE_ADDON)) {
        const loaded = addonLoads(path.join(bin, NODE_ADDON));
        ok(loaded === true, 'el addon napi carga y expone connect() — el motor embebido está disponible', loaded);
    }

    // 2. Reparar lo que dejaba el CLI 2.1.0: ejecutable al día pero sin motor embebido
    //    (se renombra el addon cargado arriba: en Windows no se puede borrar en uso)
    for (const f of [NODE_ADDON, FFI_LIB]) {
        const p = path.join(bin, f);
        if (fs.existsSync(p)) fs.renameSync(p, `${p}.moved-${Date.now()}`);
    }
    r = cli(project, 'update');
    ok(/incomplete|incompleta/i.test(r.out), 'una instalación sin motor embebido no figura como "al día"', r.out);
    ok(fs.existsSync(path.join(bin, NODE_ADDON)) && fs.existsSync(path.join(bin, FFI_LIB)),
        'update la repara y restaura el motor embebido', fs.readdirSync(bin).join(', '));

    // 3. Ya completa: nada que hacer
    r = cli(project, 'update');
    ok(r.code === 0 && /up to date|al día/i.test(r.out), 'con todo instalado, update no descarga nada', r.out);

    // 4. run download sin versión (antes pedía un asset -latest- inexistente: 404)
    r = cli(project, 'run', 'download', 'schema-engine');
    ok(r.code === 0, 'run download schema-engine (última versión) funciona', r.out);

    // 5. `run update` era una ruta a un fichero inexistente (MODULE_NOT_FOUND)
    r = cli(project, 'run', 'update');
    ok(r.code === 0 && !/Cannot find module/.test(r.out), 'run update funciona como alias de update', r.out);

    // 6. dbcube version refleja el motor embebido
    r = cli(project, 'version');
    ok(/embedded engine\s+installed/.test(r.out), 'dbcube version indica que el motor embebido está instalado', r.out);
} finally {
    // Este mismo proceso cargó el addon napi con require(): en Windows el
    // fichero queda bloqueado hasta que el proceso termine y no se puede borrar.
    // Es solo limpieza del temporal; no afecta al resultado.
    try { fs.rmSync(project, { recursive: true, force: true }); }
    catch (e) { console.log(`  (temporal no borrado, addon en uso: ${project})`); }
}

console.log('\n' + (fail === 0 ? `ALL GREEN — ${pass} comprobaciones` : `${fail} FALLO(S) de ${pass + fail}`) + '\n');
process.exit(fail === 0 ? 0 : 1);
