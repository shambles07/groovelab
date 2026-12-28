import test from 'node:test';
import assert from 'node:assert/strict';
import { ClockReader, ClockSender, CONTINUE, POSITION, START, STOP, TICK, TICKS_IN_BEAT } from '../src/sound/midi-clock.ts';
import { Noise } from '../src/engine/maths.ts';
import type { Engine } from '../src/engine/engine.ts';
import { lift, makeEngine, play, press, RATE, render, step, tempo } from './helpers.ts';

/* ---------- Reading ---------- */

/** Ticks of a real cable: each up to "jitter" ms late. "gapAt" says how long the beat is, in ms */
function readTicks(reader: ClockReader, count: number, bpm: number, jitter: number, from = 1000): number {
    const dice = new Noise(3);
    let time = from;
    for (let i = 0; i < count; i++) {
        reader.tick(time + (dice.next() + 1) / 2 * jitter);
        time += 60000 / bpm / TICKS_IN_BEAT;
    }
    return time;
}

for (const bpm of [60, 120, 174]) test(`finds ${bpm} BPM behind ticks that arrive up to 2 ms late`, () => {
    const reader = new ClockReader();
    readTicks(reader, 96, bpm, 2);
    assert.ok(Math.abs(reader.bpm / bpm - 1) < .002, `${reader.bpm}`);
});

test('a new tempo is found within half a beat, and a pause starts afresh', () => {
    const reader = new ClockReader(), next = readTicks(reader, 96, 120, 1);
    readTicks(reader, 18, 90, 1, next);
    assert.ok(Math.abs(reader.bpm - 90) < 2, `${reader.bpm}`);
    reader.tick(next + 5000);
    readTicks(reader, 48, 140, 1, next + 5000 + 60000 / 140 / 24);
    assert.ok(Math.abs(reader.bpm - 140) < 1, `${reader.bpm}`);
});

/* ---------- Following ---------- */

/** Plays along with a clock whose news is "late" seconds old when it arrives. Returns how far each step is off, in ms.
    "bpmAt" may change with the beat */
function followClock(engine: Engine, seconds: number, late: number, jitter: number, bpmAt: (beat: number) => number, firstBeat = 0): { step: number; off: number }[] {
    const reader = new ClockReader(), dice = new Noise(8), tickTimes: number[] = [], steps: { step: number; off: number }[] = [], began: [number, number][] = [];
    const lead = .2;
    for (let beat = firstBeat, time = lead; time < seconds; beat += 1 / TICKS_IN_BEAT) {
        tickTimes.push(time);
        time += 60 / bpmAt(beat) / TICKS_IN_BEAT;
    }
    engine.onStep = (position, clock) => began.push([position, clock / RATE]);
    let heard = 0;
    render(engine, seconds, block => {
        const now = block * 128 / RATE;
        for (; heard < tickTimes.length && tickTimes[heard] + late <= now; heard++) {
            if (!heard) play(engine);
            reader.tick((tickTimes[heard] + (dice.next() + 1) / 2 * jitter) * 1000);
            engine.handle({ type: 'follow', bpm: reader.bpm || bpmAt(0), beat: firstBeat + heard / TICKS_IN_BEAT, time: reader.time / 1000 });
        }
    });
    for (const [position, time] of began) {
        const tick = (position / 4 - firstBeat) * TICKS_IN_BEAT;
        if (Number.isInteger(tick) && tickTimes[tick] !== undefined) steps.push({ step: position, off: (time - tickTimes[tick]) * 1000 });
    }
    return steps;
}
const worstFrom = (steps: { step: number; off: number }[], first: number): number => Math.max(...steps.filter(({ step }) => step >= first).map(({ off }) => Math.abs(off)));

test('the pattern follows a shaky clock: every step plays once, within 2 ms, for a minute', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step()] });
    tempo(engine, 100);
    const steps = followClock(engine, 60, .03, .002, () => 123.4);
    assert.deepEqual(steps.map(({ step }) => step), steps.map((_, i) => i));
    assert.ok(steps[0].off < 33, `the first step came after ${steps[0].off} ms`);
    assert.ok(worstFrom(steps, 1) < 4, `soon after the start: ${worstFrom(steps, 1)} ms`);
    assert.ok(worstFrom(steps, 8) < 2, `later: ${worstFrom(steps, 8)} ms`);
});

test('it keeps up when the other device changes its tempo at once', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step()] });
    const steps = followClock(engine, 14, .03, .001, beat => (beat < 8 ? 120 : 150));
    assert.deepEqual(steps.map(({ step }) => step), steps.map((_, i) => i));
    assert.ok(worstFrom(steps, 40) < 2, `${worstFrom(steps, 40)} ms`);
});

