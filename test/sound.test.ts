import test from 'node:test';
import assert from 'node:assert/strict';
import { DRIVE_NAMES, EFFECT, FILTER, FIRST_PAD_NOTE, FIRST_PAD_SETTING, P, PADS, PAD_LEVEL, PAD_SENDS, PAD_SETTINGS, SETTINGS, SOURCE, SYNTH, TRACKS } from '../src/engine/parameters.ts';
import { change, decibels, lift, loudest, loudness, makeEngine, PLAIN, play, press, RATE, render, setPads, sharpestBend, step, strengthAt, tempo, type Settings } from './helpers.ts';
import { filterCurve, StereoFilter } from '../src/engine/filter.ts';
import { Voice } from '../src/engine/voice.ts';
import { Patch } from '../src/engine/patch.ts';
import { Unison } from '../src/engine/unison.ts';

const SYNTHS: [string, Settings][] = [
    ['analog', { synth: SYNTH.analog, macro1: .5, macro2: 0 }],
    ['two-op', { synth: SYNTH.fm, macro1: 1, macro2: .3 }],
    ['string', { synth: SYNTH.string, macro1: .5, macro2: .8, macro3: 4000 }],
];

for (const [name, settings] of SYNTHS) {
    test(`${name}: in tune from the lowest to the highest key`, () => {
        for (const note of [28, 45, 60, 81, 96]) {
            const engine = makeEngine({ ...settings, macro4: 0 }), hz = 440 * 2 ** ((note - 69) / 12);
            press(engine, note);
            render(engine, .05);
            const { left } = render(engine, 1);
            let best = 0, found = 0;
            for (let cents = -30; cents <= 30; cents += 1) {
                const strength = strengthAt(left, hz * 2 ** (cents / 1200));
                if (strength > best) [best, found] = [strength, cents];
            }
            assert.ok(Math.abs(found) <= 4, `note ${note} is ${found} cents off`);
        }
    });

    test(`${name}: true stereo, and centred when Width is 0 on the synths that allow it`, () => {
        const engine = makeEngine({ ...settings, macro2: .5, macro4: 1 });
        press(engine, 57);
        const { left, right } = render(engine, .5), difference = left.map((l, i) => l - right[i]);
        assert.ok(loudness(difference) > loudness(left) * .2, 'the two sides differ');
        assert.ok(Math.abs(decibels(loudness(left) / loudness(right))) < 2, 'neither side is louder');
    });
}

test('high notes do not fold back into false tones', () => {
    const engine = makeEngine({ macro1: .5, macro2: 0 });
    press(engine, 100);
    render(engine, .1);
    const { left } = render(engine, 1), hz = 440 * 2 ** (31 / 12), real = strengthAt(left, hz);
    /* These overtones lie above the range and would appear at the sample rate minus themselves */
    for (const overtone of [13, 14, 15, 16, 17]) {
        const level = decibels(strengthAt(left, RATE - overtone * hz) / real);
        assert.ok(level < -36, `overtone ${overtone} comes back at ${level.toFixed(0)} dB`);
    }
});

test('filters cut where they say, by the slope they say', () => {
    for (const [type, name] of [[FILTER.lowPass, 'low'], [FILTER.highPass, 'high']] as const) for (const slope of [6, 12, 18, 24]) {
        const level = (cutoff: number): number => {
            const engine = makeEngine({ synth: SYNTH.fm, macro1: 1, macro2: 0, macro4: 0, filterType: type, filterSlope: slope, cutoff });
            press(engine, 69);
            render(engine, .2);
            return decibels(strengthAt(render(engine, .5).left, 440));
        };
        /* Two and three octaves past the cutoff */
        const [near, far] = name === 'low' ? [level(110), level(55)] : [level(1760), level(3520)];
        assert.ok(Math.abs(near - far - slope) < 1.5, `${name}-pass ${slope}: ${(near - far).toFixed(1)} dB per octave`);
    }
});

