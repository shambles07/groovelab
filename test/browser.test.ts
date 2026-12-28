/* Plays the real page in Chromium and records what leaves the engine. */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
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

test('record as the very first button: a loop on tape plays on without its pattern, and undo takes it away', async () => {
    const page = await open();
    await page.evaluate("commands.tempo(240), state.shared.values.tape[3] = 3 / 12, state.tape.playing, refresh()");
    await page.locator('[data-do="record:tape"]').click();
    await page.waitForFunction('state.clips[0].length > 0');
    await page.waitForFunction('sound.onTape(0)');
    await page.locator('[data-do="record:tape"]').click();
    assert.deepEqual(await page.evaluate('[state.tape.playing, state.tape.recording, state.clips[0][0].from]'), [true, false, 0]);
    /* The head follows what is heard: it only runs forward, and jumps back once a round */
    const heads = await page.evaluate(`(async () => { const heads = []; for (let i = 0; i < 90; i++) { await new Promise(requestAnimationFrame); heads.push(headSeconds()); } return heads; })()`) as number[];
    assert.ok(heads.filter((head, i) => i && head < heads[i - 1]).length <= 2 && Math.max(...heads) <= 2 && new Set(heads).size > 60);
    await page.keyboard.press('Digit3');
    await page.evaluate('commands.stopAll()');
    await page.keyboard.press('Backspace');
    while (await page.evaluate('hasTape()')) await page.keyboard.press('Backspace');
    await page.waitForFunction('!sound.onTape(0) && sound.takes.size === 0');
    await page.close();
});

test('downloads a loop of the right length, and all tracks as a ZIP', async () => {
    const page = await open();
    await page.evaluate("commands.tempo(240), state.shared.values.tape[3] = 2 / 12, commands.mode('tape'), refresh()");
    await page.locator('[data-do="drawer:download"]').click();
    const save = async (): Promise<Buffer> => {
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save').click()]);
        return readFileSync(await download.path());
    };
    const mix = await save(), rate = mix.readUInt32LE(24);
    assert.equal(mix.length, 44 + rate * 6);
    assert.ok(mix.subarray(44).some(byte => byte !== 0));
    await page.locator('[data-set="saveWhat:tracks"]').click();
    const tracks = await save();
    assert.equal(tracks.readUInt32LE(0), 0x04034b50);
    assert.ok(tracks.length > mix.length * 5);
    await page.close();
});

test('a MIDI keyboard plays the chosen track, with velocity and pedal', async () => {
    const page = await open(), send = (...bytes: number[]): Promise<unknown> => page.evaluate(data => (window as any).keys.onmidimessage({ data }), bytes), held = (): Promise<unknown> => page.evaluate('[...live.held.values()].flat()');
    await page.evaluate(() => {
        const w = window as any;
        w.keys = { name: 'Keys', state: 'connected' };
        navigator.requestMIDIAccess = async () => ({ inputs: new Map([['1', w.keys]]), outputs: new Map() }) as any;
    });
    await page.evaluate('connectMidi()');
    await page.mouse.click(5, 5);
    await send(0x90, 72, 127);
    assert.deepEqual(await held(), [72]);
    await page.waitForFunction('sound.levels[0] > .05');
    await send(0xb0, 64, 127);
    await send(0x90, 72, 0);
    assert.deepEqual(await held(), [72], 'the pedal holds it');
    await send(0xb0, 64, 0);
    assert.deepEqual(await held(), []);
    await page.evaluate("commands.track(1)");
    await send(0x90, 38, 90);
    assert.deepEqual(await held(), [38]);
    await page.close();
});

