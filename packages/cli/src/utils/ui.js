'use strict';

const theme = require('../ui/theme');
const renderer = require('../ui/renderer');
const { t } = require('../i18n');

/**
 * UI compartida del CLI. Fachada delgada sobre el renderer único: los comandos
 * NO escriben en stdout por su cuenta (eso causaba las salidas duplicadas y
 * superpuestas). Sin emojis: estado en palabras, color y alineación.
 *
 * La API se mantiene igual que antes para no tocar los ~20 comandos.
 */

const chalk = theme.chalk;

const ui = {
  chalk,
  theme,
  renderer,
  t,

  brand: (text) => theme.brand(theme.title(text)),

  /** Banner del CLI/help. */
  banner(subtitle = 'Database toolkit powered by Rust') {
    renderer.blank();
    renderer.line(`${theme.brand(theme.title('DBCube'))} ${theme.dim('CLI')}`);
    renderer.line(theme.dim(subtitle));
    renderer.blank();
  },

  /** Cabecera de comando. El 2º parámetro (icono) se ignora: ya no hay iconos. */
  header(title, _icon) {
    renderer.section(title);
  },

  /** Detalle bajo una cabecera. */
  item(label, value) {
    if (value === undefined) renderer.line(theme.name(label));
    else renderer.field(label, String(value));
  },

  success(message) {
    renderer.line(`${theme.ok('OK')}  ${theme.name(message)}`);
  },

  info(message) {
    renderer.line(theme.name(message));
  },

  warn(message) {
    renderer.line(`${theme.warn('!')}  ${theme.name(message)}`);
  },

  dim(message) {
    renderer.line(theme.dim(message));
  },

  step(message) {
    renderer.line(`${theme.dim('-')} ${theme.name(message)}`);
  },

  /** Error con título y pistas accionables. */
  error(message, hints = []) {
    renderer.release();
    renderer.blank();
    renderer.line(`${theme.fail(theme.title(t('error.title')))}  ${theme.name(message)}`);
    for (const h of hints) renderer.line(`  ${theme.dim(h)}`);
    renderer.blank();
  },

  cancelled() {
    renderer.release();
    renderer.blank();
    renderer.line(theme.dim(t('error.cancelled')));
    renderer.blank();
  },

  aborted() {
    renderer.release();
    renderer.blank();
    renderer.line(theme.warn(t('error.aborted')));
    renderer.blank();
  },

  /**
   * Manejador central de errores. Traduce fallos comunes a mensajes claros,
   * sin stacks (salvo DBCUBE_DEBUG=1), y sale con el código adecuado.
   */
  handleError(error) {
    renderer.release();

    // Ctrl+C / prompt cerrado.
    if (error && (error.name === 'ExitPromptError' || /force closed/i.test(error.message || ''))) {
      ui.cancelled();
      process.exit(0);
    }

    const msg = (error && error.message) || String(error);

    // Config de base de datos ausente (errores internos típicos).
    if (msg.includes("reading 'init'") || msg.includes("reading 'getDatabase'") || msg.includes("reading 'type'")) {
      ui.error(t('error.noConfig'), [t('error.noConfigHint1'), t('error.noConfigHint2')]);
      process.exit(1);
    }

    ui.error(msg);
    if (process.env.DBCUBE_DEBUG === '1' || process.env.DBCUBE_DEBUG === 'true') {
      console.error(error);
    }
    process.exit(1);
  },
};

module.exports = ui;
