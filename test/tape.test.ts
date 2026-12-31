import test from 'node:test';
import assert from 'node:assert/strict';
import { SYNTH, TRACKS } from '../src/engine/parameters.ts';
import { PAGE_SIZE } from '../src/engine/tape.ts';
import { CHUNK } from '../src/engine/maths.ts';
import type { Clip } from '../src/engine/messages.ts';
import type { Engine } from '../src/engine/engine.ts';
import { addTape, change, decibels, lift, loudest, loudness, makeEngine, play, press, RATE, render, roll, sharpestBend, step, strengthAt, tempo, type Settings } from './helpers.ts';

const SINE: Settings = { synth: SYNTH.fm, macro1: 1, macro2: 0, macro3: 0, macro4: 0, ampAttack: 5, ampRelease: 20 };
const LIMITER_DELAY = 32, rest = () => step(), bar = (bpm: number) => RATE * 240 / bpm;

/** Notes what is recorded, as the interface would */
function listen(engine: Engine): Clip[][] {
    const clips: Clip[][] = Array.from({ length: TRACKS }, () => []);
    engine.tape.onTakes = (from, to, takes) => takes.forEach((take, i) => { if (take) clips[i].push({ take, from, to }); });
    return clips;
}
const difference = (a: Float32Array, b: Float32Array): Float32Array => a.map((v, i) => v - b[i]);

test('a loop plays back exactly what was recorded, and the pattern does not double it', () => {
    const engine = makeEngine({ ampSustain: 0, ampDecay: 60, macro2: .4 }), clips = listen(engine);
    addTape(engine, 12);
    tempo(engine, 120);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(48), rest(), step(60), rest(), step(55), step(67), rest(), rest()] });
    render(engine, .1);
    play(engine, true, false, { playing: true, recording: 1, loopTo: bar(120) });
    const { left } = render(engine, 6.2), length = bar(120), pass = (i: number) => left.slice(LIMITER_DELAY + i * length, LIMITER_DELAY + (i + 1) * length);
    assert.ok(loudness(pass(0)) > .02);
    for (const i of [1, 2]) assert.ok(loudest(difference(pass(0), pass(i))) < .0005, `pass ${i + 1} differs by ${loudest(difference(pass(0), pass(i)))}`);
    assert.equal(clips[0].length, 1, 'silent rounds leave no takes');
    assert.deepEqual([clips[0][0].from, clips[0][0].to], [0, length]);
});

test('tape and pattern stay together for minutes at an awkward tempo', () => {
    const engine = makeEngine();
    addTape(engine, 6);
    tempo(engine, 137);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [rest()] });
    play(engine, true, false, { playing: true, bpm: 137, loopTo: bar(137) });
    let worst = 0, rounds = 0;
    engine.onStep = position => {
        if (position % 16) return;
        const { head } = engine.tape;
        worst = Math.max(worst, Math.min(head, bar(137) - head));
        rounds++;
    };
    render(engine, 120);
    assert.ok(rounds > 65 && worst <= 1.5, `${worst.toFixed(2)} samples apart after ${rounds} rounds`);
});

test('playing along adds a layer; leaving it out is an undo', () => {
    const engine = makeEngine({ ampSustain: 0, ampDecay: 60 }), clips = listen(engine);
    addTape(engine, 12);
    tempo(engine, 120);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(48), rest(), rest(), rest()] });
    const tape = { playing: true, recording: 1, loopTo: bar(120) };
    play(engine, true, false, tape);
    render(engine, 2.5);
    press(engine, 72);
    render(engine, .1);
    lift(engine, 72);
    render(engine, 1.4);
    assert.equal(clips[0].length, 2);
    const level = () => strengthAt(render(engine, 2).left, 440 * 2 ** (3 / 12)), withLayer = level();
    engine.handle({ type: 'clips', track: 0, clips: [clips[0][0]], heard: clips[0][1].take });
    assert.ok(withLayer > 10 * level(), 'the played note is gone, the first take is still there');
    assert.ok(loudness(render(engine, 2).left) > .01);
});

