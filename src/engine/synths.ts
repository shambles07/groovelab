/* The sound generators. Each makes a real stereo pair: left and right are different
   waves, not one wave copied twice. Output peaks near 1.

   Every generator has the same two parts: start() for a new note, and render() to fill a
   chunk. Both get the four knobs of the Sound page, 0 to 1 or in the unit shown there. */

import { SYNTH } from './parameters.ts';
import { clamp, mix, Noise, sine, softenJump, TAU } from './maths.ts';

/** The note being played. An object, not loose numbers: see areasUnder() in drive.ts */
export interface Playing {
    hz: number;
    /** How loud the note is right now, for sounds that are brighter when loud */
    energy: number;
}

export interface Generator {
    /** "phase" is where in the wave to begin, 0 to 1 */
    start(playing: Playing, knobs: Float64Array, phase: number): void;
    render(left: Float32Array, right: Float32Array, n: number, playing: Playing, knobs: Float64Array): void;
}

const wrap = (phase: number): number => (phase >= 1 ? phase - 1 : phase);

/** Triangle at 0, saw in the middle, square at 1 */
function classicWave(shape: number, phase: number, step: number): number {
    const saw = 2 * phase - 1 - softenJump(phase, step);
    if (shape <= .5) return mix(1 - 4 * Math.abs(phase - .5), saw, shape * 2);
    const half = wrap(phase + .5), square = (saw - (2 * half - 1 - softenJump(half, step))) * .75;
    return mix(saw, square, shape * 2 - 1);
}

/** Two waves, slightly out of tune, and a soft wave an octave below.
    Knobs: shape, detune, sub, width */
class Analog implements Generator {
    private one = 0;
    private two = 0;
    private sub = 0;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
    }

    start(_: Playing, __: Float64Array, phase: number): void {
        this.one = phase;
        this.two = wrap(phase + .37);
        this.sub = wrap(phase);
    }

    render(left: Float32Array, right: Float32Array, n: number, { hz }: Playing, knobs: Float64Array): void {
        const shape = knobs[0], cents = 50 * knobs[1] * knobs[1], subLevel = knobs[2] * .7, near = .5 + knobs[3] / 2, far = 1 - near;
        const apart = 2 ** (cents / 2400), step1 = Math.min(.45, hz / apart / this.sampleRate), step2 = Math.min(.45, hz * apart / this.sampleRate), subStep = hz / 2 / this.sampleRate;
        let { one, two, sub } = this;
        for (let i = 0; i < n; i++) {
            const a = classicWave(shape, one, step1), b = classicWave(shape, two, step2), triangle = 1 - 4 * Math.abs(sub - .5);
            const low = triangle * (1.5 - .5 * triangle * triangle) * subLevel;
            left[i] = (a * near + b * far) * .7 + low;
            right[i] = (a * far + b * near) * .7 + low;
            one = wrap(one + step1);
            two = wrap(two + step2);
            sub = wrap(sub + subStep);
        }
        this.one = one;
        this.two = two;
        this.sub = sub;
    }
}

/** One sine wave bends another. Knobs: ratio, depth, feedback, width */
class TwoOperator implements Generator {
    private carrierLeft = 0;
    private carrierRight = 0;
    private modulator = 0;
    private last = 0;
    private lastButOne = 0;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
    }

    start(_: Playing, __: Float64Array, phase: number): void {
        this.carrierLeft = this.carrierRight = this.modulator = phase;
        this.last = this.lastButOne = 0;
    }

    render(left: Float32Array, right: Float32Array, n: number, { hz, energy }: Playing, knobs: Float64Array): void {
        const modulatorHz = Math.min(hz * knobs[0], this.sampleRate * .4), feedback = knobs[2] * 1.2 / TAU / 2, width = knobs[3];
        /* High notes get less bend, or their overtones would pass the top of the range */
        const room = Math.max(0, (this.sampleRate * .45 - hz) / modulatorHz - 1);
        const depth = Math.min(knobs[1] * knobs[1] * 9 * (.2 + .8 * energy), room) / TAU;
        const spread = 2 ** (4 * width / 2400), stepLeft = hz / spread / this.sampleRate, stepRight = hz * spread / this.sampleRate, step = modulatorHz / this.sampleRate, apart = width / 4;
        let { carrierLeft, carrierRight, modulator, last, lastButOne } = this;
        for (let i = 0; i < n; i++) {
            const angle = modulator + feedback * (last + lastButOne), bend = sine(angle);
            left[i] = sine(carrierLeft + depth * bend) * .8;
            right[i] = sine(carrierRight + depth * (apart ? sine(angle + apart) : bend)) * .8;
            lastButOne = last;
            last = bend;
            carrierLeft = wrap(carrierLeft + stepLeft);
            carrierRight = wrap(carrierRight + stepRight);
            modulator = wrap(modulator + step);
        }
        this.carrierLeft = carrierLeft;
        this.carrierRight = carrierRight;
        this.modulator = modulator;
        this.last = last;
        this.lastButOne = lastButOne;
    }
}