test('patterns: an empty one starts at the end of the loop, and everything survives a reload', async () => {
    const page = await open(), read = <T>(script: string): Promise<T> => page.evaluate(script) as Promise<T>;
    await page.evaluate("run('tempo', 300)");
    await page.click('[data-do="play:pattern"]');
    await page.waitForFunction('live.position > 2');
    await page.click('[data-do="drawer:patterns"]');
    await page.click('[data-slot="1"]');
    assert.equal(await read('state.patternAt'), 0, 'it waits');
    await page.waitForFunction('state.patternAt === 1');
    assert.equal(await read('live.start'), 32);
    assert.ok(await read('state.tracks.every(track => track.steps.every(step => !step.notes.length))'));
    await page.click('[data-do="stop:pattern"]');
    await page.keyboard.press('Escape');
    await page.locator('.step').nth(4).click();
    await page.reload();
    assert.deepEqual(await read('[state.patternAt, state.bpm, state.tracks[0].steps.filter(step => step.notes.length).length]'), [1, 300, 1]);
    await page.evaluate("run('pattern', 0)");
    assert.equal(await read('state.tracks[0].steps.length'), 32);
    await page.close();
});

test('one tap on a step value opens the number pad and leaves it open', async () => {
    const context = await browser.newContext({ viewport: { width: 1180, height: 760 }, hasTouch: true }), page = await context.newPage();
    await page.goto(address);
    await page.waitForFunction('device.childElementCount > 0');
    /* Here the pad covers the cell, so the click that follows the tap lands on the pad */
    await page.evaluate("run('lanes', true); run('laneScroll', 9); run('knob', 1); run('laneSet', 9, 'lock', 65)");
    await page.locator('.cell[data-lane=lock][data-col="9"]').tap();
    await page.waitForTimeout(100);
    assert.ok(await page.locator('#pad.open').count());
    await page.locator('[data-pad="4"]').tap();
    await page.locator('[data-pad="Set"]').tap();
    assert.equal(await page.locator('#pad.open').count(), 0);
    assert.ok(Math.abs(await page.evaluate('state.tracks[0].steps[9].locks.analog[1].v') as number - .04) < .001);
    await context.close();
});

test('work saved by the first version still opens: same FM ratios, patterns in bank A', async () => {
    const context = await browser.newContext(), page = await context.newPage();
    await page.goto(address);
    await page.waitForFunction('device.childElementCount > 0');
    const old = await page.evaluate(`(() => {
        const step = { n: [[60, 1, 1]], l: { fm: [{ v: .2, glide: false }, null, null, null] } }, empty = { synth: [0], drum: [0] };
        const { pattern, waiting, ...rest } = packProject(), used = [{ synth: [step, 0] }, ...Array(5).fill(empty)];
        rest.tracks[0].values.fm[0] = .4;
        return JSON.stringify({ ...rest, version: 1, patternAt: 0, patterns: Array(16).fill(null).with(0, used).with(3, used) });
    })()`) as string;
    await context.close();

    const later = await browser.newContext(), again = await later.newPage();
    await again.addInitScript(saved => { localStorage.getItem('humdrum-project') ?? localStorage.setItem('humdrum-project', saved); }, old);
    await again.goto(address);
    await again.waitForFunction('device.childElementCount > 0');
    const read = () => again.evaluate('[toReal(RATIO, state.tracks[0].values.fm[0]), toReal(RATIO, state.tracks[0].steps[0].locks.fm[0].v), isEmptyPattern(3), isEmptyPattern(5), state.patterns.length]');
    assert.deepEqual(await read(), [3.5, 2, false, true, 128]);
    await again.reload();
    await again.waitForFunction('device.childElementCount > 0');
    assert.deepEqual(await read(), [3.5, 2, false, true, 128], 'and only once');
    await later.close();
});

