/**
 * Engine.run: que un error NUNCA se pierda.
 *
 * Regresion de un fallo real: `dbcube run table:refresh` decia "23 applied" y
 * no creaba ni una tabla. El motor SI devolvia 500, pero Engine.run resolvia la
 * promesa con la PRIMERA linea PROCESS_RESPONSE — y en modo refresh el engine
 * imprime antes un 200 de "la base ya existe". El 500 real llegaba cuando la
 * promesa ya estaba resuelta, asi que el CLI daba el despliegue por bueno y el
 * esquema se quedaba a medias.
 *
 * Se ejecuta contra el codigo COMPILADO (dist), que es lo que se publica.
 *   node test/engine-verdict.cjs
 */
const path = require('path');

// Engine lee dbcube.config.js del cwd al construirse; el de este directorio
// declara una base sqlite que jamas se abre (el binario va sustituido).
process.chdir(__dirname);

const { Engine } = require('../dist/index.cjs');

const FIXTURE = path.join(__dirname, 'fixtures', 'fake-engine.cjs');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
    if (cond) { console.log('  \u2714 ' + label); pass++; }
    else { console.log('  \u2718 ' + label + (detail ? '\n      ' + detail : '')); fail++; }
};

/** Engine con el binario sustituido por el fixture (sin descargas ni red). */
function engineWith(scenario, timeout = 10000) {
    const engine = new Engine('test-verdict', timeout);
    engine.initializeBinary = async () => {};
    engine.binary = { schema_engine: process.execPath, query_engine: process.execPath };
    engine.arguments = [FIXTURE, scenario];
    return engine;
}

const run = (scenario, timeout) => engineWith(scenario, timeout).run('schema_engine', []);

(async () => {
    console.log('\nEngine.run \u2014 veredicto de las respuestas del binario\n');

    {
        const r = await run('single-ok');
        ok(r.status === 200 && r.data && r.data.n === 1,
            'una sola respuesta 200 se devuelve tal cual', JSON.stringify(r));
    }

    {
        // EL caso. Antes devolvia 200 y el fallo se perdia.
        const r = await run('ok-then-error');
        ok(r.status === 500, 'un 200 seguido de un 500 devuelve el 500', 'devolvio status=' + r.status);
        ok(/boolean but default expression/.test(r.message || ''),
            'el mensaje que llega es el del fallo real, no el del 200', r.message);
    }

    {
        const r = await run('ok-then-ok');
        ok(r.status === 200 && r.data && r.data.regular_queries_count === 3,
            'con dos 200 gana el ultimo, que es el que trae los datos', JSON.stringify(r.data));
    }

    {
        // Simetrico: un exito posterior tampoco puede tapar un error anterior.
        const r = await run('error-then-ok');
        ok(r.status === 500, 'un 500 seguido de un 200 sigue devolviendo el 500', 'status=' + r.status);
    }

    {
        const r = await run('no-response');
        ok(r.status === 200, 'sin respuesta y salida 0 -> 200', 'status=' + r.status);
    }

    {
        const r = await run('no-response-exit-1');
        ok(r.status === 500, 'sin respuesta y salida !=0 -> 500', 'status=' + r.status);
    }

    {
        // El framing por linea tiene que sobrevivir a respuestas troceadas.
        const r = await run('chunked');
        ok(r.status === 200 && r.data && r.data.blob.length === 200000,
            'una respuesta grande partida en chunks se reensambla entera',
            'longitud=' + (r.data && r.data.blob && r.data.blob.length));
    }

    {
        const r = await run('json-roto');
        ok(r.status === 500 && /parse/i.test(r.message || ''),
            'un PROCESS_RESPONSE ilegible se reporta como error, no como exito', JSON.stringify(r));
    }

    console.log('\n' + (fail === 0
        ? 'ALL GREEN \u2014 ' + pass + ' comprobaciones'
        : fail + ' FALLO(S) de ' + (pass + fail)) + '\n');
    process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('EXCEPCION:', e); process.exit(1); });