const LOWEST_STRING_HZ = 16;

/** One plucked string: a short burst of noise that runs round a loop and loses a little
    brightness and strength on every lap (Karplus-Strong) */
class StringLine {
    private readonly line: Float32Array;
    private readonly mask: number;
    /** Samples in one lap, how much brightness is lost on it, and how much strength is kept */
    period = 100.5;
    darkness = .1;
    keep = .9;
    private at = 0;
    private last = 0;
    private lastButOne = 0;

    constructor(sampleRate: number) {
        const size = 2 ** Math.ceil(Math.log2(sampleRate / LOWEST_STRING_HZ + 8));
        this.line = new Float32Array(size);
        this.mask = size - 1;
    }

    /** "shared" and "own" are two noise sources: the more of "own", the wider the sound */
    pluck(period: number, hardness: number, width: number, shared: Noise, own: Noise): void {
        const { line, mask } = this, length = Math.ceil(period) + 4, smooth = .04 + .96 * hardness * hardness;
        /* A string plucked a fifth of the way along lacks every fifth overtone */
        const bridge = Math.max(1, Math.round(period / 5));
        let soft = 0, sum = 0, peak = 1e-6;
        for (let i = 0; i < length; i++) {
            soft += (mix(shared.next(), own.next(), width) - soft) * smooth;
            line[i] = soft;
        }
        for (let i = length - 1; i >= bridge; i--) line[i] -= line[i - bridge];
        for (let i = 0; i < length; i++) sum += line[i];
        for (let i = 0; i < length; i++) {
            line[i] -= sum / length;
            peak = Math.max(peak, Math.abs(line[i]));
        }
        for (let i = 0; i < length; i++) line[i] /= peak;
        this.at = length & mask;
        this.last = this.lastButOne = 0;
    }

    render(out: Float32Array, n: number): void {
        const { line, mask, period, darkness, keep } = this;
        /* The smoothing below takes exactly one sample, so the loop is one shorter */
        const delay = Math.max(2, period - 1), whole = Math.floor(delay), t = delay - whole;
        let { at, last, lastButOne } = this;
        for (let i = 0; i < n; i++) {
            /* Read between samples with a cubic curve: a straight line would dull and detune high notes */
            const newer = line[(at - whole + 1) & mask], a = line[(at - whole) & mask], b = line[(at - whole - 1) & mask], older = line[(at - whole - 2) & mask];
            const c1 = (b - newer) / 2, c2 = newer - 2.5 * a + 2 * b - older / 2, c3 = (older - newer) / 2 + 1.5 * (a - b);
            const now = ((c3 * t + c2) * t + c1) * t + a;
            line[at] = ((1 - 2 * darkness) * last + darkness * (now + lastButOne)) * keep;
            lastButOne = last;
            last = now;
            out[i] = now;
            at = (at + 1) & mask;
        }
        this.at = at;
        this.last = last;
        this.lastButOne = lastButOne;
    }
}

/** Two strings, one for each ear. Knobs: pluck, bright, decay in ms, width */
class PluckedString implements Generator {
    private readonly leftString: StringLine;
    private readonly rightString: StringLine;
    private readonly shared: Noise;
    private readonly own: Noise;
    private readonly sampleRate: number;

    constructor(sampleRate: number, seed: number) {
        this.sampleRate = sampleRate;
        this.leftString = new StringLine(sampleRate);
        this.rightString = new StringLine(sampleRate);
        this.shared = new Noise(seed);
        this.own = new Noise(seed + 101);
    }

    start({ hz }: Playing, knobs: Float64Array): void {
        const period = this.sampleRate / Math.max(hz, LOWEST_STRING_HZ);
        this.leftString.pluck(period, knobs[0], 0, this.shared, this.own);
        this.rightString.pluck(period, knobs[0], knobs[3], this.shared, this.own);
    }

    render(left: Float32Array, right: Float32Array, n: number, { hz }: Playing, knobs: Float64Array): void {
        const { leftString, rightString } = this, pitch = Math.max(hz, LOWEST_STRING_HZ), apart = 2 ** (3 * knobs[3] / 2400);
        leftString.period = this.sampleRate / (pitch / apart);
        rightString.period = this.sampleRate / (pitch * apart);
        leftString.darkness = rightString.darkness = .002 + .24 * (1 - knobs[1]) ** 2;
        /* Lose 60 dB in the time shown on the knob */
        leftString.keep = rightString.keep = 10 ** (-3 / (pitch * Math.max(.02, knobs[2] / 1000)));
        leftString.render(left, n);
        rightString.render(right, n);
    }
}

export function makeGenerators(sampleRate: number, seed: number): Generator[] {
    const all: Generator[] = [];
    all[SYNTH.analog] = new Analog(sampleRate);
    all[SYNTH.fm] = new TwoOperator(sampleRate);
    all[SYNTH.string] = new PluckedString(sampleRate, seed);
    return all;
}

/** Frequencies outside what the generators can play are held at the edge */
export const playableHz = (hz: number, sampleRate: number): number => clamp(hz, 8, sampleRate * .4);