test('a take the interface has not heard of yet is not lost', () => {
    const engine = makeEngine(), clips = listen(engine);
    addTape(engine, 6);
    roll(engine, { recording: 1 });
    press(engine, 60);
    render(engine, .5);
    roll(engine, {});
    engine.handle({ type: 'clips', track: 0, clips: [], heard: 0 });
    lift(engine, 60);
    render(engine, .3);
    roll(engine, { seek: 1 });
    assert.ok(loudness(render(engine, .4).left) > .02);
    engine.handle({ type: 'clips', track: 0, clips: [], heard: clips[0][0].take });
    render(engine, .05);
    assert.equal(loudest(render(engine, .1).left), 0);
});

/** Records a held A (440 Hz) for a second at one speed, and returns what it sounds like at another */
function recordAndPlay(recordSpeed: number, playSpeed: number): Float32Array {
    const engine = makeEngine(SINE), clips = listen(engine);
    addTape(engine, 40);
    render(engine, .1);
    press(engine, 69);
    render(engine, .1);
    const start = recordSpeed < 0 ? 8 * RATE : 0;
    roll(engine, { recording: 1, speed: recordSpeed, seek: 1, head: start });
    render(engine, 1);
    roll(engine, { playing: false, speed: recordSpeed, seek: 1, head: start });
    lift(engine, 69);
    render(engine, .3);
    const { from, to } = clips[0][0];
    roll(engine, { speed: playSpeed, seek: 2, head: playSpeed < 0 ? to : from });
    render(engine, .05);
    return render(engine, .2).left;
}
for (const [recorded, played, hz] of [[1, 2, 880], [1, .5, 220], [1, -1, 440], [1, 4, 1760], [1, .125, 55], [.5, .5, 440], [2, 2, 440], [2, 1, 220], [-1, 1, 440], [-.5, .5, 440]]) {
    test(`recorded at ${recorded}x and played at ${played}x, an A is ${hz} Hz`, () => {
        const sound = recordAndPlay(recorded, played), wanted = strengthAt(sound, hz);
        assert.ok(wanted > .05, `only ${wanted.toFixed(3)}`);
        for (const other of [hz / 2, hz * 1.5, hz * 2, hz * 3]) assert.ok(decibels(strengthAt(sound, other) / wanted) < -34, `${other} Hz at ${decibels(strengthAt(sound, other) / wanted).toFixed(0)} dB`);
    });
}

test('fast tape turns high notes away instead of folding them back', () => {
    const engine = makeEngine(SINE);
    addTape(engine, 12);
    press(engine, 123);
    roll(engine, { recording: 1 });
    render(engine, 1);
    roll(engine, { playing: false });
    lift(engine, 123);
    render(engine, .3);
    const hz = 440 * 2 ** (54 / 12), false440 = Math.abs(RATE - 4 * hz);
    roll(engine, { speed: 4, seek: 1 });
    const { left } = render(engine, .2);
    assert.ok(decibels(strengthAt(left, false440) / .1) < -35, `${false440} Hz at ${decibels(strengthAt(left, false440) / .1).toFixed(0)} dB`);
});

test('no clicks when the tape stops, jumps, goes round or changes speed', () => {
    const engine = makeEngine(SINE);
    addTape(engine, 12);
    press(engine, 57);
    render(engine, .1);
    const own = render(engine, .2).left, limit = sharpestBend(own) + loudest(own) * .03;
    roll(engine, { recording: 1 });
    render(engine, 2);
    roll(engine, { playing: false });
    lift(engine, 57);
    render(engine, .3);
    const cases: Record<string, (block: number) => void> = {
        'going round': block => { if (!block) roll(engine, { loopTo: 7001.3, seek: 99 }); },
        'jumping': block => { if (block % 20 === 0) roll(engine, { seek: 100 + block, head: block * 97 % 60000 }); },
        'stopping': block => { if (block % 20 === 0) roll(engine, { seek: 98, playing: block % 40 === 0 }); },
        'turning the speed': block => roll(engine, { seek: 97, speed: 1 + Math.sin(block / 30) * .3, loopTo: 60000 }),
        'backwards': block => { if (block % 25 === 0) roll(engine, { seek: 200 + block, head: 60000, speed: block % 50 ? 1 : -1 }); },
    };
    for (const [name, act] of Object.entries(cases)) {
        const { left } = render(engine, .6, act), bend = sharpestBend(left);
        assert.ok(loudness(left) > .01, `${name} is heard`);
        /* Faster tape bends more by itself */
        assert.ok(bend < limit * 1.8, `${name}: ${(bend / loudest(own) * 100).toFixed(1)}% of the wave, limit ${(limit / loudest(own) * 180).toFixed(1)}%`);
        roll(engine, { playing: false });
        render(engine, .1);
    }
});