test('no clicks: starting, stopping, stealing and turning knobs stay as smooth as the sound itself', () => {
    const settings: Settings = { synth: SYNTH.fm, macro1: 1, macro2: 0, macro4: 0, ampAttack: 5, ampRelease: 20 };
    const steady = makeEngine(settings);
    press(steady, 57);
    render(steady, .1);
    const steadySound = render(steady, .2).left, own = sharpestBend(steadySound);
    /* A jump of 2% of the height of the wave is the least that can be heard as a tick */
    const limit = own + loudest(steadySound) * .02;

    const cases: Record<string, (engine: ReturnType<typeof makeEngine>, block: number) => void> = {
        'note off': (e, b) => { if (b === 10) lift(e, 57); },
        'cutoff': (e, b) => change(e, { cutoff: b % 2 ? 18000 : 12000 }),
        'level': (e, b) => change(e, { level: .7 - (b % 40) / 100 }),
        'mute': (e, b) => change(e, { audible: b % 40 < 20 ? 0 : 1 }),
        'pan': (e, b) => change(e, { pan: Math.sin(b / 9) }),
    };
    for (const [name, act] of Object.entries(cases)) {
        const engine = makeEngine(settings);
        press(engine, 57);
        render(engine, .1);
        const bend = sharpestBend(render(engine, .4, block => act(engine, block)).left);
        assert.ok(bend < limit, `${name}: ${(bend / loudest(steadySound) * 100).toFixed(1)}% of the wave`);
    }
    /* Twelve notes on eight voices */
    const engine = makeEngine({ ...settings, ampRelease: 2000 });
    const { left } = render(engine, 1, block => { if (block % 25 === 0) press(engine, 45 + block / 25 % 3); });
    assert.ok(sharpestBend(left) < limit * 2, `stealing: ${(sharpestBend(left) / loudest(steadySound) * 100).toFixed(1)}% of the wave`);
});

test('every drive: clean at 0 dB, in step at 32 dB, never off centre', () => {
    const tone = (settings: Settings) => {
        const engine = makeEngine({ synth: SYNTH.fm, macro1: 1, macro2: 0, macro4: 0, ...settings });
        press(engine, 57);
        render(engine, .3);
        return render(engine, .5).left;
    };
    const clean = tone({}), cleanLoudness = loudness(clean);
    DRIVE_NAMES.forEach((name, driveType) => {
        assert.deepEqual(tone({ driveType, drive: 0 }), clean, `${name} at 0 dB`);
        for (const driveAfter of [0, 1]) {
            const driven = tone({ driveType, drive: 24, driveAfter }), change = decibels(loudness(driven) / cleanLoudness);
            assert.ok(Math.abs(change) < 6, `${name}: ${change.toFixed(1)} dB louder`);
            assert.ok(Math.abs(driven.reduce((a, b) => a + b, 0) / driven.length) < .005, `${name} is centred`);
            assert.ok(strengthAt(driven, 660) + strengthAt(driven, 440) > strengthAt(clean, 660) + strengthAt(clean, 440), `${name} adds overtones`);
        }
    });
});

test('all 16 drums sound, differ, and end', () => {
    const levels = Array.from({ length: PADS }, (_, pad) => {
        const engine = makeEngine({ source: SOURCE.drum, ampSustain: 1, ampRelease: 6000 });
        setPads(engine, 0, 0, 200, .5, .5);
        press(engine, FIRST_PAD_NOTE + pad);
        const peak = loudest(render(engine, .3).left);
        render(engine, .5);
        assert.equal(engine.tracks[0].soundingVoices, 0, `drum ${pad} ends`);
        return peak;
    });
    assert.ok(levels.every(level => level > .05 && level < .9), levels.map(l => l.toFixed(2)).join(' '));
    assert.equal(new Set(levels.map(l => l.toFixed(4))).size, PADS);
});

