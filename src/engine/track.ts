/* One of the six tracks: its settings, its notes, its drive and its place in the mix. */

import { EFFECT_SLOTS, P, FIRST_SMOOTH, FIRST_PAD_SETTING, SETTINGS, SOURCE, FIRST_PAD_NOTE } from './parameters.ts';
import { CHUNK, clamp, glideAmount, mix } from './maths.ts';
import type { EnvelopeSettings } from './envelope.ts';
import type { Step } from './messages.ts';
import { Drive } from './drive.ts';
import { Voice, type Bus } from './voice.ts';
import { chokes } from './drums.ts';

const VOICES = 8;
const MOST_LOCKS = 64;
/** Knobs settle in this many seconds: quick to the ear, but free of clicks */
const SMOOTHING = .005;
/** Fader position that leaves the level unchanged. Full up is 6 dB louder */
const UNITY = .7;
/** The drive expects peaks near 1, and notes are mixed quieter than that */
const DRIVE_BOOST = 2.5;

const envelopeSettings = (): EnvelopeSettings => ({ attack: 0, decay: 0, sustain: 0, release: 0, attackCurve: 0, decayCurve: 0, releaseCurve: 0 });

export class Track {
    steps: Step[] = [];
    /** Loudest sample on each side since the interface last asked */
    peakLeft = 0;
    peakRight = 0;
    readonly left = new Float32Array(CHUNK);
    readonly right = new Float32Array(CHUNK);
    /** What goes to each effect */
    readonly buses: Bus[] = Array.from({ length: EFFECT_SLOTS }, () => ({ left: new Float32Array(CHUNK), right: new Float32Array(CHUNK) }));

    /** What the knobs say, what this step makes of it, and what is sounding right now */
    private readonly set = new Float64Array(SETTINGS);
    private readonly target = new Float64Array(SETTINGS);
    private readonly now = new Float64Array(SETTINGS);
    private readonly knobs = new Float64Array(4);
    private readonly amp = envelopeSettings();
    private readonly mod = envelopeSettings();
    private untouched = true;

    private readonly voices: Voice[];
    private readonly drive: Drive;
    private readonly sampleRate: number;
    private serial = 0;
    private gainLeft = 0;
    private gainRight = 0;

    /** The settings that the current step locks */
    private lockCount = 0;
    private readonly lockSetting = new Int16Array(MOST_LOCKS);
    private readonly lockFrom = new Float64Array(MOST_LOCKS);
    private readonly lockTo = new Float64Array(MOST_LOCKS);
    private readonly lockGlides = new Uint8Array(MOST_LOCKS);

    constructor(sampleRate: number, seed: number) {
        this.sampleRate = sampleRate;
        this.voices = Array.from({ length: VOICES }, (_, i) => new Voice(sampleRate, seed * 100 + i));
        this.drive = new Drive(sampleRate);
    }

    /* ---------- Settings and locks ---------- */

    change(setting: number, value: number): void {
        this.set[setting] = value;
        if (!this.isLocked(setting)) this.target[setting] = value;
    }

    /** The first settings apply at once, or every sound would start with a sweep */
    settle(): void {
        if (this.untouched) this.now.set(this.target);
        this.untouched = false;
    }