test('the first drum of a loop keeps its punch', () => {
    const engine = makeEngine({ ampSustain: 0, ampDecay: 40, ampAttack: 1 });
    addTape(engine, 12);
    tempo(engine, 120);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(48), ...Array.from({ length: 7 }, rest)] });
    play(engine, true, false, { playing: true, recording: 1, loopTo: bar(120) / 2 });
    const { left } = render(engine, 2.1), attack = (i: number) => loudest(left.subarray(i * bar(120) / 2 + LIMITER_DELAY, i * bar(120) / 2 + LIMITER_DELAY + 240));
    assert.ok(Math.abs(attack(1) / attack(0) - 1) < .02);
});

test('muting, panning and effects still work on what is recorded', () => {
    const engine = makeEngine(SINE);
    addTape(engine, 12);
    press(engine, 69);
    roll(engine, { recording: 1 });
    render(engine, 1);
    lift(engine, 69);
    roll(engine, { loopTo: 40000, seek: 1 });
    change(engine, { pan: 1 });
    render(engine, .2);
    const { left, right } = render(engine, .3);
    assert.ok(loudness(left) < loudness(right) / 100);
    change(engine, { audible: 0 });
    render(engine, .2);
    assert.ok(loudest(render(engine, .2).right) < 1e-4);
});

test('when empty tape runs out, recording ends and keeps what it has', () => {
    const engine = makeEngine(SINE), clips = listen(engine);
    addTape(engine, 2);
    press(engine, 69);
    roll(engine, { recording: 1 });
    render(engine, 2);
    assert.ok(engine.tape.full && !engine.tape.recording);
    assert.ok(clips[0][0].to >= 65536 && clips[0][0].to < 65600, `${clips[0][0].to}`);
    assert.equal(engine.tape.used, 2);
    addTape(engine, 3);
    render(engine, 1);
    assert.deepEqual([engine.tape.recording, engine.tape.used as number], [true, 4], 'more tape, and it goes on');
    engine.handle({ type: 'forget', takes: [clips[0][0].take] });
    assert.equal(engine.tape.used as number, 2);
});

test('tape started while the pattern runs joins in on the same beat', () => {
    const engine = makeEngine();
    tempo(engine, 120);
    play(engine);
    render(engine, 3.3);
    const beat = engine.beat;
    engine.handle({ type: 'transport', clock: true, pattern: true, recording: false, restart: false, run: 1, tape: { playing: true, recording: 0, speed: 1, bpm: 120, loopFrom: 0, loopTo: bar(120) * 2, end: 1e9, bar: bar(120), seek: 1, head: bar(120), skipped: 0 } });
    assert.ok(Math.abs(engine.tape.head - (bar(120) + beat % 4 * RATE / 2)) < 1);
});

test('the tape stops at its end', () => {
    const engine = makeEngine(SINE);
    roll(engine, { end: 10000 });
    render(engine, .5);
    assert.ok(engine.tape.atEnd && engine.tape.head === 10000);
    roll(engine, { end: 10000, speed: -1, seek: 1, head: 5000 });
    render(engine, .5);
    assert.ok(engine.tape.atEnd);
    assert.equal(engine.tape.head + 0, 0);
});

