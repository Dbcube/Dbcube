'use strict';

/**
 * Español. Se activa con `--es` en cualquier comando (o DBCUBE_LANG=es).
 * Sólo traduce las SALIDAS del CLI: los comandos, flags y nombres de archivo
 * siguen siendo los mismos.
 */
module.exports = {
  'status.done': 'HECHO',
  'status.fail': 'FALLÓ',
  'status.skip': 'OMITIDO',
  'status.dryRun': 'SIMULADO',

  'op.creatingDatabase': 'Creando base de datos',
  'op.freshTables': 'Aplicando esquema (fresh)',
  'op.refreshTables': 'Aplicando esquema',
  'op.seeders': 'Ejecutando seeders',
  'op.alters': 'Aplicando migraciones',
  'op.triggers': 'Aplicando triggers',

  'summary.applied': '{count} aplicados',
  'summary.failed': '{count} con error',
  'summary.noChanges': 'Sin cambios',
  'summary.database': 'Base de datos',

  'error.title': 'Error',
  'error.unknownCommand': 'Comando desconocido: {command}',
  'error.didYouMean': 'Quizás quisiste decir',
  'error.runHelp': 'Ejecuta {command} para ver todos los comandos disponibles.',
  'error.runDoctor': 'Ejecuta {command} para diagnosticar tu configuración.',
  'error.noConfig': 'No se encontró la configuración de la base de datos.',
  'error.noConfigHint1': 'Ejecuta: npx dbcube run database:create',
  'error.noConfigHint2': 'O revisa que la base de datos esté configurada en dbcube.config.js',
  'error.cancelled': 'Cancelado.',
  'error.aborted': 'Cancelado. No se hizo ningún cambio.',
  'error.unableToReadFile': '(no se pudo mostrar el contexto del código)',

  // help
  'help.tagline': 'Toolkit de bases de datos impulsado por Rust',
  'help.usage': 'USO',
  'help.usageLine': 'npx dbcube <comando> [opciones]',
  'help.langHint': 'Añade --es a cualquier comando para ver la salida en español.',

  'help.section.project': 'PROYECTO',
  'help.section.database': 'BASE DE DATOS',
  'help.section.tables': 'TABLAS',
  'help.section.migrations': 'MIGRACIONES',
  'help.section.seedersTriggers': 'SEEDERS Y TRIGGERS',
  'help.section.binaries': 'BINARIOS',
  'help.section.utility': 'UTILIDADES',
  'help.section.files': 'ESTRUCTURA DE ARCHIVOS',
  'help.section.examples': 'EJEMPLOS',
  'help.section.more': 'MÁS INFORMACIÓN',

  'help.init': 'Crea un proyecto DBCube (config + dbcube/ + ejemplo)',
  'help.generate': 'Genera tipos TypeScript desde los .table.cube',
  'help.validate': 'Valida todos los .cube sin ejecutar (ideal para CI)',
  'help.doctor': 'Diagnostica config, binarios y conexión a la base de datos',
  'help.dev': 'Modo watch: los cambios en .cube se aplican solos',
  'help.studio': 'Abre la interfaz gráfica local en el navegador',

  'help.databaseCreate': 'Crea una base de datos con asistente interactivo',
  'help.databaseCreateConfig': 'Añade sólo la configuración de la base de datos',
  'help.databaseCreatePhysical': 'Crea la base física a partir de la config existente',

  'help.tableFresh': 'Elimina y recrea todas las tablas desde los .cube',
  'help.tableRefresh': 'Actualiza la estructura sin borrar los datos',
  'help.tableAlter': 'Aplica las migraciones .alter.cube PENDIENTES (con historial)',
  'help.tableAlterOpts': 'Opciones: --dry-run (sólo muestra el SQL), --all (ignora el historial)',

  'help.migrateStatus': 'Muestra las migraciones aplicadas y pendientes',
  'help.migrateRollback': 'Revierte el último lote de migraciones aplicado',
  'help.pull': 'Genera archivos .table.cube DESDE una base existente',

  'help.seederAdd': 'Inserta datos de prueba desde los .seeder.cube',
  'help.triggerFresh': 'Recrea todos los triggers desde los .trigger.cube',

  'help.update': 'Revisa y actualiza los engines a la última versión',
  'help.download': 'Descarga engines (opcionalmente una versión concreta)',
  'help.engines': 'Engines: query-engine, schema-engine',

  'help.version': 'Muestra la versión del CLI',
  'help.help': 'Muestra esta ayuda',

  'help.fileTable': 'Definiciones de esquema de tablas',
  'help.fileAlter': 'Migraciones ALTER TABLE',
  'help.fileSeeder': 'Datos de prueba y seeders',
  'help.fileTrigger': 'Triggers de la base de datos',
  'help.fileConfig': 'Archivo de configuración de la base de datos',

  'help.exSetup': 'Configurar una base de datos nueva',
  'help.exFresh': 'Recrear todas las tablas',
  'help.exAlter': 'Aplicar migraciones .alter.cube',
  'help.exSeed': 'Insertar datos de prueba',
  'help.exSpanish': 'El mismo comando, con la salida en español',

  'help.docs': 'Documentación',
  'help.issues': 'Reportar problemas',

  // update / download (engines)
  'update.title': 'Engines',
  'update.checking': 'Comprobando versiones',
  'update.upToDate': 'Todos los engines están al día.',
  'update.notInstalled': 'no instalado',
  'update.available': '{engine}: {local} -> {remote}',
  'update.current': '{engine}: {version} (al día)',
  'update.incomplete': '{engine}: {version} (instalación incompleta, falta {missing}) -> reinstalando',
  'update.updating': 'Actualizando engines',
  'update.downloading': 'Descargando',
  'update.extracting': 'Extrayendo',
  'update.checkFailed': 'No se pudo comprobar {engine}: {message}',
  'update.done': '{count} engine(s) actualizados.',
  'update.partial': 'Actualización parcial: {ok} de {total} engines actualizados.',
  'update.none': 'No se actualizó ningún engine.',

  // migrate:status / migrate:rollback
  'migrate.statusTitle': 'Estado de migraciones',
  'migrate.none': 'No se encontraron migraciones .alter.cube.',
  'migrate.applied': 'APLICADAS',
  'migrate.pending': 'PENDIENTES',
  'migrate.reversible': 'reversible',
  'migrate.irreversible': 'irreversible',
  'migrate.applyWith': 'Aplícalas con: {command}',
  'migrate.modified': 'Modificadas después de aplicarse:',
  'migrate.modifiedHint': '— crea un alter NUEVO en vez de editar los ya aplicados',

  'rollback.nothing': 'No hay nada que revertir — no hay migraciones aplicadas.',
  'rollback.cannot': 'No se puede revertir el lote {batch}.',
  'rollback.irreversibleFile': '{file} contiene directivas irreversibles (@deleteColumn / @changeEnumValues)',
  'rollback.manualHint': 'Escribe un .alter.cube manual para deshacer esos cambios.',
  'rollback.rolling': 'Revirtiendo lote {batch}',
  'rollback.done': 'Lote {batch} revertido.',
  'rollback.updateCubes': 'Recuerda actualizar tus .table.cube si reflejaban esos cambios.',

  // run download
  'download.title': 'Descargar engines',
  'download.selectEngine': 'Selecciona el engine a descargar',
  'download.selectVersion': 'Selecciona la versión',
  'download.latest': 'Última',
  'download.unsupported': 'Engine no soportado: {engine}',
  'download.availableEngines': 'Engines disponibles: {list}',
  'download.tooManyArgs': 'Demasiados argumentos.',
  'download.usage': 'Uso:',
  // init
  'init.title': 'Inicializando proyecto',
  'init.configCreated': '{name} creado',
  'init.configExists': '{name} ya existe',
  'init.dirCreated': 'dbcube/ creado',
  'init.dirExists': 'dbcube/ ya existe',
  'init.exampleCreated': '{path} creado',
  'init.gitignore': '.gitignore actualizado',
  'init.nextSteps': 'Siguientes pasos',
  'init.step1': 'npx dbcube run database:create   — configura tu primera base de datos',
  'init.step2': 'edita {path}   — define tu esquema',
  'init.step3': 'npx dbcube run table:fresh   — crea las tablas',
  'init.step4': 'npx dbcube generate   — genera los tipos TypeScript',

  // pull (introspection)
  'pull.title': 'Importando esquema',
  'pull.noTables': 'No se encontraron tablas.',
  'pull.exists': '{table} ya existe — se escribió {backup} en su lugar (revisa y combina a mano)',
  'pull.complete': 'Importación completa. Revisa los cubes generados.',
  'pull.written': '{count} tabla(s) escritas',

  // generate (types)
  'generate.title': 'Generando tipos',
  'generate.count': '{count} tabla(s)',
  'generate.noFiles': 'No se encontraron archivos .table.cube en dbcube/',
  'generate.skipped': 'no se pudieron leer las columnas',
  'generate.written': 'Tipos escritos en {path}',
  'generate.usage': 'Uso:',
  'generate.generated': '{count} generados',

  'validate.title': 'Validando cubes',
  'validate.count': '{count} archivo(s)',
  'validate.noFiles': 'No se encontraron archivos .cube en dbcube/',
  'validate.valid': '{count} válidos',
  'validate.invalid': '{count} inválidos',

  'alter.noPending': 'No hay migraciones pendientes — todo está al día.',
  'alter.useAllHint': 'Usa --all para volver a ejecutar los alter ya aplicados.',
  'alter.errors': '{count} error(es) al aplicar migraciones — el lote NO se registró.',
  'alter.fixHint': 'Corrige los archivos .alter.cube y vuelve a ejecutar table:alter.',
  'alter.recorded': 'Lote {batch} registrado en dbcube/migrations.json',
  'alter.statusHint': 'Estado: npx dbcube migrate:status — Revertir: npx dbcube migrate:rollback',
  'alter.noFiles': 'No se encontraron archivos .alter.cube en dbcube/.',
  'alter.createOne': 'Crea uno, por ejemplo dbcube/add_email.alter.cube:',

  'fresh.destructive': 'OPERACIÓN DESTRUCTIVA',
  'fresh.willDrop': 'table:fresh ELIMINA y recrea TODAS las tablas.',
  'fresh.dataLost': 'SE PERDERÁN TODOS LOS DATOS de forma permanente en:',
  'fresh.useRefresh': 'Para actualizar esquemas SIN perder datos usa: {command}',
  'fresh.confirm': 'Escribe {name} para confirmar (cualquier otra cosa cancela)',
  'fresh.needsConfirm': 'table:fresh es destructivo y requiere confirmación.',
  'fresh.nonInteractive': 'Entorno no interactivo detectado — pasa {flag} para continuar (p. ej. en CI).',
  'fresh.noDatabase': 'Ninguna base de datos seleccionada. No hay nada que hacer.',
};
