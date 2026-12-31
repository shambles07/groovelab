/* A stereo filter with low-pass, band-pass and high-pass, 6 to 24 dB per octave.

   It is a "state variable" filter in its trapezoidal form (Zavalishin, Simper). That
   form keeps its tuning up to the top of the range and stays calm when the cutoff is
   moved quickly, which a groovebox does all the time. */

import { FILTER } from './parameters.ts';
import { clamp } from './maths.ts';

/** One two-pole section for both sides */
class Section {
    /** Cutoff and damping, then how much of each output to use */
    g = .5;
    k = .5;
    low = .5;
    band = .5;
    high = .5;
    private left1 = 0;
    private left2 = 0;
    private right1 = 0;
    private right2 = 0;

    reset(): void {
        this.left1 = this.left2 = this.right1 = this.right2 = 0;
    }

    set(g: number, k: number, low: number, band: number, high: number): void {
        this.g = g;
        this.k = k;
        this.low = low;
        this.band = band;
        this.high = high;
    }

    /** Filters in place */
    process(left: Float32Array, right: Float32Array, n: number): void {
        const { g, k, low, band, high } = this, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        let { left1, left2, right1, right2 } = this;
        for (let i = 0; i < n; i++) {
            let x = left[i], v3 = x - left2, v1 = a1 * left1 + a2 * v3, v2 = left2 + a2 * left1 + a3 * v3;
            left1 = 2 * v1 - left1;
            left2 = 2 * v2 - left2;
            left[i] = low * v2 + band * v1 + high * (x - k * v1 - v2);
            x = right[i];
            v3 = x - right2;
            v1 = a1 * right1 + a2 * v3;
            v2 = right2 + a2 * right1 + a3 * v3;
            right1 = 2 * v1 - right1;
            right2 = 2 * v2 - right2;
            right[i] = low * v2 + band * v1 + high * (x - k * v1 - v2);
        }
        this.left1 = left1;
        this.left2 = left2;
        this.right1 = right1;
        this.right2 = right2;
    }
}

export class StereoFilter {
    readonly first = new Section();
    readonly second = new Section();
    /** In Hz, and 0 to 1. Set these before process() */
    cutoff = 1000.5;
    resonance = .5;
    private readonly highest: number;
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.highest = Math.min(20000, sampleRate * .45);
    }

    reset(): void {
        this.first.reset();
        this.second.reset();
    }

    /** slope is 6, 12, 18 or 24 dB per octave */
    process(left: Float32Array, right: Float32Array, n: number, type: number, slope: number): void {
        const { cutoff, resonance } = this, g = Math.tan(Math.PI * clamp(cutoff, 16, this.highest) / this.sampleRate), peak = 20 ** resonance;
        const steep = slope > 12, gentle = slope === 6 || slope === 18;
        /* The main section holds the resonance. With 24 dB it is the sharper half of a Butterworth pair */
        const k = 1 / (peak * (slope === 24 ? 1.307 : gentle ? .6 : .707)), level = 1 / (1 + resonance * .6);
        if (type === FILTER.bandPass) {
            this.first.set(g, k, 0, k * level, 0);
            this.second.set(g, 1.4, 0, 1.4, 0);
        } else {
            const low = type === FILTER.lowPass ? level : 0, high = level - low;
            /* Adding some of the band output turns 12 dB per octave into 6 and keeps the resonance */
            this.first.set(g, k, low, gentle ? k * level : 0, high);
            this.second.set(g, 1.848, low / level, 0, high / level);
        }
        this.first.process(left, right, n);
        if (steep) this.second.process(left, right, n);
    }
}

/** How loud a section lets a frequency through, squared. "x" is that frequency divided by the cutoff */
function powerOf({ k, low, band, high }: Section, x: number): number {
    const square = x * x;
    return ((low - high * square) ** 2 + (band * x) ** 2) / ((1 - square) ** 2 + (k * x) ** 2);
}

const NOTHING = new Float32Array(0);
/** The curve of the filter as you hear it, for its picture: gives the loudness of any frequency, in dB */
export function filterCurve(type: number, slope: number, cutoff: number, resonance: number, sampleRate = 48000): (hz: number) => number {
    const filter = new StereoFilter(sampleRate), place = (hz: number): number => Math.tan(Math.PI * Math.min(hz, sampleRate * .45) / sampleRate), middle = place(cutoff);
    filter.cutoff = cutoff;
    filter.resonance = resonance;
    /* Processing no sound at all still sets both sections, with the same sums as for the sound */
    filter.process(NOTHING, NOTHING, 0, type, slope);
    return hz => {
        const x = place(hz) / middle;
        return 10 * Math.log10(powerOf(filter.first, x) * (slope > 12 ? powerOf(filter.second, x) : 1) + 1e-12);
    };
}