test('Continue goes on in the middle of the song', () => {
    const engine = makeEngine();
    engine.handle({ type: 'pattern', track: 0, number: 0, steps: [step()] });
    const steps = followClock(engine, 4, .03, .001, () => 120, 18);
    const middle = steps.filter(({ step }) => step > 0);
    assert.ok(middle[0].step >= 72 && middle[0].step <= 74, `${middle[0].step}`);
    assert.ok(worstFrom(steps, 80) < 2, `${worstFrom(steps, 80)} ms`);
});

test('when it stops following, its own tempo is back', () => {
    const engine = makeEngine();
    tempo(engine, 100);
    engine.handle({ type: 'follow', bpm: 150, beat: -1, time: 0 });
    assert.ok(Math.abs(engine.beatsPerSample * RATE * 60 - 150) < 1e-9);
    engine.handle({ type: 'follow', bpm: 0, beat: -1, time: 0 });
    assert.ok(Math.abs(engine.beatsPerSample * RATE * 60 - 100) < 1e-9);
});

/* ---------- Sending ---------- */

/** Runs the sender as the page does, with news 45 times a second. "play" says from when to when music plays, in ms */
function sendClock(length: number, plays: [from: number, to: number][], bpm = 120): { message: number[]; time: number }[] {
    const sent: { message: number[]; time: number }[] = [], sender = new ClockSender((message, time) => sent.push({ message, time }));
    for (let now = 0; now < length; now += 21) {
        const run = plays.filter(([from]) => from <= now).length, [from, to] = plays[run - 1] ?? [Infinity, 0], playing = now >= from && now < to;
        sender.update({ playing, run, beat: playing ? (now - from) * bpm / 60000 : 0, bpm, time: now + 20, now });
    }
    return sent;
}

test('a clock goes out 24 times a beat, in order, and each start begins with Start', () => {
    const sent = sendClock(9000, [[2000, 4000], [5000, 9000]]);
    for (let i = 1; i < sent.length; i++) assert.ok(sent[i].time > sent[i - 1].time);
    assert.deepEqual(sent.map(({ message: [first] }) => first).filter(first => first !== TICK), [START, STOP, START]);
    const second = sent.findLastIndex(({ message: [first] }) => first === START), ticks = sent.slice(second + 1);
    /* Beat 0 is heard at 5020. A few ticks at the start may be late, but none is missing */
    ticks.forEach(({ time }, i) => { if (i > 4) assert.ok(Math.abs(time - (5020 + i * 60000 / 120 / 24)) < .5, `tick ${i} at ${time}`); });
    assert.ok(ticks[0].time - 5020 < 50);
});

test('a clock switched on in the middle of a song says where it is', () => {
    const sent: number[][] = [], sender = new ClockSender(message => sent.push(message));
    sender.update({ playing: true, run: 1, beat: 40.9, bpm: 120, time: 1000, now: 1000 });
    assert.deepEqual(sent.slice(0, 3), [[POSITION, 36, 1], [CONTINUE], [TICK]]);
    assert.ok(sent.length < 6);
});

/* ---------- Pitch wheel ---------- */

/** How often the sound crosses zero upwards in a second */
function pitchOf(sound: Float32Array): number {
    let count = 0;
    for (let i = 1; i < sound.length; i++) if (sound[i - 1] < 0 && sound[i] >= 0) count++;
    return count / (sound.length / RATE);
}

test('the pitch wheel bends a sounding note by whole semitones, on its own track only', () => {
    const engine = makeEngine({ macro1: 0, cutoff: 600, macro2: 0, macro3: 0 });
    press(engine, 57);
    render(engine, .2);
    const before = pitchOf(render(engine, 1).left);
    engine.handle({ type: 'bend', track: 1, value: 12 });
    assert.ok(Math.abs(pitchOf(render(engine, 1).left) - before) < 3);
    engine.handle({ type: 'bend', track: 0, value: 12 });
    render(engine, .2);
    const after = pitchOf(render(engine, 1).left);
    assert.ok(Math.abs(after / before - 2) < .02, `${before} became ${after}`);
    engine.handle({ type: 'bend', track: 0, value: 0 });
    render(engine, .2);
    assert.ok(Math.abs(pitchOf(render(engine, 1).left) - before) < 3);
    lift(engine, 57);
});

test('a sudden bend makes no click', () => {
    const engine = makeEngine({ macro1: 0, cutoff: 600, macro2: 0, macro3: 0 });
    press(engine, 57);
    render(engine, .3);
    /* A click is a corner in the wave: a second difference far above that of the steady note, here at the higher of its two pitches */
    const corner = (x: Float32Array): number => { let most = 0; for (let i = 2; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return most; };
    engine.handle({ type: 'bend', track: 0, value: 12 });
    const sweep = corner(render(engine, .1).left);
    render(engine, .2);
    const steady = corner(render(engine, .5).left);
    assert.ok(sweep < steady * 1.3, `${sweep} while bending, ${steady} after`);
});