test('work from before the longer Decay knob keeps its lengths, in the open pattern and in the ones at rest', async () => {
    const context = await browser.newContext(), page = await context.newPage();
    await page.goto(address);
    await page.waitForFunction('device.childElementCount > 0');
    /* Puts work in both places as version 2 did: every Decay at the very end of its knob, which was 4 seconds */
    await page.evaluate(`(async () => {
        const step = { n: [[60, 1, 1]], l: { 'env-amp': [null, { v: 1, glide: false }, null, null], 'drum-3': [null, { v: 1, glide: false }, null, null] } };
        const old = packProject(), used = () => [{ synth: [step, 0], drum: [0] }, ...Array.from({ length: 5 }, () => ({ synth: [0], drum: [0] }))];
        old.version = 2; old.pattern = used(); old.waiting = {};
        for (const track of old.tracks) for (const [id, values] of Object.entries(track.values)) if (/^(env-|drum-)/.test(id)) values[1] = 1;
        removeEventListener('pagehide', saveNow); saveSoon = saveNow = () => {};
        shelf.base.close();
        await new Promise(done => { indexedDB.deleteDatabase('humdrum').onsuccess = done; });
        await new Promise(done => { const open = indexedDB.open('humdrum', 1); open.onupgradeneeded = () => open.result.createObjectStore('patterns').put(used(), 9); open.onsuccess = () => { open.result.close(); done(); }; });
        localStorage.setItem('humdrum-project', JSON.stringify(old));
    })()`);
    const read = () => page.evaluate(`[
        ...['env-amp', 'env-filter'].map(id => toReal(PAGES.envelope.variants[id].params[1], state.tracks[0].values[id][1])),
        toReal(PAGES.drum.variants['drum-3'].params[1], state.tracks[1].values['drum-3'][1]),
        ...[state.tracks[0].steps, state.patterns[9][0].synth].flatMap(([step]) => [toReal(PAGES.envelope.variants['env-amp'].params[1], step.locks['env-amp'][1].v), toReal(PAGES.drum.variants['drum-3'].params[1], step.locks['drum-3'][1].v)]),
    ].map(Math.round)`);
    for (const visit of ['first', 'second']) {
        await page.reload();
        await page.waitForFunction('device.childElementCount > 0');
        assert.deepEqual(await read(), Array(7).fill(4000), `${visit} visit`);
        await page.waitForTimeout(700);
    }
    await context.close();
});

test('a preset keeps the sound without the steps, and a step can play it instead of its track', async () => {
    const page = await open(), evaluate = page.evaluate.bind(page);
    await evaluate(`run('track', 2); track().values[loaded('synth')][0] = .2; run('tab', 'presets'); run('nameBox', 'new')`);
    const suggested = await evaluate(`$('#namer input').placeholder`);
    await evaluate(`$('#namer').requestSubmit()`);
    assert.deepEqual(await evaluate(`state.presets.map(p => p.name)`), [suggested]);
    assert.ok(!(await evaluate(`JSON.stringify(state.presets)`) as string).includes('"notes"'));

    await evaluate(`track().values[loaded('synth')][0] = .9; run('lockSound', 3, versionOf(state.presets[0]))`);
    assert.deepEqual(await evaluate(`[guestOf(track().steps[3]).values[loaded('synth')][0], track().values[loaded('synth')][0]]`), [.2, .9]);

    /* Deleting the preset leaves the song alone, also after opening the page again */
    await evaluate(`shelfView.naming = state.presets[0].id; run('deletePreset')`);
    await page.waitForTimeout(1500);
    await page.reload();
    await page.waitForFunction('window.ready');
    assert.deepEqual(await evaluate(`[state.presets.length, guestName(state.tracks[2].steps[3].sound), soundChoices().length]`), [0, suggested, await evaluate(`state.lead`) === 2 ? 2 : 1]);
    await page.close();
});

test('a drum step with another kit is heard as that kit', async () => {
    const page = await open(), evaluate = page.evaluate.bind(page);
    /* The preset is the same kit behind a closed filter, so the locked step is the quiet one */
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction('sound.running');
    await evaluate(`state.tracks.forEach((t, i) => { if (i !== 1) t.alts.track[0] = 1; t.values.track[2] = t.values.track[3] = 0; }); run('track', 1)`);
    assert.equal(await evaluate(`track().source`), 'drum');
    await evaluate(`track().steps = Array.from({ length: 16 }, (_, i) => i % 8 ? newStep() : newStep(38)); 0`);
    await evaluate(`const kept = structuredClone(track().values); track().values[loaded('filter')][0] = 0; run('savePreset', 'Shut'); track().values = kept; run('lockSound', 8, versionOf(state.presets[0]))`);
    await evaluate(`run('play', 'pattern')`);
    await page.waitForFunction(`live.position >= 16`);
    const { rate, left } = await take(page), step = rate * 60 / 104 / 4, starts = [0, 0], first = left.findIndex(v => Math.abs(v) > .01);
    starts[0] = loudest(left.subarray(first, first + 3 * step));
    starts[1] = loudest(left.subarray(first + 8 * step - 200, first + 11 * step));
    assert.ok(starts[1] < starts[0] * .6, `${starts}`);
    await page.close();
});

