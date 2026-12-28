/* Unison: one note played by several copies of its generator, slightly out of tune and spread from
   left to right. The copies share one drive and one filter, so they cost far less than separate
   notes, and distort together as one sound. */

import { clamp } from './maths.ts';

/** A track has this many generators. They are shared out: with 4 copies each, that is 4 notes */
export const MOST_VOICES = 16;
/** How quickly the copies follow the sliders, as a part of the way for each chunk */
const FOLLOW = .06;
/** Copies that begin at the same point in their wave would sound like one loud note for a moment */
const GOLDEN = .618034;

/** Where in its wave a copy begins, 0 to 1. The first is always at the start */
export const phaseOf = (copy: number): number => (copy * GOLDEN) % 1;

export class Unison {
    /** Most generators in use at once, and how many of them play each note */
    voices = 8;
    copies = 1;
    /** For each copy: its pitch as a factor, and its volume on both sides */
    readonly ratios = new Float64Array(MOST_VOICES).fill(1);
    readonly toLeft = new Float64Array(MOST_VOICES).fill(1);
    readonly toRight = new Float64Array(MOST_VOICES).fill(1);
    /** Cents from the middle to the outermost copy, and 0 to 1. First what is heard, then what is asked for */
    private detune = .1;
    private spread = .1;
    private wantedDetune = 0;
    private wantedSpread = 0;

    /** How many notes can sound at once */
    get notes(): number {
        return Math.floor(this.voices / this.copies);
    }

    change(voices: number, copies: number, detune: number, spread: number): void {
        this.voices = clamp(Math.round(voices), 1, MOST_VOICES);
        this.copies = clamp(Math.round(copies), 1, this.voices);
        this.wantedDetune = Math.max(0, detune);
        this.wantedSpread = clamp(spread, 0, 1);
        this.spreadOut();
    }

    /** Once for each chunk */
    advance(): void {
        if (Math.abs(this.wantedDetune - this.detune) < 1e-3 && Math.abs(this.wantedSpread - this.spread) < 1e-4) return;
        this.detune += (this.wantedDetune - this.detune) * FOLLOW;
        this.spread += (this.wantedSpread - this.spread) * FOLLOW;
        this.spreadOut();
    }

    private spreadOut(): void {
        const { copies, ratios, toLeft, toRight } = this, level = 1 / Math.sqrt(copies);
        for (let i = 0; i < copies; i++) {
            /* -1 is the lowest copy, 1 the highest */
            const place = copies === 1 ? 0 : 2 * i / (copies - 1) - 1, pair = Math.min(i, copies - 1 - i);
            ratios[i] = 2 ** (place * this.detune / 1200);
            /* Each pair of a low and a high copy sits on opposite sides, and the pairs take turns, so neither side is flat */
            const side = place * (pair % 2 ? -1 : 1) * this.spread;
            toLeft[i] = level * (side > 0 ? Math.cos(side * Math.PI / 2) : 1);
            toRight[i] = level * (side < 0 ? Math.cos(side * Math.PI / 2) : 1);
        }
    }
}
