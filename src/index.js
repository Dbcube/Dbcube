#!/usr/bin/env node
const path = require('path');
const i18n = require('./i18n');
const theme = require('./ui/theme');
const renderer = require('./ui/renderer');
const reporter = require('./ui/reporter');

const { t } = i18n;

// Idioma: `--es` (o --lang=xx / DBCUBE_LANG) en CUALQUIER comando. Traduce sólo
// las salidas. Los flags de idioma se quitan de argv para que los comandos no
// los confundan con argumentos suyos.
const args = i18n.detectFromArgv(process.argv.slice(2));

// El schema-builder sólo emite eventos; aquí enchufamos el único renderer.
reporter.install();

// Procesar los argumentos
let mainCommand = '';
const commandArgs = [];

if (args.length > 0) {
  // Si el primer argumento es "run", combinamos con el segundo para formar el comando
  if (args[0] === 'run' && args.length > 1) {
    mainCommand = 'run:' + args[1];
    for (let i = 2; i < args.length; i++) {
      commandArgs.push(args[i]);
    }
  } else if (args[0].includes('create:')) {
    mainCommand = args[0];
    for (let i = 1; i < args.length; i++) {
      commandArgs.push(args[i]);
    }
  } else {
    mainCommand = args[0];
    for (let i = 1; i < args.length; i++) {
      commandArgs.push(args[i]);
    }
  }
} else {
  // Sin argumentos: mostrar ayuda en lugar de fallar
  mainCommand = '--help';
}

// Mapa de comandos para mapear nombres de comandos a rutas de archivo
const commandMap = {
  'run:table:fresh': '../src/commands/run/table/fresh.js',
  'run:table:refresh': '../src/commands/run/table/refresh.js',
  'run:table:alter': '../src/commands/run/table/alter.js',

  'run:trigger:fresh': '../src/commands/run/trigger/fresh.js',

  'run:seeder:add': '../src/commands/run/seeder/add.js',

  'run:database:create': '../src/commands/run/database/create/index.js',
  'run:database:create:config': '../src/commands/run/database/create/addDatabaseConfig.js',
  'run:database:create:physical': '../src/commands/run/database/create/createDatabase.js',
  // Alias sin "run" (el help histórico lo documenta así)
  'database:create': '../src/commands/run/database/create/index.js',

  'run:pull': '../src/commands/run/pull.js',

  'run:download': '../src/commands/run/download.js',
  'run:update': '../src/commands/update.js', // alias de `update` (apuntaba a un fichero inexistente)

  'init': '../src/commands/init.js',
  'generate': '../src/commands/generate.js',
  'validate': '../src/commands/validate.js',
  'doctor': '../src/commands/doctor.js',
  'dev': '../src/commands/dev.js',
  'studio': '../src/commands/studio.js',

  'migrate:status': '../src/commands/migrate/status.js',
  'migrate:rollback': '../src/commands/migrate/rollback.js',

  'update': '../src/commands/update.js',

  'version': '../src/commands/version.js',
  '--version': '../src/commands/version.js',
  '-v': '../src/commands/version.js',

  'help': '../src/commands/help.js',
  '--help': '../src/commands/help.js',
  '-h': '../src/commands/help.js',
};

