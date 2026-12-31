/* The last stage. It turns the mix down just before a peak would pass full scale, so
   the output can never clip, and lets go gently afterwards. Both sides move together. */

import { CHUNK, clamp } from './maths.ts';

/** How far it looks ahead, in samples. This is the only delay the engine adds: under a millisecond */
const AHEAD = 32;
const CEILING = .97;

export class Limiter {
    gain = 1;
    private readonly left = new Float32Array(AHEAD);
    private readonly right = new Float32Array(AHEAD);
    private at = 0;
    /** The gain needed for the loudest sample still on its way, and how long until it leaves */
    private needed = 1;
    private hold = 0;
    private readonly recover: number;

    constructor(sampleRate: number) {
        this.recover = 1 - Math.exp(-1 / (sampleRate * .12));
    }

    process(left: Float32Array, right: Float32Array, n: number): void {
        for (let i = 0; i < Math.min(n, CHUNK); i++) {
            const peak = Math.max(Math.abs(left[i]), Math.abs(right[i])), wanted = peak > CEILING ? CEILING / peak : 1;
            if (wanted <= this.needed) {
                this.needed = wanted;
                this.hold = AHEAD;
            } else if (this.hold > 0) this.hold--;
            else this.needed = wanted;
            /* Down within the time we look ahead, back up slowly */
            this.gain += (this.needed - this.gain) * (this.needed < this.gain ? 5 / AHEAD : this.recover);
            const { at } = this, l = this.left[at], r = this.right[at];
            this.left[at] = left[i];
            this.right[at] = right[i];
            this.at = (at + 1) % AHEAD;
            left[i] = clamp(l * this.gain, -1, 1);
            right[i] = clamp(r * this.gain, -1, 1);
        }
    }
}
