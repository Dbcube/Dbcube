import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: false,
  clean: true,
  outDir: 'dist',
  splitting: false,
  sourcemap: true,
  // @dbcube/ai and @dbcube/vector are peer deps (contracts only) — never bundle.
  external: ['@dbcube/ai', '@dbcube/vector'],
  outExtension: ({ format }) => ({
    js: format === 'cjs' ? '.cjs' : '.js',
  }),
});