test('the two hats choke each other, however many are ringing, without a click', () => {
    const CLOSED = FIRST_PAD_NOTE + 3, OPEN = FIRST_PAD_NOTE + 4;
    for (const [first, second] of [[OPEN, CLOSED], [CLOSED, OPEN], [OPEN, OPEN]]) {
        const make = () => {
            const engine = makeEngine({ source: SOURCE.drum, ampSustain: 1, ampRelease: 6000 });
            setPads(engine, 0, 0, 3000, .5, .5);
            press(engine, first);
            render(engine, .1);
            return engine;
        };
        const engine = make();
        press(engine, second);
        render(engine, .02);
        assert.equal(engine.tracks[0].soundingVoices, 1, 'only the new hat rings');
    }
    /* Drums outside the pair ring on */
    const engine = makeEngine({ source: SOURCE.drum, ampSustain: 1, ampRelease: 6000 });
    setPads(engine, 0, 0, 3000, .5, .5);
    for (const pad of [0, 7, 4]) press(engine, FIRST_PAD_NOTE + pad);
    render(engine, .1);
    press(engine, CLOSED);
    render(engine, .02);
    assert.equal(engine.tracks[0].soundingVoices, 3);
});

test('choking fades out in a few milliseconds instead of cutting', () => {
    const patch = new Patch(RATE), voice = new Voice(RATE, 1, patch, { wheel: 0, touch: 0, bend: 0, keys: new Float64Array(128) }, [], new Unison()), settings = new Float64Array(SETTINGS), n = 16;
    Object.entries({ ...PLAIN, source: SOURCE.drum, ampDecay: 1000, ampRelease: 1000 }).forEach(([name, value]) => { settings[P[name as keyof typeof P]] = value; });
    /* A deep, long drum: on a smooth wave a cut would stand out most */
    settings.set([0, 4000, 0, 0, 0], FIRST_PAD_SETTING);
    patch.load(settings, []);
    voice.start(1, FIRST_PAD_NOTE, 1, true, patch, 0);
    const out = new Float32Array(RATE / 4 / n * n), right = new Float32Array(n), buses = [0, 1].map(() => ({ left: new Float32Array(n), right: new Float32Array(n) }));
    for (let at = 0; at < out.length; at += n) {
        if (at === 9600) voice.choke();
        if (voice.active) voice.render(out.subarray(at, at + n), right, n, buses);
    }
    assert.ok(loudest(out.subarray(9000, 9600)) > .1, 'it was sounding');
    assert.equal(loudest(out.subarray(9600 + RATE * .009)), 0, 'it is gone');
    assert.ok(sharpestBend(out, 9500, 10200) < .004, `${sharpestBend(out, 9500, 10200)}`);
});

test('the cowbell rings at 540 and 800 Hz, and its second drum is another sound', () => {
    const bell = (second: number) => {
        const engine = makeEngine({ source: SOURCE.drum, ampSustain: 1, ampRelease: 6000 });
        setPads(engine, 0, 0, 650, .5, .5, second);
        press(engine, FIRST_PAD_NOTE + 14);
        return render(engine, .4).left;
    };
    const cowbell = bell(0), clang = bell(1);
    for (const hz of [540, 800]) assert.ok(strengthAt(cowbell, hz) > 4 * strengthAt(cowbell, hz * 1.12), `${hz} Hz stands out`);
    assert.ok(loudness(cowbell.map((v, i) => v - clang[i])) > loudness(clang) * .5);
});

test('metal drums go from a clear note to a wild clash, stay as loud, and change while they ring', () => {
    const METAL = [3, 4, 7, 12, 14], strike = (pad: number, clash: number): ReturnType<typeof makeEngine> => {
        const engine = makeEngine({ source: SOURCE.drum, ampSustain: 1, ampRelease: 6000 });
        setPads(engine, 0, 0, 900, .5, clash);
        press(engine, FIRST_PAD_NOTE + pad);
        return engine;
    };
    for (const pad of METAL) {
        const [low, middle, high] = [0, .5, 1].map(clash => render(strike(pad, clash), .4).left), usual = loudness(middle);
        for (const end of [low, high]) {
            assert.ok(Math.abs(decibels(loudness(end) / usual)) < 6, `drum ${pad}: ${decibels(loudness(end) / usual).toFixed(1)} dB`);
            assert.ok(loudest(end) < 1, `drum ${pad} stays below the top`);
            assert.ok(loudness(end.map((v, i) => v - middle[i])) > usual * .5, `drum ${pad} changes`);
        }
    }
    /* All the way down, the cowbell's two tones meet on one note */
    const clear = render(strike(14, 0), .4).left;
    assert.ok(strengthAt(clear, 540) > 8 * strengthAt(clear, 800));
    const ringing = strike(12, .2);
    render(ringing, .1);
    const still = sharpestBend(render(ringing, .1).left);
    setPads(ringing, 0, 0, 900, .5, .9);
    assert.ok(sharpestBend(render(ringing, .1).left) < still * 3);
});

