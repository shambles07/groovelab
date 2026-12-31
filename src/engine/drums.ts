/* A synthesized drum kit, with no samples. Every drum is the same small machine with other
   settings: a falling sine (the skin), filtered noise (wires, breath) and a cluster of
   squares (metal). The kicks and toms use the skin in a second way, see "struck". */

import { clamp, Noise, TAU } from './maths.ts';

/** How a kick or tom is hit. The whole drum fades before it is squashed, so it is thick at
    the start and clean at the end, and the stick is squashed together with it */
interface Struck {
    /** How hard the drum is squashed. More is thicker and dirtier */
    squash: number;
    /** Extra loudness in the first hundredth of a second */
    kick: number;
    /** A second, higher tone of the skin that fades sooner */
    overtone: number;
    /** Noise of the beater or stick: how much, how fast it fades, and the band it keeps in Hz */
    stick: number;
    stickFade: number;
    stickLow: number;
    stickHigh: number;
}

interface Drum {
    /** Pitch of the skin in Hz, how far above it starts (1 is an octave), and how many seconds it takes to come down */
    hz: number;
    fall: number;
    glide: number;
    /** How much of each part, 0 to 1 */
    skin: number;
    noise: number;
    metal: number;
    /** Centre of the noise and metal in Hz, and how much around it gets through */
    colour: number;
    width: number;
    /** The skin fades this many times faster than the rest */
    skinFade: number;
    /** All of it fades this many times faster than the Decay knob says */
    fade: number;
    /** Extra bursts at the start, for claps */
    bursts: number;
    /** The metal: how high each square is. None fits another, which is what makes it clang */
    squares: number[];
    /** Where the squares go when the fourth knob is all the way down: heights that do fit. Only for
        drums made of metal. On those the knob sets how badly the squares fit, instead of punch */
    tuned: number[] | null;
    /** Loudness of a short first knock above the tail, 0 for none */
    knock: number;
    struck: Struck | null;
}

const PLAIN: Drum = {
    hz: 400, fall: 0, glide: .027, skin: 0, noise: 0, metal: 0, colour: 3000, width: .9, skinFade: 1, fade: 1, bursts: 0,
    squares: [1, 1.342, 1.505, 1.674, 1.931, 2.546], knock: 0, tuned: null, struck: null,
};
const drum = (own: Partial<Drum>): Drum => ({ ...PLAIN, ...own });
/* Two roots, two fifths and two octaves: the nearest thing to a clear note that six squares can make */
const metal = (own: Partial<Drum>): Drum => drum({ tuned: [1, 1, 1.5, 1.5, 2, 2], ...own });

const KICK: Struck = { squash: 1.4, kick: .64, overtone: 0, stick: .56, stickFade: 700, stickLow: 2000, stickHigh: 20000 };
const DEEP_KICK: Struck = { squash: 1, kick: .4, overtone: 0, stick: .15, stickFade: 500, stickLow: 600, stickHigh: 5000 };
const TOM: Struck = { squash: .75, kick: 0, overtone: .35, stick: 1.4, stickFade: 90, stickLow: 1500, stickHigh: 6000 };

/** In the order of the pads */
const KIT: Drum[] = [
    /* Kick */ drum({ hz: 50, fall: 2.8, glide: .04, skin: 1, struck: KICK }),
    /* Snare */ drum({ hz: 185, fall: 1.6, skin: .6, noise: .75, colour: 3800, skinFade: 1.7 }),
    /* Clap */ drum({ noise: 1, colour: 1500, bursts: 3 }),
    /* Closed hat */ metal({ noise: .5, metal: .6, colour: 9000 }),
    /* Open hat */ metal({ noise: .5, metal: .6, colour: 8500 }),
    /* Low tom */ drum({ hz: 95, fall: .6, glide: .0556, skin: 1, struck: TOM }),
    /* High tom */ drum({ hz: 165, fall: .6, glide: .0556, skin: 1, struck: TOM }),
    /* Cymbal */ metal({ hz: 420, noise: .7, metal: .6, colour: 6500 }),
    /* Deep kick */ drum({ hz: 38, fall: 3.4, glide: .05, skin: 1, struck: DEEP_KICK }),
    /* Rim */ drum({ hz: 480, fall: .4, skin: .8, noise: .35, metal: .1, skinFade: 1.4 }),
    /* Snap */ drum({ hz: 320, fall: .5, skin: .15, noise: 1, colour: 2300, skinFade: 3, bursts: 1 }),
    /* Shaker */ drum({ noise: 1, metal: .05, colour: 6500 }),
    /* Ride */ metal({ hz: 520, skin: .06, noise: .2, metal: .9, colour: 5500 }),
    /* Conga */ drum({ hz: 230, fall: .5, skin: 1, noise: .15, colour: 2600 }),
    /* Cowbell: two squares at 540 and 800 Hz through a filter that sits between them, a hard knock and then a quieter ring */
    drum({ hz: 540, metal: .5, colour: 880, width: .8, squares: [1, 1.4815], tuned: [1, 1], knock: 1.1 }),
    /* Block */ drum({ hz: 850, fall: .15, skin: 1, noise: .1, colour: 3200 }),
];
/** Some pads have a second drum, chosen with the button under the Pitch knob */
const SECOND: Partial<Record<number, Drum>> = {
    /* Clang: all six squares, for something between a bell and an anvil */
    14: metal({ hz: 560, metal: 1, colour: 900, fade: 13 / 6 }),
};