test('the modulation grid on the page is what the engine plays', async () => {
    const page = await open(), sides = async () => {
        await page.evaluate('recorded = []');
        await page.keyboard.down('a');
        await page.waitForTimeout(400);
        await page.keyboard.up('a');
        const { left, right } = await take(page);
        await page.waitForTimeout(700);
        return loudness(left) / loudness(right);
    };
    await page.click('.brand');
    await page.evaluate("track().values.track[1] = .5; track().values['env-amp'][3] = .2; refresh()");
    const before = await sides();
    await page.keyboard.press('0');
    await page.keyboard.press('0');
    /* Keys, a low note and velocity all come from one key press. Velocity to pan, all the way */
    await page.click('[data-cross="6:3"]');
    await page.keyboard.press("'");
    await page.keyboard.type('100');
    await page.keyboard.press('Enter');
    const after = await sides();
    assert.ok(before > .7 && before < 1.4, `in the middle: ${before}`);
    assert.ok(after < .5, `to the right: ${after}`);
    await page.close();
});

test('Alt 1 and Alt 2 turn the track into a synth or drums', async () => {
    const page = await open();
    await page.keyboard.press('Alt+Digit2');
    assert.equal(await page.evaluate('track().source'), 'drum');
    await page.keyboard.press('Alt+Digit1');
    assert.equal(await page.evaluate('track().source'), 'synth');
    await page.close();
});

test('dragging the end of a note makes it longer, and a double-click types its length', async () => {
    const page = await open(), length = (): Promise<number> => page.evaluate('track().steps[1].notes[0].length');
    await page.click('.brand');
    await page.evaluate("run('track', 0); track().steps = emptySteps(); run('step', 1)");
    await page.waitForTimeout(600);
    const grip = (await page.locator('.grip[data-grip="1"]').boundingBox())!, end = (await page.locator('.step').nth(5).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + 20);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 3, grip.y + 20, { steps: 6 });
    await page.mouse.up();
    assert.equal(await length(), 5);
    const step = (await page.locator('.step').nth(1).boundingBox())!;
    await page.mouse.dblclick(step.x + 15, step.y + 30);
    await page.keyboard.type('20');
    await page.keyboard.press('Enter');
    assert.equal(await length(), 20);
    await page.close();
});

test('a recorded note is as long as its key was held', async () => {
    const page = await open();
    await page.click('.brand');
    await page.evaluate("run('track', 0); track().steps = emptySteps(); run('record', 'pattern')");
    await page.waitForTimeout(400);
    await page.keyboard.down('a');
    await page.waitForTimeout(800);
    await page.keyboard.up('a');
    const [length, bpm] = await page.evaluate('[track().steps.flatMap(step => step.notes)[0].length, state.bpm]') as [number, number];
    assert.ok(Math.abs(length - .8 * bpm / 15) < 1.5, `${length}`);
    await page.close();
});

test('voices and unison reach the engine and stay with the track', async () => {
    const page = await open();
    const sides = async (): Promise<number> => {
        await take(page);
        await page.keyboard.down('KeyD');
        await page.waitForTimeout(500);
        await page.keyboard.up('KeyD');
        const { left, right } = await take(page);
        assert.ok(loudest(left) > .01);
        return loudness(left.map((x, i) => x - right[i])) / loudness(left);
    };
    await page.evaluate("track().values.analog[3] = 0; track().values.track[1] = .5; run('knob', 0)");
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction('sound.running');
    const narrow = await sides();
    await page.keyboard.press('Alt+Digit3');
    await page.locator('#stack-voices').fill('16');
    await page.locator('#stack-unison').fill('4');
    await page.locator('#stack-spread').fill('100');
    const wide = await sides();
    assert.ok(wide > narrow + .2, `${narrow} became ${wide}`);
    await page.evaluate('saveNow()');
    await page.reload();
    assert.deepEqual(await page.evaluate('track().stack'), { voices: 16, unison: 4, detune: 15, spread: 100 });
    await page.close();
});

