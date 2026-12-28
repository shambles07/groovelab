/* Shared by the engine tests: a ready-to-play engine and ways to measure sound. */

import { Engine } from '../src/engine/engine.ts';
import { P, SYNTH, SOURCE, FIRST_PAD_SETTING, PADS, PAD_SETTINGS, type ParameterName } from '../src/engine/parameters.ts';
import type { Step, TapeSettings } from '../src/engine/messages.ts';
import { PAGE_SIZE } from '../src/engine/tape.ts';

export const RATE = 48000;

/** A plain sound: open filter, no drive, quick envelope */
export const PLAIN: Partial<Record<ParameterName, number>> = {
    source: SOURCE.synth, synth: SYNTH.analog, filterSlope: 12, cutoff: 18000, ampAttack: 1, ampDecay: 100, ampSustain: 1, ampRelease: 5,
    modAttack: 1, modDecay: 100, modRelease: 5, macro1: .5, macro4: .5, driveTone: 16000, driveMix: 1, level: .7, audible: 1,
};

export type Settings = Partial<Record<ParameterName, number>>;

export function makeEngine(settings: Settings = {}, track = 0, rate = RATE): Engine {
    const engine = new Engine(rate);
    change(engine, { ...PLAIN, ...settings }, track);
    return engine;
}

export function change(engine: Engine, settings: Settings, track = 0): void {
    const changes = Object.entries(settings).map(([name, value]) => [P[name as ParameterName], value] as [number, number]);
    engine.handle({ type: 'settings', track, changes });
}

/** Every pad gets the same pitch, decay in ms, tone and punch, and its first or second drum */
export function setPads(engine: Engine, track: number, ...values: [pitch: number, decay: number, tone: number, punch: number, second?: number]): void {
    const changes = Array.from({ length: PADS }, (_, pad) => values.map((value, i) => [FIRST_PAD_SETTING + pad * PAD_SETTINGS + i, value] as [number, number])).flat();
    engine.handle({ type: 'settings', track, changes });
}

export const step = (note: number | number[] = [], extra: Partial<Step> = {}): Step => ({
    notes: [note].flat().map(n => ({ note: n, velocity: 1, length: .5 })), repeats: 1, chance: 1, condition: { every: 1, on: 1 }, locks: [], ...extra,
});

export const tempo = (engine: Engine, bpm: number, swing = .5, click = false): void => engine.handle({ type: 'tempo', bpm, swing, beatsInBar: 4, click });

const NO_TAPE: TapeSettings = { playing: false, recording: 0, speed: 1, bpm: 120, loopFrom: 0, loopTo: 0, end: 1e9, bar: 0, seek: 0, head: 0, skipped: 0 };
export const play = (engine: Engine, on = true, recording = false, tape: Partial<TapeSettings> = {}): void => engine.handle({ type: 'transport', clock: on, pattern: on, recording, restart: on, run: 1, tape: { ...NO_TAPE, ...tape } });
/** Runs the tape alone, or changes it while it runs */
export const roll = (engine: Engine, tape: Partial<TapeSettings>): void => engine.handle({ type: 'transport', clock: true, pattern: false, recording: false, restart: false, run: 1, tape: { ...NO_TAPE, playing: true, ...tape } });
export const addTape = (engine: Engine, pages: number): void => engine.handle({ type: 'pages', pages: Array.from({ length: pages }, () => new Int16Array(PAGE_SIZE)) });
export const press = (engine: Engine, note: number, track = 0, delay = 0): void => engine.handle({ type: 'noteOn', track, note, velocity: 1, delay });
export const lift = (engine: Engine, note: number, track = 0): void => engine.handle({ type: 'noteOff', track, note });

export interface Sound {
    left: Float32Array;
    right: Float32Array;
}

/** Renders in blocks of 128, as a browser does */
export function render(engine: Engine, seconds: number, eachBlock?: (block: number) => void): Sound {
    const blocks = Math.ceil(seconds * RATE / 128), left = new Float32Array(blocks * 128), right = new Float32Array(blocks * 128);
    for (let b = 0; b < blocks; b++) {
        eachBlock?.(b);
        engine.render(left.subarray(b * 128, b * 128 + 128), right.subarray(b * 128, b * 128 + 128));
    }
    return { left, right };
}

export const loudest = (x: Float32Array): number => x.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
export const loudness = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);

/** The biggest bend between three samples in a row. A click is a bend far larger than the sound itself has */
export function sharpestBend(x: Float32Array, from = 0, to = x.length): number {
    let most = 0;
    for (let i = Math.max(1, from); i < to - 1; i++) most = Math.max(most, Math.abs(x[i - 1] - 2 * x[i] + x[i + 1]));
    return most;
}

/** Strength of one frequency (Goertzel) */
export function strengthAt(x: Float32Array, hz: number, rate = RATE): number {
    const w = 2 * Math.PI * hz / rate;
    let re = 0, im = 0;
    for (let i = 0; i < x.length; i++) {
        const window = .5 - .5 * Math.cos(2 * Math.PI * i / (x.length - 1));
        re += x[i] * window * Math.cos(w * i);
        im += x[i] * window * Math.sin(w * i);
    }
    return Math.hypot(re, im) * 4 / x.length;
}

export const decibels = (ratio: number): number => 20 * Math.log10(ratio);