/** How far apart the squares are at the top of the knob: every distance in pitch grows this many times */
const WIDEST = 2.6;
/** How high square m is. Halfway up the knob the drum sounds as it was designed */
function squareHeight(d: Drum, m: number, clash: number): number {
    const own = d.squares[m];
    if (!d.tuned) return own;
    return clash < .5 ? d.tuned[m] * (own / d.tuned[m]) ** (clash * 2) : own ** (1 + (clash * 2 - 1) * (WIDEST - 1));
}

/** Drums that cannot sound together, as on a real pair of hi-hats: a new one stops the others */
const HATS = [3, 4];
export const chokes = (pad: number, other: number): boolean => HATS.includes(pad) && HATS.includes(other);

/** Where the second tone of a round drum skin lies, compared to the first */
const SKIN_OVERTONE = 1.59;
const KNOCK_FADE = 70;
const BURST_GAP = .011;

/* Punch makes the pitch start higher and come down faster. In the middle it is what the drum's own settings say */
const fallDepth = (d: Drum, punch: number): number => d.fall * (.3 + 1.4 * punch);
const glideTime = (d: Drum, punch: number): number => d.glide * (1.55 - 1.1 * punch);
const lowPassAmount = (hz: number, sampleRate: number): number => 1 - Math.exp(-TAU * Math.min(hz, sampleRate * .45) / sampleRate);

export class DrumMachine {
    private kind = KIT[0];
    private seconds = 0;
    private phase = 0;
    private overtonePhase = 0;
    private readonly metal = new Float64Array(PLAIN.squares.length);
    /** How far each square moves in one sample */
    private readonly metalStep = new Float64Array(PLAIN.squares.length);
    /** Filter memory for the noise: two numbers for each side */
    private left1 = 0;
    private left2 = 0;
    private right1 = 0;
    private right2 = 0;
    /** Filter memory for the stick */
    private stickLow = 0;
    private stickHigh = 0;
    private readonly noise: Noise;
    private readonly sampleRate: number;

    constructor(sampleRate: number, seed: number) {
        this.sampleRate = sampleRate;
        this.noise = new Noise(seed);
    }

    start(pad: number, second: boolean): void {
        this.kind = (second && SECOND[pad]) || KIT[pad];
        this.finished = false;
        this.seconds = this.phase = this.overtonePhase = this.left1 = this.left2 = this.right1 = this.right2 = this.stickLow = this.stickHigh = 0;
        this.metal.fill(0);
    }

    /** True once the drum is too quiet to hear */
    finished = false;

    /** From position "at", the settings hold pitch in semitones, decay in ms until 60 dB down,
        tone from 0 to 1, and punch from 0 to 1. For metal the last one is how badly its squares fit */
    render(left: Float32Array, right: Float32Array, n: number, settings: Float64Array, at: number): void {
        const { kind, seconds } = this, tuned = 2 ** (settings[at] / 12), decay = settings[at + 1] / 1000 / kind.fade, tone = settings[at + 2], punch = settings[at + 3];
        if (kind.struck) this.renderStruck(kind, kind.struck, left, n, tuned, decay, tone, punch);
        else if (kind.skin) this.renderSkin(kind, left, n, tuned, decay, tone, punch);
        else left.fill(0, 0, n);
        for (let i = 0; i < n; i++) right[i] = left[i];
        if (kind.noise || kind.metal) this.addNoise(kind, left, right, n, tuned, decay, tone, punch);
        this.seconds = seconds + n / this.sampleRate;
        this.finished = this.seconds > decay * 1.3 + .06;
    }

    /** The falling sine */
    private renderSkin(d: Drum, out: Float32Array, n: number, tuned: number, decay: number, tone: number, punch: number): void {
        const step = 1 / this.sampleRate, fallSpeed = 1 / glideTime(d, punch), fall = fallDepth(d, punch), fade = 6.9 / decay * d.skinFade, edge = 1 + tone * 2.5, trim = 1 / Math.tanh(edge);
        let { seconds, phase } = this;
        for (let i = 0; i < n; i++) {
            phase += d.hz * tuned * (1 + fall * Math.exp(-seconds * fallSpeed)) * step;
            phase -= Math.floor(phase);
            /* A soft edge adds overtones, so that low drums are heard on small speakers too */
            out[i] = Math.tanh(Math.sin(TAU * phase) * edge) * trim * d.skin * Math.exp(-seconds * fade) * .9;
            seconds += step;
        }
        this.phase = phase;
    }

