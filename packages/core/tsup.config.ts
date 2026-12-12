import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/install.ts', 'src/bin.ts'],
  format: ['cjs', 'esm'],
  dts: false,
  clean: true,
  outDir: 'dist',
  splitting: false,
  sourcemap: true,
  outExtension: ({ format }) => ({
    js: format === 'cjs' ? '.cjs' : '.js',
  }),
});