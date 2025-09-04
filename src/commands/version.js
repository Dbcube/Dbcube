const path = require('path');
const fs = require('fs');
const { default: chalk } = require('chalk');

/**
 * Muestra la versión actual del CLI de DBCube
 */
async function showVersion() {
    try {
        // Leer el package.json del CLI
        const packageJsonPath = path.join(__dirname, '../../package.json');
        const packageData = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        
        console.log(`\n${chalk.green('🚀 DBCube CLI')}`);
        console.log(`${chalk.cyan('Versión:')} ${chalk.bold(packageData.version)}`);
        console.log(`${chalk.cyan('Nombre:')} ${packageData.name}`);
        console.log(`${chalk.gray('Licencia:')} ${packageData.license}\n`);
        
    } catch (error) {
        console.error('❌ Error al obtener la versión:', error.message);
        process.exit(1);
    }
}

// Ejecutar función
showVersion().catch(error => {
    console.error('Error fatal:', error);
    process.exit(1);
});