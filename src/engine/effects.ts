/* The two send effects. All tracks share them. Each returns only the effect: the dry
   sound reaches the master on its own. */

import { CHUNK, clamp, glideAmount, TAU } from './maths.ts';
import { EFFECT, EFFECT_KNOBS } from './parameters.ts';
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

    /** The same through four samples instead of two. It loses almost no treble, which matters when a sound
        goes round thousands of times. The delay must be at least 1 */
    readSmoothly(delay: number): number {
        const { line, mask } = this, whole = Math.floor(delay), t = delay - whole, at = this.at - whole;
        const newer = line[(at + 1) & mask], a = line[at & mask], b = line[(at - 1) & mask], older = line[(at - 2) & mask];
        return -t * (t - 1) * (t - 2) / 6 * newer + (t + 1) * (t - 1) * (t - 2) / 2 * a - (t + 1) * t * (t - 2) / 2 * b + (t + 1) * t * (t - 1) / 6 * older;
    }

    clear(): void {
        this.line.fill(0);
    }
}

/** The settings an effect sounds with, after everything that moves them */
interface Moved extends EffectSettings {
    /** How many times longer or shorter than its knob says the time of a delay is right now */
    stretch: number;
}

interface Effect {
    render(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array, n: number, settings: Moved, bpm: number): void;
    clear(): void;
}