// Distancia de Levenshtein para sugerencias "did you mean"
function levenshtein(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(
        m[i - 1][j] + 1,
        m[i][j - 1] + 1,
        m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return m[a.length][b.length];
}

function suggestCommand(input) {
  // Candidatos: forma completa ("run table:fresh") y forma corta ("table:fresh"),
  // ambos mostrando siempre la forma completa al usuario.
  const candidates = [];
  for (const c of Object.keys(commandMap)) {
    if (c.startsWith('-')) continue;
    if (c.startsWith('run:')) {
      const display = 'run ' + c.slice(4);
      candidates.push({ match: display, display });
      candidates.push({ match: c.slice(4), display });
    } else {
      candidates.push({ match: c, display: c });
    }
  }

  const scored = candidates
    .map(({ match, display }) => ({ display, d: levenshtein(input.toLowerCase(), match.toLowerCase()) }))
    .sort((x, y) => x.d - y.d);

  if (scored.length === 0 || scored[0].d > Math.max(3, Math.floor(input.length / 2))) return [];

  const seen = new Set();
  return scored
    .filter(s => s.d <= scored[0].d + 1)
    .filter(s => !seen.has(s.display) && seen.add(s.display))
    .slice(0, 3)
    .map(s => s.display);
}

// Comandos que NO tocan los engines (no necesitan binarios).
const NO_ENGINE_COMMANDS = new Set([
  'help', '--help', '-h', 'version', '--version', '-v',
  'validate', 'generate', 'init',
]);

// Pre-descarga los binarios de los engines ANTES de ejecutar el comando, para
// que su UI (spinner + barras de progreso, ambas en paralelo) se complete y NO
// se solape con la salida del comando. Si ya están presentes, retorna al
// instante. Best-effort: si algo falla, el comando los descargará igual.
async function ensureEnginesReady(command) {
  if (NO_ENGINE_COMMANDS.has(command) || command === 'update' || command === 'run:update' || command === 'run:download') {
    return; // estos no usan engine, o gestionan su propia descarga
  }

  // core NO debe escribir en la terminal: la UI la dibuja el CLI. Sin esto, su
  // spinner y el nuestro compiten por la misma línea y se pisan.
  process.env.DBCUBE_QUIET = '1';

  const { Binary } = require('@dbcube/core');

  // Si los binarios ya están, esto retorna al instante y no mostramos nada.
  let alreadyPresent = true;
  try {
    alreadyPresent = typeof Binary.enginesPresent === 'function' ? Binary.enginesPresent() : true;
  } catch {
    alreadyPresent = true;
  }

  try {
    if (alreadyPresent) {
      await Binary.ensureBinariesExist();
      return;
    }
    // Primera vez: descarga grande. Mostramos una línea propia para no dejar
    // la terminal muda varios minutos.
    renderer.section(t('update.title'));
    renderer.taskStart(t('update.downloading'));
    await Binary.ensureBinariesExist();
    renderer.taskDone(t('update.downloading'));
  } catch {
    renderer.release();
    // core no resoluble o fallo de red: el comando reintentará la descarga.
  }
}

// Función para ejecutar comandos basados en los argumentos
async function executeCommand(command, commandArgs) {
  if (commandMap[command]) {
    const examplePath = path.join(__dirname, commandMap[command]);
    const originalArgv = process.argv;

    try {
      process.argv = [process.argv[0], process.argv[1], ...commandArgs];
      await ensureEnginesReady(command);
      await require(examplePath);
    } finally {
      process.argv = originalArgv;
    }
  } else {
    // Comando desconocido: error claro + sugerencias. Sin iconos.
    const typed = [args[0], args[1]].filter(Boolean).join(' ');

    renderer.blank();
    renderer.line(
      `${theme.fail(theme.title(t('error.title')))}  ${theme.name(t('error.unknownCommand', { command: typed }))}`
    );

    const suggestions = suggestCommand(typed);
    if (suggestions.length > 0) {
      renderer.blank();
      renderer.line(theme.dim(t('error.didYouMean')));
      for (const s of suggestions) {
        renderer.line(`  ${theme.brand('npx dbcube ' + s)}`);
      }
    }

    renderer.blank();
    renderer.line(theme.dim(t('error.runHelp', { command: 'npx dbcube help' })));
    renderer.blank();
    process.exit(1);
  }
}

// Ejecutar el comando correspondiente
executeCommand(mainCommand, commandArgs).catch(err => {
  renderer.release();
  renderer.blank();
  renderer.line(`${theme.fail(theme.title(t('error.title')))}  ${theme.name(err.message)}`);
  renderer.line(theme.dim(t('error.runDoctor', { command: 'npx dbcube doctor' })));
  renderer.blank();
  process.exit(1);
});
