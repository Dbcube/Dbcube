#!/usr/bin/env node
const path = require('path');

// Obtener los argumentos pasados al comando
const args = process.argv.slice(2);

// Procesar los argumentos
let mainCommand = '';
const commandArgs = [];

if (args.length > 0) {
  // Si el primer argumento es "run", combinamos con el segundo para formar el comando
  if (args[0] === 'run' && args.length > 1) {
    mainCommand = 'run:' + args[1];
    // Añadir el resto de argumentos
    for (let i = 2; i < args.length; i++) {
      commandArgs.push(args[i]);
    }
  } else if (args[0].includes('create:')) {
    // Si es un comando create: lo usamos directamente
    mainCommand = args[0];
    // Añadir el resto de argumentos
    for (let i = 1; i < args.length; i++) {
      commandArgs.push(args[i]);
    }
  } else {
    // Para otros comandos, usamos el primer argumento como comando
    mainCommand = args[0];
    // Añadir el resto de argumentos
    for (let i = 1; i < args.length; i++) {
      commandArgs.push(args[i]);
    }
  }
}

// Mapa de comandos para mapear nombres de comandos a rutas de archivo
const commandMap = {
  'run:table:fresh': '../src/commands/run/table/fresh.js',
  'run:table:refresh': '../src/commands/run/table/refresh.js',

  'run:trigger:fresh': '../src/commands/run/trigger/fresh.js',

  'run:seeder:add': '../src/commands/run/seeder/add.js',
  
  'run:database:create': '../src/commands/run/database/create/index.js',
  'run:database:create:config': '../src/commands/run/database/create/addDatabaseConfig.js',
  'run:database:create:physical': '../src/commands/run/database/create/createDatabase.js',
};

// Función para ejecutar comandos basados en los argumentos
async function executeCommand(command, commandArgs) {
  // Verificar si el comando existe en el mapa
  if (commandMap[command]) {
    const examplePath = path.join(__dirname, commandMap[command]);
    
    // Guardamos los argumentos originales
    const originalArgv = process.argv;
    
    try {
      // Reemplazamos los argumentos con los que necesitamos pasar al script
      process.argv = [process.argv[0], process.argv[1], ...commandArgs];
      await require(examplePath);
    } finally {
      // Restauramos los argumentos originales
      process.argv = originalArgv;
    }
  } else {
    // Comando desconocido
    console.log(`Comando desconocido: ${command} ${commandArgs.join(' ')}`);
    console.log('Comandos disponibles:');
    for (const cmd in commandMap) {
      let description = '';
      switch (cmd) {
        case 'run:cube:fresh':
          description = 'Ejecuta el ejemplo de migración';
          break;
        case 'run:create:database':
        case 'run:create:db':
        case 'create:database':
        case 'create:db':
          if (!description) description = 'Crea una base de datos [--name=<nombre> | -n <nombre>] [--motor=<motor> | -m <motor>]';
          break;
        case 'run:create:database:config':
          description = 'Agrega configuración de base de datos [--name=<nombre> | -n <nombre>] [--motor=<motor> | -m <motor>]';
          break;
        case 'run:create:database:physical':
          description = 'Crea la base de datos física [--name=<nombre> | -n <nombre>]';
          break;
      }
      if (description) console.log(`  ${cmd} - ${description}`);
    }
    process.exit(1);
  }
}

// Ejecutar el comando correspondiente
executeCommand(mainCommand, commandArgs).catch(err => {
  console.error('Error inesperado:', err);
  process.exit(1);
}); 