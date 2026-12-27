/* A synthesized drum kit. Every drum is the same small machine with different settings:
   a falling sine (the skin), filtered noise (wires, breath) and a cluster of squares
   (metal). No samples are used. */

import { clamp, Noise, TAU } from './maths.ts';

interface Drum {
    /** Pitch of the skin in Hz, and how many times higher it starts */
    hz: number;
    fall: number;
    /** How much of each part, 0 to 1 */
    skin: number;
    noise: number;
    metal: number;
    /** Centre of the noise and metal in Hz */
    colour: number;
    /** The skin fades this many times faster than the rest */
    skinFade: number;
    /** Extra bursts at the start, for claps */
    bursts: number;
}

const drum = (hz: number, fall: number, skin: number, noise: number, metal: number, colour: number, skinFade = 1, bursts = 0): Drum => ({ hz, fall, skin, noise, metal, colour, skinFade, bursts });

/** In the order of the pads */
const KIT: Drum[] = [
    drum(50, 5, 1, .05, 0, 3500),               /* kick */
    drum(185, 1.6, .6, .75, 0, 3800, 1.7),      /* snare */
    drum(200, 0, 0, 1, 0, 1500, 1, 3),          /* clap */
    drum(400, 0, 0, .5, .6, 9000),              /* closed hat */
    drum(400, 0, 0, .5, .6, 8500),              /* open hat */
    drum(95, 1.2, 1, .1, 0, 1800),              /* low tom */
    drum(165, 1.1, 1, .1, 0, 2400),             /* high tom */
    drum(420, 0, 0, .7, .6, 6500),              /* cymbal */
    drum(38, 6, 1, 0, 0, 2000),                 /* deep kick */
    drum(480, .4, .8, .35, .1, 3000, 1.4),      /* rim */
    drum(320, .5, .15, 1, 0, 2300, 3, 1),       /* snap */
    drum(400, 0, 0, 1, .05, 6500),              /* shaker */
    drum(520, 0, .06, .2, .9, 5500),            /* ride */
    drum(230, .5, 1, .15, 0, 2600),             /* conga */
    drum(560, 0, 0, 0, 1, 900),                 /* cowbell */
    drum(850, .15, 1, .1, 0, 3200),             /* block */
];

/** Two drums that cannot sound together: closing the hat stops the open one */
const CLOSED_HAT = 3, OPEN_HAT = 4;
export const choked = (pad: number): number => (pad === CLOSED_HAT ? OPEN_HAT : -1);

/** The pitches of the metal squares. None fits another, which is what makes it clang */
const CLANG = [1, 1.342, 1.505, 1.674, 1.931, 2.546];
const BURST_GAP = .011;

export class DrumMachine {
    private pad = 0;
    private seconds = 0;
    private phase = 0;
    private readonly metal = new Float64Array(CLANG.length);
    /** Filter memory for the noise: two numbers for each side */
    private left1 = 0;
    private left2 = 0;
    private right1 = 0;
    private right2 = 0;
    private readonly noise: Noise;
    private readonly sampleRate: number;

    constructor(sampleRate: number, seed: number) {
        this.sampleRate = sampleRate;
        this.noise = new Noise(seed);
    }

    start(pad: number): void {
        this.pad = pad;
        this.finished = false;
        this.seconds = this.phase = this.left1 = this.left2 = this.right1 = this.right2 = 0;
        this.metal.fill(0);
    }

    /** True once the drum is too quiet to hear */
    finished = false;

    /** From position "at", the settings hold pitch in semitones, decay in ms until 60 dB down,
        and tone and punch from 0 to 1 */
    render(left: Float32Array, right: Float32Array, n: number, settings: Float64Array, at: number): void {
        const pitch = settings[at], decay = settings[at + 1] / 1000, tone = settings[at + 2], punch = settings[at + 3];
        const d = KIT[this.pad], { sampleRate, noise, metal } = this, tuned = 2 ** (pitch / 12), step = 1 / sampleRate;
        const fade = 6.9 / decay, skinFade = fade * d.skinFade, fallSpeed = 1 / (.012 + .03 * (1 - punch)), fall = d.fall * (.3 + 1.4 * punch);
        const colour = clamp(d.colour * tuned * 2 ** ((tone - .5) * 2.5), 60, sampleRate * .42), g = Math.tan(Math.PI * colour / sampleRate), k = .9, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        const edge = 1 + tone * 2.5, trim = 1 / Math.tanh(edge);
        let { seconds, phase, left1, left2, right1, right2 } = this;
        for (let i = 0; i < n; i++) {
            let skin = 0, clang = 0;
            if (d.skin) {
                const hz = d.hz * tuned * (1 + fall * Math.exp(-seconds * fallSpeed));
                phase += hz * step;
                phase -= Math.floor(phase);
                /* A soft edge adds overtones, so that a kick is heard on small speakers too */
                skin = Math.tanh(Math.sin(TAU * phase) * edge) * trim * d.skin * Math.exp(-seconds * skinFade) * .9;
            }
            if (d.metal) {
                for (let m = 0; m < CLANG.length; m++) {
                    metal[m] += d.hz * tuned * CLANG[m] * step;
                    metal[m] -= Math.floor(metal[m]);
                    clang += metal[m] < .5 ? 1 : -1;
                }
                clang *= d.metal * .3;
            }
            /* Clap: a few very short bursts, then the tail */
            const inBursts = seconds < d.bursts * BURST_GAP, strength = inBursts ? Math.exp(-(seconds % BURST_GAP) * 260) : Math.exp(-(seconds - d.bursts * BURST_GAP) * fade);
            const shared = noise.next(), leftNoise = (shared * .6 + noise.next() * .5) * d.noise + clang, rightNoise = (shared * .6 + noise.next() * .5) * d.noise + clang;
            let v3 = leftNoise - left2, v1 = a1 * left1 + a2 * v3, v2 = left2 + a2 * left1 + a3 * v3;
            left1 = 2 * v1 - left1;
            left2 = 2 * v2 - left2;
            left[i] = skin + v1 * k * strength * 1.6;
            v3 = rightNoise - right2;
            v1 = a1 * right1 + a2 * v3;
            v2 = right2 + a2 * right1 + a3 * v3;
            right1 = 2 * v1 - right1;
            right2 = 2 * v2 - right2;
            right[i] = skin + v1 * k * strength * 1.6;
            seconds += step;
        }
        this.finished = seconds > decay * 1.3 + .06;
        this.seconds = seconds;
        this.phase = phase;
        this.left1 = left1;
        this.left2 = left2;
        this.right1 = right1;
        this.right2 = right2;
    }
}