const SHORTEST_ECHO = .0005, LONGEST_ECHO = 1.6;
/** Echoes stay as they are up to this level. Above it they round off, and never get past 1 */
const KNEE = .6;
const roundOff = (x: number): number => (x > KNEE ? KNEE + (1 - KNEE) * Math.tanh((x - KNEE) / (1 - KNEE)) : x < -KNEE ? -KNEE + (1 - KNEE) * Math.tanh((x + KNEE) / (1 - KNEE)) : x);
/** Rumble below this many Hz leaves the echoes, or it would pile up when nothing fades */
const RUMBLE = 4;
/** Echoes closer together than this many seconds are heard as a tone */
const SHORT_ECHO = .05;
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
    private stretch = 1;
    private darkLeft = 0;
    private darkRight = 0;
    private rumbleLeft = 0;
    private rumbleRight = 0;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.left = new DelayLine(sampleRate * LONGEST_ECHO + CHUNK);
        this.right = new DelayLine(sampleRate * LONGEST_ECHO + CHUNK);
    }

    clear(): void {
        this.left.clear();
        this.right.clear();
        this.time = this.darkLeft = this.darkRight = this.rumbleLeft = this.rumbleRight = 0;
        this.stretch = 1;
    }

    render(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array, n: number, { knobs, sync, stretch: wantedStretch }: Moved, bpm: number): void {
        const { left, right, sampleRate } = this, longest = LONGEST_ECHO * sampleRate, seconds = clamp(knobs[0] / 1000, SHORTEST_ECHO, LONGEST_ECHO), target = (sync ? syncedTime(seconds, bpm) : seconds) * sampleRate;
        /* A new time glides there, bending the pitch as a tape delay does */
        if (!this.time) this.time = target;
        /* An LFO on the time gets there sooner, or a quick one would hardly be heard */
        const slide = glideAmount(1, sampleRate, .12), slideStretch = glideAmount(1, sampleRate, .02), rumble = 1 - Math.exp(-TAU * RUMBLE / sampleRate), rest = 1 - rumble / 2;
        /* All the way up, nothing is lost: what goes round stays until you turn it down */
        const feedback = knobs[1] * (.95 + .05 * knobs[1] ** 8), cross = .3 * Math.min(1, (1 - knobs[1]) * 4), stay = 1 - cross;
        /* Short echoes pass the tone filter far more often, so each pass takes less. So does each echo that is
           meant to stay. Fully open it takes nothing */
        const often = Math.sqrt(Math.max(1, SHORT_ECHO / (this.time * this.stretch / sampleRate))), gentle = 1 + 7 * knobs[1] ** 16, open = Math.max(1e-4, 1 - knobs[2] ** 8);
        const dark = 1 - Math.exp(-TAU * 400 * 30 ** knobs[2] * often * gentle / open / sampleRate);
        let { time, stretch, darkLeft, darkRight, rumbleLeft, rumbleRight } = this;
        for (let i = 0; i < n; i++) {
            time += (target - time) * slide;
            stretch += (wantedStretch - stretch) * slideStretch;
            const delay = clamp(time * stretch, 2, longest) - 1, l = left.readSmoothly(delay), r = right.readSmoothly(delay);
            darkLeft += (l * stay + r * cross - darkLeft) * dark;
            darkRight += (r * stay + l * cross - darkRight) * dark;
            const intoLeft = inLeft[i] + darkLeft * feedback, intoRight = inRight[i] + darkRight * feedback;
            /* "rest" makes up for what this would add to everything else, exactly: any more or less would build up */
            left.write(roundOff((intoLeft - rumbleLeft) * rest));
            right.write(roundOff((intoRight - rumbleRight) * rest));
            rumbleLeft += (intoLeft - rumbleLeft) * rumble;
            rumbleRight += (intoRight - rumbleRight) * rumble;
            outLeft[i] += l;
            outRight[i] += r;
        }
        this.time = time;
        this.stretch = stretch;
        this.darkLeft = darkLeft;
        this.darkRight = darkRight;
        this.rumbleLeft = rumbleLeft;
        this.rumbleRight = rumbleRight;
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

    render(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array, n: number, { knobs }: Moved): void {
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

/** How far a full push takes a knob, whether that is a factor and not a distance, and its lowest and highest value */
type Reach = readonly [reach: number, isFactor: boolean, lowest: number, highest: number];
const WHOLE: Reach = [1, false, 0, 1];
/** For each effect, its three knobs. A full push makes a delay four times as long, or as short. Any more, and
    the gentle movements that make a chorus would all be at the very start of the amount */
const REACHES: Record<number, readonly Reach[]> = {
    [EFFECT.none]: [WHOLE, WHOLE, WHOLE],
    [EFFECT.delay]: [[4, true, .5, 1500], WHOLE, WHOLE],
    [EFFECT.reverb]: [WHOLE, [15, true, 400, 6000], WHOLE],
};
function moveKnob(value: number, push: number, [reach, isFactor, lowest, highest]: Reach): number {
    return push ? clamp(isFactor ? value * reach ** push : value + push * reach, lowest, highest) : value;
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
    /** What all tracks together do to the knobs, and what comes of it */
    private readonly pushes = new Float64Array(EFFECT_KNOBS);
    private readonly moved: Moved = { kind: EFFECT.none, knobs: [0, 0, 0], sync: false, stretch: 1 };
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

    /** Adds what one track does to the knobs in the next chunk. Its numbers for this effect begin at "from" */
    push(amounts: Float64Array, from: number): void {
        for (let i = 0; i < EFFECT_KNOBS; i++) this.pushes[i] += amounts[from + i];
    }

    private moveKnobs(): void {
        const { playing, moved, pushes } = this, reaches = REACHES[playing.kind];
        moved.sync = playing.sync;
        for (let i = 0; i < EFFECT_KNOBS; i++) moved.knobs[i] = moveKnob(playing.knobs[i], pushes[i], reaches[i]);
        moved.stretch = 1;
        if (playing.kind === EFFECT.delay) {
            /* The knob glides like tape and may follow the tempo. The movement goes on top of that */
            moved.stretch = moved.knobs[0] / playing.knobs[0];
            moved.knobs[0] = playing.knobs[0];
        }
        pushes.fill(0);
    }

    render(outLeft: Float32Array, outRight: Float32Array, n: number, bpm: number): void {
        const { wanted, playing, moved, wetLeft, wetRight } = this, same = playing.kind === wanted.kind, amount = glideAmount(n, this.sampleRate, .02);
        if (!same && this.gain < .001) {
            playing.kind = wanted.kind;
            for (let i = 0; i < 3; i++) playing.knobs[i] = wanted.knobs[i];
            this.gain = 0;
            this.effects[playing.kind]?.clear();
        }
        playing.sync = wanted.sync;
        if (same) for (let i = 0; i < 3; i++) playing.knobs[i] += (wanted.knobs[i] - playing.knobs[i]) * amount;
        this.moveKnobs();
        const effect = this.effects[playing.kind], from = this.gain, slope = ((same ? 1 : 0) - from) * amount / n;
        if (effect) {
            wetLeft.fill(0);
            wetRight.fill(0);
            effect.render(this.inLeft, this.inRight, wetLeft, wetRight, n, moved, bpm);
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
