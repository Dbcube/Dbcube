import * as fs from 'fs';
import * as path from 'path';

/**
 * Cargador de variables de entorno propio de DBCube.
 *
 * Evita que el usuario tenga que instalar `dotenv` y escribir
 * `require("dotenv").config()` al inicio de su dbcube.config.js. DBCube carga
 * el `.env` del proyecto automáticamente ANTES de evaluar la configuración.
 *
 * Estrategia:
 *   1. `process.loadEnvFile()` — nativo de Node 20.6+ (cero dependencias).
 *   2. Fallback: parser propio mínimo (KEY=VALUE, comillas, comentarios, export).
 *
 * No sobrescribe variables ya presentes en process.env (las del shell mandan).
 */
export class EnvLoader {
  /**
   * Carga el archivo .env indicado (o ./.env del cwd) en process.env.
   * Silencioso si el archivo no existe. Devuelve true si cargó algo.
   */
  static load(envPath?: string): boolean {
    const file = envPath || path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(file)) return false;

    // Camino preferido: cargador nativo de Node (20.6+).
    const proc = process as unknown as { loadEnvFile?: (p: string) => void };
    if (typeof proc.loadEnvFile === 'function') {
      try {
        proc.loadEnvFile(file);
        return true;
      } catch {
        // Cae al parser propio si el nativo falla por algún motivo.
      }
    }

    try {
      const parsed = EnvLoader.parse(fs.readFileSync(file, 'utf8'));
      for (const [key, value] of Object.entries(parsed)) {
        if (process.env[key] === undefined) {
          process.env[key] = value;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Parser mínimo de formato .env. Soporta:
   *   KEY=value · KEY="value con espacios" · KEY='literal' · export KEY=value
   *   comentarios con # · líneas en blanco · \n \t en comillas dobles.
   */
  static parse(content: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;

      const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
      const eq = withoutExport.indexOf('=');
      if (eq === -1) continue;

      const key = withoutExport.slice(0, eq).trim();
      if (!key) continue;

      let value = withoutExport.slice(eq + 1).trim();

      if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') {
        value = value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"');
      } else if (value.length >= 2 && value[0] === "'" && value[value.length - 1] === "'") {
        value = value.slice(1, -1);
      } else {
        const hash = value.indexOf(' #');
        if (hash !== -1) value = value.slice(0, hash).trim();
      }

      out[key] = value;
    }
    return out;
  }
}

export default EnvLoader;
