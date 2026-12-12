'use strict';
// Minifica los assets servidos (public/app.js, public/styles.css) a *.min.*
// El servidor prefiere el .min si existe. Los fuentes quedan intactos para editar.
const path = require('path');

let esbuild;
try {
  esbuild = require('esbuild');
} catch {
  console.error('esbuild no está instalado. Ejecuta: npm install');
  process.exit(1);
}

const pub = path.join(__dirname, '..', 'public');

esbuild.buildSync({
  entryPoints: [path.join(pub, 'app.js')],
  outfile: path.join(pub, 'app.min.js'),
  minify: true,
  legalComments: 'none',
  charset: 'utf8',
});

esbuild.buildSync({
  entryPoints: [path.join(pub, 'styles.css')],
  outfile: path.join(pub, 'styles.min.css'),
  minify: true,
  loader: { '.css': 'css' },
  charset: 'utf8',
});

console.log('✓ Minified → public/app.min.js + public/styles.min.css');
