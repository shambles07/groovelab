import test from 'node:test';
import assert from 'node:assert/strict';
import { fadeAt, lengthOf, LFO_MODE, lfoSetting, restOf, waveAt, WAVE } from '../src/engine/lfo.ts';
import { COLUMNS, COLUMN_SETTINGS, EFFECT, FIRST_AMOUNT, FIRST_COLUMN, FIRST_EFFECT_KNOB, FIRST_PAD_NOTE, FIRST_PAD_SETTING, LFO, P, PITCH, SETTINGS, SOURCE, TOUCH, TOUCH_MODE } from '../src/engine/parameters.ts';
import type { Engine } from '../src/engine/engine.ts';
import { change, lift, loudest, loudness, makeEngine, play, press, RATE, render, setPads, sharpestBend, step, strengthAt, tempo, type Settings } from './helpers.ts';

const SOURCE_AT = { lfo1: 0, lfo2: 1, amp: 2, filter: 3, keys: 4, wheel: 5, touch: 6 };
const set = (engine: Engine, ...changes: [number, number][]): void => engine.handle({ type: 'settings', track: 0, changes });

interface Route {
    from: keyof typeof SOURCE_AT;
    to: number;
    amount: number;
    reach?: number;
    factor?: boolean;
    lowest?: number;
    highest?: number;
}
/** Connects sources, each in a column of its own */
function connect(engine: Engine, ...routes: Route[]): void {
    routes.forEach(({ from, to, amount, reach = 12, factor = false, lowest = 0, highest = 1 }, column) => {
        const at = FIRST_COLUMN + column * COLUMN_SETTINGS;
        set(engine, [at, to], [at + 1, reach], [at + 2, factor ? 1 : 0], [at + 3, lowest], [at + 4, highest], [FIRST_AMOUNT + SOURCE_AT[from] * COLUMNS + column, amount]);
    });
}
const lfo = (engine: Engine, which: number, settings: Partial<Record<keyof typeof LFO, number>>): void => set(engine, ...Object.entries(settings).map(([name, value]) => [lfoSetting(which, LFO[name as keyof typeof LFO]), value] as [number, number]));

/** An engine whose settings have come to rest, as they glide at first */
function ready(settings: Settings, setUp: (engine: Engine) => void): Engine {
    const engine = makeEngine(settings);
    setUp(engine);
    render(engine, .1);
    return engine;
}
const part = (x: Float32Array, from: number, to: number): Float32Array => x.subarray(Math.round(from * RATE), Math.round(to * RATE));

test('every waveform has the shape it is named after', () => {
    const at = (kind: number, ...places: number[]) => places.map(place => +waveAt(kind, place, 0, 0).toFixed(3) + 0);
    assert.deepEqual(at(WAVE.triangle, 0, .25, .5, .75, 1), [0, 1, 0, -1, 0]);
    assert.deepEqual(at(WAVE.sine, 0, .25, .5, .75), [0, 1, 0, -1]);
    assert.deepEqual(at(WAVE.square, 0, .49, .5, .99), [1, 1, -1, -1]);
    assert.deepEqual(at(WAVE.saw, 0, .5, .75, 1), [1, 0, -.5, 1]);
    assert.deepEqual(at(WAVE.ramp, 0, .25, .5, .9), [0, .5, 0, 0]);
    assert.equal(waveAt(WAVE.exponential, 0, 0, 0), 1);
    assert.ok(waveAt(WAVE.exponential, .5, 0, 0) < .1 && waveAt(WAVE.exponential, .999, 0, 0) >= 0);
});

test('the random wave stands still between its steps, and smooth has no jumps', () => {
    const values = Array.from({ length: 800 }, (_, i) => waveAt(WAVE.random, i / 100, 0, 0)), smooth = Array.from({ length: 8000 }, (_, i) => waveAt(WAVE.random, i / 1000, 1, 0));
    assert.ok(new Set(values).size > 55 && new Set(values).size <= 64);
    assert.ok(values.every(v => v >= -1 && v <= 1) && Math.min(...values) < -.7 && Math.max(...values) > .7);
    assert.ok(smooth.every((v, i) => !i || Math.abs(v - smooth[i - 1]) < .02));
    assert.notEqual(waveAt(WAVE.random, .5, 0, 0), waveAt(WAVE.random, .5, 0, 1));
});

