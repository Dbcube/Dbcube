'use strict';

/**
 * Catálogo por defecto (inglés). Es la fuente de verdad: cualquier clave que
 * falte en otro idioma cae aquí.
 */
module.exports = {
  // Estados de tarea (columna derecha, estilo Artisan)
  'status.done': 'DONE',
  'status.fail': 'FAIL',
  'status.skip': 'SKIP',
  'status.dryRun': 'DRY RUN',

  // Operaciones (cabecera)
  'op.creatingDatabase': 'Creating database',
  'op.freshTables': 'Applying schema (fresh)',
  'op.refreshTables': 'Applying schema',
  'op.seeders': 'Running seeders',
  'op.alters': 'Applying migrations',
  'op.triggers': 'Applying triggers',

  // Resumen
  'summary.applied': '{count} applied',
  'summary.failed': '{count} failed',
  'summary.noChanges': 'No changes',
  'summary.database': 'Database',

  // Errores / ayuda
  'error.title': 'Error',
  'error.unknownCommand': 'Unknown command: {command}',
  'error.didYouMean': 'Did you mean',
  'error.runHelp': 'Run {command} to see all available commands.',
  'error.runDoctor': 'Run {command} to diagnose your setup.',
  'error.noConfig': 'Database configuration not found.',
  'error.noConfigHint1': 'Run: npx dbcube run database:create',
  'error.noConfigHint2': 'Or check that the database is configured in dbcube.config.js',
  'error.cancelled': 'Cancelled.',
  'error.aborted': 'Aborted. No changes were made.',
  'error.unableToReadFile': '(unable to show code context)',

  // help
  'help.tagline': 'Database toolkit powered by Rust',
  'help.usage': 'USAGE',
  'help.usageLine': 'npx dbcube <command> [options]',
  'help.langHint': 'Add --es to any command to get the output in Spanish.',

  'help.section.project': 'PROJECT',
  'help.section.database': 'DATABASE',
  'help.section.tables': 'TABLES',
  'help.section.migrations': 'MIGRATIONS',
  'help.section.seedersTriggers': 'SEEDERS & TRIGGERS',
  'help.section.binaries': 'BINARIES',
  'help.section.utility': 'UTILITY',
  'help.section.files': 'FILE STRUCTURE',
  'help.section.examples': 'EXAMPLES',
  'help.section.more': 'MORE INFO',

  'help.init': 'Scaffold a new DBCube project (config + dbcube/ + example)',
  'help.generate': 'Generate TypeScript types from .table.cube files',
  'help.validate': 'Validate every .cube file without executing (CI-friendly)',
  'help.doctor': 'Diagnose config, binaries and database connectivity',
  'help.dev': 'Watch mode: .cube changes apply automatically',
  'help.studio': 'Open the local database GUI in the browser',

  'help.databaseCreate': 'Create a new database with interactive setup',
  'help.databaseCreateConfig': 'Add database configuration only',
  'help.databaseCreatePhysical': 'Create the physical database from existing config',

  'help.tableFresh': 'Drop and recreate all tables from .cube files',
  'help.tableRefresh': 'Update table structures without dropping data',
  'help.tableAlter': 'Apply PENDING .alter.cube migrations (tracked)',
  'help.tableAlterOpts': 'Options: --dry-run (print SQL only), --all (ignore history)',

  'help.migrateStatus': 'Show applied and pending migrations',
  'help.migrateRollback': 'Revert the last applied migration batch',
  'help.pull': 'Generate .table.cube files FROM an existing database',

  'help.seederAdd': 'Insert test data from .seeder.cube files',
  'help.triggerFresh': 'Recreate all database triggers from .trigger.cube files',

  'help.update': 'Check and update engines to the latest version',
  'help.download': 'Download engines (optionally a specific version)',
  'help.engines': 'Engines: query-engine, schema-engine',

  'help.version': 'Show CLI version information',
  'help.help': 'Show this help',

  'help.fileTable': 'Table schema definitions',
  'help.fileAlter': 'ALTER TABLE migrations',
  'help.fileSeeder': 'Test data and seeders',
  'help.fileTrigger': 'Database triggers',
  'help.fileConfig': 'Database configuration file',

  'help.exSetup': 'Set up a new database',
  'help.exFresh': 'Recreate all tables',
  'help.exAlter': 'Apply .alter.cube migrations',
  'help.exSeed': 'Insert seed data',
  'help.exSpanish': 'Same command, output in Spanish',

  'help.docs': 'Documentation',
  'help.issues': 'Issues',

  // update / download (engines)
  'update.title': 'Engines',
  'update.checking': 'Checking versions',
  'update.upToDate': 'All engines are up to date.',
  'update.notInstalled': 'not installed',
  'update.available': '{engine}: {local} -> {remote}',
  'update.current': '{engine}: {version} (up to date)',
  'update.incomplete': '{engine}: {version} (incomplete install, missing {missing}) -> reinstalling',
  'update.updating': 'Updating engines',
  'update.downloading': 'Downloading',
  'update.extracting': 'Extracting',
  'update.checkFailed': 'Could not check {engine}: {message}',
  'update.done': '{count} engine(s) updated.',
  'update.partial': 'Partial update: {ok} of {total} engines updated.',
  'update.none': 'No engines were updated.',

  // migrate:status / migrate:rollback
  'migrate.statusTitle': 'Migration status',
  'migrate.none': 'No .alter.cube migrations found.',
  'migrate.applied': 'APPLIED',
  'migrate.pending': 'PENDING',
  'migrate.reversible': 'reversible',
  'migrate.irreversible': 'irreversible',
  'migrate.applyWith': 'Apply with: {command}',
  'migrate.modified': 'Modified after being applied:',
  'migrate.modifiedHint': '— create a NEW alter file instead of editing applied ones',

  'rollback.nothing': 'Nothing to roll back — no applied migrations.',
  'rollback.cannot': 'Cannot roll back batch {batch}.',
  'rollback.irreversibleFile': '{file} contains irreversible directives (@deleteColumn / @changeEnumValues)',
  'rollback.manualHint': 'Write a manual .alter.cube to undo those changes.',
  'rollback.rolling': 'Rolling back batch {batch}',
  'rollback.done': 'Batch {batch} rolled back.',
  'rollback.updateCubes': 'Remember to update your .table.cube files if they reflected those changes.',

  // run download
  'download.title': 'Download engines',
  'download.selectEngine': 'Select the engine to download',
  'download.selectVersion': 'Select the version',
  'download.latest': 'Latest',
  'download.unsupported': 'Unsupported engine: {engine}',
  'download.availableEngines': 'Available engines: {list}',
  'download.tooManyArgs': 'Too many arguments.',
  'download.usage': 'Usage:',
  // init
  'init.title': 'Initializing project',
  'init.configCreated': '{name} created',
  'init.configExists': '{name} already exists',
  'init.dirCreated': 'dbcube/ created',
  'init.dirExists': 'dbcube/ already exists',
  'init.exampleCreated': '{path} created',
  'init.gitignore': '.gitignore updated',
  'init.nextSteps': 'Next steps',
  'init.step1': 'npx dbcube run database:create   — configure your first database',
  'init.step2': 'edit {path}   — define your schema',
  'init.step3': 'npx dbcube run table:fresh   — create the tables',
  'init.step4': 'npx dbcube generate   — generate TypeScript types',

  // pull (introspection)
  'pull.title': 'Pulling schema',
  'pull.noTables': 'No tables found.',
  'pull.exists': '{table} already exists — wrote {backup} instead (diff & merge manually)',
  'pull.complete': 'Pull complete. Review the generated cubes.',
  'pull.written': '{count} table(s) written',

  // generate (types)
  'generate.title': 'Generating types',
  'generate.count': '{count} table(s)',
  'generate.noFiles': 'No .table.cube files found in dbcube/',
  'generate.skipped': 'could not parse columns',
  'generate.written': 'Types written to {path}',
  'generate.usage': 'Usage:',
  'generate.generated': '{count} generated',

  'validate.title': 'Validating cubes',
  'validate.count': '{count} file(s)',
  'validate.noFiles': 'No .cube files found in dbcube/',
  'validate.valid': '{count} valid',
  'validate.invalid': '{count} invalid',

  'alter.noPending': 'No pending migrations — everything is up to date.',
  'alter.useAllHint': 'Use --all to re-run alter files that were already applied.',
  'alter.errors': '{count} error(s) applying migrations — batch NOT recorded.',
  'alter.fixHint': 'Fix the .alter.cube files and run table:alter again.',
  'alter.recorded': 'Recorded batch {batch} in dbcube/migrations.json',
  'alter.statusHint': 'Status: npx dbcube migrate:status — Rollback: npx dbcube migrate:rollback',
  'alter.noFiles': 'No .alter.cube files found in dbcube/.',
  'alter.createOne': 'Create one, for example dbcube/add_email.alter.cube:',

  // table:fresh (destructivo)
  'fresh.destructive': 'DESTRUCTIVE OPERATION',
  'fresh.willDrop': 'table:fresh will DROP and recreate ALL tables.',
  'fresh.dataLost': 'ALL DATA WILL BE PERMANENTLY LOST in:',
  'fresh.useRefresh': 'To update schemas WITHOUT losing data use: {command}',
  'fresh.confirm': 'Type {name} to confirm (anything else aborts)',
  'fresh.needsConfirm': 'table:fresh is destructive and needs confirmation.',
  'fresh.nonInteractive': 'Non-interactive environment detected — pass {flag} to proceed (e.g. in CI).',
  'fresh.noDatabase': 'No database selected. Nothing to do.',
};