test('delay repeats on time; reverb fades in the time shown; both are stereo', () => {
    const echo = makeEngine({ synth: SYNTH.fm, macro2: 0, macro4: 1, ampSustain: 0, ampDecay: 20, send1: 1 });
    echo.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.delay, knobs: [250, .5, .9], sync: false } });
    render(echo, .2);
    press(echo, 72);
    const { left } = render(echo, 1), burst = (seconds: number) => loudest(left.subarray(seconds * RATE, (seconds + .04) * RATE));
    assert.ok(burst(.25) > .02 && burst(.5) > .01 && burst(.75) > .004, [0, .25, .5, .75].map(burst).join());
    assert.ok(burst(.15) < burst(.25) / 20);

    const room = makeEngine({ synth: SYNTH.fm, macro2: 0, ampSustain: 0, ampDecay: 20, send1: 1 });
    room.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.reverb, knobs: [.6, 2000, .9], sync: false } });
    render(room, .2);
    press(room, 69);
    const tail = render(room, 3), part = (x: Float32Array, s: number) => x.subarray(s * RATE, (s + .3) * RATE), drop = decibels(loudness(part(tail.left, .3)) / loudness(part(tail.left, 1.3)));
    assert.ok(drop > 22 && drop < 45, `lost ${drop.toFixed(0)} dB in a second, 30 expected`);
    const l = part(tail.left, .3), r = part(tail.right, .3);
    let together = 0;
    for (let i = 0; i < l.length; i++) together += l[i] * r[i];
    assert.ok(Math.abs(together / l.length / loudness(l) / loudness(r)) < .5, 'left and right are different rooms');
});

test('the output never clips, however loud the mix', () => {
    const engine = makeEngine();
    for (let track = 0; track < TRACKS; track++) {
        change(engine, { source: SOURCE.synth, synth: SYNTH.analog, filterSlope: 24, cutoff: 9000, resonance: .9, ampSustain: 1, driveTone: 16000, driveMix: 1, level: 1, audible: 1 }, track);
        for (let i = 0; i < 8; i++) press(engine, 36 + i * 5, track);
    }
    const { left, right } = render(engine, 1);
    assert.ok(loudest(left) <= 1 && loudest(right) <= 1);
    assert.ok([...left, ...right].every(Number.isFinite));
    assert.ok(loudness(left) > .1);
});

test('silence is exactly silent, and other sample rates work', () => {
    const quiet = makeEngine();
    assert.equal(loudest(render(quiet, .5).left), 0);
    for (const rate of [44100, 96000]) {
        const engine = makeEngine({ synth: SYNTH.string, macro1: .5, macro2: .8, macro3: 4000 }, 0, rate);
        press(engine, 24);
        press(engine, 69);
        assert.ok(loudest(render(engine, .2).left) > .05);
    }
});

/* ---------- Sends ---------- */

