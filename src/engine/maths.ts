/* Small helpers shared by the whole engine. Nothing here allocates. */

/** The engine works in short chunks. Knobs and envelopes are read once per chunk and
    slide smoothly in between, so a chunk must stay short: 16 samples is a third of a
    millisecond. */
export const CHUNK = 16;

export const TAU = Math.PI * 2;

export const clamp = (x: number, low: number, high: number): number => (x < low ? low : x > high ? high : x);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const fromDecibels = (dB: number): number => 10 ** (dB / 20);
export const noteToHz = (note: number): number => 440 * 2 ** ((note - 69) / 12);

/** The sine of an angle in turns. It is within a ten-millionth of Math.sin and takes far less time */
export function sine(turns: number): number {
    let x = turns - Math.floor(turns + .5);
    if (x > .25) x = .5 - x;
    else if (x < -.25) x = -.5 - x;
    x *= TAU;
    const y = x * x;
    return x * (1 + y * (-1 / 6 + y * (1 / 120 + y * (-1 / 5040 + y * (1 / 362880 - y / 39916800)))));
}

/** How far a value moves toward its target in n samples, to settle in about "seconds" */
export const glideAmount = (n: number, sampleRate: number, seconds: number): number => 1 - Math.exp(-n / (sampleRate * seconds));

/** Fast random numbers from -1 to 1. Each sound keeps its own seed, so a song renders
    the same way every time. */
export class Noise {
    private seed: number;

    constructor(seed: number) {
        this.seed = (seed * 2654435761) | 1;
    }

    next(): number {
        this.seed ^= this.seed << 13;
        this.seed ^= this.seed >>> 17;
        this.seed ^= this.seed << 5;
        return this.seed / 2147483648;
    }
}

/** Rounds the corner of a jump in a wave (polyBLEP), which removes most of the harsh
    false tones that digital saws and squares have. */
export function softenJump(phase: number, step: number): number {
    if (phase < step) {
        const t = phase / step;
        return t + t - t * t - 1;
    }
    if (phase > 1 - step) {
        const t = (phase - 1) / step;
        return t * t + t + t + 1;
    }
    return 0;
}
