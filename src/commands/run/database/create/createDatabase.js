const { default: chalk } = require('chalk');
const { default: alwait } = require('alwait');
const { default: ora } = require('ora');
const { default: Schema } = require('@dbcube/schema-builder');

// Obtener los argumentos pasados al comando
const args = process.argv.slice(2);

/**
 * Función para crear la base de datos física
 */
async function createDatabasePhysically(databaseName) {
    try {
        if (!databaseName) {
            console.error('❌ Error: Debe proporcionar el nombre de la base de datos');
            console.log('Uso: node createDatabase.js --name=<nombre> | -n <nombre>');
            process.exit(1);
        }
        const schema = new Schema(databaseName);
        await schema.createDatabase();

    } catch (error) {
        console.log('\n')
        console.error('❌ Error al crear la base de datos:', error.message || error);
        process.exit(1);
    }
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
            i++; // Saltar el siguiente argumento
        } else if (arg.startsWith('--database=') || arg.startsWith('--db=')) {
            parsedArgs.name = arg.split('=')[1];
        } else if (arg === '--database' || arg === '--db' || arg === '-d') {
            parsedArgs.name = args[i + 1];
            i++; // Saltar el siguiente argumento
        }
    }

    return parsedArgs;
}

// Función principal
async function main() {
    console.clear();
    try {
        const parsedArgs = parseArguments(args);

        if (!parsedArgs.name) {
            console.error('❌ Error: Debe proporcionar el nombre de la base de datos');
            console.log('Uso: --name=<nombre> | -n <nombre> | --database=<nombre> | -d <nombre>');
            process.exit(1);
        }

        await createDatabasePhysically(parsedArgs.name);
    } catch (error) {
        console.error('Error inesperado:', error);
        process.exit(1);
    }
}

// Ejecutar el comando
main().catch(error => {
    console.error('Error fatal:', error);
    process.exit(1);
});