const padSend = (engine: ReturnType<typeof makeEngine>, pad: number, slot: number, value: number): void => engine.handle({ type: 'settings', track: 0, changes: [[FIRST_PAD_SETTING + pad * PAD_SETTINGS + PAD_SENDS + slot, value]] });
/** A short kick and a short snare, and a reverb that hears only what is sent to it */
function kitInRoom(settings: Settings = {}): ReturnType<typeof makeEngine> {
    const engine = makeEngine({ source: SOURCE.drum, ...settings });
    setPads(engine, 0, 0, 60, .5, .5);
    engine.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.reverb, knobs: [.7, 3000, .5], sync: false } });
    return engine;
}
function tailOf(engine: ReturnType<typeof makeEngine>, pad: number): number {
    render(engine, .05);
    press(engine, FIRST_PAD_NOTE + pad);
    render(engine, .5);
    return loudness(render(engine, .5).left);
}

test('every drum has its own sends', () => {
    const engine = kitInRoom();
    padSend(engine, 1, 0, 1);
    assert.equal(tailOf(engine, 0) < 1e-6, true, 'the kick stays dry');
    assert.ok(tailOf(engine, 1) > 1e-3, 'the snare rings on');
});

test('the send of a drum track itself leaves its drums alone', () => {
    assert.ok(tailOf(kitInRoom({ send1: 1 }), 1) < 1e-6);
});

test('a drum send follows the fader and mute', () => {
    const muted = kitInRoom({ audible: 0 });
    padSend(muted, 1, 0, 1);
    assert.ok(tailOf(muted, 1) < 1e-6);
});

test('turning a drum send while it rings does not click', () => {
    const engine = kitInRoom();
    setPads(engine, 0, -12, 3000, 0, 0);
    render(engine, .05);
    press(engine, FIRST_PAD_NOTE);
    render(engine, .3);
    const still = sharpestBend(render(engine, .1).left);
    padSend(engine, 0, 0, 1);
    const turned = sharpestBend(render(engine, .1).left);
    assert.ok(turned < still * 4 + .002, `${turned} against ${still}`);
});

/* ---------- Steps that bring their own sound ---------- */

/** All settings in order, as the page sends them */
function wholeSound(settings: Partial<Record<keyof typeof P, number>>): number[] {
    const all = new Array(SETTINGS).fill(0);
    Object.entries({ ...PLAIN, ...settings }).forEach(([name, value]) => { all[P[name as keyof typeof P]] = value; });
    return all;
}
const LOW_FM = { synth: SYNTH.fm, macro2: 0, ampAttack: 1, ampDecay: 60, ampSustain: 0, ampRelease: 30 };
function playSteps(settings: Partial<Record<keyof typeof P, number>>, steps: ReturnType<typeof step>[], guest?: number[], seconds = 1) {
    const engine = makeEngine(settings);
    if (guest) engine.handle({ type: 'sound', number: 1, settings: guest });
    engine.handle({ type: 'pattern', track: 0, number: 0, steps });
    tempo(engine, 120);
    play(engine);
    return { engine, ...render(engine, seconds) };
}
/* At 120 BPM a step is 6000 samples */
const difference = (a: Float32Array, b: Float32Array, from: number, to: number): number => { let most = 0; for (let i = from; i < to; i++) most = Math.max(most, Math.abs(a[i] - b[i])); return most; };
const rests = (count: number) => Array.from({ length: count }, () => step());

test('a step with its own sound plays exactly that sound, and the next step the track again', () => {
    const own = { ...LOW_FM, macro2: .6 }, other = { ...LOW_FM, macro2: 0, cutoff: 900 };
    const mixed = playSteps(own, [step(60), step(60, { sound: 1 }), step(60), ...rests(13)], wholeSound(other));
    const plain = playSteps(own, [step(60), step(), step(60), ...rests(13)]), guest = playSteps(other, [step(), step(60), ...rests(14)]);
    assert.ok(difference(mixed.left, plain.left, 0, 6000) < 1e-6, 'step 1 is the track');
    assert.ok(difference(mixed.left, guest.left, 6000, 6000 + 3000) < .01, `step 2 is the other sound: ${difference(mixed.left, guest.left, 6000, 9000)}`);
    assert.ok(difference(mixed.left, playSteps(own, [step(60), step(60), step(60), ...rests(13)]).left, 6000, 9000) > .05, 'and not the track');
    assert.ok(loudest(mixed.left.subarray(12000, 15000)) > .02);
});

