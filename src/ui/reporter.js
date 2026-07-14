'use strict';

const renderer = require('./renderer');

/**
 * Puente entre el schema-builder (que ahora sólo EMITE eventos) y el renderer
 * del CLI (el único que dibuja). Aquí se traducen los nombres de operación a
 * claves i18n; el texto lo resuelve el renderer según el idioma activo.
 */

const OP_KEYS = {
  'CREATING DATABASE': 'op.creatingDatabase',
  'EXECUTING FRESH TABLES': 'op.freshTables',
  'EXECUTING REFRESH TABLES': 'op.refreshTables',
  'EXECUTING SEEDERS': 'op.seeders',
  'EXECUTING ALTER TABLES': 'op.alters',
  'EXECUTING TRIGGERS': 'op.triggers',
};

// Tipo de motor por base ("tienda" → "postgresql"), para la meta de la cabecera.
let dbTypes = {};

function setDatabaseTypes(map) {
  dbTypes = map || {};
}

/**
 * Instala el renderer del CLI en el schema-builder. Idempotente: si el paquete
 * no se puede resolver (uso standalone), no rompe nada.
 */
function install() {
  let UIUtils;
  try {
    ({ UIUtils } = require('@dbcube/schema-builder'));
  } catch {
    return false;
  }
  if (!UIUtils || typeof UIUtils.setReporter !== 'function') return false;

  UIUtils.setReporter({
    operationStart({ operation, database }) {
      const key = OP_KEYS[operation.toUpperCase()] || 'op.refreshTables';
      renderer.operationStart(key, database, dbTypes[database]);
    },
    itemStart({ name }) {
      renderer.taskStart(name);
    },
    itemSuccess({ name }) {
      renderer.taskDone(name);
    },
    itemError({ name }) {
      // El detalle del error se imprime en el resumen (con archivo y línea),
      // para no romper la columna de estados.
      renderer.taskFail(name);
    },
    operationEnd(summary) {
      renderer.operationEnd(summary);
    },
    fatal(err) {
      renderer.fatal(err);
    },
    raw(line) {
      renderer.raw(line);
    },
  });

  return true;
}

module.exports = { install, setDatabaseTypes, OP_KEYS };
