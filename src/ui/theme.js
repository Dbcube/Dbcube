'use strict';

const chalk = require('chalk');

/**
 * Paleta y primitivas de medida del CLI. Sin emojis: sólo color, peso y
 * alineación. Todo el estilo vive aquí para que no se disperse por los
 * comandos.
 */

// Cian de marca DBCube (el mismo del Studio). Fallback si no hay truecolor.
const BRAND = '#21CAE4';
const brand = (t) => (chalk.level >= 2 ? chalk.hex(BRAND) : chalk.cyan)(t);

// Códigos ANSI de color. Se quitan ANTES de medir: si no, el ancho sale mal y
// las líneas se descuadran (ése era justo el bug de las letras sobrepuestas).
const ANSI_RE = new RegExp('\\[[0-9;]*m', 'g');

const theme = {
  chalk,
  brand,

  // Texto
  title: (t) => chalk.bold(t),
  name: (t) => chalk.white(t),
  dim: (t) => chalk.gray(t),
  meta: (t) => chalk.gray(t),
  strong: (t) => chalk.bold.white(t),

  // Estados (palabras, no iconos)
  ok: (t) => chalk.green(t),
  fail: (t) => chalk.red(t),
  warn: (t) => chalk.yellow(t),
  skip: (t) => chalk.gray(t),

  // Frames del spinner: ASCII simple, se ve igual en cualquier terminal
  // (cmd.exe incluido) y no rompe el ancho de la línea.
  spinner: ['-', '\\', '|', '/'],

  /** Ancho útil: acotado a 80 para que las líneas no se descuadren. */
  width() {
    const cols = process.stdout.columns || 80;
    return Math.max(40, Math.min(cols, 80));
  },

  /** Quita los códigos de color. */
  stripAnsi(str) {
    return String(str).replace(ANSI_RE, '');
  },

  /** Longitud VISIBLE (sin ANSI). Medir SIEMPRE con esto. */
  visibleLength(str) {
    return theme.stripAnsi(str).length;
  },
};

module.exports = theme;
