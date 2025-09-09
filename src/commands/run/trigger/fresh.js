const { default: Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');

async function main() {
  try {
    const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();

    // Recorrer cada archivo y mostrar su contenido
    for (const config of configuredDatabases) {
      const schema = new Schema(config.name);
      await schema.executeTriggers();
    }
  } catch (error) {
    if (error.message.includes("reading 'init'")) {
      console.error('❌ Configuracion de base de datos no encontrada\n');
      console.error('Ejecute el comando para crear una nueva base de datos:');
      console.error(`\tdbcube run create:database`);
      console.error('\nO verifique que la base de datos este configurada en el archivo dbcube.config.js\n');
      process.exit(1);
    } else if (error.message.includes("reading 'getDatabase'")) {
      console.error('- Se sugiere cambiar el linea o crear la base de datos a la que se hace referencia.');
    } else {
      console.error('Error aqui:', error);
      console.error('Error aqui:', error.message);
    }
  }
  console.log('\n');
}

// Ejecutar el ejemplo
main().catch(console.error);