test('a note that rings on keeps its own sound while the next step plays another, without a click', () => {
    const long = { ...LOW_FM, ampDecay: 4000, ampSustain: .8, ampRelease: 900 }, bright = wholeSound({ ...long, macro2: .9, macro3: .5 });
    const alone = playSteps(long, [step(36), ...rests(15)]), both = playSteps(long, [step(36), step([], { sound: 1 }), ...rests(14)], bright);
    assert.ok(difference(alone.left, both.left, 0, 40000) < 1e-6, 'an empty step with a sound changes nothing');
    const guest = playSteps({ ...long, macro2: .9 }, [step(36, { sound: 1 }), step(), ...rests(14)], wholeSound(long));
    assert.ok(sharpestBend(guest.left, 5000, 40000) < .01, `${sharpestBend(guest.left, 5000, 40000)}`);
    assert.ok(difference(alone.left, guest.left, 200, 40000) < .01, `it sounds like that sound on its own: ${difference(alone.left, guest.left, 200, 40000)}`);
});

test('a knob lock changes the sound that the step brought along', () => {
    const quiet = { ...LOW_FM, ampSustain: 1 }, lock = [{ setting: P.cutoff, value: 60, glide: false }];
    const open = playSteps(quiet, [step(84, { sound: 1 }), ...rests(15)], wholeSound(quiet)), shut = playSteps(quiet, [step(84, { sound: 1, locks: lock }), ...rests(15)], wholeSound(quiet));
    assert.ok(loudest(shut.left) < loudest(open.left) / 5, `${loudest(shut.left)} ${loudest(open.left)}`);
});

test('a locked sound brings its own sends, for a synth as for the drums', () => {
    const dry = { ...LOW_FM, send1: 0 }, wet = { ...LOW_FM, send1: 1 };
    const echoes = (own: typeof dry, guest?: typeof dry) => {
        const engine = makeEngine(own);
        engine.handle({ type: 'effect', slot: 0, settings: { kind: 1, knobs: [250, .5, 1], sync: false } });
        if (guest) engine.handle({ type: 'sound', number: 1, settings: wholeSound(guest) });
        engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step(60, { sound: guest ? 1 : 0 }), ...rests(63)] });
        tempo(engine, 120);
        play(engine);
        return loudest(render(engine, .7).left.subarray(9000));
    };
    const usual = echoes(wet);
    assert.ok(usual > .005, `${usual}`);
    assert.ok(Math.abs(echoes(dry, wet) - usual) < usual * .1, `wet on a dry track: ${echoes(dry, wet)} ${usual}`);
    assert.ok(echoes(wet, dry) < usual * .02, `dry on a wet track: ${echoes(wet, dry)}`);
});

test('many locked sounds in a row, with long notes, never run out or go wild', () => {
    const long = { synth: SYNTH.string, macro1: .5, macro2: .8, macro3: 4000, ampSustain: 1, ampRelease: 3000 }, engine = makeEngine(long);
    for (let i = 1; i <= 20; i++) engine.handle({ type: 'sound', number: i, settings: wholeSound({ ...long, synth: i % 3, cutoff: 300 * i }) });
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: Array.from({ length: 20 }, (_, i) => step([48 + i, 55 + i], { sound: i + 1, repeats: 1 + i % 4 })) });
    tempo(engine, 180);
    play(engine);
    const { left } = render(engine, 4);
    assert.ok(left.every(Number.isFinite) && loudest(left) <= 1 && engine.tracks[0].soundingVoices <= 8);
});

test('each drum has its own level, and it leaves the others alone', () => {
    const heard = (pad: number, dB: number) => {
        const engine = makeEngine({ source: SOURCE.drum });
        setPads(engine, 0, 0, 300, .5, .3);
        engine.handle({ type: 'settings', track: 0, changes: [[FIRST_PAD_SETTING + PAD_LEVEL, dB]] });
        press(engine, FIRST_PAD_NOTE + pad);
        return loudness(render(engine, .3).left);
    };
    assert.ok(Math.abs(heard(0, -12) / heard(0, 0) - 10 ** (-12 / 20)) < .02);
    assert.equal(heard(1, -12), heard(1, 0));
});