    /** Kicks and toms */
    private renderStruck(d: Drum, hit: Struck, out: Float32Array, n: number, tuned: number, decay: number, tone: number, punch: number): void {
        const { sampleRate, noise } = this, step = 1 / sampleRate, fallSpeed = 1 / glideTime(d, punch), fall = fallDepth(d, punch);
        /* Fades like a real skin, then closes completely. The length is what makes it 60 dB down at "decay" */
        const length = decay / .91, gain = 1 + hit.squash * 2 * tone, trim = .95 / Math.tanh(gain) / (1 + .12 * (gain - 1));
        const low = lowPassAmount(hit.stickLow, sampleRate), high = lowPassAmount(hit.stickHigh, sampleRate);
        let { seconds, phase, overtonePhase, stickLow, stickHigh } = this;
        for (let i = 0; i < n; i++) {
            const hz = d.hz * tuned * (1 + fall * Math.exp(-seconds * fallSpeed));
            phase += hz * step;
            phase -= Math.floor(phase);
            overtonePhase += hz * SKIN_OVERTONE * step;
            overtonePhase -= Math.floor(overtonePhase);
            const fade = Math.exp(-5 * seconds / length) * Math.max(0, 1 - seconds / length);
            const skin = (Math.sin(TAU * phase) + Math.sin(TAU * overtonePhase) * hit.overtone * Math.exp(-14 * seconds)) * fade * (1 + hit.kick * punch * Math.exp(-90 * seconds));
            const hiss = noise.next();
            stickLow += (hiss - stickLow) * low;
            stickHigh += (hiss - stickLow - stickHigh) * high;
            out[i] = Math.tanh((skin + stickHigh * hit.stick * punch * Math.exp(-seconds * hit.stickFade)) * gain) * trim;
            seconds += step;
        }
        this.phase = phase;
        this.overtonePhase = overtonePhase;
        this.stickLow = stickLow;
        this.stickHigh = stickHigh;
    }

    /** Noise and metal through one filter for each side. On metal drums the hiss steps back as the fourth
        knob leaves the middle, or it would cover what the squares do */
    private addNoise(d: Drum, left: Float32Array, right: Float32Array, n: number, tuned: number, decay: number, tone: number, punch: number): void {
        const { sampleRate, noise, metal, metalStep } = this, step = 1 / sampleRate, fade = 6.9 / decay, squares = d.squares.length, away = d.tuned ? Math.abs(punch * 2 - 1) : 0, metalLevel = d.metal * .3 * Math.sqrt(6 / squares) * (d.noise ? 1 + away * (punch < .5 ? .5 : -.2) : 1), hissLevel = d.noise * (1 - away * .85), knock = d.knock * (d.tuned ? 1 : punch * 2);
        /* Squares that fit would all jump together. Starting them apart keeps the first moment from being too loud */
        if (d.tuned && this.seconds === 0) for (let m = 0; m < squares; m++) metal[m] = m * .19 % 1 * Math.max(0, 1 - punch * 2);
        if (d.metal) for (let m = 0; m < squares; m++) metalStep[m] = Math.min(.45, d.hz * tuned * squareHeight(d, m, punch) * step);
        const colour = clamp(d.colour * tuned * 2 ** ((tone - .5) * 2.5), 60, sampleRate * .42), g = Math.tan(Math.PI * colour / sampleRate), k = d.width, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        let { seconds, left1, left2, right1, right2 } = this;
        for (let i = 0; i < n; i++) {
            let clang = 0;
            if (d.metal) {
                for (let m = 0; m < squares; m++) {
                    metal[m] += metalStep[m];
                    metal[m] -= Math.floor(metal[m]);
                    clang += metal[m] < .5 ? 1 : -1;
                }
                clang *= metalLevel;
            }
            /* Clap: a few very short bursts, then the tail */
            const inBursts = seconds < d.bursts * BURST_GAP;
            const strength = (inBursts ? Math.exp(-(seconds % BURST_GAP) * 260) : Math.exp(-(seconds - d.bursts * BURST_GAP) * fade) * (1 + knock * Math.exp(-seconds * KNOCK_FADE))) * k * 1.6;
            const shared = noise.next(), leftNoise = (shared * .6 + noise.next() * .5) * hissLevel + clang, rightNoise = (shared * .6 + noise.next() * .5) * hissLevel + clang;
            let v3 = leftNoise - left2, v1 = a1 * left1 + a2 * v3, v2 = left2 + a2 * left1 + a3 * v3;
            left1 = 2 * v1 - left1;
            left2 = 2 * v2 - left2;
            left[i] += v1 * strength;
            v3 = rightNoise - right2;
            v1 = a1 * right1 + a2 * v3;
            v2 = right2 + a2 * right1 + a3 * v3;
            right1 = 2 * v1 - right1;
            right2 = 2 * v2 - right2;
            right[i] += v1 * strength;
            seconds += step;
        }
        this.left1 = left1;
        this.left2 = left2;
        this.right1 = right1;
        this.right2 = right2;
    }
}
