const { default: chalk } = require('chalk');
const { default: alwait } = require('alwait');
const ConfigFileUtils = require('../../../../utils/ConfigFileUtils');
const { select, input } = require('@inquirer/prompts');
const { default: ora } = require('ora');
const { execSync } = require('child_process');
const path = require('path');

/**
 * Función para crear una nueva base de datos con configuración (Proceso completo en dos fases)
 */
async function createNewDatabase() {
    try {
        console.log(`\n💚 ${chalk.green("Proceso de creación de base de datos...")}`);
        console.log('📋 Fase 1: Configuración');
        console.log('🏗️  Fase 2: Creación física\n');
        
        // Fase 1: Ejecutar addDatabaseConfig.js
        console.log('🔧 Iniciando configuración de base de datos...');
        const configCommand = `node "${path.join(__dirname, 'addDatabaseConfig.js')}"`;
        
        try {
            execSync(configCommand, { 
                stdio: 'inherit',
                cwd: process.cwd()
            });
        } catch (error) {
            console.error('❌ Error en la fase de configuración:', error.message);
            process.exit(1);
        }
        
        // Leer el nombre de la base de datos del archivo temporal
        const fs = require('fs');
        const tempFile = path.join(__dirname, '.temp_db_name');
        let databaseName;
        
        try {
            databaseName = fs.readFileSync(tempFile, 'utf8');
            // Limpiar el archivo temporal
            fs.unlinkSync(tempFile);
        } catch (error) {
            console.error('❌ Error: No se pudo obtener el nombre de la base de datos configurada');
            process.exit(1);
        }
        
        console.log('\n🏗️ Iniciando creación física de la base de datos...');
        
        // Fase 2: Ejecutar createDatabase.js
        const createCommand = `node "${path.join(__dirname, 'createDatabase.js')}" --name="${databaseName}"`;
        
        try {
            execSync(createCommand, { 
                stdio: 'inherit',
                cwd: process.cwd()
            });
        } catch (error) {
            console.error('❌ Error en la fase de creación:', error.message);
            process.exit(1);
        }
        
        console.log(`\n🎉 ${chalk.green("¡Base de datos creada exitosamente!")}`);
        console.log(`✅ Configuración y creación de '${databaseName}' completadas\n`);

    } catch (error) {
        console.error('Error al crear la base de datos:', error);
        process.exit(1);
    }
}

/**
 * Función para usar una base de datos ya configurada
 * @param {string} databaseName - Nombre de la base de datos a usar
 */
async function useExistingDatabase(databaseName) {
    console.log(`\n=== Usando base de datos: ${databaseName} ===\n`);
    
    console.log('📋 Usando configuración existente para crear la base de datos...\n');
    
    try {
        // Ejecutar createDatabase.js con el nombre de la base de datos existente
        const createCommand = `node "${path.join(__dirname, 'createDatabase.js')}" --name="${databaseName}"`;
        
        try {
            execSync(createCommand, { 
                stdio: 'inherit',
                cwd: process.cwd()
            });
        } catch (error) {
            console.error('❌ Error al crear la base de datos:', error.message);
            process.exit(1);
        }
        
        console.log(`\n🎉 ${chalk.green("¡Base de datos lista para usar!")}`);
        console.log(`✅ Base de datos '${databaseName}' creada usando configuración existente\n`);
        
    } catch (error) {
        console.log('❌ Error al crear la base de datos:', error);
        process.exit(1);
    }
}

async function main() {
    //const dbcubelog = new DBCubeLogger(`❤️ ${chalk.green("Creemos una base de datos...")}\n`);
    console.log(`\n💚 ${chalk.green("Creemos una base de datos...")}`);
    
    try {
        // Obtener las bases de datos configuradas
        const spinner = ora('Cargando bases de datos configuradas...').start();
        const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();
        await alwait(1000);
        spinner.succeed(`¡Configuracion de bases de datos cargada!\n`);
        
        // Preparar las opciones para el menú
        const choices = [];
        
        // Agregar las bases de datos configuradas
        configuredDatabases.forEach(element => {
            choices.push({
                name: `${element.name} (${element.type})`,
                value: element.name,
                description: `${chalk.white(` Usar la configuración para la base de datos: \n 📦 ${element.name}`)}`
            });
        });
        let selected = 'create';
        if(choices.length > 0){
            // Agregar opción para crear nueva base de datos
            choices.push({
                name: 'Crear nueva configuración\n',
                value: 'create',
                description: `📦 ${chalk.white(" Crear una nueva configuración de base de datos")}`
            });
            // Mostrar menú de selección con inquirer
            selected = await select({
                message: 'Seleccione una base de datos o cree una nueva:',
                choices: choices
            });
        }
        
        console.clear();
        console.log(`\n💚 ${chalk.green("Creemos una base de datos...")}`);
        if (selected === 'create') {
            // El usuario quiere crear una nueva base de datos
            await createNewDatabase();
        } else {
            // El usuario quiere usar una base de datos existente
            await useExistingDatabase(selected);
        }
    } catch (error) {
        console.error('Error inesperado:', error);
    }
}
  
// Ejecutar el ejemplo
main().catch(error => {
    console.error('Error fatal:', error);
    process.exit(1);
});