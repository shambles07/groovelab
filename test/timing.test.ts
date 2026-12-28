import test from 'node:test';
import assert from 'node:assert/strict';
import { stepBeat, conditionMet } from '../src/engine/sequencer.ts';
import { syncedTime } from '../src/engine/effects.ts';
import { P } from '../src/engine/parameters.ts';
import type { Engine } from '../src/engine/engine.ts';
import { change, lift, loudest, makeEngine, play, press, RATE, render, step, tempo } from './helpers.ts';

/** The sample on which each step began */
function stepTimes(engine: Engine, seconds: number, eachBlock?: (block: number) => void): number[] {
    const times: number[] = [];
    engine.onStep = (_, clock) => times.push(clock);
    render(engine, seconds, eachBlock);
    return times;
}

test('steps land on the exact sample, with no drift over two minutes', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step()] });
    tempo(engine, 137);
    play(engine);
    const times = stepTimes(engine, 120), length = RATE * 60 / 137 / 4;
    const worst = Math.max(...times.map((time, i) => Math.abs(time - i * length)));
    assert.ok(times.length > 1090);
    assert.ok(worst <= 1, `worst step was ${worst.toFixed(2)} samples off`);
});

for (const percent of [20, 50, 67, 80]) test(`${percent}% swing puts the off-beat at ${percent}% of the pair`, () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step()] });
    tempo(engine, 120, percent / 100);
    play(engine);
    const times = stepTimes(engine, 2), pair = RATE / 4;
    for (let i = 0; i < 6; i++) {
        assert.ok(Math.abs(times[i * 2] - i * pair) <= 1, 'the first of each pair stays on the grid');
        assert.ok(Math.abs(times[i * 2 + 1] - (i + percent / 100) * pair) <= 1);
    }
});

test('changing the tempo while playing keeps the beat: no step is lost or doubled', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step()] });
    tempo(engine, 60);
    play(engine);
    const times = stepTimes(engine, 4, block => { if (block === 750) tempo(engine, 240); });
    const gaps = times.slice(1).map((time, i) => time - times[i]);
    assert.ok(gaps.slice(0, 7).every(gap => Math.abs(gap - 12000) <= 1), gaps.slice(0, 9).join());
    assert.ok(gaps.slice(9).every(gap => Math.abs(gap - 3000) <= 1), gaps.slice(8, 14).join());
});

test('a pattern note sounds from its own sample, not from the next block', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(), step(60), ...Array.from({ length: 14 }, () => step())] });
    tempo(engine, 133);
    play(engine);
    const { left } = render(engine, .3), at = Math.round(RATE * 60 / 133 / 4), limiterDelay = 32;
    assert.ok(at % 128 > 1, 'this step falls inside a block');
    assert.equal(loudest(left.subarray(0, at + limiterDelay)), 0);
    assert.ok(loudest(left.subarray(at + limiterDelay, at + limiterDelay + 48)) > .001);
});

test('repeats split a step into equal parts', () => {
    const engine = makeEngine({ ampSustain: 0, ampDecay: 10 });
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(72, { repeats: 4 }), ...Array.from({ length: 15 }, () => step())] });
    tempo(engine, 60);
    play(engine);
    const { left } = render(engine, .3), part = RATE / 16, energy = (from: number) => loudest(left.subarray(from, from + 400));
    for (let i = 0; i < 4; i++) {
        assert.ok(energy(i * part + 32) > .05, `repeat ${i + 1} sounds`);
        assert.ok(energy(i * part + 32 + 1200) < .01, `and stops before the next`);
    }
});

test('conditions and chance', () => {
    const passes = [0, 1, 2, 3, 4, 5];
    assert.deepEqual(passes.filter(p => conditionMet({ every: 1, on: 1 }, p)), passes);
    assert.deepEqual(passes.filter(p => conditionMet({ every: 3, on: 2 }, p)), [1, 4]);
    assert.deepEqual(passes.filter(p => conditionMet({ every: 0, on: 1 }, p)), [0]);
    assert.deepEqual(passes.filter(p => conditionMet({ every: 0, on: 0 }, p)), [1, 2, 3, 4, 5]);
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(60, { chance: .3 })] });
    tempo(engine, 300);
    play(engine);
    let played = 0, all = 0;
    engine.onStep = (_position, _clock, tracks) => { all++; played += tracks & 1; };
    render(engine, 60);
    assert.ok(Math.abs(played / all - .3) < .06, `${played} of ${all}`);
});

test('a note played by hand starts in the next block, and strummed notes follow on time', () => {
    const engine = makeEngine();
    render(engine, .1);
    press(engine, 60);
    press(engine, 67, 0, .05);
    let voices = 0, second = 0;
    render(engine, .1, block => {
        if (block === 1) voices = engine.tracks[0].soundingVoices;
        if (!second && engine.tracks[0].soundingVoices === 2) second = block;
    });
    assert.equal(voices, 1);
    assert.ok(Math.abs(second - .05 * RATE / 128) <= 1.5, `second note in block ${second}`);
    press(engine, 72, 0, .05);
    lift(engine, 72);
    render(engine, .1);
    assert.equal(engine.tracks[0].soundingVoices, 2, 'a strummed note let go early never sounds');
});

test('a note being recorded is not heard twice', () => {
    const count = (recording: boolean): number => {
        const engine = makeEngine({ ampRelease: 400 });
        tempo(engine, 120);
        engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(), step(), step(), step()] });
        play(engine, true, recording);
        render(engine, .22);
        /* Just before the third step: the interface puts it on that step */
        press(engine, 60);
        engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(), step(), step(60), step()] });
        render(engine, .06);
        return engine.tracks[0].soundingVoices;
    };
    assert.equal(count(true), 1);
    assert.equal(count(false), 2);
});

test('locks hold for one step; gliding ones slide there', () => {
    const engine = makeEngine({ level: 0 }), { own } = engine.tracks[0] as unknown as { own: { target: Float64Array } };
    change(engine, { macro1: .2 });
    const { macro1 } = P, silent = (locks: Parameters<typeof step>[1]) => step([], locks);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [silent({}), silent({ locks: [{ setting: macro1, value: .8, glide: true }] }), silent({ locks: [{ setting: macro1, value: .5, glide: false }] }), silent({})] });
    tempo(engine, 60);
    play(engine);
    const seen: number[] = [];
    render(engine, 1, block => { if (block % 47 === 23) seen.push(own.target[macro1]); });
    [.2, .2, .35, .65, .5, .5, .2, .2].forEach((value, i) => assert.ok(Math.abs(seen[i] - value) < .02, seen.map(v => v.toFixed(2)).join(' ')));
});

test('stopping silences the pattern but not the keys', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(60, { repeats: 8 })] });
    tempo(engine, 60);
    play(engine);
    press(engine, 72);
    render(engine, .1);
    play(engine, false);
    render(engine, .5);
    assert.equal(engine.tracks[0].soundingVoices, 1);
});

test('step positions and synced delay times', () => {
    assert.deepEqual([0, 1, 2, 3].map(i => stepBeat(i, .5)), [0, .25, .5, .75]);
    assert.equal(syncedTime(.5, 120), .5);
    assert.equal(syncedTime(.36, 120), .375, 'a dotted eighth');
    assert.ok(syncedTime(1.5, 20) <= 1.6);
});
