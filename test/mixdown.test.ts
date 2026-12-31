import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToEngine } from '../src/engine/messages.ts';
import { mixdown, renderFile, type Library, type MixdownJob } from '../src/sound/mixdown.ts';
import { encode, wavHeader } from '../src/sound/wav.ts';
import { PAGE_SIZE } from '../src/engine/tape.ts';
import { change, loudest, loudness, makeEngine, PLAIN, play, RATE, render, step, tempo } from './helpers.ts';

const BAR = RATE * 2, rest = () => step();
const nothing: Library = async take => ({ take, pages: [] });
/** A page with a different number in every cell */
const stamped: Library = async (take, pages) => ({ take, pages: pages.map(page => ({ page, data: new Int16Array(PAGE_SIZE).map((_, i) => (page * 91 + (i >> 1)) % 4001 - 2000) })) });

/** What the interface would send for a short pattern on track 1 */
function song(more: ToEngine[] = []): ToEngine[] {
    const messages: ToEngine[] = [], engine = makeEngine(), hear = (message: ToEngine) => messages.push(message);
    engine.handle = hear;
    for (const track of [0, 1]) change(engine, { ...PLAIN, ampSustain: 0, ampDecay: 80 }, track);
    tempo(engine, 120);
    hear({ type: 'pattern', track: 0, number: 0, steps: [step(48), rest(), step(60), rest()] });
    return [...messages, ...more];
}
const job = (changes: Partial<MixdownJob>): MixdownJob => ({ rate: RATE, depth: 16, files: [{ name: 'mix.wav', track: -1 }], messages: song(), from: 0, to: BAR, loop: true, bpm: 120, tapeBpm: 120, speed: 1, library: null as unknown as MessagePort, ...changes });
async function sound(changes: Partial<MixdownJob>, track = -1, library = nothing): Promise<{ left: number[]; right: number[] }> {
    const left: number[] = [], right: number[] = [];
    await renderFile(job(changes), track, library, (l, r) => { left.push(...l); right.push(...r); }, () => {});
    return { left, right };
}

test('a loop file has exactly the length of the loop, and matches what you hear', async () => {
    const { left } = await sound({}), live = makeEngine({ ampSustain: 0, ampDecay: 80 });
    tempo(live, 120);
    live.handle({ type: 'pattern', track: 0, number: 0, steps: [step(48), rest(), step(60), rest()] });
    render(live, 12288 / RATE);
    play(live);
    const heard = render(live, 4.1).left.subarray(BAR + 32);
    assert.equal(left.length, BAR);
    assert.ok(loudness(Float32Array.from(left)) > .02);
    assert.ok(loudest(Float32Array.from(left, (v, i) => v - heard[i])) < loudest(heard) * .003, `differs by ${loudest(Float32Array.from(left, (v, i) => v - heard[i]))} of ${loudest(heard)}`);
});

test('at half speed the file is twice as long; the whole tape keeps its echoes', async () => {
    assert.equal((await sound({ speed: .5 })).left.length, BAR * 2);
    const { left } = await sound({ loop: false });
    assert.ok(left.length > BAR && left.length <= BAR + 12 * RATE);
    assert.ok(loudest(Float32Array.from(left.slice(-100))) < 2e-4);
});

test('tape reaches the file without gaps, whichever pages it needs', async () => {
    const clips: ToEngine[] = [{ type: 'clips', track: 1, clips: [{ take: 5, from: 0, to: 400000 }], heard: 5 }];
    const settings = song().map((message): ToEngine => (message.type === 'pattern' ? { ...message, steps: [rest()] } : message));
    for (const from of [0, 30000]) {
        const { left } = await sound({ messages: [...settings, ...clips], from, to: from + 200000 }, -1, stamped);
        const wave = Float32Array.from(left), expected = Float32Array.from(left, (_, i) => ((from + i) >> 15) * 91 + ((from + i) & 32767)).map(v => v % 4001 - 2000);
        const scale = loudest(wave) / 2000;
        assert.ok(scale > .00001 && wave.every((v, i) => i < 2000 || Math.abs(v - expected[i] * scale) < scale * 20), `from ${from}`);
    }
});

