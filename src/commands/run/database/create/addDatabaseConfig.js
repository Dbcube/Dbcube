const { default: chalk } = require('chalk');
const { default: alwait } = require('alwait');
const ConfigFileUtils = require('../../../../utils/ConfigFileUtils');
const path = require('path');

// Importar las funciones de @inquirer/prompts
const { select, input, password, confirm, Separator } = require('@inquirer/prompts');
const { default: ora } = require('ora');
const Config = require('../../../../utils/Config');

// Obtener los argumentos pasados al comando
const args = process.argv.slice(2);

/**
 * Función para crear y agregar configuración de base de datos
 */
async function addDatabaseConfiguration(databaseName = null, motor = null) {
    try {
        // Si no se proporciona nombre, solicitarlo
        if (!databaseName) {
            databaseName = await input({
                message: 'Nombre de referencia a la base de datos:',
                validate: (value) => {
                    const rootPath = path.resolve(process.cwd());
                    const configPath = path.join(rootPath, 'dbcube.config.js');
                    const getconfig = require(configPath);
                    const config = new Config();
                    getconfig(config);
                    const databases = Object.keys(config.getAllDatabases());
                    
                    for (const database of databases) {
                        if(database === value){
                            return 'El nombre de la base de datos ya existe';
                        }
                    }

                    if(value.trim() === ''){
                        return 'Debe especificar un nombre de referencia para la base de datos';
                    }

                    return true;
                }
            });
        }
        
        // Si no se proporciona motor, solicitarlo
        if (!motor) {
            motor = await select({
                message: 'Seleccione el motor de base de datos:',
                choices: [
                    {
                        name: 'MySQL',
                        value: 'mysql',
                        description: `⚡${chalk.white("MySQL es un sistema de gestión de bases de datos relacional")}`
                    },
                    {
                        name: 'PostgreSQL',
                        value: 'postgresql',
                        description: `⚡${chalk.white("PostgreSQL es un sistema de gestión de bases de datos relacional orientado a objetos")}`
                    },
                    {
                        name: 'SQLite',
                        value: 'sqlite',
                        description: `⚡${chalk.white("SQLite es un sistema de gestión de bases de datos relacional ligero")}`
                    },
                    {
                        name: 'MongoDB\n',
                        value: 'mongodb',
                        description: `⚡${chalk.white("MongoDB es un sistema de base de datos NoSQL orientado a documentos")}`
                    }
                ]
            });
        }
        
        let HOST = "localhost";
        let PORT = 0;
        let USER = "root";
        let PASSWORD = "";
        
        if(motor != "sqlite"){
            HOST = await input({ 
                message: 'Digite el nombre del host:',
                placeholder: 'localhost',
                default: 'localhost',
            });
            PORT = await input({ 
                message: 'Digite el puerto:',
                placeholder: motor=="mysql" ? "3306" : motor=="postgresql" ? "5432" : "27017",
                default: motor=="mysql" ? 3306 : motor=="postgresql" ? 5432 : 27017,
                validate: (value) => {
                    if (value === undefined || value === null || value === '') return true;
                
                    const port = parseInt(value);
                    return !isNaN(port) && port >= 0 && port < 65536
                        ? true
                        : 'Debe ser un número de puerto válido (1-65535)';
                }
            });
            USER = await input({ 
                message: 'Digite el nombre de usuario:',
                placeholder: 'root',
                default: 'root',
            });
            PASSWORD = await password({ 
                message: 'Digite la contraseña:',
                placeholder: 'root',
                default: 'root',
            });
        }
        
        const DATABASE = await input({ 
            message: 'Digite el nombre de la base de datos:',
            default: databaseName,
            placeholder: databaseName,
            validate: (value) => value.trim() !== '' ? true : 'Debe especificar un nombre de la base de datos'
        });
        
        // Crear el objeto de configuración
        const configAnswers = {
            HOST, USER, PASSWORD, DATABASE, PORT
        };
        
        console.log('\n')
        const spinner2 = ora('Agregando configuración al archivo...').start();
        
        // Agregar la nueva configuración al archivo
        const result = await ConfigFileUtils.addDatabaseConfig(databaseName, motor, configAnswers);
        
        if (!result) {
            console.log('\n')
            spinner2.fail('Hubo un error al agregar la configuración.');
            process.exit(1);
        }
        
        await alwait(1000);
        spinner2.succeed("Configuración agregada correctamente!\n");
        
        console.log(`✅ Configuración para '${databaseName}' creada exitosamente`);
        
        // Escribir el nombre a un archivo temporal para el siguiente proceso
        const fs = require('fs');
        const tempFile = path.join(__dirname, '.temp_db_name');
        fs.writeFileSync(tempFile, databaseName);
        
        return databaseName;

    } catch (error) {
        console.error('Error al agregar la configuración:', error);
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
        } else if (arg.startsWith('--motor=') || arg.startsWith('--engine=')) {
            parsedArgs.motor = arg.split('=')[1];
        } else if (arg === '--motor' || arg === '--engine' || arg === '-m') {
            parsedArgs.motor = args[i + 1];
            i++; // Saltar el siguiente argumento
        }
    }
    
    return parsedArgs;
}

// Función principal
async function main() {
    console.log(`\n💚 ${chalk.green("Agregando configuración de base de datos...")}`);
    
    try {
        const parsedArgs = parseArguments(args);
        await addDatabaseConfiguration(parsedArgs.name, parsedArgs.motor);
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