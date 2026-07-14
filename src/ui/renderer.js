'use strict';

const theme = require('./theme');
const { t } = require('../i18n');

/**
 * Renderer ÚNICO del CLI (estilo Laravel Artisan).
 *
 *   Applying schema  tienda (postgresql)
 *
 *   users ....................................... DONE
 *   orders ...................................... FAIL
 *
 *   1 applied, 1 failed                          412ms
 *
 * Reglas que evitan los bugs de la UI vieja:
 *  - UN solo dueño del stdout y UNA sola línea viva a la vez. Nada más escribe.
 *  - La línea pendiente se BORRA a lo ancho completo antes de escribir el
 *    resultado; así el spinner nunca deja restos ni se sobrepone.
 *  - Sin TTY (CI, pipes) no hay spinner: sólo la línea final. Imposible solapar.
 *  - El progreso lo dispara el trabajo REAL (eventos del schema-builder), no un
 *    temporizador cosmético.
 */

const out = process.stdout;
const isTTY = Boolean(out.isTTY) && process.env.CI !== 'true' && process.env.DBCUBE_NO_TTY !== '1';

const INDENT = '  ';

// ── Estado de la línea viva ──────────────────────────────────────────────────
let timer = null;
let frame = 0;
let pending = null; // nombre del item en curso
let pendingStatus = null; // texto a la derecha (p. ej. "45%"); si es null, spinner
let started = 0; // inicio de la operación (ms)
let counts = { ok: 0, fail: 0 };

function clearLine() {
  if (!isTTY || pending === null) return;
  const cols = (out.columns || 80) - 1;
  out.write('\r' + ' '.repeat(Math.max(0, cols)) + '\r');
}

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** Construye "name ....... STATUS" alineado al ancho útil. */
function taskLine(name, status, colorFn) {
  const w = theme.width();
  const dots = Math.max(3, w - INDENT.length - name.length - status.length - 2);
  return `${INDENT}${theme.name(name)} ${theme.dim('.'.repeat(dots))} ${colorFn(status)}`;
}

function drawPending() {
  if (!isTTY || pending === null) return;
  clearLine();
  const status = pendingStatus !== null ? pendingStatus : theme.spinner[frame % theme.spinner.length];
  out.write(taskLine(pending, status, theme.dim));
}