test('a single track leaves the others out', async () => {
    assert.ok(loudest(Float32Array.from((await sound({}, 3)).left)) < 1e-4);
    assert.ok(loudest(Float32Array.from((await sound({}, 0)).left)) > .02);
});

test('16-bit and 24-bit files hold the right numbers', () => {
    const header = Buffer.from(wavHeader(48000, 24, 1000));
    assert.equal(header.toString('latin1', 0, 4) + header.toString('latin1', 8, 16), 'RIFFWAVEfmt ');
    assert.deepEqual([header.readUInt32LE(4), header.readUInt16LE(22), header.readUInt32LE(24), header.readUInt32LE(28), header.readUInt16LE(32), header.readUInt16LE(34), header.readUInt32LE(40)], [6036, 2, 48000, 288000, 6, 24, 6000]);
    const left = Float32Array.of(0, 1, -1, 2), right = Float32Array.of(.5, 0, 0, -2), wide = Buffer.from(encode(left, right, 24)), narrow = Buffer.from(encode(left, right, 16));
    assert.deepEqual(Array.from({ length: 8 }, (_, i) => wide.readIntLE(i * 3, 3)), [0, 4194304, 8388607, 0, -8388607, 0, 8388607, -8388608]);
    [0, 16384, 32767, 0, -32767, 0, 32767, -32768].forEach((want, i) => assert.ok(Math.abs(narrow.readInt16LE(i * 2) - want) <= 1));
});

test('all tracks come as one ZIP that other programs can open', async () => {
    const files = [0, 1].map(track => ({ name: `track-${track + 1}.wav`, track })), file = await mixdown(job({ files }), nothing, () => {});
    const path = join(mkdtempSync(join(tmpdir(), 'humdrum-')), 'tracks.zip');
    writeFileSync(path, Buffer.from(await file.arrayBuffer()));
    const listing = execFileSync('python3', ['-c', 'import sys,zipfile,wave\nz=zipfile.ZipFile(sys.argv[1])\nprint(z.testzip())\nfor n in z.namelist():\n    w=wave.open(z.open(n)); print(n,w.getnchannels(),w.getframerate(),w.getnframes())', path], { encoding: 'utf8' });
    assert.equal(listing.trim(), `None\ntrack-1.wav 2 48000 ${BAR}\ntrack-2.wav 2 48000 ${BAR}`);
});

test('tracks that run backwards, or round their own loop, sound the same in the file', async () => {
    const LONG = 200000, clips = [{ take: 5, from: 0, to: 90000 }, { take: 5, from: 90000, to: LONG, shift: -70000 }];
    const lanes: ToEngine[] = [
        { type: 'clips', track: 1, clips, heard: 5 }, { type: 'lane', track: 1, lane: { reversed: true, loopFrom: 0, loopTo: 0 } },
        { type: 'clips', track: 2, clips, heard: 5 }, { type: 'lane', track: 2, lane: { reversed: true, loopFrom: 30000, loopTo: 100001.5 } },
    ];
    const silent = song().map((message): ToEngine => (message.type === 'pattern' ? { ...message, steps: [rest()] } : message)), messages = [...silent, ...lanes];
    const { left } = await sound({ messages, to: LONG, loop: false }, -1, stamped), live = makeEngine();
    for (const message of messages) live.handle(message);
    const { pages } = await stamped(5, Array.from({ length: 9 }, (_, i) => i));
    for (const { page, data } of pages) live.tape.setPage(5, page, data);
    render(live, 12288 / RATE);
    play(live, true, false, { playing: true, end: LONG });
    const heard = render(live, LONG / RATE).left;
    assert.ok(loudest(heard) > .001);
    assert.ok(loudest(Float32Array.from({ length: LONG - 200 }, (_, i) => left[i] - heard[i + 32])) < 1e-4);
});
