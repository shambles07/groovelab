/* Plays the real page in Chromium and records what leaves the engine. */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { loudest, loudness } from './helpers.ts';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const problems: string[] = [];
let server: Server, browser: Browser, address = '';

before(async () => {
    execFileSync('node', ['scripts/build.mjs']);
    server = createServer((request, response) => {
        const path = new URL(request.url ?? '/', 'http://x').pathname, file = join('dist', path === '/' ? 'index.html' : path);
        if (!existsSync(file)) return void response.writeHead(404).end();
        response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        createReadStream(file).pipe(response);
    }).listen(0);
    address = `http://localhost:${(server.address() as AddressInfo).port}/`;
    browser = await chromium.launch();
});
after(async () => {
    assert.deepEqual(problems, []);
    await browser.close();
    server.close();
});

/** Opens humdrum with a tape recorder clipped to the engine's output */
async function open(): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
    page.on('pageerror', error => { problems.push(error.message); });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
        const w = window as any, connect = AudioNode.prototype.connect as any;
        w.recorded = [];
        const code = `registerProcessor('recorder', class extends AudioWorkletProcessor { process([[left, right]]) { if (left) this.port.postMessage([currentFrame, left.slice(), right.slice()]); return true; } })`;
        AudioNode.prototype.connect = function (this: AudioNode, target: any, ...rest: any[]) {
            if (target === this.context.destination) this.context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))).then(() => {
                const recorder = new AudioWorkletNode(this.context, 'recorder');
                recorder.port.onmessage = e => w.recorded.push(e.data);
                connect.call(this, recorder);
                w.ready = true;
            });
            return connect.call(this, target, ...rest);
        } as any;
    });
    await page.goto(address);
    await page.waitForFunction('window.ready');
    return page;
}

const take = async (page: Page): Promise<{ rate: number; frames: number[]; left: Float32Array; right: Float32Array }> => {
    const { rate, blocks } = await page.evaluate(() => {
        const w = window as any, blocks = w.recorded.map(([frame, left, right]: [number, Float32Array, Float32Array]) => [frame, [...left], [...right]]);
        w.recorded.length = 0;
        return { rate: w.sound.context.sampleRate as number, blocks: blocks as [number, number[], number[]][] };
    });
    return { rate, frames: blocks.map(b => b[0]), left: Float32Array.from(blocks.flatMap(b => b[1])), right: Float32Array.from(blocks.flatMap(b => b[2])) };
};

test('a key makes sound, lifting it ends the sound', async () => {
    const page = await open();
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction('sound.running');
    await take(page);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(300);
    await page.keyboard.up('KeyD');
    const { left, right } = await take(page);
    assert.ok(loudest(left) > .05, `peak ${loudest(left)}`);
    assert.ok(left.some((l, i) => Math.abs(l - right[i]) > .01), 'left and right differ');
    await page.waitForFunction('sound.status.voices === 0', undefined, { timeout: 5000 });
    await page.close();
});

test('the pattern plays on every track, and keeps perfect time while the page is frozen', async () => {
    const page = await open();
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction('sound.running');
    /* One short drum on every step of one track, everything else silent */
    await page.evaluate(() => {
        const w = window as any, evaluate = w.eval;
        evaluate(`state.tracks.forEach((t, i) => { if (i !== 1) t.alts.track[0] = 1; t.values.track[2] = t.values.track[3] = 0; t.steps = Array.from({ length: 16 }, () => newStep(i === 1 ? 39 : 60)); }); state.link = false; run('tempo', 120);`);
    });
    await take(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(700);
    await page.evaluate(() => { const end = performance.now() + 500; while (performance.now() < end) { /* freeze */ } });
    await page.waitForTimeout(700);
    const { rate, frames, left } = await take(page), onsets: number[] = [];
    assert.ok(frames.every((frame, i) => !i || frame === frames[i - 1] + 128), 'no block is missing');
    for (let i = 1; i < left.length; i++) if (Math.abs(left[i]) > .004 && (!onsets.length || i - onsets.at(-1)! > rate / 16)) onsets.push(i);
    const gaps = onsets.slice(1).map((at, i) => at - onsets[i]), step = rate / 8;
    assert.ok(gaps.length >= 12, `${gaps.length + 1} hits`);
    /* Noise starts a little differently each time, so allow a millisecond for finding the start */
    assert.ok(gaps.every(gap => Math.abs(gap - step) < rate / 1000), gaps.join());
    await page.close();
});

test('the lights follow what is heard, and changes reach the engine', async () => {
    const page = await open();
    await page.keyboard.press('Space');
    await page.waitForFunction('sound.running && live.beats > 1');
    const apart = await page.evaluate(() => (window as any).eval('Math.abs(live.beats - sound.beat())'));
    assert.ok(apart < .1, `${apart} beats apart`);
    assert.ok(await page.evaluate(() => (window as any).eval('sound.played(live.position, 0) !== null')));
    await page.waitForTimeout(600);
    const loud = loudness((await take(page)).left.slice(-20000));
    await page.evaluate(() => (window as any).eval('state.tracks.forEach((t, i) => run("trackAlt", i, 0))'));
    await page.waitForTimeout(4500);
    const { left } = await take(page), quiet = loudness(left.slice(-8000));
    assert.ok(quiet < loud / 30, `muting everything: ${loud} then ${quiet}`);
    console.log('    ' + await page.evaluate(() => (window as any).sound.describe()));
    await page.close();
});
