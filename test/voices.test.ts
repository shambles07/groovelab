/* How many notes sound at once, unison, and two voices for each drum. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_PAD_NOTE, SOURCE, SYNTH } from '../src/engine/parameters.ts';
import type { Engine } from '../src/engine/engine.ts';
import { sine } from '../src/engine/maths.ts';
import { decibels, loudest, loudness, makeEngine, press, RATE, render, setPads, sharpestBend, strengthAt } from './helpers.ts';

const setVoices = (engine: Engine, voices: number, unison = 1, detune = 0, spread = 0): void => engine.handle({ type: 'voices', track: 0, voices, unison, detune, spread });
const sounding = (engine: Engine): number => engine.tracks[0].soundingVoices;
const pressMany = (engine: Engine, count: number): void => { for (let i = 0; i < count; i++) press(engine, 40 + i); };

test('the fast sine is as good as the slow one', () => {
    for (let turns = -3; turns < 3; turns += .00037) assert.ok(Math.abs(sine(turns) - Math.sin(turns * 2 * Math.PI)) < 1e-7);
});

test('a track plays as many notes as it has voices, and the oldest makes room', () => {
    for (const [voices, unison, notes] of [[1, 1, 1], [8, 1, 8], [16, 1, 16], [16, 4, 4], [16, 16, 1], [6, 4, 1]]) {
        const engine = makeEngine();
        setVoices(engine, voices, unison);
        pressMany(engine, 20);
        render(engine, .1);
        assert.equal(sounding(engine), notes, `${voices} voices, ${unison} for each note`);
    }
});

test('unison spreads the pitch evenly around the note, and neither side is louder', () => {
    for (const unison of [2, 3, 4, 7, 16]) {
        const engine = makeEngine({ synth: SYNTH.analog, macro1: .5, macro2: 0, macro3: 0, macro4: 0 });
        setVoices(engine, 16, unison, 30, 1);
        press(engine, 69);
        render(engine, .5);
        const { left, right } = render(engine, 3);
        assert.ok(Math.abs(decibels(loudness(left) / loudness(right))) < 1.5, `${unison} copies are balanced`);
        const outer = 2 ** (30 / 1200), low = strengthAt(left, 440 / outer) + strengthAt(right, 440 / outer), high = strengthAt(left, 440 * outer) + strengthAt(right, 440 * outer);
        assert.ok(low > .003 && high > .003 && Math.abs(decibels(low / high)) < 3, `${unison} copies: ${low} and ${high}`);
    }
});

test('unison is not much louder than one voice', () => {
    const level = (unison: number): number => {
        const engine = makeEngine();
        setVoices(engine, 16, unison, 20, .5);
        press(engine, 57);
        render(engine, .3);
        return loudness(render(engine, 3).left);
    };
    const one = level(1);
    for (const unison of [2, 4, 8, 16]) assert.ok(Math.abs(decibels(level(unison) / one)) < 3.5, `${unison} copies: ${decibels(level(unison) / one)} dB`);
});

test('every synth plays in unison', () => {
    for (const synth of [SYNTH.analog, SYNTH.fm, SYNTH.string]) {
        const engine = makeEngine({ synth, macro3: synth === SYNTH.string ? 3000 : .3 });
        setVoices(engine, 16, 4, 20, 1);
        press(engine, 57);
        const { left, right } = render(engine, .5);
        assert.ok(loudness(left) > .01);
        assert.ok(left.some((x, i) => Math.abs(x - right[i]) > .01), 'the sides differ');
    }
});

test('changing the voices while notes sound does not click, and leaves none behind', () => {
    const engine = makeEngine({ macro1: 0, macro2: 0, macro3: 0 });
    setVoices(engine, 16);
    press(engine, 45);
    press(engine, 52);
    const before = render(engine, .3).left, usual = sharpestBend(before, RATE / 10);
    setVoices(engine, 16, 4, 20, .5);
    const after = render(engine, .2).left;
    assert.ok(sharpestBend(after) < usual * 4, `${sharpestBend(after)} against ${usual}`);
    assert.equal(sounding(engine), 0);
});

test('a drum rings on under its next hit, and never takes the voice of another drum', () => {
    const engine = makeEngine({ source: SOURCE.drum });
    setPads(engine, 0, 0, 3000, .5, .3);
    setVoices(engine, 1);
    for (let hit = 0; hit < 3; hit++) {
        press(engine, FIRST_PAD_NOTE);
        render(engine, .05);
    }
    assert.equal(sounding(engine), 2);
    for (const pad of [1, 2, 5, 6, 7]) press(engine, FIRST_PAD_NOTE + pad);
    render(engine, .01);
    assert.equal(sounding(engine), 7);
    assert.ok(loudest(render(engine, .1).left) > .05);
});
