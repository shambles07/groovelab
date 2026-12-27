/* Six kinds of distortion.

   Bending a wave creates new overtones, and those above the audible range fold back as
   harsh false tones. To avoid that, each curve is averaged over the path between two
   samples instead of being read at one point (antiderivative anti-aliasing). It costs
   little and adds no delay, but needs the integral of every curve: areasUnder() below. */

import { P, DRIVE_NAMES } from './parameters.ts';
import { CHUNK, clamp, fromDecibels, TAU } from './maths.ts';

/** A round curve that flattens out at 1. It needs only a square root, where the usual
    tanh needs a logarithm for its integral, and that was most of the engine's work */
const round = (x: number): number => x / Math.sqrt(1 + x * x);
const areaUnderRound = (x: number): number => Math.sqrt(1 + x * x);

const TUBE_BIAS = .6, TUBE_REST = round(TUBE_BIAS);

/** Each curve is written for an input that already has its own gain and offset applied */
const INPUT_GAIN = [1, 1, 1 / 1.5, 1.5, 5, 1.4], INPUT_OFFSET = [0, 0, 0, 0, .05, 0];

function bent(kind: number, x: number): number {
    switch (kind) {
        case 0: return round(x);
        case 1: return (round(x + TUBE_BIAS) - TUBE_REST) / (1 + TUBE_REST);
        case 2: {
            const size = Math.abs(x), y = size < 1 / 3 ? 2 * size : size < 2 / 3 ? (3 - (2 - 3 * size) ** 2) / 3 : 1;
            return x < 0 ? -y : y;
        }
        case 3: return clamp(x, -1, 1);
        case 4: return clamp(x, -.65, 1);
        default: return Math.sin(x);
    }
}

/** Works out the area for a whole chunk. (Handing single decimals from function to
    function makes the browser allocate memory for each one, so arrays are passed instead.) */
function areasUnder(kind: number, x: Float64Array, areas: Float64Array, n: number): void {
    switch (kind) {
        case 0:
            for (let i = 0; i < n; i++) areas[i] = areaUnderRound(x[i]);
            break;
        case 1:
            for (let i = 0; i < n; i++) areas[i] = (areaUnderRound(x[i] + TUBE_BIAS) - TUBE_REST * x[i]) / (1 + TUBE_REST);
            break;
        case 2:
            for (let i = 0; i < n; i++) {
                const size = Math.abs(x[i]);
                areas[i] = size < 1 / 3 ? size * size : size < 2 / 3 ? size + (2 - 3 * size) ** 3 / 27 - 7 / 27 : size - 7 / 27;
            }
            break;
        case 3:
            for (let i = 0; i < n; i++) areas[i] = Math.abs(x[i]) < 1 ? x[i] * x[i] / 2 : Math.abs(x[i]) - .5;
            break;
        case 4:
            for (let i = 0; i < n; i++) areas[i] = x[i] > 1 ? x[i] - .5 : x[i] < -.65 ? -.65 * x[i] - .65 * .65 / 2 : x[i] * x[i] / 2;
            break;
        default:
            for (let i = 0; i < n; i++) areas[i] = -Math.cos(x[i]);
    }
}

/** How much each drive must be turned down so that more drive is not simply louder.
    Measured once, on a half-height sine, for every whole dB */
const LOUDEST = 32;
const MAKEUP = DRIVE_NAMES.map((_, kind) => Float64Array.from({ length: LOUDEST + 2 }, (_, dB) => {
    let energy = 0, sum = 0;
    const points = 128, gain = fromDecibels(dB);
    for (let i = 0; i < points; i++) {
        const y = bent(kind, (.5 * Math.sin(TAU * i / points) - INPUT_OFFSET[kind]) * gain * INPUT_GAIN[kind]);
        energy += y * y;
        sum += y;
    }
    const loudness = Math.sqrt(energy / points - (sum / points) ** 2);
    return .5 * Math.SQRT1_2 / Math.max(loudness, .05);
}));

/** What one chunk needs to know, worked out once for both sides */
interface Amounts {
    kind: number;
    gain: number;
    makeup: number;
    tone: number;
    wet: number;
    level: number;
    noRumble: number;
}

/* Scratch space. Position 0 holds the last sample of the chunk before */
const inputs = new Float64Array(CHUNK + 1), areas = new Float64Array(CHUNK + 1);

/** One side of the stereo signal */
class Side {
    private before = 0;
    private bentBefore = 0;
    private toneState = 0;
    private rumble = 0;

    reset(): void {
        this.before = this.bentBefore = this.toneState = this.rumble = 0;
    }

    process(signal: Float32Array, n: number, amounts: Amounts): void {
        const { kind, makeup, tone, wet, level, noRumble } = amounts, inputGain = amounts.gain * INPUT_GAIN[kind], offset = INPUT_OFFSET[kind];
        inputs[0] = this.before;
        for (let i = 0; i < n; i++) inputs[i + 1] = (signal[i] - offset) * inputGain;
        areasUnder(kind, inputs, areas, n + 1);
        let { bentBefore, toneState, rumble } = this;
        for (let i = 0; i < n; i++) {
            const distance = inputs[i + 1] - inputs[i], dry = signal[i];
            /* Two equal samples have no path between them: the curve gives what it gave before */
            if (Math.abs(distance) > 1e-6) bentBefore = (areas[i + 1] - areas[i]) / distance;
            const y = bentBefore * makeup;
            /* Uneven curves push the wave off centre; this brings it back */
            rumble += (y - rumble) * noRumble;
            toneState += (y - rumble - toneState) * tone;
            signal[i] = (dry + (toneState - dry) * wet) * level;
        }
        this.before = inputs[n];
        this.bentBefore = bentBefore;
        this.toneState = toneState;
        this.rumble = rumble;
    }
}

export class Drive {
    private readonly left = new Side();
    private readonly right = new Side();
    private readonly amounts: Amounts = { kind: 0, gain: 1.5, makeup: 1.5, tone: .5, wet: .5, level: 1.5, noRumble: 0 };
    private readonly sampleRate: number;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.amounts.noRumble = TAU * 8 / sampleRate;
    }

    reset(): void {
        this.left.reset();
        this.right.reset();
    }

    /** Signals should peak near 1. "settings" are the track's current values */
    process(left: Float32Array, right: Float32Array, n: number, settings: Float64Array): void {
        const { amounts } = this, dB = settings[P.drive];
        amounts.level = 10 ** (settings[P.driveLevel] / 20);
        if (dB < .01 && Math.abs(amounts.level - 1) < .001) return;
        const whole = Math.floor(dB), table = MAKEUP[settings[P.driveType]];
        amounts.kind = settings[P.driveType];
        amounts.gain = 10 ** (dB / 20);
        amounts.makeup = table[whole] + (table[whole + 1] - table[whole]) * (dB - whole);
        /* The first 2 dB fade the effect in, so 0 dB is perfectly clean */
        amounts.wet = settings[P.driveMix] * Math.min(1, dB / 2);
        amounts.tone = 1 - Math.exp(-TAU * settings[P.driveTone] / this.sampleRate);
        this.left.process(left, n, amounts);
        this.right.process(right, n, amounts);
    }
}
