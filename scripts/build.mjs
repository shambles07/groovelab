/* Builds humdrum into dist/. With --serve it also serves the page on localhost and
   rebuilds whenever a file changes. esbuild does all of it: it turns TypeScript into
   JavaScript and joins the engine's files into one. */

import { cp, mkdir, rm } from 'node:fs/promises';
import { watch } from 'node:fs';
import { context } from 'esbuild';

const PORT = 8080, serving = process.argv.includes('--serve');

const copyPage = () => cp('src/ui', 'dist', { recursive: true });

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
await copyPage();

const builder = await context({
    entryPoints: { engine: 'src/engine/worklet.ts', sound: 'src/sound/sound.ts' },
    outdir: 'dist',
    bundle: true,
    format: 'iife',
    target: 'es2022',
    sourcemap: serving && 'inline',
});
await builder.rebuild();

if (serving) {
    await builder.watch();
    watch('src/ui', { recursive: true }, copyPage);
    await builder.serve({ servedir: 'dist', port: PORT });
    console.log(`humdrum is at http://localhost:${PORT}  (Ctrl+C stops it)`);
} else await builder.dispose();
