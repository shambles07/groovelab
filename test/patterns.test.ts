/* Going from one pattern to the next while the music plays. */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Engine } from '../src/engine/engine.ts';
import type { Step } from '../src/engine/messages.ts';
import { TRACKS } from '../src/engine/parameters.ts';
import { RATE, change, decibels, makeEngine, play, press, render, step, tempo } from './helpers.ts';

/** At 120 BPM a step lasts exactly this many samples */
const STEP = RATE / 8;
const all = (steps: Step[]): Step[][] => Array.from({ length: TRACKS }, (_, i) => i ? [step()] : steps);
const bar = (note: number, extra: Partial<Step> = {}): Step[] => [step(note, extra), step(), step(), step()];

/** Plays and lists every step that sounded: where it was, which pattern it came from and when */
function listen(engine: Engine): { position: number; number: number; clock: number; played: number }[] {
    const heard: { position: number; number: number; clock: number; played: number }[] = [];
    engine.onStep = (position, clock, played) => { heard.push({ position, number: engine.patternNumber, clock, played }); };
    return heard;
}
function start(steps: Step[]): Engine {
    const engine = makeEngine();
    tempo(engine, 120);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps });
    play(engine);
    return engine;
}

test('the next pattern starts on the exact sample where the loop ends', () => {
    const engine = start(bar(60)), heard = listen(engine);
    render(engine, .3);
    engine.handle({ type: 'nextPattern', number: 1, tracks: all(bar(48)) });
    render(engine, 1);
    const first = heard.find(s => s.number === 1)!;
    assert.equal(first.position, 4);
    assert.ok(Math.abs(first.clock - 4 * STEP) <= 1, `${first.clock}`);
    assert.equal(engine.patternStart, 4);
});

test('the longest track decides when the loop ends', () => {
    const engine = start(bar(60)), heard = listen(engine);
    engine.handle({ type: 'pattern', track: 1, number: 0, steps: Array.from({ length: 6 }, () => step()) });
    render(engine, .1);
    engine.handle({ type: 'nextPattern', number: 1, tracks: all(bar(48)) });
    render(engine, 1.2);
    assert.equal(heard.find(s => s.number === 1)?.position, 6);
});

test('a new pattern begins at its own first step, and counts its rounds from there', () => {
    const engine = start([...bar(60), ...bar(60)].slice(0, 6)), heard = listen(engine);
    render(engine, .1);
    /* Only on the first round: it must sound once, on the first step after the change */
    engine.handle({ type: 'nextPattern', number: 1, tracks: all(bar(48, { condition: { every: 0, on: 1 } })) });
    render(engine, 2.5);
    assert.deepEqual(heard.filter(s => s.number === 1 && s.played & 1).map(s => s.position), [6]);
});

test('a waiting pattern can be taken back or replaced', () => {
    const engine = start(bar(60)), heard = listen(engine);
    render(engine, .1);
    engine.handle({ type: 'nextPattern', number: 1, tracks: all(bar(48)) });
    engine.handle({ type: 'nextPattern', number: 0, tracks: [] });
    render(engine, .6);
    assert.ok(heard.every(s => s.number === 0));
    engine.handle({ type: 'nextPattern', number: 2, tracks: all(bar(50)) });
    engine.handle({ type: 'nextPattern', number: 3, tracks: all(bar(52)) });
    render(engine, .6);
    assert.equal(engine.patternNumber, 3);
});

test('steps from the old pattern that arrive too late change nothing', () => {
    const engine = start(bar(60));
    render(engine, .1);
    const next = all(bar(48));
    engine.handle({ type: 'nextPattern', number: 1, tracks: next });
    render(engine, .6);
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: bar(72) });
    assert.equal(engine.tracks[0].steps, next[0]);
    engine.handle({ type: 'pattern', track: 0, number: 1, steps: bar(72) });
    assert.equal(engine.tracks[0].steps[0].notes[0].note, 72);
});

test('changing patterns does not click', () => {
    const jump = (engine: Engine): number => {
        const { left } = render(engine, 1);
        let most = 0;
        for (let i = 1; i < left.length; i++) most = Math.max(most, Math.abs(left[i] - left[i - 1]));
        return most;
    };
    const long = bar(48, { notes: [{ note: 48, velocity: 1, length: 1 }] }), steady = start(long), changing = start(long);
    changing.handle({ type: 'nextPattern', number: 1, tracks: all(long) });
    assert.ok(jump(changing) <= jump(steady) * 1.05);
});

test('the meters read each side by itself', () => {
    const engine = makeEngine({ pan: 1 });
    press(engine, 60);
    render(engine, .5);
    const [track] = engine.tracks;
    assert.ok(track.peakRight > .01 && track.peakLeft < track.peakRight * .01, `${track.peakLeft} ${track.peakRight}`);
    assert.ok(engine.loudRight / engine.loudCount > .001 && engine.loudLeft < engine.loudRight * .05);
    /* Half the strength reads 6 dB less */
    const quiet = makeEngine({ pan: 1 });
    change(quiet, { level: .7 / Math.SQRT2 });
    render(quiet, .1);
    quiet.loudRight = quiet.loudCount = 0;
    const loud = makeEngine({ pan: 1 });
    render(loud, .1);
    loud.loudRight = loud.loudCount = 0;
    for (const each of [quiet, loud]) { press(each, 60); render(each, .5); }
    const difference = decibels(quiet.loudRight / loud.loudRight);
    assert.ok(Math.abs(difference + 6) < .3, `${difference}`);
});
