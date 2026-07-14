'use strict';

/**
 * i18n del CLI. Inglés por defecto; `--es` (o DBCUBE_LANG=es) cambia SÓLO las
 * salidas — los comandos y flags no se traducen nunca.
 */

const catalogs = {
  en: require('./en'),
  es: require('./es'),
};

const FALLBACK = 'en';
let current = FALLBACK;

/** Idiomas soportados (para validar flags). */
const supported = Object.keys(catalogs);

function setLang(lang) {
  current = catalogs[lang] ? lang : FALLBACK;
  return current;
}

function getLang() {
  return current;
}

/**
 * Detecta el idioma desde argv/env y DEVUELVE argv sin los flags de idioma,
 * para que los comandos no los vean como argumentos suyos.
 *
 *   dbcube help --es        → español
 *   dbcube run table:fresh --es
 *   DBCUBE_LANG=es dbcube help
 */
function detectFromArgv(argv) {
  let lang = catalogs[process.env.DBCUBE_LANG] ? process.env.DBCUBE_LANG : FALLBACK;

  const rest = [];
  for (const arg of argv) {
    if (arg === '--es') {
      lang = 'es';
      continue;
    }
    if (arg === '--en') {
      lang = 'en';
      continue;
    }
    const m = /^--lang(?:=(.+))?$/.exec(arg);
    if (m && m[1]) {
      lang = catalogs[m[1]] ? m[1] : lang;
      continue;
    }
    rest.push(arg);
  }

  setLang(lang);
  return rest;
}

/**
 * Traduce una clave. Interpola {vars}. Si falta la clave en el idioma actual
 * cae a inglés; si tampoco está, devuelve la clave (nunca lanza).
 */
function t(key, vars) {
  const raw = catalogs[current]?.[key] ?? catalogs[FALLBACK][key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : `{${name}}`
  );
}

module.exports = { t, setLang, getLang, detectFromArgv, supported };