    enterStep(step: Step): void {
        const count = Math.min(step.locks.length, MOST_LOCKS);
        for (let i = 0; i < count; i++) this.lockFrom[i] = this.target[step.locks[i].setting];
        this.leaveStep();
        for (let i = 0; i < count; i++) {
            const lock = step.locks[i];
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

    private isLocked(setting: number): boolean {
        for (let i = 0; i < this.lockCount; i++) if (this.lockSetting[i] === setting) return true;
        return false;
    }

    /* ---------- Notes ---------- */

    /** Returns a number that names this note, for noteOff() */
    noteOn(note: number, velocity: number, live: boolean): number {
        this.snapJumps();
        const pad = this.now[P.source] ? note - FIRST_PAD_NOTE : -1;
        let chosen = this.voices[0];
        for (const voice of this.voices) {
            if (chokes(pad, voice.drumPad)) voice.choke();
            if (this.isBetter(voice, chosen)) chosen = voice;
        }
        chosen.start(++this.serial, note, velocity, live, this.now, this.knobs);
        return this.serial;
    }

    noteOff(serial: number): void {
        for (const voice of this.voices) if (voice.serial === serial) voice.release();
    }

    liveNoteOff(note: number): void {
        for (const voice of this.voices) if (voice.live && voice.note === note) voice.release();
    }

    /** Lets go of every note that the pattern plays, or that the keys play */
    releaseAll(live: boolean): void {
        for (const voice of this.voices) if (voice.live === live) voice.release();
    }

    get soundingVoices(): number {
        let count = 0;
        for (const voice of this.voices) if (voice.active) count++;
        return count;
    }

    /** Which voice to use next: a silent one, else one that is fading, else the oldest */
    private isBetter(a: Voice, b: Voice): boolean {
        const rankA = a.active ? (a.releasing ? 1 : 2) : 0, rankB = b.active ? (b.releasing ? 1 : 2) : 0;
        return rankA < rankB || (rankA === rankB && a.serial < b.serial);
    }

    /* ---------- Sound ---------- */

    /** Fills left and right with n samples of what this track plays by itself, before the fader.
        progress is how far the current step has come, 0 to 1 */
    renderNotes(n: number, progress: number): void {
        const { left, right, now, voices } = this;
        for (let i = 0; i < this.lockCount; i++) if (this.lockGlides[i]) this.target[this.lockSetting[i]] = mix(this.lockFrom[i], this.lockTo[i], progress);
        this.snapJumps();
        this.slideKnobs(n);
        left.fill(0);
        right.fill(0);
        for (const bus of this.buses) {
            bus.left.fill(0);
            bus.right.fill(0);
        }
        for (const voice of voices) if (voice.active) voice.render(left, right, n, now, this.knobs, this.amp, this.mod, this.buses);
        if (now[P.driveAfter]) this.driveWholeTrack(n);
        /* Drums have sent themselves. What the tape adds from here on goes by the track's own sends:
           by taking away what is there now, only the tape is left when all of it is added in finish() */
        if (now[P.source] === SOURCE.drum) this.addToBuses(n, -1);
    }

    /** Fader, pan, mute and sends, for the notes and the tape together */
    finish(n: number): void {
        this.addToBuses(n, 1);
        this.applyMix(n);
    }

    private addToBuses(n: number, sign: number): void {
        const { left, right, buses, now } = this;
        for (let s = 0; s < EFFECT_SLOTS; s++) {
            const amount = now[P.send1 + s] ** 2 * sign, bus = buses[s];
            if (amount * sign > 1e-6) for (let i = 0; i < n; i++) {
                bus.left[i] += left[i] * amount;
                bus.right[i] += right[i] * amount;
            }
        }
    }

    private driveWholeTrack(n: number): void {
        const { left, right } = this;
        for (let i = 0; i < n; i++) {
            left[i] *= DRIVE_BOOST;
            right[i] *= DRIVE_BOOST;
        }
        this.drive.process(left, right, n, this.now);
        for (let i = 0; i < n; i++) {
            left[i] /= DRIVE_BOOST;
            right[i] /= DRIVE_BOOST;
        }
    }

    /** Fader, pan and mute. Panning turns one side down, so a stereo sound stays stereo */
    private applyMix(n: number): void {
        const { left, right, buses, now } = this, level = (now[P.level] / UNITY) ** 2 * now[P.audible], pan = now[P.pan];
        const toLeft = level * (pan > 0 ? Math.cos(pan * Math.PI / 2) : 1), toRight = level * (pan < 0 ? Math.cos(pan * Math.PI / 2) : 1);
        const slopeLeft = (toLeft - this.gainLeft) / n, slopeRight = (toRight - this.gainRight) / n;
        for (let i = 0; i < n; i++) {
            const gainLeft = this.gainLeft += slopeLeft, gainRight = this.gainRight += slopeRight;
            left[i] *= gainLeft;
            right[i] *= gainRight;
            for (let s = 0; s < EFFECT_SLOTS; s++) {
                buses[s].left[i] *= gainLeft;
                buses[s].right[i] *= gainRight;
            }
            this.peakLeft = Math.max(this.peakLeft, Math.abs(left[i]));
            this.peakRight = Math.max(this.peakRight, Math.abs(right[i]));
        }
        this.gainLeft = toLeft;
        this.gainRight = toRight;
    }

    /** Switches and stage lengths jump to their new value */
    private snapJumps(): void {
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
