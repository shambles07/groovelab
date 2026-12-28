/* One of the six tracks: its settings, its notes, its drive and its place in the mix. */

import { EFFECT_SLOTS, P, SOURCE, FIRST_PAD_NOTE } from './parameters.ts';
import { CHUNK } from './maths.ts';
import type { Step } from './messages.ts';
import { Drive } from './drive.ts';
import { Patch } from './patch.ts';
import { Voice, type Bus } from './voice.ts';
import { chokes } from './drums.ts';

const VOICES = 8;
/** Fader position that leaves the level unchanged. Full up is 6 dB louder */
const UNITY = .7;
/** The drive expects peaks near 1, and notes are mixed quieter than that */
const DRIVE_BOOST = 2.5;

export class Track {
    steps: Step[] = [];
    /** Loudest sample on each side since the interface last asked */
    peakLeft = 0;
    peakRight = 0;
    readonly left = new Float32Array(CHUNK);
    readonly right = new Float32Array(CHUNK);
    /** What goes to each effect */
    readonly buses: Bus[] = Array.from({ length: EFFECT_SLOTS }, () => ({ left: new Float32Array(CHUNK), right: new Float32Array(CHUNK) }));

    /** The track's own sound */
    private readonly own: Patch;
    /** For steps that bring their own sound. One more than there are voices, so one is always free */
    private readonly guests: Patch[];
    /** What the notes of the current step play with */
    private stepPatch: Patch;

    private readonly voices: Voice[];
    private readonly drive: Drive;
    private serial = 0;
    private gainLeft = 0;
    private gainRight = 0;

    constructor(sampleRate: number, seed: number) {
        this.stepPatch = this.own = new Patch(sampleRate);
        this.guests = Array.from({ length: VOICES + 1 }, () => new Patch(sampleRate));
        this.voices = Array.from({ length: VOICES }, (_, i) => new Voice(sampleRate, seed * 100 + i, this.own));
        this.drive = new Drive(sampleRate);
    }

    /* ---------- Settings and locks ---------- */

    change(setting: number, value: number): void {
        this.own.change(setting, value);
    }

    settle(): void {
        this.own.settle();
    }

    /** "sound" is all settings of another sound, for a step that has its own. Its locks then change that one */
    enterStep(step: Step, sound?: Float64Array): void {
        if (this.stepPatch !== this.own) this.stepPatch.keepLocks();
        if (sound) {
            this.own.leaveStep();
            this.stepPatch = this.freeGuest();
            this.stepPatch.load(sound, step.locks);
        } else {
            this.stepPatch = this.own;
            this.own.enterStep(step.locks);
        }
    }

    leaveStep(): void {
        if (this.stepPatch !== this.own) this.stepPatch.keepLocks();
        this.stepPatch = this.own;
        this.own.leaveStep();
    }

    private freeGuest(): Patch {
        for (const guest of this.guests) if (!this.isSounding(guest)) return guest;
        return this.guests[0];
    }

    private isSounding(patch: Patch): boolean {
        for (const voice of this.voices) if (voice.active && voice.patch === patch) return true;
        return false;
    }

    /* ---------- Notes ---------- */

    /** Returns a number that names this note, for noteOff() */
    noteOn(note: number, velocity: number, live: boolean): number {
        /* What you play yourself always has the track's own sound */
        const patch = live ? this.own : this.stepPatch;
        patch.snapJumps();
        const pad = patch.now[P.source] ? note - FIRST_PAD_NOTE : -1;
        let chosen = this.voices[0];
        for (const voice of this.voices) {
            if (chokes(pad, voice.drumPad)) voice.choke();
            if (this.isBetter(voice, chosen)) chosen = voice;
        }
        chosen.start(++this.serial, note, velocity, live, patch);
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
        const { left, right, voices, own } = this, { now } = own;
        own.advance(n, progress);
        for (const guest of this.guests) if (guest === this.stepPatch || this.isSounding(guest)) {
            guest.advance(n, progress);
            /* Drive after the filter works on the whole track at once, so the track decides about it */
            guest.now[P.driveAfter] = now[P.driveAfter];
        }
        left.fill(0);
        right.fill(0);
        for (const bus of this.buses) {
            bus.left.fill(0);
            bus.right.fill(0);
        }
        for (const voice of voices) if (voice.active) voice.render(left, right, n, this.buses);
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
        const { left, right, buses } = this, { now } = this.own;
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
        this.drive.process(left, right, n, this.own.now);
        for (let i = 0; i < n; i++) {
            left[i] /= DRIVE_BOOST;
            right[i] /= DRIVE_BOOST;
        }
    }

    /** Fader, pan and mute. Panning turns one side down, so a stereo sound stays stereo */
    private applyMix(n: number): void {
        const { left, right, buses } = this, { now } = this.own, level = (now[P.level] / UNITY) ** 2 * now[P.audible], pan = now[P.pan];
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
}
