const chalk = require('chalk');

/**
 * Parsea la selección de base(s) de datos desde los argumentos de la CLI.
 *
 * Flags soportados:
 *   --all | -a                          → todas las bases (sin preguntar)
 *   --database <name> | -d <name>       → una base concreta (repetible)
 *   --database=<name>                   → idem
 *
 * `rest` devuelve los argumentos posicionales SIN los valores de estos flags,
 * para que comandos como `seeder:add <name>` no confundan el nombre de la base
 * con su propio argumento posicional.
 *
 * @param {string[]} argv
 * @returns {{ all: boolean, names: string[], rest: string[] }}
 */
function parseDbSelection(argv) {
  const names = [];
  let all = false;
  const rest = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all' || a === '-a') {
      all = true;
    } else if (a === '--database' || a === '-d') {
      const v = argv[i + 1];
      if (v && !v.startsWith('-')) { names.push(v); i++; }
    } else if (a.startsWith('--database=')) {
      names.push(a.slice('--database='.length));
    } else {
      rest.push(a);
    }
  }

  return { all, names, rest };
}

/**
 * Resuelve sobre qué bases de datos debe correr un comando.
 *
 *   • 0 bases → []
 *   • 1 base  → esa (sin preguntar)
 *   • >1 base → respeta flags (--all / --database); si no hay flags y la
 *               terminal es interactiva, muestra un selector múltiple con la
 *               opción "All databases"; en entorno no interactivo cae a TODAS
 *               (comportamiento previo, seguro para CI).
 *
 * @param {Array<{name:string,type:string}>} databases
 * @param {{ actionLabel?: string, nonInteractive?: boolean, ignoreAllFlag?: boolean }} [opts]
 * @returns {Promise<Array<{name:string,type:string}>>} bases seleccionadas
 */
async function selectDatabases(databases, opts = {}) {
  const { actionLabel = 'apply this to', nonInteractive = false, ignoreAllFlag = false } = opts;

  if (!databases || databases.length === 0) return [];
  if (databases.length === 1) return databases;

  const { all, names } = parseDbSelection(process.argv.slice(2));
  const byName = new Map(databases.map(d => [d.name, d]));

  if (all && !ignoreAllFlag) return databases;

  if (names.length > 0) {
    return names.map(n => {
      const db = byName.get(n);
      if (!db) {
        const available = databases.map(d => d.name).join(', ');
        throw new Error(`Database '${n}' is not configured. Available: ${available}`);
      }
      return db;
    });
  }

  // Sin flags y sin TTY (CI, pipes) → todas, como antes.
  if (nonInteractive || !process.stdin.isTTY) return databases;

  const { checkbox } = require('@inquirer/prompts');
  const ALL = '__all__';
  const selected = await checkbox({
    message: `Select the database(s) to ${actionLabel}`,
    instructions: chalk.gray('(space to toggle, a to toggle all, enter to confirm)'),
    choices: [
      { name: `${chalk.bold('All databases')} ${chalk.gray(`(${databases.length})`)}`, value: ALL },
      ...databases.map(d => ({ name: `${d.name} ${chalk.gray(`(${d.type})`)}`, value: d.name })),
    ],
    validate: (items) => (items.length > 0 ? true : 'Pick at least one database.'),
  });

  if (selected.includes(ALL)) return databases;
  return selected.map(n => byName.get(n)).filter(Boolean);
}

module.exports = { selectDatabases, parseDbSelection };
