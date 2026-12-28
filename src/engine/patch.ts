/* All settings of one sound at work: what the knobs say, what the step locks, and what is
   heard right now. Every track has one for its own sound. A step with a sound of its own
   borrows another, and the notes it starts keep that one until they have faded. */

import { P, FIRST_SMOOTH, FIRST_PAD_SETTING, SETTINGS } from './parameters.ts';
import { clamp, glideAmount, mix } from './maths.ts';
import type { EnvelopeSettings } from './envelope.ts';
import type { Lock } from './messages.ts';

const MOST_LOCKS = 64;
/** Knobs settle in this many seconds: quick to the ear, but free of clicks */
const SMOOTHING = .005;

const envelopeSettings = (): EnvelopeSettings => ({ attack: 0, decay: 0, sustain: 0, release: 0, attackCurve: 0, decayCurve: 0, releaseCurve: 0 });

export class Patch {
    /** What is sounding right now */
    readonly now = new Float64Array(SETTINGS);
    readonly knobs = new Float64Array(4);
    readonly amp = envelopeSettings();
    readonly mod = envelopeSettings();

    /** What the knobs say, and what this step makes of it */
    private readonly set = new Float64Array(SETTINGS);
    private readonly target = new Float64Array(SETTINGS);
    private readonly sampleRate: number;
    private untouched = true;

    /** The settings that the current step locks */
    private lockCount = 0;
    private readonly lockSetting = new Int16Array(MOST_LOCKS);
    private readonly lockFrom = new Float64Array(MOST_LOCKS);
    private readonly lockTo = new Float64Array(MOST_LOCKS);
    private readonly lockGlides = new Uint8Array(MOST_LOCKS);

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
    }

    change(setting: number, value: number): void {
        this.set[setting] = value;
        if (!this.isLocked(setting)) this.target[setting] = value;
    }

    /** The first settings apply at once, or every sound would start with a sweep */
    settle(): void {
        if (this.untouched) this.now.set(this.target);
        this.untouched = false;
    }

    /** Becomes another sound at once. Only for a patch that no note is using */
    load(sound: Float64Array, locks: Lock[]): void {
        this.set.set(sound);
        this.leaveStep();
        this.enterStep(locks);
        this.now.set(this.target);
        this.snapJumps();
    }

    enterStep(locks: Lock[]): void {
        const count = Math.min(locks.length, MOST_LOCKS);
        for (let i = 0; i < count; i++) this.lockFrom[i] = this.target[locks[i].setting];
        this.leaveStep();
        for (let i = 0; i < count; i++) {
            const lock = locks[i];
            this.lockSetting[i] = lock.setting;
            this.lockTo[i] = lock.value;
            this.lockGlides[i] = lock.glide ? 1 : 0;
            if (!lock.glide) this.target[lock.setting] = lock.value;
        }
        this.lockCount = count;
    }

    /** Every knob goes back to where it really is */
    leaveStep(): void {
        this.lockCount = 0;
        this.target.set(this.set);
    }

    /** The step is over, but its notes ring on: everything stays where it is */
    keepLocks(): void {
        this.lockCount = 0;
    }

    private isLocked(setting: number): boolean {
        for (let i = 0; i < this.lockCount; i++) if (this.lockSetting[i] === setting) return true;
        return false;
    }

    /** Moves on by n samples. progress is how far the current step has come, 0 to 1 */
    advance(n: number, progress: number): void {
        for (let i = 0; i < this.lockCount; i++) if (this.lockGlides[i]) this.target[this.lockSetting[i]] = mix(this.lockFrom[i], this.lockTo[i], progress);
        this.snapJumps();
        this.slideKnobs(n);
    }

    /** Switches and stage lengths jump to their new value */
    snapJumps(): void {
        const { now, target, amp, mod } = this;
        for (let i = 0; i < FIRST_SMOOTH; i++) now[i] = target[i];
        for (let i = FIRST_PAD_SETTING; i < SETTINGS; i++) now[i] = target[i];
        /* A millisecond is the shortest stage that does not click */
        amp.attack = Math.max(.001, now[P.ampAttack] / 1000);
        amp.decay = Math.max(.001, now[P.ampDecay] / 1000);
        amp.release = Math.max(.003, now[P.ampRelease] / 1000);
        amp.attackCurve = now[P.ampAttackCurve];
        amp.decayCurve = now[P.ampDecayCurve];
        amp.releaseCurve = now[P.ampReleaseCurve];
        mod.attack = Math.max(.001, now[P.modAttack] / 1000);
        mod.decay = Math.max(.001, now[P.modDecay] / 1000);
        mod.release = Math.max(.003, now[P.modRelease] / 1000);
        mod.attackCurve = now[P.modAttackCurve];
        mod.decayCurve = now[P.modDecayCurve];
        mod.releaseCurve = now[P.modReleaseCurve];
    }

    private slideKnobs(n: number): void {
        const { now, target, knobs } = this, amount = glideAmount(n, this.sampleRate, SMOOTHING);
        for (let i = FIRST_SMOOTH; i < FIRST_PAD_SETTING; i++) now[i] += (target[i] - now[i]) * amount;
        for (let i = 0; i < 4; i++) knobs[i] = now[P.macro1 + i];
        this.amp.sustain = clamp(now[P.ampSustain], 0, 1);
        this.mod.sustain = clamp(now[P.modSustain], 0, 1);
    }
}