test('all drums: one drag draws a row, one undo takes it away', async () => {
    const page = await open(), hats = (): Promise<number> => page.evaluate('track().steps.slice(0, 16).filter(step => step.notes.some(({ note }) => note === DRUM_BASE + 9)).length');
    await page.keyboard.press('Alt+Digit4');
    await page.waitForTimeout(300);
    const before = await hats(), from = (await page.locator('[data-hit="9:0"]').boundingBox())!, to = (await page.locator('[data-hit="9:15"]').boundingBox())!;
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(to.x + 5, to.y + 5);
    await page.mouse.up();
    assert.equal(await hats(), 16);
    await page.keyboard.press('Backspace');
    assert.equal(await hats(), before);
    /* While it plays, the column that sounds is marked in all 16 rows */
    await page.keyboard.press('Space');
    await page.waitForFunction("document.querySelectorAll('.tick.now').length === 16");
    await page.close();
});

test('the large layout: a knob of each panel turns, locks, and undoes, and zooming out adds parts', async () => {
    const page = await open(), { evaluate } = { evaluate: (code: string): Promise<any> => page.evaluate(code) };
    await page.setViewportSize({ width: 2560, height: 1400 });
    await page.waitForFunction("large() && desk.size === 'middle'");
    const drag = async (dial: string, up: number): Promise<void> => {
        const { x, y, width, height } = (await page.locator(`[data-dial="${dial}"] .knob`).boundingBox())!;
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2, y + height / 2 - up);
        await page.mouse.up();
    };
    const panels = ['sound', 'filter', 'drive', 'voices', 'amp', 'fenv', 'lfo1', 'lfo2', 'fx1', 'fx2', 'mixer'];
    for (const id of panels) {
        const value = (): Promise<number> => evaluate(`readDial('${id}', 1).value`), before = await value();
        await drag(`${id}:1`, before > .5 ? -40 : 40);
        assert.notEqual(await value(), before, id);
        await page.keyboard.press('Backspace');
        assert.equal(await value(), before, `${id} after undo`);
    }
    /* Two panels, one open step */
    await evaluate("run('editStep', 1)");
    await drag('drive:0', 40);
    await drag('fenv:0', 40);
    assert.deepEqual(await evaluate('Object.keys(track().steps[1].locks).sort()'), ['drive-saturator', 'env-filter']);
    await evaluate("run('editStep', null)");
    /* The tape takes the place of the steps, and turning a knob elsewhere leaves it there */
    await page.locator('[data-do="mode:tape"]').click();
    await drag('filter:0', -30);
    assert.ok(await page.locator('#lanes').isVisible());
    await evaluate("run('mode', 'synth')");
    /* Smaller parts: the tape and all drums come out as well. The drums show while you are on a synth */
    await evaluate("state.deskZoom = .5, run('knob', 0)");
    assert.ok(await page.locator('#lanes').isVisible() && await page.locator('.seq').isVisible());
    const hits = (): Promise<number[]> => evaluate('[0, 1].map(i => state.tracks[i].steps[2].notes.filter(({ note }) => note === DRUM_BASE + 6).length)');
    const before = await hits();
    await page.locator('[data-hit="6:2"]').click();
    assert.deepEqual(await hits(), [before[0], before[1] + 1]);
    /* A small window goes back to the compact layout */
    await page.setViewportSize({ width: 1180, height: 760 });
    await page.waitForFunction('!large()');
    assert.ok(await page.locator('.knobs').isVisible());
    await page.close();
});

/* ---------- MIDI. The devices are made up, everything after them is real ---------- */