test('One and Half stop where the turn ends, and stay there', () => {
    assert.equal(lengthOf(LFO_MODE.one, 0), 1);
    assert.equal(lengthOf(LFO_MODE.half, .25), .25);
    assert.equal(lengthOf(LFO_MODE.free, 0), Infinity);
    assert.equal(restOf(WAVE.triangle, LFO_MODE.one, 1, 0, 0), 0);
    assert.ok(restOf(WAVE.ramp, LFO_MODE.half, .5, 0, 0) > .99);
    assert.equal(restOf(WAVE.random, LFO_MODE.one, 1, 0, 0), waveAt(WAVE.random, .99, 0, 0));
});

test('a fade below nothing fades in, above it out', () => {
    assert.deepEqual([0, 1, 2, 3].map(t => fadeAt(-2, t)), [0, .5, 1, 1]);
    assert.deepEqual([0, 1, 2, 3].map(t => fadeAt(2, t)), [1, .5, 0, 0]);
    assert.equal(fadeAt(0, 0), 1);
});

test('nothing in the grid means nothing changes', () => {
    const plain = makeEngine(), withLfo = makeEngine();
    lfo(withLfo, 0, { wave: WAVE.square, rate: 7 });
    for (const engine of [plain, withLfo]) press(engine, 60);
    assert.deepEqual(render(withLfo, .3).left, render(plain, .3).left);
});

test('a square LFO on the pitch plays two notes in turn', () => {
    const engine = ready({ macro1: 0, macro2: 0 }, e => { lfo(e, 0, { wave: WAVE.square, rate: 1, mode: LFO_MODE.trig }); connect(e, { from: 'lfo1', to: PITCH, amount: 1, reach: 12 }); });
    press(engine, 69);
    const { left } = render(engine, 1), up = part(left, .1, .4), down = part(left, .6, .9);
    assert.ok(strengthAt(up, 880) > 5 * strengthAt(up, 220));
    assert.ok(strengthAt(down, 220) > 5 * strengthAt(down, 880));
});

test('Trig starts every note alike, Free does not', () => {
    const volumes = (mode: number) => {
        const engine = ready({}, e => { lfo(e, 0, { wave: WAVE.square, rate: 1, mode }); connect(e, { from: 'lfo1', to: P.level, amount: -.9 }); });
        return [0, 1].map(() => {
            press(engine, 60);
            const heard = loudness(render(engine, .2).left);
            lift(engine, 60);
            render(engine, .4);
            return heard;
        });
    };
    const [first, second] = volumes(LFO_MODE.trig), [early, late] = volumes(LFO_MODE.free);
    assert.ok(Math.abs(first / second - 1) < .1);
    assert.ok(late > early * 5);
});

test('Hold keeps the value a note found', () => {
    const engine = ready({}, e => { lfo(e, 0, { wave: WAVE.saw, rate: 1, mode: LFO_MODE.hold }); connect(e, { from: 'lfo1', to: P.level, amount: .5 }); });
    press(engine, 60);
    const { left } = render(engine, .8), before = loudness(part(left, .1, .3)), after = loudness(part(left, .5, .7));
    assert.ok(Math.abs(before / after - 1) < .02);
});

test('an LFO in step with the tempo turns as often as the beat', () => {
    const engine = ready({}, e => { lfo(e, 0, { wave: WAVE.square, rate: 1, sync: 1, mode: LFO_MODE.trig }); connect(e, { from: 'lfo1', to: P.level, amount: .5 }); });
    tempo(engine, 60);
    press(engine, 60);
    const { left } = render(engine, 1), loud = loudness(part(left, .1, .45)), soft = loudness(part(left, .55, .95));
    assert.ok(loud > soft * 4);
});