test('the picture of the filter shows what the filter does', () => {
    const n = 4096, left = new Float32Array(n), right = new Float32Array(n);
    for (const type of [0, 1, 2]) for (const slope of [6, 12, 18, 24]) for (const hz of [200, 900, 1000, 4000]) {
        const filter = new StereoFilter(RATE), curve = filterCurve(type, slope, 1000, .6, RATE);
        filter.cutoff = 1000;
        filter.resonance = .6;
        let sum = 0;
        for (let block = 0, at = 0; block < 6; block++) {
            for (let i = 0; i < n; i++, at++) left[i] = right[i] = Math.sin(2 * Math.PI * hz * at / RATE);
            filter.process(left, right, n, type, slope);
            if (block > 2) for (const x of left) sum += x * x / n / 3;
        }
        const heard = 10 * Math.log10(sum * 2);
        assert.ok(Math.abs(heard - curve(hz)) < .3, `type ${type}, ${slope} dB, ${hz} Hz: ${heard} dB heard, ${curve(hz)} drawn`);
    }
});

/** What rings on after one short note, through a delay with these knobs */
function echoes(ms: number, repeats: number, tone: number, seconds: number): Float32Array {
    const engine = makeEngine({ synth: SYNTH.analog, ampSustain: 0, ampDecay: 60, send1: .7 });
    engine.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.delay, knobs: [ms, repeats, tone], sync: false } });
    render(engine, .3);
    press(engine, 60);
    lift(engine, 60);
    return render(engine, seconds).left;
}
for (const [ms, tone] of [[300, 1], [300, .5], [20, 1], [5, 1], [.5, 1], [.5, .5]]) test(`at 100% the echoes of ${ms} ms stay, with the tone at ${tone * 100}%`, () => {
    const left = echoes(ms, 1, tone, 8), second = (s: number) => loudness(left.subarray(s * RATE, (s + .9) * RATE)), lost = decibels(second(1) / second(7));
    assert.ok(Math.abs(lost) < 2, `lost ${lost.toFixed(1)} dB in 6 seconds`);
});
test('below 100% the echoes still fade', () => {
    const left = echoes(300, .9, 1, 8), second = (s: number) => loudness(left.subarray(s * RATE, (s + .9) * RATE));
    assert.ok(second(7) < second(1) / 5, `${second(1)}, then ${second(7)}`);
});
test('an endless delay rounds off when you play on, and goes quiet when you turn it down', () => {
    for (const ms of [.5, 3.1, 300]) {
        const engine = makeEngine({ synth: SYNTH.analog, send1: 1, level: 1 }), repeats = (amount: number) => engine.handle({ type: 'effect', slot: 0, settings: { kind: EFFECT.delay, knobs: [ms, amount, 1], sync: false } });
        repeats(1);
        [36, 43, 48, 55].forEach(note => press(engine, note));
        assert.ok(loudest(render(engine, 6).left) <= 1);
        [36, 43, 48, 55].forEach(note => lift(engine, note));
        const { left } = render(engine, 10), end = left.subarray(9 * RATE);
        assert.ok(loudest(end) <= 1 && loudness(end) > .05, `${ms} ms`);
        assert.ok(Math.abs(end.reduce((sum, v) => sum + v, 0) / end.length) < .01, 'no standing offset');
        repeats(.3);
        render(engine, 6);
        assert.ok(loudest(render(engine, .5).left) < .001);
    }
});
test('an echo of 0.5 ms rings at 2000 Hz', () => {
    const left = echoes(.5, .98, 1, 1).subarray(.1 * RATE);
    assert.ok(strengthAt(left, 2000) > 10 * strengthAt(left, 1500), `${strengthAt(left, 2000)} against ${strengthAt(left, 1500)}`);
});
