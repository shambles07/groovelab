/* Builds humdrum into dist/. With --serve it also serves the page and rebuilds whenever a file
   changes. Only this computer can open it, unless BIND=0.0.0.0 lets others in. PORT=1234 picks another port. esbuild does all of it: it turns TypeScript into
   JavaScript and joins the engine's files into one. */

import { cp, mkdir, rm } from 'node:fs/promises';
import { watch } from 'node:fs';
import { context } from 'esbuild';

const port = Number(process.env.PORT) || 4860, host = process.env.BIND || '127.0.0.1', serving = process.argv.includes('--serve');

const copyPage = () => cp('src/ui', 'dist', { recursive: true });

/* A change to many files at once, such as a git update, comes as a burst of events. Wait
   until it is quiet, then copy once: two copies at the same time trip over each other */
let waiting;
function copySoon() {
    clearTimeout(waiting);
    waiting = setTimeout(async () => {
        try {
            await copyPage();
        } catch (problem) {
            console.error(`Could not copy the page (${problem.code}), trying again`);
            copySoon();
        }
    }, 80);
}

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
await copyPage();

const builder = await context({
    entryPoints: { engine: 'src/engine/worklet.ts', sound: 'src/sound/sound.ts', mixdown: 'src/sound/mixdown-worker.ts' },
    outdir: 'dist',
    bundle: true,
    format: 'iife',
    target: 'es2022',
    sourcemap: serving && 'inline',
});
await builder.rebuild();

if (serving) {
    await builder.watch();
    watch('src/ui', { recursive: true }, copySoon);
    try {
        await builder.serve({ servedir: 'dist', host, port });
        console.log(`humdrum is at http://localhost:${port}  (Ctrl+C stops it)`);
        if (host !== '127.0.0.1') console.log(`It listens on ${host}, so others can open it too. Browsers only allow sound there over HTTPS: see "Let others in" in the README`);
    } catch (problem) {
        console.error(`Could not listen on ${host}, port ${port} (${problem.message}). If another program has that port, try: make dev PORT=${port + 1}`);
        process.exit(1);
    }
} else await builder.dispose();
