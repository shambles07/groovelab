/* Notes that are longer than their own step. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_PAD_NOTE, P, SOURCE } from '../src/engine/parameters.ts';
import type { Engine } from '../src/engine/engine.ts';
import type { Step } from '../src/engine/messages.ts';
import { lift, loudest, loudness, makeEngine, play, press, RATE, render, setPads, step, strengthAt, tempo } from './helpers.ts';

/** At 120 bpm */
const STEP = .125;
const A4 = 69, A5 = 81, HZ = 440;

const long = (note: number | number[], length: number, extra: Partial<Step> = {}): Step => {
    const made = step(note, extra);
    for (const each of made.notes) each.length = length;
    return made;
};
const pattern = (steps: Record<number, Step>, count = 16): Step[] => Array.from({ length: count }, (_, i) => steps[i] ?? step());
const setSteps = (engine: Engine, steps: Step[]): void => engine.handle({ type: 'pattern', track: 0, number: 0, steps });
/** Plays the steps and returns a way to listen between two places, counted in steps */
function playing(steps: Step[], engine = makeEngine(), bpm = 120, swing = .5): (from: number, to: number) => Float32Array {
    setSteps(engine, steps);
    tempo(engine, bpm, swing);
    play(engine);
    const { left } = render(engine, 5), length = RATE * 15 / bpm;
    return (from, to) => left.subarray(Math.round(from * length), Math.round(to * length));
}

test('a note of six steps sounds for six steps, then stops', () => {
    const heard = playing(pattern({ 2: long(A4, 6) }));
    assert.equal(loudest(heard(0, 1.9)), 0);
    for (let at = 2; at < 8; at++) assert.ok(loudness(heard(at + .1, at + .9)) > .05, `step ${at}`);
    assert.ok(loudest(heard(8.4, 15.9)) < 1e-3);
});

test('notes in between sound on top of a long one', () => {
    const heard = playing(pattern({ 0: long(A4, 8), 3: step(A5) }));
    assert.ok(strengthAt(heard(3, 3.4), HZ) > .05);
    assert.ok(strengthAt(heard(5, 7), HZ) > .05);
});

test('a note can go past the end of the pattern, and never piles up on itself', () => {
    const heard = playing(pattern({ 6: long(A4, 5) }, 8));
    assert.ok(loudest(heard(1, 5.9)) < 1e-3, 'not before it began');
    assert.ok(loudness(heard(8.1, 10.9)) > .05, 'on past the loop');
    assert.ok(loudest(heard(11.4, 13.9)) < 1e-3);
    const engine = makeEngine();
    playing(pattern({ 0: long(A4, 100) }, 4), engine);
    assert.equal(engine.tracks[0].soundingVoices, 1);
});

test('repeats are spread over the whole note', () => {
    const plucked = makeEngine({ ampSustain: 0, ampDecay: 30 }), heard = playing(pattern({ 0: long(A4, 8, { repeats: 4 }) }), plucked);
    for (const hit of [0, 2, 4, 6]) {
        assert.ok(loudest(heard(hit + .05, hit + .3)) > .05, `hit on step ${hit}`);
        assert.ok(loudest(heard(hit + 1, hit + 1.9)) < .01, `silence after step ${hit}`);
    }
    assert.ok(loudest(heard(8.1, 15.9)) < .01);
});

test('each note of a chord ends in its own time', () => {
    const chord = step([A4, A5]);
    chord.notes[0].length = 2;
    chord.notes[1].length = 6;
    const heard = playing(pattern({ 0: chord }), makeEngine({ synth: 0 }));
    const low = (from: number, to: number): number => loudness(heard(from, to));
    assert.ok(low(.2, 1.8) > low(3, 5.8) * 1.1, 'two notes, then one');
    assert.ok(low(3, 5.8) > .03);
    assert.ok(loudest(heard(6.4, 15.9)) < 1e-3);
});

test('a long note follows the tempo and ends on the beat', () => {
    const engine = makeEngine();
    setSteps(engine, pattern({ 0: long(A4, 8) }));
    tempo(engine, 120);
    play(engine);
    /* Four steps at 120, then the other four at 60: one second in all, plus a half */
    const { left } = render(engine, 2, block => { if (block === Math.round(.5 * RATE / 128)) tempo(engine, 60); });
    const between = (from: number, to: number): Float32Array => left.subarray(from * RATE, to * RATE);
    assert.ok(loudness(between(1.3, 1.48)) > .05);
    assert.ok(loudest(between(1.53, 1.95)) < 1e-3);
});

test('a filter lock lasts as long as its note, also when it glides', () => {
    for (const glide of [false, true]) {
        const lock = { setting: P.cutoff, value: 60, glide }, dull = playing(pattern({ 0: long(A5, 6, { locks: [lock] }) })), bright = playing(pattern({ 0: long(A5, 6) }));
        assert.ok(loudness(dull(3, 5.8)) < loudness(bright(3, 5.8)) * .3, `glide ${glide}`);
    }
});

test('taking a long note out, or making it shorter, works while it sounds', () => {
    for (const [change, ends] of [[step(), 2], [long(A4, 5), 5]] as [Step, number][]) {
        const engine = makeEngine();
        setSteps(engine, pattern({ 0: long(A4, 12) }));
        tempo(engine, 120);
        play(engine);
        render(engine, 2 * STEP);
        setSteps(engine, pattern({ 0: change }));
        const { left } = render(engine, 10 * STEP), after = left.subarray((ends - 2 + .4) * STEP * RATE);
        assert.ok(loudest(after) < 1e-3, `ends at step ${ends}`);
        if (ends > 2) assert.ok(loudness(left.subarray(0, 2.8 * STEP * RATE)) > .05);
    }
});

test('stopping ends a long note', () => {
    const engine = makeEngine();
    setSteps(engine, pattern({ 0: long(A4, 64) }));
    play(engine);
    render(engine, .5);
    play(engine, false);
    render(engine, .1);
    assert.equal(engine.tracks[0].soundingVoices, 0);
});

test('while recording, a key you still hold is not played by the pattern as well', () => {
    const engine = makeEngine();
    setSteps(engine, pattern({}, 4));
    tempo(engine, 120);
    play(engine, true, true);
    press(engine, A4);
    render(engine, STEP);
    setSteps(engine, pattern({ 0: step(A4) }, 4));
    render(engine, 4 * STEP);
    assert.equal(engine.tracks[0].soundingVoices, 1);
    lift(engine, A4);
    render(engine, 3.2 * STEP);
    assert.equal(engine.tracks[0].soundingVoices, 1, 'now the pattern plays it');
});

test('a hat does not shorten a long kick', () => {
    const kick = FIRST_PAD_NOTE, hat = FIRST_PAD_NOTE + 3, sound = (steps: Record<number, Step>): number => {
        const engine = makeEngine({ source: SOURCE.drum });
        setPads(engine, 0, 0, 2000, .5, .3);
        playing(pattern(steps), engine);
        return engine.tracks[0].soundingVoices;
    };
    assert.ok(sound({ 8: long(kick, 16), 10: step(hat) }) >= sound({ 8: long(kick, 16) }));
});
