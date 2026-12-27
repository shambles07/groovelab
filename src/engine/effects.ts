/* The two send effects. All tracks share them. Each returns only the effect: the dry
   sound reaches the master on its own. */

import { CHUNK, clamp, glideAmount, TAU } from './maths.ts';
import { EFFECT } from './parameters.ts';
import type { EffectSettings } from './messages.ts';

/** A ring of samples that can be read at any point, also between two samples */
class DelayLine {
    private readonly line: Float32Array;
    private readonly mask: number;
    private at = 0;

    constructor(longest: number) {
        const size = 2 ** Math.ceil(Math.log2(longest + 4));
        this.line = new Float32Array(size);
        this.mask = size - 1;
    }

    write(x: number): void {
        this.at = (this.at + 1) & this.mask;
        this.line[this.at] = x;
    }

    /** The value from this many samples ago; 0 is the one just written */
    read(delay: number): number {
        const whole = Math.floor(delay), t = delay - whole, a = this.line[(this.at - whole) & this.mask], b = this.line[(this.at - whole - 1) & this.mask];
        return a + (b - a) * t;
    }

    clear(): void {
        this.line.fill(0);
    }
}

interface Effect {
    render(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array, n: number, settings: EffectSettings, bpm: number): void;
    clear(): void;
}

const LONGEST_ECHO = 1.6;
/** Note lengths in beats that a synced delay can pick: 1/32 to 1/2, with triplets and dots */
const NOTE_LENGTHS = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 2 / 3, 3 / 4, 1, 4 / 3, 3 / 2, 2];

/** The note length nearest to a time, in seconds */
export function syncedTime(seconds: number, bpm: number): number {
    const beat = 60 / bpm;
    let best = NOTE_LENGTHS[0];
    for (const length of NOTE_LENGTHS) if (length * beat <= LONGEST_ECHO && Math.abs(Math.log(length * beat / seconds)) < Math.abs(Math.log(best * beat / seconds))) best = length;
    return best * beat;
}

/** Repeats that fade away. Part of each side crosses over, so echoes spread out.
    Knobs: time in ms, repeats, tone */
class Delay implements Effect {
    private readonly left: DelayLine;
    private readonly right: DelayLine;
    private time = 0;
    private darkLeft = 0;
    private darkRight = 0;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.left = new DelayLine(sampleRate * LONGEST_ECHO + CHUNK);
        this.right = new DelayLine(sampleRate * LONGEST_ECHO + CHUNK);
    }

    clear(): void {
        this.left.clear();
        this.right.clear();
        this.time = this.darkLeft = this.darkRight = 0;
    }

    render(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array, n: number, { knobs, sync }: EffectSettings, bpm: number): void {
        const { left, right, sampleRate } = this, seconds = clamp(knobs[0] / 1000, .02, LONGEST_ECHO), target = (sync ? syncedTime(seconds, bpm) : seconds) * sampleRate;
        /* A new time glides there, bending the pitch as a tape delay does */
        if (!this.time) this.time = target;
        const slide = glideAmount(1, sampleRate, .12), feedback = knobs[1] * .95, dark = 1 - Math.exp(-TAU * 400 * 30 ** knobs[2] / sampleRate);
        let { time, darkLeft, darkRight } = this;
        for (let i = 0; i < n; i++) {
            time += (target - time) * slide;
            const l = left.read(time - 1), r = right.read(time - 1);
            darkLeft += (l * .7 + r * .3 - darkLeft) * dark;
            darkRight += (r * .7 + l * .3 - darkRight) * dark;
            left.write(Math.tanh(inLeft[i] + darkLeft * feedback));
            right.write(Math.tanh(inRight[i] + darkRight * feedback));
            outLeft[i] += l;
            outRight[i] += r;
        }
        this.time = time;
        this.darkLeft = darkLeft;
        this.darkRight = darkRight;
    }
}

/** Lengths of the eight loops in milliseconds. They share no common beat, so echoes never line up */
const LOOPS = [29.7, 33.1, 37.9, 41.3, 47.9, 53.3, 59.9, 67.1];
const SMEAR = [4.77, 3.59, 12.73, 9.31];

/** A room: eight echo loops that feed one another, smeared at the entrance.
    Knobs: size, decay in ms, tone */