test('every note has its own modulation', () => {
    /* The ramp moves the pitch of the second note only after that note began */
    const engine = ready({ macro1: 0, macro2: 0 }, e => { lfo(e, 0, { wave: WAVE.square, rate: .5, mode: LFO_MODE.half, start: 0 }); connect(e, { from: 'lfo1', to: PITCH, amount: 1, reach: 12 }); });
    press(engine, 57);
    render(engine, 1.2);
    press(engine, 64);
    const { left } = render(engine, .5), end = part(left, .1, .5);
    assert.ok(strengthAt(end, 220) > .02, 'the first note is back at its own pitch');
    assert.ok(strengthAt(end, 659.26) > .02, 'the second is still an octave up');
    assert.ok(strengthAt(end, 440) < strengthAt(end, 220) / 5);
});

test('the wheel, touch and velocity move what they are pointed at', () => {
    const volume = (mode: number, velocity: number, hands: (e: Engine) => void = () => {}, from: Route['from'] = 'touch') => {
        const engine = ready({ level: .4 }, e => { set(e, [TOUCH_MODE, mode]); connect(e, { from, to: P.pan, amount: 1 }); });
        engine.handle({ type: 'noteOn', track: 0, note: 60, velocity, delay: 0 });
        render(engine, .05);
        hands(engine);
        render(engine, .1);
        const { left, right } = render(engine, .1);
        return loudness(left) / loudness(right);
    };
    const touch = (note: number) => (e: Engine) => e.handle({ type: 'touch', track: 0, note, value: .8 });
    assert.ok(volume(TOUCH.both, .2) > .9);
    assert.ok(volume(TOUCH.both, .2, touch(-1)) < .05, 'velocity and touch are added up');
    assert.ok(volume(TOUCH.touch, 1) > .99);
    assert.ok(volume(TOUCH.touch, 1, touch(60)) < .4, 'pressure on this key');
    assert.ok(volume(TOUCH.touch, 1, touch(61)) > .99, 'pressure on another key');
    assert.ok(volume(TOUCH.velocity, .2, touch(-1)) > .9);
    assert.ok(volume(TOUCH.both, 1, e => e.handle({ type: 'wheel', track: 0, value: 1 }), 'wheel') < .05);
});

test('high keys open the filter further', () => {
    const brightness = (amount: number) => {
        const engine = ready({ macro1: .5, cutoff: 800 }, e => connect(e, { from: 'keys', to: P.cutoff, amount, reach: 512, factor: true, lowest: 20, highest: 18000 }));
        press(engine, 84);
        const { left } = render(engine, .4), end = part(left, .1, .4);
        return strengthAt(end, 1046.5 * 3) / strengthAt(end, 1046.5);
    };
    assert.ok(brightness(1) > brightness(0) * 4);
});

test('a drum can be moved too, each by its own settings', () => {
    const engine = ready({ source: SOURCE.drum }, e => { setPads(e, 0, 0, 400, .5, .2); lfo(e, 0, { wave: WAVE.square, rate: .1, mode: LFO_MODE.trig }); connect(e, { from: 'lfo1', to: FIRST_PAD_SETTING + 1, amount: -1, reach: 500, factor: true, lowest: 20, highest: 10000 }); });
    const still = ready({ source: SOURCE.drum }, e => setPads(e, 0, 0, 400, .5, .2));
    for (const e of [engine, still]) press(e, FIRST_PAD_NOTE);
    const short = render(engine, .4).left, long = render(still, .4).left;
    assert.ok(loudness(part(short, .2, .4)) < loudness(part(long, .2, .4)) / 5);
});

test('modulation does not click, not even a square wave at full', () => {
    for (const [to, more] of [[P.pan, {}], [P.level, {}], [P.cutoff, { reach: 100, factor: true, lowest: 20, highest: 18000 }], [P.drive, { reach: 24, highest: 36 }]] as [number, Partial<Route>][]) {
        const engine = ready({ macro1: 0, macro2: 0, cutoff: 2000, driveMix: 1 }, e => { lfo(e, 0, { wave: WAVE.square, rate: 4, mode: LFO_MODE.trig }); connect(e, { from: 'lfo1', to, amount: .5, ...more }); });
        press(engine, 48);
        const { left } = render(engine, 1);
        assert.ok(loudest(left) > .01);
        assert.ok(sharpestBend(left, RATE * .05) < .02, `setting ${to}: ${sharpestBend(left, RATE * .05)}`);
    }
});

