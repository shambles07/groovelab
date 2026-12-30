/* What a track's modulation grid does to the two send effects. A note has LFOs of its own, but an effect
   is shared and rings on after the note. So each track has one more pair of LFOs for this: every new note
   starts them the way it starts its own, and they go on when it has ended. */

import { COLUMNS, COLUMN_SETTINGS, EFFECT_KNOBS, EFFECT_SLOTS, FIRST_AMOUNT, FIRST_COLUMN, FIRST_EFFECT_KNOB, LFO, LFOS, SOURCES } from './parameters.ts';
import { glideAmount } from './maths.ts';
import { Lfo, LFO_MODE, lfoSetting } from './lfo.ts';
import type { Patch } from './patch.ts';
import type { Voice } from './voice.ts';
import type { Hands } from './modulation.ts';

/** Quick enough for a square wave, slow enough not to click */
const FOLLOW = .004;
const REST = 1e-6;

export class EffectMoves {
    /** How far each knob is pushed, -1 to 1 for the whole way: three for the first effect, then three for the second */
    readonly pushes = new Float64Array(EFFECT_SLOTS * EFFECT_KNOBS);
    private readonly wanted = new Float64Array(EFFECT_SLOTS * EFFECT_KNOBS);
    private readonly sources = new Float64Array(SOURCES);
    private readonly lfos = Array.from({ length: LFOS }, (_, i) => new Lfo(i));
    private readonly sampleRate: number;
    private noted = false;
    private resting = true;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
    }

    /** A note begins */
    start(patch: Patch, serial: number): void {
        this.noted = true;
        for (let i = 0; i < LFOS; i++) this.lfos[i].start(patch.now, patch.turns[i], serial);
    }

    /** "newest" is the note that was started last. A track you cannot hear moves nothing */
    advance(n: number, patch: Patch, newest: Voice, hands: Hands, isAudible: boolean): void {
        const seconds = n / this.sampleRate, moves = patch.movesEffects && isAudible;
        for (let i = 0; i < LFOS; i++) this.lfos[i].advance(seconds, patch.now, patch.bpm);
        /* Most tracks leave the effects alone, and that should cost nothing */
        if (!moves && this.resting) return;
        const { pushes, wanted } = this, follow = glideAmount(n, this.sampleRate, FOLLOW);
        wanted.fill(0);
        if (moves) this.gather(patch, newest, hands);
        this.resting = !moves;
        for (let i = 0; i < pushes.length; i++) {
            pushes[i] += (wanted[i] - pushes[i]) * follow;
            if (Math.abs(pushes[i]) > REST) this.resting = false;
            else pushes[i] = 0;
        }
    }

    private gather({ now, turns }: Patch, newest: Voice, hands: Hands): void {
        const { sources, lfos, wanted } = this;
        sources.set(newest.modulation.sources);
        for (let i = 0; i < LFOS; i++) {
            const mode = now[lfoSetting(i, LFO.mode)];
            if (mode === LFO_MODE.free) lfos[i].turns = turns[i];
            lfos[i].read(now);
            sources[i] = this.noted || mode === LFO_MODE.free ? lfos[i].value : 0;
        }
        /* The envelopes have ended with the note. The wheel moves things without one, too */
        if (!newest.active) sources[2] = sources[3] = 0;
        sources[5] = hands.wheel;
        for (let c = 0; c < COLUMNS; c++) {
            const knob = now[FIRST_COLUMN + c * COLUMN_SETTINGS] - FIRST_EFFECT_KNOB;
            if (knob >= 0) for (let s = 0; s < SOURCES; s++) wanted[knob] += now[FIRST_AMOUNT + s * COLUMNS + c] * sources[s];
        }
    }
}