test('six tracks with eight layers each are light work', () => {
    const engine = makeEngine(), left = new Float32Array(128), right = new Float32Array(128);
    for (let take = 1; take <= 48; take++) {
        const track = take % TRACKS;
        change(engine, { audible: 1, level: .3, driveTone: 16000, driveMix: 1, cutoff: 18000, filterSlope: 12 }, track);
        engine.handle({ type: 'clips', track, clips: Array.from({ length: 8 }, (_, i) => ({ take: track * 8 + i + 1, from: 0, to: 300000 })), heard: 99 });
        for (let page = 0; page < 10; page++) engine.tape.setPage(take, page, new Int16Array(65536).map((_, i) => i * 7919 % 3000));
    }
    const loads = [1, .7, 4].map((speed, i) => {
        roll(engine, { speed, loopTo: 300000, seek: i + 1 });
        for (let b = 0; b < 800; b++) engine.render(left, right);
        const started = performance.now();
        for (let b = 0; b < 750; b++) engine.render(left, right);
        return (performance.now() - started) / 2000;
    });
    console.log(`    tape load at 1x, 0.7x and 4x: ${loads.map(load => `${(load * 100).toFixed(1)}%`).join(', ')}`);
    assert.ok(Math.max(...loads) < .2);
});

/* ---------- Tracks that go their own way, and clips that have been moved ---------- */

/** A tape where every cell holds its own number, on tracks that are otherwise silent */
const STAMP = 20000, SCALE = 2 / 32767;
function stampedTape(clips: Clip[], tracks = [0]): Engine {
    const engine = makeEngine();
    for (const track of tracks) engine.handle({ type: 'clips', track, clips, heard: 9 });
    for (let page = 0; page < 8; page++) engine.tape.setPage(5, page, new Int16Array(PAGE_SIZE).map((_, i) => ((page << 15) + (i >> 1)) % STAMP));
    render(engine, .05);
    return engine;
}
/** Which cells the tape plays on one track, straight from the tape */
function cellsPlayed(engine: Engine, samples: number, track = 0): number[] {
    const cells: number[] = [], left = new Float32Array(CHUNK), right = new Float32Array(CHUNK);
    while (cells.length < samples) {
        const n = engine.tape.samplesToTurn();
        left.fill(0);
        engine.tape.render(track, left, right, n);
        engine.tape.advance(n);
        for (let i = 0; i < n; i++) cells.push(Math.round(left[i] / SCALE));
    }
    return cells;
}
const clip = (from: number, to: number, shift = 0): Clip => ({ take: 5, from, to, shift });

test('a reversed track plays the loop from its end to its start', () => {
    const engine = stampedTape([clip(0, 16000)]);
    engine.handle({ type: 'lane', track: 0, lane: { reversed: true, loopFrom: 0, loopTo: 0 } });
    roll(engine, { loopTo: 8000 });
    const cells = cellsPlayed(engine, 8000 + 2000);
    /* Each jump fades for a moment, so look a little later */
    for (const at of [1500, 4000, 7900]) assert.equal(cells[at], 8000 - at);
    assert.equal(cells[8000 + 1500], 8000 - 1500, 'and again in the next round');
});

test('a track with its own loop runs against the loop of the tape', () => {
    const engine = stampedTape([clip(0, 16000)]);
    engine.handle({ type: 'lane', track: 0, lane: { reversed: false, loopFrom: 2000, loopTo: 5000 } });
    roll(engine, { loopTo: 8000 });
    const cells = cellsPlayed(engine, 20000);
    for (const at of [1500, 7500, 9500, 12345, 19000]) assert.equal(cells[at], 2000 + (at + 1000) % 3000, `at ${at}`);
});

test('a track with its own loop can run backwards', () => {
    const engine = stampedTape([clip(0, 16000)]);
    engine.handle({ type: 'lane', track: 0, lane: { reversed: true, loopFrom: 0, loopTo: 3000 } });
    roll(engine, {});
    const cells = cellsPlayed(engine, 9000);
    for (const at of [1500, 2500, 4400, 8200]) assert.equal(cells[at], 3000 - at % 3000);
});