/** Opens humdrum with a keyboard with knobs and a drum machine plugged in. "midiSay" speaks as one of them, "midiHeard" is what they were sent */
async function openWithMidi(): Promise<Page> {
    const page = await open();
    await page.evaluate(() => {
        const w = window as any, port = (name: string) => ({ id: name, name, state: 'connected' }), names = ['Keys 25', 'Drum box'];
        const inputs = new Map(names.map(name => [name, { ...port(name), onmidimessage: null as any }])), outputs = new Map(names.map(name => [name, { ...port(name), send: (message: number[], time: number) => w.midiHeard.push({ name, message, time }) }]));
        w.midiHeard = [];
        w.midiSay = (name: string, data: number[], timeStamp = performance.now()) => inputs.get(name)!.onmidimessage({ data, timeStamp });
        (navigator as any).requestMIDIAccess = async () => ({ inputs, outputs });
    });
    await page.evaluate('connectMidi()');
    return page;
}
const knobAt = (page: Page, number: number, ...values: number[]): Promise<void> => page.evaluate(async ([number, ...values]) => {
    for (const value of values) {
        (window as any).midiSay('Keys 25', [0xb0, number, value]);
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
}, [number, ...values]);

for (const [layout, width, height, cutoff] of [['large', 1920, 1000, '[data-dial="filter:0"]'], ['compact', 1180, 760, '[data-enc="0"]']] as const) test(`Learn links a knob, and nothing jumps (${layout})`, async () => {
    const page = await openWithMidi(), value = (): Promise<number> => page.evaluate("track().values['filter-Low-pass'][0]"), before = await value();
    await page.setViewportSize({ width, height });
    await page.evaluate("run('page', 'filter')");
    await page.evaluate("run('learn')");
    await page.locator(cutoff).click();
    await knobAt(page, 74, 10, 11);
    assert.equal(await page.evaluate("linkFor('Keys 25', 'cc 0 74').to"), 'dial:filter:0');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate('learn.on'), false);
    /* The knob is far below: nothing happens until it reaches the value */
    await knobAt(page, 74, 12, 30, 50);
    assert.equal(await value(), before);
    await knobAt(page, 74, 70, 90, 100);
    assert.ok(Math.abs(await value() - 100 / 127) < .001, `${await value()}`);
    await page.keyboard.press('Backspace');
    assert.equal(await value(), before);
    /* On another track the same knob waits again, and does not lead away from the page you are on */
    await page.evaluate("run('track', 2), run('mode', 'mixer')");
    const other = await value();
    await knobAt(page, 74, 101);
    assert.equal(await value(), other);
    assert.equal(await page.evaluate('state.mode'), 'mixer');
    await page.close();
});

test('Learn finds out about knobs without end, links buttons, and remembers it all', async () => {
    const page = await openWithMidi();
    await page.evaluate("run('learn'), learn.chosen = 'dial:drive:0'");
    await knobAt(page, 20, 65, 65, 65, 65);
    assert.equal(await page.evaluate("linkFor('Keys 25', 'cc 0 20').kind"), 'offset');
    await page.locator('[data-do="play:pattern"]').click();
    assert.equal(await page.evaluate('state.pattern.playing'), false);
    await page.evaluate("midiSay('Keys 25', [0x99, 40, 100]), midiSay('Keys 25', [0x89, 40, 0]), run('learn')");
    const drive = (): Promise<number> => page.evaluate("track().values['drive-saturator'][0]"), before = await drive();
    await knobAt(page, 20, 60, 63);
    assert.ok(Math.abs(before - await drive() - .05) < .001);
    await page.evaluate("midiSay('Keys 25', [0x99, 40, 100]), midiSay('Keys 25', [0x89, 40, 0])");
    assert.equal(await page.evaluate('state.pattern.playing'), true);
    await page.reload();
    assert.deepEqual(await page.evaluate("midiSetup.devices['Keys 25'].links.map(({ to }) => to)"), ['dial:drive:0', 'press:do=play:pattern']);
    await page.close();
});