class Reverb implements Effect {
    private readonly loops: DelayLine[];
    private readonly dark = new Float64Array(LOOPS.length);
    private readonly keep = new Float64Array(LOOPS.length);
    private readonly out = new Float64Array(LOOPS.length);
    private readonly smearLeft: DelayLine[];
    private readonly smearRight: DelayLine[];
    private size = 0;
    private drift = 0;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.loops = LOOPS.map(ms => new DelayLine(ms * 1.6 / 1000 * sampleRate + 64));
        this.smearLeft = SMEAR.map(ms => new DelayLine(ms / 1000 * sampleRate + 4));
        this.smearRight = SMEAR.map(ms => new DelayLine(ms * 1.07 / 1000 * sampleRate + 4));
    }

    clear(): void {
        for (const line of this.loops) line.clear();
        for (const line of this.smearLeft) line.clear();
        for (const line of this.smearRight) line.clear();
        this.dark.fill(0);
        this.size = 0;
    }

    render(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array, n: number, { knobs }: EffectSettings): void {
        const { loops, dark, keep, out, sampleRate } = this, count = LOOPS.length, target = .25 + 1.3 * knobs[0];
        if (!this.size) this.size = target;
        this.size += (target - this.size) * glideAmount(n, sampleRate, .2);
        this.drift = (this.drift + n * .35 / sampleRate) % 1;
        const samples = this.size * sampleRate / 1000, seconds = Math.max(.1, knobs[1] / 1000), damping = 1 - Math.exp(-TAU * 700 * 20 ** knobs[2] / sampleRate);
        for (let m = 0; m < count; m++) keep[m] = 10 ** (-3 * LOOPS[m] * this.size / 1000 / seconds);
        for (let i = 0; i < n; i++) {
            const l = this.smear(this.smearLeft, inLeft[i], 1), r = this.smear(this.smearRight, inRight[i], 1.07);
            let sum = 0;
            for (let m = 0; m < count; m++) {
                /* The loops drift a few samples in length, which hides any metallic ring */
                const wander = 6 * Math.sin(TAU * (this.drift + m / count));
                dark[m] += (loops[m].read(LOOPS[m] * samples + 8 + wander) - dark[m]) * damping;
                out[m] = dark[m] * keep[m];
                sum += out[m];
            }
            /* Every loop passes a little to all the others and loses nothing (a Householder matrix) */
            sum *= 2 / count;
            for (let m = 0; m < count; m++) loops[m].write((m % 2 ? r : l) + out[m] - sum);
            outLeft[i] += (out[0] - out[2] + out[4] - out[6]) * .5;
            outRight[i] += (out[1] - out[3] + out[5] - out[7]) * .5;
        }
    }

    /** Short all-pass echoes that turn a click into a soft burst */
    private smear(lines: DelayLine[], x: number, scale: number): number {
        for (let m = 0; m < lines.length; m++) {
            const held = lines[m].read(SMEAR[m] * scale / 1000 * this.sampleRate - 1), into = x - held * .6;
            lines[m].write(into);
            x = held + into * .6;
        }
        return x;
    }
}

/** One of the two effect slots. It holds every effect, ready to switch */
export class EffectSlot {
    readonly inLeft = new Float32Array(CHUNK);
    readonly inRight = new Float32Array(CHUNK);
    private readonly wetLeft = new Float32Array(CHUNK);
    private readonly wetRight = new Float32Array(CHUNK);
    private readonly effects: (Effect | null)[] = [];
    private wanted: EffectSettings = { kind: EFFECT.none, knobs: [0, 0, 0], sync: false };
    /** What is sounding. It follows "wanted" smoothly, and changes kind only while silent */
    private readonly playing: EffectSettings = { kind: EFFECT.none, knobs: [0, 0, 0], sync: false };
    private gain = 0;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.effects[EFFECT.none] = null;
        this.effects[EFFECT.delay] = new Delay(sampleRate);
        this.effects[EFFECT.reverb] = new Reverb(sampleRate);
    }

    change(settings: EffectSettings): void {
        this.wanted = settings;
    }

    render(outLeft: Float32Array, outRight: Float32Array, n: number, bpm: number): void {
        const { wanted, playing, wetLeft, wetRight } = this, same = playing.kind === wanted.kind, amount = glideAmount(n, this.sampleRate, .02);
        if (!same && this.gain < .001) {
            playing.kind = wanted.kind;
            for (let i = 0; i < 3; i++) playing.knobs[i] = wanted.knobs[i];
            this.gain = 0;
            this.effects[playing.kind]?.clear();
        }
        playing.sync = wanted.sync;
        if (same) for (let i = 0; i < 3; i++) playing.knobs[i] += (wanted.knobs[i] - playing.knobs[i]) * amount;
        const effect = this.effects[playing.kind], from = this.gain, slope = ((same ? 1 : 0) - from) * amount / n;
        if (effect) {
            wetLeft.fill(0);
            wetRight.fill(0);
            effect.render(this.inLeft, this.inRight, wetLeft, wetRight, n, playing, bpm);
            for (let i = 0; i < n; i++) {
                outLeft[i] += wetLeft[i] * (from + slope * (i + 1));
                outRight[i] += wetRight[i] * (from + slope * (i + 1));
            }
        }
        this.gain = from + slope * n;
        this.inLeft.fill(0);
        this.inRight.fill(0);
    }
}
