/* The modulation grid at work for one note. Seven sources go down the side: two LFOs, two envelopes, the
   key, the wheel, and velocity with touch. Eight columns are what they move. Every note has its own LFOs
   and envelopes, so every note also needs its own copy of the settings they move. */

import { COLUMNS, COLUMN_SETTINGS, FIRST_AMOUNT, FIRST_COLUMN, FIRST_EFFECT_KNOB, FIRST_LFO, FIRST_PAD_SETTING, LFOS, P, PAD_SETTINGS, PITCH, SETTINGS, SOURCES, TOUCH, TOUCH_MODE } from './parameters.ts';
import { clamp, glideAmount } from './maths.ts';
import type { Envelope } from './envelope.ts';
import { Lfo } from './lfo.ts';
import { envelopeSettings, readEnvelopes, type Patch } from './patch.ts';

const MIDDLE_C = 60, KEY_REACH = 48;
/** What is moved follows this quickly: fast enough for a square wave, slow enough not to click */
const FOLLOW = .001;
/** Full up is this many times the volume, squared like the fader */
const LOUDEST = 1.5;

/** What your hands do on a track besides playing notes, each 0 to 1 */
export interface Hands {
    wheel: number;
    /** Pressure on all keys, and on single ones */
    touch: number;
    readonly keys: Float64Array;
    /** The pitch wheel, in semitones */
    bend: number;
}

export class Modulation {
    readonly lfos = Array.from({ length: LFOS }, (_, i) => new Lfo(i));
    /** What this note plays with. The patch's own settings while nothing moves them */
    settings: Float64Array;
    knobs: Float64Array;
    amp = envelopeSettings();
    mod = envelopeSettings();
    /** Seconds since the note began */
    age = 0;
    /** In semitones */
    pitch = 0;
    volume = 1;
    /** -1 to 1 */
    pan = 0;

    private readonly moved = new Float64Array(SETTINGS);
    private readonly movedKnobs = new Float64Array(4);
    private readonly movedAmp = envelopeSettings();
    private readonly movedMod = envelopeSettings();
    /** Where the seven sources are, while anything uses them */
    readonly sources = new Float64Array(SOURCES);
    private readonly pushes = new Float64Array(COLUMNS);
    private readonly sampleRate: number;
    private readonly hands: Hands;
    private readonly loudness: Envelope;
    private readonly movement: Envelope;
    private patch: Patch;
    private pad = -1;
    private note = 60;
    private velocity = .5;
    private live = false;

    constructor(sampleRate: number, patch: Patch, hands: Hands, loudness: Envelope, movement: Envelope) {
        this.sampleRate = sampleRate;
        this.hands = hands;
        this.loudness = loudness;
        this.movement = movement;
        this.patch = patch;
        this.settings = patch.now;
        this.knobs = patch.knobs;
    }

    /** "pad" is the drum, or -1 for a synth */
    start(patch: Patch, note: number, velocity: number, live: boolean, serial: number, pad: number): void {
        this.patch = patch;
        this.pad = pad;
        this.note = note;
        this.velocity = velocity;
        this.live = live;
        this.age = 0;
        for (let i = 0; i < LFOS; i++) this.lfos[i].start(patch.now, patch.turns[i], serial);
        this.shareSettings();
        if (!patch.moves) return;
        this.read();
        this.apply(1);
    }

    advance(n: number): void {
        const seconds = n / this.sampleRate;
        this.age += seconds;
        for (let i = 0; i < LFOS; i++) this.lfos[i].advance(seconds, this.settings, this.patch.bpm);
        /* Most sounds move nothing, and that should cost nothing */
        if (!this.patch.moves) {
            if (this.settings !== this.patch.now) this.shareSettings();
            return;
        }
        this.read();
        this.apply(glideAmount(n, this.sampleRate, FOLLOW));
    }

    /** Plays with the patch's own settings */
    private shareSettings(): void {
        const { patch } = this;
        this.settings = patch.now;
        this.knobs = patch.knobs;
        this.amp = patch.amp;
        this.mod = patch.mod;
        this.pushes.fill(0);
        this.pitch = this.pan = 0;
        this.volume = 1;
    }

    private read(): void {
        const { sources, lfos, note, velocity, live, hands } = this, mode = this.patch.now[TOUCH_MODE], touch = live ? Math.max(hands.touch, hands.keys[note]) : 0;
        for (let i = 0; i < LFOS; i++) lfos[i].read(this.settings);
        sources[0] = lfos[0].value;
        sources[1] = lfos[1].value;
        sources[2] = this.loudness.level;
        sources[3] = this.movement.level;
        sources[4] = clamp((note - MIDDLE_C) / KEY_REACH, -1, 1);
        sources[5] = hands.wheel;
        sources[6] = mode === TOUCH.velocity ? velocity : mode === TOUCH.touch ? touch : Math.min(1, velocity + touch);
    }

    /** "follow" is how much of the way to go at once, 0 to 1 */
    private apply(follow: number): void {
        const { patch, moved, pushes, sources } = this, { now } = patch;
        this.pitch = this.pan = 0;
        this.volume = 1;
        moved.set(now);
        for (let c = 0; c < COLUMNS; c++) {
            const at = FIRST_COLUMN + c * COLUMN_SETTINGS, target = now[at];
            /* The effects are no part of a note. The track moves those, in effect-moves.ts */
            if (!target || target >= FIRST_EFFECT_KNOB) continue;
            let wanted = 0;
            for (let s = 0; s < SOURCES; s++) wanted += now[FIRST_AMOUNT + s * COLUMNS + c] * sources[s];
            pushes[c] += (wanted - pushes[c]) * follow;
            this.move(target, pushes[c], now[at + 1], now[at + 2] === 1, now[at + 3], now[at + 4]);
        }
        for (let i = 0; i < 4; i++) this.movedKnobs[i] = moved[P.macro1 + i];
        readEnvelopes(moved, this.movedAmp, this.movedMod);
        this.settings = moved;
        this.knobs = this.movedKnobs;
        this.amp = this.movedAmp;
        this.mod = this.movedMod;
    }

    private move(target: number, push: number, reach: number, isFactor: boolean, lowest: number, highest: number): void {
        const { moved, pad } = this;
        if (target === PITCH && pad < 0) this.pitch += push * reach;
        else if (target === P.level) this.volume *= clamp(1 + push, 0, LOUDEST) ** 2;
        else if (target === P.pan) this.pan = clamp(this.pan + push, -1, 1);
        else {
            const isPad = target >= FIRST_PAD_SETTING && target < FIRST_LFO, setting = target === PITCH ? FIRST_PAD_SETTING + pad * PAD_SETTINGS : isPad ? target + pad * PAD_SETTINGS : target;
            if (isPad && pad < 0) return;
            moved[setting] = clamp(isFactor ? moved[setting] * reach ** push : moved[setting] + push * reach, lowest, highest);
        }
    }
}