test('another device leads: its tempo, start and stop, and steps as it ticks', async () => {
    const page = await openWithMidi();
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction('sound.running');
    await page.waitForTimeout(500);
    await page.evaluate("run('followClock', 'Drum box'), run('sendClock', 'Keys 25')");
    const { off, bpm, playing } = await page.evaluate(async () => {
        const w = window as any, gap = 60000 / 135 / 24, from = performance.now() + 20;
        w.midiSay('Drum box', [0xfa]);
        for (let tick = 0; tick < 200; tick++) {
            const due = from + tick * gap;
            while (performance.now() < due) await new Promise(done => setTimeout(done, 1));
            w.midiSay('Drum box', [0xf8], due);
        }
        const heard = (globalThis as any).eval('sound.beat()'), wanted = (performance.now() - from) / gap / 24;
        const now = (globalThis as any).eval('({ bpm: state.bpm, playing: state.pattern.playing })');
        w.midiSay('Drum box', [0xfc]);
        return { off: (heard - wanted) * 60000 / 135, ...now };
    });
    assert.equal(bpm, 135);
    assert.equal(playing, true);
    assert.ok(Math.abs(off) < 12, `${off} ms off`);
    assert.equal(await page.evaluate('state.pattern.playing'), false);
    /* The one that leads hears nothing back, the other hears a start, a stop and ticks */
    const heard: { name: string; message: number[] }[] = await page.evaluate('midiHeard');
    assert.ok(heard.every(({ name }) => name === 'Keys 25'));
    await page.waitForFunction('midiHeard.some(({ message: [first] }) => first === 0xfc)');
    assert.ok(heard.some(({ message: [first] }) => first === 0xfa) && heard.filter(({ message: [first] }) => first === 0xf8).length > 150);
    await page.close();
});

test('the pitch wheel bends the track you are on, and lets go of it when you leave', async () => {
    const page = await openWithMidi(), sent = await page.evaluate(() => {
        const w = window as any, bends: [number, number][] = [], { sound } = w;
        sound.bend = (track: number, value: number) => bends.push([track, value]);
        w.midiSay('Keys 25', [0xe0, 127, 127]);
        (globalThis as any).eval("run('bendRange', 12), run('track', 2)");
        w.midiSay('Keys 25', [0xe0, 0, 0]);
        w.midiSay('Keys 25', [0xe0, 0, 64]);
        return bends;
    });
    assert.deepEqual(sent.map(([track, value]) => [track, value + 0]), [[0, 2], [0, 0], [2, -12], [2, 0]]);
    await page.close();
});

test('the timing slider: a device that sounds late gets its clock earlier, or is waited for', async () => {
    const page = await openWithMidi();
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction('sound.running');
    await page.evaluate("run('midi'), run('sendClock', 'Keys 25'), run('sendClock', 'Drum box')");
    await page.locator('[data-late="Drum box"]').fill('30');
    assert.equal(await page.locator('.swing:has([data-late="Drum box"]) b').textContent(), '30 ms late');
    await page.evaluate("run('play', 'pattern')");
    await page.waitForTimeout(2500);
    /* Tick by tick from the same Start, once both have settled */
    const early: number[] = await page.evaluate(() => {
        const heard = (window as any).midiHeard as { name: string; message: number[]; time: number }[];
        const [keys, box] = ['Keys 25', 'Drum box'].map(name => { const own = heard.filter(one => one.name === name); return own.slice(own.findIndex(({ message: [first] }) => first === 0xfa) + 1).filter(({ message: [first] }) => first === 0xf8).map(({ time }) => time); });
        return keys!.slice(24, 72).map((time, i) => time - box![i + 24]!);
    });
    assert.ok(early.length === 48 && early.every(ms => Math.abs(ms - 30) < 2), `${early}`);
    /* The slider stays the same element while you drag it, and is remembered */
    assert.equal(await page.evaluate("(() => { const input = $('[data-late^=Drum]'); run('deviceLate', 'Drum box', 31); refresh(); return input.isConnected && input.value; })()"), '31');
    await page.locator('[data-late="Drum box"]').dblclick();
    assert.equal(await page.evaluate("lateOf('Drum box')"), 0);
    await page.evaluate("run('stop', 'pattern'), run('followClock', 'Drum box'), run('deviceLate', 'Drum box', 40)");
    const behind: number = await page.evaluate(async () => {
        const w = window as any, gap = 60000 / 120 / 24, from = performance.now() + 20;
        w.midiSay('Drum box', [0xfa]);
        for (let tick = 0; tick < 144; tick++) {
            const due = from + tick * gap;
            while (performance.now() < due) await new Promise(done => setTimeout(done, 1));
            w.midiSay('Drum box', [0xf8], due);
        }
        return performance.now() - from - (globalThis as any).eval('sound.beat()') * 500;
    });
    assert.ok(Math.abs(behind - 40) < 12, `${behind} ms behind`);
    await page.reload();
    assert.equal(await page.evaluate("lateOf('Drum box')"), 40);
    await page.close();
});
