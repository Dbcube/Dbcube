// Binario de mentira que imita a los engines de Rust: escribe ruido de progreso
// y una o varias lineas PROCESS_RESPONSE. El escenario que reproduce es el real:
// `execute --mode refresh` emitia un 200 de "la base ya existe" ANTES de hacer el
// trabajo, y solo despues el veredicto.
const scenario = process.argv[2];

const say = (obj) => process.stdout.write('PROCESS_RESPONSE:' + JSON.stringify(obj) + '\n');
const noise = (s) => process.stdout.write(s + '\n');

const ok = (msg, data = null) => ({ status: 200, message: msg, data, timestamp: 'x' });
const ko = (msg) => ({ status: 500, message: msg, data: null, timestamp: 'x' });

switch (scenario) {
    case 'single-ok':
        noise('working...');
        say(ok('[success] done', { n: 1 }));
        break;

    // El caso que rompia: 200 primero, fallo real despues.
    case 'ok-then-error':
        noise('Mode is refresh');
        say(ok("PostgreSQL database 'control' already exists"));
        noise('executing...');
        say(ko('[error] Failed to execute regular queries: column "is_available" is of type boolean but default expression is of type integer'));
        break;

    // Camino feliz del mismo flujo: dos 200. Debe ganar el ultimo (el que trae los datos).
    case 'ok-then-ok':
        say(ok("PostgreSQL database 'control' already exists"));
        say(ok('[success] DML queries executed successfully', { regular_queries_count: 3 }));
        break;

    // Un error temprano no puede ser tapado por un exito posterior.
    case 'error-then-ok':
        say(ko('[error] Failed to execute config queries'));
        say(ok('[success] terminado igualmente'));
        break;

    case 'no-response':
        noise('no digo nada util');
        break;

    case 'no-response-exit-1':
        noise('me voy mal');
        process.exit(1);

    // Respuesta grande partida en varios chunks: el framing por linea debe aguantar.
    case 'chunked':
        {
            const big = { status: 200, message: '[success] grande', data: { blob: 'x'.repeat(200000) } };
            const line = 'PROCESS_RESPONSE:' + JSON.stringify(big) + '\n';
            let i = 0;
            const step = () => {
                if (i >= line.length) return;
                process.stdout.write(line.slice(i, i + 8192));
                i += 8192;
                setTimeout(step, 1);
            };
            step();
        }
        break;

    case 'json-roto':
        process.stdout.write('PROCESS_RESPONSE:{esto no es json}\n');
        break;

    default:
        process.stderr.write('escenario desconocido: ' + scenario + '\n');
        process.exit(2);
}
