import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT, SOURCE, TRACKS } from '../src/engine/parameters.ts';
import { addTape, change, makeEngine, play, RATE, step, tempo } from './helpers.ts';

for (const recording of [false, true]) test(`a full song uses a small part of one processor core and makes no rubbish${recording ? ', also while recording all six tracks' : ''}`, () => {
    const engine = makeEngine();
    for (let track = 0; track < TRACKS; track++) {
        change(engine, { source: SOURCE.synth, synth: track % 3, filterSlope: 24, cutoff: 3000, resonance: .4, filterEnvelope: .4, modDecay: 200, ampAttack: 2, ampDecay: 300, ampSustain: .6, ampRelease: 800, macro1: .5, macro2: .4, macro3: track % 3 === 2 ? 3000 : .4, macro4: .6, drive: 12, driveTone: 9000, driveMix: 1, level: .6, send1: .5, send2: .5, audible: 1 }, track);
        engine.handle({ type: 'pattern', track, number: 0, steps: [step([48, 55, 60, 64]), step(), step([50, 57]), step()] });
    }
    engine.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.delay, knobs: [300, .6, .5], sync: true } });
    engine.handle({ type: 'effect', slot: 1, settings: { kind: EFFECT.reverb, knobs: [.7, 3000, .5], sync: false } });
    tempo(engine, 128);
    if (recording) addTape(engine, 400);
    play(engine, true, false, recording ? { playing: true, recording: 63, bpm: 100, loopTo: RATE * 2.4 } : {});
    const left = new Float32Array(128), right = new Float32Array(128), seconds = 8;
    const run = (blocks: number) => { for (let i = 0; i < blocks; i++) engine.render(left, right); };
    run(2000);
    const started = performance.now(), blocks = seconds * RATE / 128;
    run(blocks);
    const load = (performance.now() - started) / 1000 / seconds;
    /* Adds up every rise in memory. Looking only before and after would miss what was cleaned up in between */
    const growth = (work: () => void): number => {
        let total = 0, before = process.memoryUsage().heapUsed;
        for (let i = 0; i < 150; i++) {
            work();
            const now = process.memoryUsage().heapUsed;
            total += Math.max(0, now - before);
            before = now;
        }
        return total / 1500;
    };
    growth(() => {});
    const garbage = growth(() => run(10)) - growth(() => {});
    console.log(`    load ${(load * 100).toFixed(1)}% of a core, ${garbage.toFixed(0)} bytes of rubbish per block, limiter ${engine.limiter.gain.toFixed(2)}`);
    assert.equal(engine.tape.recording, recording);
    assert.ok(load < .35, `load ${(load * 100).toFixed(0)}%`);
    /* Between 3 and 10 KB, depending on what the compiler decides in this run. Clearing that up
       takes about 0.07 ms at a time, far less than a block. A real leak would be much larger */
    assert.ok(garbage < 12000, `${garbage.toFixed(0)} bytes per block`);
});

test('the most a song can ask for still leaves room: 16 voices on all six tracks', () => {
    const loads = [0, 1, 2].map(synth => {
        const engine = makeEngine(), left = new Float32Array(128), right = new Float32Array(128);
        for (let track = 0; track < TRACKS; track++) {
            change(engine, { source: SOURCE.synth, synth, filterSlope: 24, cutoff: 3000, resonance: .4, ampSustain: .6, macro1: .5, macro2: .4, macro3: synth === 2 ? 9000 : .4, macro4: .6, drive: 12, driveMix: 1, level: .3, audible: 1 }, track);
            engine.handle({ type: 'voices', track, voices: 16, unison: 1, detune: 0, spread: 0 });
            for (let i = 0; i < 16; i++) engine.handle({ type: 'noteOn', track, note: 40 + i * 2, velocity: 1, delay: 0 });
        }
        const run = (blocks: number): void => { for (let i = 0; i < blocks; i++) engine.render(left, right); };
        run(800);
        const started = performance.now(), seconds = 3;
        run(seconds * RATE / 128);
        return (performance.now() - started) / 1000 / seconds;
    });
    console.log(`    96 voices: ${loads.map(load => `${(load * 100).toFixed(0)}%`).join(', ')} of a core (analog, two-op, string)`);
    assert.ok(Math.max(...loads) < .7);
});
