/* Slow waves that move other settings. The interface draws its scope with the same functions,
   so what you see is what you hear. */

import { FIRST_LFO, LFO, LFO_SETTINGS } from './parameters.ts';
import { clamp, mix, TAU } from './maths.ts';

export const WAVE = { triangle: 0, sine: 1, square: 2, saw: 3, exponential: 4, ramp: 5, random: 6 } as const;
/** Free runs on whatever you play. Trig starts again with every note. Hold runs on too, but each note keeps
    the value it finds. One and Half start with the note and stop after one turn, or half of one */
export const LFO_MODE = { free: 0, trig: 1, hold: 2, one: 3, half: 4 } as const;

/** The random wave takes a new value this many times a turn */
const RANDOM_STEPS = 8;
/** How quickly the exponential wave falls */
const FALL = 5;

/** A value from -1 to 1 that looks random, but is always the same for the same place */
function randomAt(step: number, which: number): number {
    let x = Math.imul(step ^ (which + 1) * 0x9e3779b9, 0x85ebca6b);
    x = Math.imul(x ^ x >>> 13, 0xc2b2ae35);
    return (x ^ x >>> 16) / 2147483648;
}

/** The height of a wave after so many turns. Exponential and ramp stay above 0, the others go from -1 to 1.
    "smooth" slides from one random value to the next, 0 to 1. "which" tells the two LFOs apart */
export function waveAt(kind: number, turns: number, smooth: number, which: number): number {
    if (kind === WAVE.random) {
        const place = turns * RANDOM_STEPS, step = Math.floor(place), value = randomAt(step, which);
        return smooth > 0 ? mix(randomAt(step - 1, which), value, Math.min(1, (place - step) / smooth)) : value;
    }
    const phase = turns - Math.floor(turns);
    switch (kind) {
        case WAVE.triangle: return phase < .25 ? phase * 4 : phase < .75 ? 2 - phase * 4 : phase * 4 - 4;
        case WAVE.sine: return Math.sin(TAU * phase);
        case WAVE.square: return phase < .5 ? 1 : -1;
        case WAVE.saw: return 1 - 2 * phase;
        case WAVE.exponential: return (Math.exp(-FALL * phase) - Math.exp(-FALL)) / (1 - Math.exp(-FALL));
        default: return phase < .5 ? phase * 2 : 0;
    }
}

/** How strong an LFO is, so long after the note began */
export const fadeAt = (fade: number, seconds: number): number => (fade < 0 ? Math.min(1, seconds / -fade) : fade > 0 ? Math.max(0, 1 - seconds / fade) : 1);

/** Where One and Half stop, in turns since the note began */
export function lengthOf(mode: number, start: number): number {
    if (mode === LFO_MODE.one) return 1 - start;
    return mode === LFO_MODE.half ? (start < .5 ? .5 : 1) - start : Infinity;
}

/** What is left after One or Half has stopped */
export function restOf(kind: number, mode: number, end: number, smooth: number, which: number): number {
    if (kind === WAVE.random) return waveAt(kind, end - 1e-6, smooth, which);
    if (mode === LFO_MODE.one || kind === WAVE.square) return 0;
    /* Just before the end: a ramp stays up there */
    return waveAt(kind, end - 1e-9, 0, which);
}

export const lfoSetting = (which: number, setting: number): number => FIRST_LFO + which * LFO_SETTINGS + setting;
/** Turns per second */
export const speedOf = (settings: Float64Array, which: number, bpm: number): number => settings[lfoSetting(which, LFO.rate)] * (settings[lfoSetting(which, LFO.sync)] ? bpm / 60 : 1);

/** One LFO of one note */
export class Lfo {
    value = 0;
    /** Turns made. Whole turns count too: they decide which random values come */
    turns = 0;
    private began = 0;
    private seconds = 0;
    private readonly which: number;

    constructor(which: number) {
        this.which = which;
    }

    /** "free" is how far the one that runs on has come. "serial" makes the random wave of each note a new one */
    start(settings: Float64Array, free: number, serial: number): void {
        const mode = settings[lfoSetting(this.which, LFO.mode)];
        this.turns = this.began = mode === LFO_MODE.free || mode === LFO_MODE.hold ? free : serial * 16;
        this.seconds = 0;
    }

    advance(seconds: number, settings: Float64Array, bpm: number): void {
        const at = FIRST_LFO + this.which * LFO_SETTINGS;
        this.seconds += seconds;
        if (settings[at + LFO.mode] !== LFO_MODE.hold) this.turns += settings[at + LFO.rate] * (settings[at + LFO.sync] ? bpm / 60 : 1) * seconds;
    }

    /** Works out where the wave is now */
    read(settings: Float64Array): void {
        const { which, turns } = this, at = lfoSetting(which, 0), kind = settings[at], mode = settings[at + LFO.mode], random = kind === WAVE.random;
        const start = random ? 0 : clamp(settings[at + LFO.start], 0, 1), smooth = random ? settings[at + LFO.start] : 0, length = lengthOf(mode, start);
        const height = turns - this.began >= length ? restOf(kind, mode, this.began + start + length, smooth, which) : waveAt(kind, turns + start, smooth, which);
        this.value = height * fadeAt(settings[at + LFO.fade], this.seconds);
    }
}
