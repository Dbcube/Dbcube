const { Schema } = require('@dbcube/schema-builder');
const ConfigFileUtils = require('./../../../utils/ConfigFileUtils');

async function main() {
  try {
    const configuredDatabases = await ConfigFileUtils.getConfiguredDatabases();

    for (const config of configuredDatabases) {
      const schema = new Schema(config.name);
      await schema.executeAlters();
    }
  } catch (error) {
    if (error.message.includes("reading 'init'")) {
      console.error('❌ Configuracion de base de datos no encontrada\n');
      console.error('Ejecute el comando para crear una nueva base de datos:');
      console.error(`\tdbcube run database:create`);
      console.error('\nO verifique que la base de datos este configurada en el archivo dbcube.config.js\n');
      process.exit(1);
    } else if (error.message.includes("There are no .alter.cube files")) {
      console.error('❌ No se encontraron archivos .alter.cube en la carpeta dbcube/\n');
      console.error('Crea un archivo .alter.cube con la siguiente estructura:');
      console.error('');
      console.error('  @database("nombre_db");');
      console.error('  @table("nombre_tabla");');
      console.error('');
      console.error('  @addColumn({');
      console.error('      nueva_columna: {');
      console.error('          type: "varchar";');
      console.error('          length: "255";');
      console.error('          options: ["not null"];');
      console.error('      };');
      console.error('  });');
      console.error('');
      process.exit(1);
    } else {
      console.error('Error:', error);
      console.error('Error:', error.message);
    }
  }
}

// Ejecutar el ejemplo
main().catch(console.error);
