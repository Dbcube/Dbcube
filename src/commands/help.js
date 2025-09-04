const { default: chalk } = require('chalk');

/**
 * Shows help information with all available DBCube CLI commands
 */
async function showHelp() {
    try {
        console.log(`\n${chalk.green('🚀 DBCube CLI - Command Reference')}`);
        console.log(`${chalk.gray('A powerful database toolkit for modern applications')}\n`);
        
        console.log(`${chalk.cyan.bold('USAGE:')}`);
        console.log(`  ${chalk.white('npx dbcube')} ${chalk.yellow('<command>')} ${chalk.gray('[options]')}\n`);
        
        console.log(`${chalk.cyan.bold('DATABASE COMMANDS:')}`);
        console.log(`  ${chalk.yellow('database:create')}           ${chalk.white('Create a new database with interactive setup')}`);
        console.log(`  ${chalk.yellow('run database:create')}       ${chalk.white('Alternative syntax for database creation')}`);
        console.log(`  ${chalk.yellow('run database:create:config')} ${chalk.white('Add database configuration only')}`);
        console.log(`  ${chalk.yellow('run database:create:physical')} ${chalk.white('Create physical database using existing config')}\n`);
        
        console.log(`${chalk.cyan.bold('TABLE COMMANDS:')}`);
        console.log(`  ${chalk.yellow('run table:fresh')}           ${chalk.white('Drop and recreate all tables from .cube files')}`);
        console.log(`  ${chalk.yellow('run table:refresh')}         ${chalk.white('Refresh table structures without dropping data')}\n`);
        
        console.log(`${chalk.cyan.bold('TRIGGER COMMANDS:')}`);
        console.log(`  ${chalk.yellow('run trigger:fresh')}         ${chalk.white('Recreate all database triggers from .cube files')}\n`);
        
        console.log(`${chalk.cyan.bold('SEEDER COMMANDS:')}`);
        console.log(`  ${chalk.yellow('run seeder:add')}            ${chalk.white('Add test data from seeder .cube files')}\n`);
        
        console.log(`${chalk.cyan.bold('UTILITY COMMANDS:')}`);
        console.log(`  ${chalk.yellow('version, --version, -v')}    ${chalk.white('Show CLI version information')}`);
        console.log(`  ${chalk.yellow('help, --help, -h')}          ${chalk.white('Show this help information')}\n`);
        
        console.log(`${chalk.cyan.bold('FILE STRUCTURE:')}`);
        console.log(`  ${chalk.gray('dbcube/')}`);
        console.log(`  ${chalk.gray('├── *.table.cube')}             ${chalk.white('Table schema definitions')}`);
        console.log(`  ${chalk.gray('├── *.seeder.cube')}            ${chalk.white('Test data and seeders')}`);
        console.log(`  ${chalk.gray('├── *.trigger.cube')}           ${chalk.white('Database triggers')}`);
        console.log(`  ${chalk.gray('└── dbcube.config.js')}         ${chalk.white('Database configuration file')}\n`);
        
        console.log(`${chalk.cyan.bold('EXAMPLES:')}`);
        console.log(`  ${chalk.gray('# Setup a new database')}`);
        console.log(`  ${chalk.white('npx dbcube database:create')}\n`);
        
        console.log(`  ${chalk.gray('# Recreate all tables')}`);
        console.log(`  ${chalk.white('npx dbcube run table:fresh')}\n`);
        
        console.log(`  ${chalk.gray('# Add seed data')}`);
        console.log(`  ${chalk.white('npx dbcube run seeder:add')}\n`);
        
        console.log(`${chalk.cyan.bold('CONFIGURATION:')}`);
        console.log(`  ${chalk.white('Create a')} ${chalk.yellow('dbcube.config.js')} ${chalk.white('file in your project root:')}`);
        console.log(`  ${chalk.gray('module.exports = (config) => {')}`);
        console.log(`  ${chalk.gray('  config.addDatabase({')}`);
        console.log(`  ${chalk.gray('    name: "myapp",')}`);
        console.log(`  ${chalk.gray('    type: "sqlite", // mysql, postgres, sqlite, mongodb')}`);
        console.log(`  ${chalk.gray('    // ... connection settings')}`);
        console.log(`  ${chalk.gray('  });')}`);
        console.log(`  ${chalk.gray('};')}\n`);
        
        console.log(`${chalk.cyan.bold('MORE INFO:')}`);
        console.log(`  ${chalk.white('Documentation:')} ${chalk.blue('https://github.com/Dbcube/query-builder')}`);
        console.log(`  ${chalk.white('Issues:')} ${chalk.blue('https://github.com/Dbcube/query-builder/issues')}\n`);
        
    } catch (error) {
        console.error('❌ Error showing help:', error.message);
        process.exit(1);
    }
}

// Ejecutar función
showHelp().catch(error => {
    console.error('Error fatal:', error);
    process.exit(1);
});