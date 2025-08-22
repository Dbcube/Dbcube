const { default: Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');
const fs = require('fs');
const path = require('path');
const FileUtils = require('./../../../utils/FileUtils');
const { default: chalk } = require('chalk');
const { default: ora } = require('ora');
const { default: alwait } = require('alwait');

async function main() {
    // Suprimir logs de dotenv
    process.env.DOTENV_SILENT = 'true';
    
    console.clear();
    console.log(`\n🔄 ${chalk.green("Ejecutando refresh tables...")}`);    
    try {        
        // Verificar y leer archivos de la carpeta cubes
        const spinner = ora('Preparando refresh de tablas...').start();
        await alwait(500);
        const cubesDir = path.join(process.cwd(), 'dbcube', 'cubes');
        
        // Verificar si la carpeta existe
        if (!fs.existsSync(cubesDir)) {
            spinner.fail('Carpeta de cubes no encontrada');
            throw new Error('❌ The cubes folder does not exist');
        }
        
        // Leer todos los archivos en la carpeta
        const cubeFiles = FileUtils.getCubeFilesRecursively('dbcube', 'table.cube')
        
        if (cubeFiles.length === 0) {
            spinner.fail('No hay cubes para ejecutar');
            throw new Error('❌ There are no cubes to execute');
        } else {            
            spinner.succeed('Cubes encontrados correctamente');
            
            const loadingSpinner = ora('Cargando configuraciones de base de datos...').start();
            let countTableCreated = 0;
            const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();
            loadingSpinner.succeed(`Configuraciones cargadas (${configuredDatabases.length} bases de datos)`);
            
            // Recorrer cada archivo y mostrar su contenido
            for (const config of configuredDatabases) {
              const refreshSpinner = ora(`Ejecutando refresh tables para: ${config.name} (${config.type})...`).start();
              const schema = new Schema(config.name);
              await schema.refreshTables();
              refreshSpinner.succeed(`Refresh tables ejecutado para: ${config.name}`);
              countTableCreated++;
            }

            if(countTableCreated==0) {
                console.log(`\n⚠️  ${chalk.yellow('No hay tablas para refrescar.')}`);  
            } else {
                console.log(`\n🎉 ${chalk.green(`Refresh tables ejecutado exitosamente en ${countTableCreated} base(s) de datos!`)}`);
            }
            
        }
    } catch (error) {
      if(error.message.includes("reading 'init'")){
        console.error('❌ Configuracion de base de datos no encontrada\n');
        console.error('Ejecute el comando para crear una nueva base de datos:');
        console.error(`\tdbcube run create:database`);
        console.error('\nO verifique que la base de datos este configurada en el archivo dbcube.config.js\n');
        process.exit(1);
      } else if(error.message.includes("reading 'getDatabase'")){
        console.error('- Se sugiere cambiar el linea o crear la base de datos a la que se hace referencia.');
      }else{
        console.error('Error aqui:', error);
        console.error('Error aqui:', error.message);
      }
    }
    console.log('\n');
}

// Ejecutar el ejemplo
main().catch(console.error);