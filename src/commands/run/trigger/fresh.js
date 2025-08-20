const { default: Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');
const fs = require('fs');
const path = require('path');
const FileUtils = require('./../../../utils/FileUtils');

async function main() {
    try {        
        // Verificar y leer archivos de la carpeta cubes
        const cubesDir = path.join(process.cwd(), 'dbcube', 'cubes');
        
        // Verificar si la carpeta existe
        if (!fs.existsSync(cubesDir)) {
            throw new Error('❌ The cubes folder does not exist');
        }
        
        // Leer todos los archivos en la carpeta
        const cubeFiles = FileUtils.getCubeFilesRecursively('dbcube', 'table.cube')
        
        if (cubeFiles.length === 0) {
            throw new Error('❌ There are no cubes to execute');
        } else {            
            let countTableCreated = 0;
            const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();
            
            // Recorrer cada archivo y mostrar su contenido
            for (const config of configuredDatabases) {
              const schema = new Schema(config.name);
              await schema.executeTriggers();
              countTableCreated++;
            }

            if(countTableCreated==0) console.log(`✅ No ha tablas para crear.`);
            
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