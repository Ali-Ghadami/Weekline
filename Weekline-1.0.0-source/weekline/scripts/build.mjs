import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'
await mkdir('dist', { recursive: true })
await Promise.all([
  build({
    entryPoints: ['src/desktop/main.ts', 'src/desktop/worker.ts', 'src/desktop/preload.ts'],
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    bundle: true,
    external: ['electron'],
    outdir: 'dist',
    legalComments: 'eof',
  }),
  build({
    entryPoints: ['src/ui/app.tsx'],
    bundle: true,
    target: 'chrome135',
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.woff2': 'file' },
    outdir: 'dist',
    legalComments: 'eof',
  }),
  cp('assets/icon.png', 'dist/icon.png'),
  cp('src/ui/index.html', 'dist/index.html'),
])