test('a dropped clip plays the same sound somewhere else, and pieces that belong together join without a seam', () => {
    const engine = stampedTape([clip(0, 4000), clip(4000, 6000), clip(10000, 12000, 9000)]);
    roll(engine, {});
    const cells = cellsPlayed(engine, 12100);
    for (const at of [1000, 3999, 4000, 4001, 5500]) assert.equal(cells[at], at);
    for (const at of [11200, 11900]) assert.equal(cells[at], at - 9000);
    assert.equal(cells[8000], 0);
});

test('jumps while playing keep the beat', () => {
    const engine = stampedTape([clip(0, 200000)]);
    roll(engine, { skipped: 0 });
    cellsPlayed(engine, 1000);
    const { head } = engine.tape;
    roll(engine, { skipped: 24000 });
    assert.equal(engine.tape.head, head + 24000);
    roll(engine, { skipped: -24000 });
    assert.equal((engine.tape.head - head) % 24000, 0, 'before the beginning it stays on its place in the bar');
    roll(engine, { skipped: -24000, loopTo: 8000, seek: 1, head });
    roll(engine, { skipped: -21000, loopTo: 8000, seek: 1, head });
    roll(engine, { skipped: -14000, loopTo: 8000, seek: 1, head });
    assert.equal(engine.tape.head, (head + 10000) % 8000, 'inside the loop it goes round');
});

test('a loop whose end has just gone by still catches the head, on the beat', () => {
    const engine = stampedTape([clip(0, 200000)]);
    roll(engine, {});
    cellsPlayed(engine, 12500);
    const { head } = engine.tape;
    roll(engine, { loopFrom: 4000, loopTo: 12000 });
    assert.equal(engine.tape.head, head - 8000);
});

test('a track that goes its own way is not recorded; the others are', () => {
    const engine = makeEngine(), clips = listen(engine);
    addTape(engine, 12);
    change(engine, SINE, 1);
    engine.handle({ type: 'lane', track: 0, lane: { reversed: true, loopFrom: 0, loopTo: 0 } });
    roll(engine, { recording: 3 });
    press(engine, 60, 0);
    press(engine, 60, 1);
    render(engine, .3);
    roll(engine, { recording: 3 });
    render(engine, .3);
    roll(engine, {});
    assert.deepEqual([clips[0].length, clips[1].length], [0, 1]);
});

test('no clicks when a track turns round, gets a loop, skips or is cut', () => {
    const engine = makeEngine(SINE), clips = listen(engine);
    addTape(engine, 12);
    roll(engine, { recording: 1 });
    press(engine, 45);
    render(engine, 3);
    lift(engine, 45);
    roll(engine, {});
    roll(engine, { seek: 1 });
    render(engine, .5);
    const smooth = sharpestBend(render(engine, .3).left), [whole] = clips[0], lane = (reversed: boolean, loopFrom: number, loopTo: number) => engine.handle({ type: 'lane', track: 0, lane: { reversed, loopFrom, loopTo } });
    const changes: [string, () => void][] = [
        ['turn', () => lane(true, 0, 0)], ['back', () => lane(false, 0, 0)], ['loop', () => lane(false, 20000, 31111)], ['longer', () => lane(false, 20000, 34567)],
        ['turned loop', () => lane(true, 20000, 34567)], ['loop off', () => lane(false, 0, 0)], ['skip', () => roll(engine, { seek: 1, skipped: 12345 })],
        ['cut', () => engine.handle({ type: 'clips', track: 0, clips: [{ ...whole, to: 30000 }], heard: whole.take })],
        ['drop', () => engine.handle({ type: 'clips', track: 0, clips: [{ ...whole, to: 30000 }, { take: whole.take, from: 30000, to: 130000, shift: 7777 }], heard: whole.take })],
    ];
    for (const [name, act] of changes) {
        act();
        const bend = sharpestBend(render(engine, .9).left);
        assert.ok(bend < Math.max(smooth * 8, .02), `${name}: ${bend.toFixed(4)} against ${smooth.toFixed(4)}`);
    }
});