// ── API ──────────────────────────────────────────────────────────────────────
const renderer = {
  isTTY,

  /** Cabecera de operación: "Applying schema  tienda (postgresql)". */
  operationStart(opKey, database, type) {
    started = Date.now();
    counts = { ok: 0, fail: 0 };
    const meta = type ? `${database} (${type})` : database;
    out.write('\n');
    out.write(`${INDENT}${theme.brand(theme.title(t(opKey)))}  ${theme.meta(meta)}\n`);
    out.write('\n');
  },

  /** Empieza un item: dibuja la línea viva (sólo TTY). */
  taskStart(name) {
    stopTimer();
    pending = name;
    pendingStatus = null;
    frame = 0;
    if (!isTTY) return;
    drawPending();
    timer = setInterval(() => {
      frame++;
      drawPending();
    }, 90);
    if (typeof timer.unref === 'function') timer.unref();
  },

  /**
   * Actualiza el lado derecho de la línea viva (p. ej. "45%" al descargar).
   * Reemplaza al spinner mientras haya texto. Sin TTY no dibuja nada: el
   * progreso intermedio no aporta en un log.
   */
  taskProgress(status) {
    pendingStatus = status;
    drawPending();
  },

  /** Cierra el item en curso con un estado final. */
  taskEnd(name, statusKey, colorFn) {
    stopTimer();
    clearLine();
    const label = name || pending || '';
    out.write(taskLine(label, t(statusKey), colorFn) + '\n');
    pending = null;
    pendingStatus = null;
  },

  taskDone(name) {
    counts.ok++;
    renderer.taskEnd(name, 'status.done', theme.ok);
  },

  taskFail(name) {
    counts.fail++;
    renderer.taskEnd(name, 'status.fail', theme.fail);
  },

  taskSkip(name) {
    renderer.taskEnd(name, 'status.skip', theme.skip);
  },

  /** Resumen: "3 applied, 1 failed                412ms". */
  operationEnd(summary) {
    stopTimer();
    clearLine();
    pending = null;

    const ok = summary?.successCount ?? counts.ok;
    const failed = summary?.errorCount ?? counts.fail;
    const ms = Date.now() - (summary?.startTime ?? started);
    const elapsed = ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;

    // Etiquetas por defecto ("3 applied, 1 failed"); un comando puede dar las
    // suyas (validate: "3 valid, 1 invalid") sin duplicar el layout.
    const okKey = summary?.okKey ?? 'summary.applied';
    const failKey = summary?.failKey ?? 'summary.failed';

    const parts = [];
    if (ok > 0) parts.push(t(okKey, { count: ok }));
    if (failed > 0) parts.push(t(failKey, { count: failed }));
    const left = parts.length ? parts.join(', ') : t('summary.noChanges');

    const w = theme.width();
    const gap = Math.max(2, w - INDENT.length - left.length - elapsed.length);

    out.write('\n');
    out.write(
      `${INDENT}${failed > 0 ? theme.fail(left) : theme.strong(left)}${' '.repeat(gap)}${theme.dim(elapsed)}\n`
    );

    if (summary?.errors?.length) renderer.errors(summary.errors);
    out.write('\n');
  },

  /** Detalle de errores, debajo del resumen. */
  errors(errors) {
    for (const err of errors) {
      out.write('\n');
      out.write(`${INDENT}${theme.fail(theme.title(err.itemName || t('error.title')))}\n`);
      out.write(`${INDENT}  ${theme.name(err.error)}\n`);

      if (err.filePath) {
        const loc = err.lineNumber ? `${err.filePath}:${err.lineNumber}` : err.filePath;
        out.write(`${INDENT}  ${theme.dim(loc)}\n`);
        renderer.codeContext(err.filePath, err.lineNumber);
      }
    }
  },

  /** Contexto de código alrededor del error (sin iconos, sólo un marcador). */
  codeContext(filePath, lineNumber) {
    if (!lineNumber) return;
    let lines;
    try {
      lines = require('fs').readFileSync(filePath, 'utf8').split('\n');
    } catch {
      return;
    }

    const start = Math.max(0, lineNumber - 3);
    const end = Math.min(lines.length, lineNumber + 2);

    out.write('\n');
    for (let i = start; i < end; i++) {
      const n = String(i + 1).padStart(4, ' ');
      const isErr = i + 1 === lineNumber;
      const mark = isErr ? theme.fail('>') : ' ';
      const text = isErr ? theme.name(lines[i]) : theme.dim(lines[i]);
      out.write(`${INDENT}  ${theme.dim(n)} ${mark} ${text}\n`);
    }
  },

  /** Error fatal fuera del ciclo de items. */
  fatal(err) {
    stopTimer();
    clearLine();
    pending = null;
    out.write('\n');
    out.write(`${INDENT}${theme.fail(theme.title(t('error.title')))}  ${theme.name(err.message)}\n`);
    if (err.filePath) {
      const loc = err.lineNumber ? `${err.filePath}:${err.lineNumber}` : err.filePath;
      out.write(`${INDENT}${theme.dim(loc)}\n`);
      renderer.codeContext(err.filePath, err.lineNumber);
    }
    out.write('\n');
  },

  /** Línea cruda (dry-run: SQL). */
  raw(line) {
    out.write(`${INDENT}  ${theme.dim(line)}\n`);
  },

  // ── Primitivas para los comandos ──────────────────────────────────────────
  blank() {
    out.write('\n');
  },

  /** "Applying schema  tienda" sin ser una operación con items. */
  section(title, meta) {
    out.write('\n');
    out.write(
      `${INDENT}${theme.brand(theme.title(title))}${meta ? '  ' + theme.meta(meta) : ''}\n`
    );
    out.write('\n');
  },

  /** Par clave/valor alineado. */
  field(label, value) {
    const pad = 11;
    out.write(`${INDENT}${theme.dim(label.padEnd(pad))}${theme.name(value)}\n`);
  },

  line(text = '') {
    out.write(`${INDENT}${text}\n`);
  },

  /** Cierra la línea viva si quedó abierta (p. ej. al abortar). */
  release() {
    stopTimer();
    clearLine();
    pending = null;
    pendingStatus = null;
  },
};

// Si el proceso muere con una línea viva abierta, no dejamos la terminal rota.
process.on('exit', () => renderer.release());

module.exports = renderer;