test('the settings of the grid are whole numbers of columns', () => {
    assert.equal(SETTINGS, FIRST_AMOUNT + 7 * COLUMNS);
});

test('free LFOs start over with the music', () => {
    const takes = [0, 1].map(wait => {
        const engine = ready({}, e => { lfo(e, 0, { wave: WAVE.triangle, rate: 1.3 }); connect(e, { from: 'lfo1', to: P.pan, amount: 1 }); });
        render(engine, wait * .37);
        engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(60)] });
        play(engine);
        const { left, right } = render(engine, .5);
        return loudness(left) / loudness(right);
    });
    assert.ok(Math.abs(takes[0] / takes[1] - 1) < .02);
});

/* ---------- The knobs of the shared effects ---------- */

const [TIME, REPEATS] = [FIRST_EFFECT_KNOB, FIRST_EFFECT_KNOB + 1];
/** A short note into a delay, whose knobs an LFO moves. That LFO is a square of 20 seconds, so it only pushes up */
function delayed(knobs: [number, number, number], setUp: (engine: Engine) => void, settings: Settings = {}): Engine {
    const engine = ready({ ampSustain: 0, ampDecay: 40, send1: 1, ...settings }, e => {
        e.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.delay, knobs, sync: false } });
        lfo(e, 0, { wave: WAVE.square, rate: .05, mode: LFO_MODE.trig });
        setUp(e);
    });
    render(engine, .3);
    return engine;
}
const tail = (engine: Engine): number => { press(engine, 60); lift(engine, 60); return loudness(part(render(engine, 1.6).left, 1.05, 1.6)); };

test('an LFO turns the repeats of a delay up, and goes on when the note has ended', () => {
    const still = tail(delayed([200, 0, .9], () => {})), moved = tail(delayed([200, 0, .9], e => connect(e, { from: 'lfo1', to: REPEATS, amount: .8 })));
    assert.ok(still < 1e-5 && moved > .001, `${still}, then ${moved}`);
});

test('what two tracks do to an effect adds up, and a muted track does nothing', () => {
    const both = (audible: number) => tail(delayed([200, 0, .9], e => {
        connect(e, { from: 'lfo1', to: REPEATS, amount: .45 });
        change(e, { audible, level: 0, send1: 0 }, 1);
        const changes: [number, number][] = [[FIRST_COLUMN, REPEATS], [FIRST_AMOUNT, .45], [lfoSetting(0, LFO.wave), WAVE.square], [lfoSetting(0, LFO.rate), .05], [lfoSetting(0, LFO.mode), LFO_MODE.trig]];
        e.handle({ type: 'settings', track: 1, changes });
        press(e, 60, 1);
    }));
    const muted = both(0), heard = both(1);
    assert.ok(heard > muted * 5, `${muted}, then ${heard}`);
});

test('an LFO on the time of a delay bends the pitch and does not click', () => {
    const moving = (amount: number) => {
        const engine = delayed([12, 0, 1], e => { lfo(e, 0, { wave: WAVE.sine, rate: 5 }); connect(e, { from: 'lfo1', to: TIME, amount }); }, { ampSustain: 1 });
        press(engine, 81);
        return part(render(engine, 1.5).left, .4, 1.4);
    };
    const still = moving(0), moved = moving(.2);
    /* Bending five times a second puts new tones 5 Hz beside the note */
    const beside = (x: Float32Array) => strengthAt(x, 885) / strengthAt(x, 880);
    assert.ok(beside(moved) > .1 && beside(still) < .02, `${beside(still)}, then ${beside(moved)}`);
    assert.ok(sharpestBend(moved) < sharpestBend(still) * 1.8, `${sharpestBend(still)}, then ${sharpestBend(moved)}`);
});
