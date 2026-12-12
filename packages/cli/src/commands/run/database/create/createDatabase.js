'use strict';

const ui = require('../../../../utils/ui');
const reporter = require('../../../../ui/reporter');
const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('../../../../utils/ConfigFileUtils');

// Obtener los argumentos pasados al comando
const args = process.argv.slice(2);

const USAGE = 'Usage: --name=<name> | -n <name> | --database=<name> | -d <name>';

/**
 * Crea la base de datos física. El progreso lo dibuja el renderer del CLI a
 * partir de los eventos del schema-builder (no imprimimos nada aquí).
 */
async function createDatabasePhysically(databaseName) {
    // Para que la cabecera muestre "mibase (postgresql)".
    try {
        const dbs = await ConfigFileUtils.getConfiguredDatabases();
        reporter.setDatabaseTypes(Object.fromEntries(dbs.map((d) => [d.name, d.type])));
    } catch {
        // Sin config todavía: la cabecera sale sin el tipo.
    }

    const schema = new Schema(databaseName);
    await schema.createDatabase();
}

// Procesar argumentos de línea de comandos
function parseArguments(args) {
    const parsedArgs = {};

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];

        if (arg.startsWith('--name=')) {
            parsedArgs.name = arg.split('=')[1];
        } else if (arg === '--name' || arg === '-n') {
            parsedArgs.name = args[i + 1];
            i++;
        } else if (arg.startsWith('--database=') || arg.startsWith('--db=')) {
            parsedArgs.name = arg.split('=')[1];
        } else if (arg === '--database' || arg === '--db' || arg === '-d') {
            parsedArgs.name = args[i + 1];
            i++;
        }
    }

    return parsedArgs;
}

async function main() {
    const parsedArgs = parseArguments(args);

    if (!parsedArgs.name) {
        ui.error('A database name is required.', [USAGE]);
        process.exit(1);
    }

    await createDatabasePhysically(parsedArgs.name);
}

main().catch(ui.handleError);
