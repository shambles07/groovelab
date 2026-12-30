/* One of the six tracks: its settings, its notes, its drive and its place in the mix. */

import { EFFECT_SLOTS, LFOS, P, PADS, SOURCE, FIRST_PAD_NOTE, SETTINGS } from './parameters.ts';
import { CHUNK, clamp, glideAmount } from './maths.ts';
import type { Step } from './messages.ts';
import { Drive } from './drive.ts';
import { Patch } from './patch.ts';
import { Voice, type Bus } from './voice.ts';
import { chokes } from './drums.ts';
import { makeGenerators } from './synths.ts';
import { MOST_VOICES, Unison } from './unison.ts';
import type { Hands } from './modulation.ts';
import { EffectMoves } from './effect-moves.ts';

/** A drum can ring on under its next hit. Drums have their own voices, so none takes another's */
const VOICES_PER_PAD = 2;
const VOICES = Math.max(MOST_VOICES, PADS * VOICES_PER_PAD);
/** Fader position that leaves the level unchanged. Full up is 6 dB louder */
const UNITY = .7;
/** The drive expects peaks near 1, and notes are mixed quieter than that */
const DRIVE_BOOST = 2.5;
/** The wheel and touch move in coarse steps. This many seconds smooth them out */
const HAND_GLIDE = .01;

export class Track {
    steps: Step[] = [];
    /** Loudest sample on each side since the interface last asked */
    peakLeft = 0;
    peakRight = 0;
    readonly left = new Float32Array(CHUNK);
    readonly right = new Float32Array(CHUNK);
    /** What goes to each effect */
    readonly buses: Bus[] = Array.from({ length: EFFECT_SLOTS }, () => ({ left: new Float32Array(CHUNK), right: new Float32Array(CHUNK) }));

    /** What this track does to the knobs of the effects */
    readonly effectMoves: EffectMoves;

    /** The track's own sound */
    private readonly own: Patch;
    /** For steps that bring their own sound. One more than there are voices, so one is always free */
    private readonly guests: Patch[];
    /** What the notes of the current step play with */
    private stepPatch: Patch;

    private readonly voices: Voice[];
    private readonly unison = new Unison();
    private readonly sampleRate: number;
    private readonly drive: Drive;
    private serial = 0;
    /** Where the wheel and the pressure on the keys are, and what the notes get of them */
    private readonly hands: Hands = { wheel: 0, touch: 0, bend: 0, keys: new Float64Array(128) };
    private readonly wanted: Hands = { wheel: 0, touch: 0, bend: 0, keys: new Float64Array(128) };
    /** Seconds since the music started, for sounds that join in */
    private seconds = 0;
    /** The drive of the whole track goes by the newest note */
    private newest: Voice;
    private readonly driveNow = new Float64Array(SETTINGS);
    private gainLeft = 0;
    private gainRight = 0;

    constructor(sampleRate: number, seed: number) {
        this.sampleRate = sampleRate;
        this.stepPatch = this.own = new Patch(sampleRate);
        this.guests = Array.from({ length: VOICES + 1 }, () => new Patch(sampleRate));
        const generators = Array.from({ length: MOST_VOICES }, (_, i) => makeGenerators(sampleRate, seed * 100 + i));
        this.voices = Array.from({ length: VOICES }, (_, i) => new Voice(sampleRate, seed * 100 + i, this.own, this.hands, generators, this.unison));
        this.newest = this.voices[0];
        this.drive = new Drive(sampleRate);
        this.effectMoves = new EffectMoves(sampleRate);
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
            this.stepPatch.load(sound, step.locks, this.seconds);
        } else {
            this.stepPatch = this.own;
            this.own.enterStep(step.locks);
        }
    }

    /** Nothing happens on this step and a long note goes on, with the locks it began with */
    stayOnStep(): void {
        this.stepPatch.endGlides();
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

    /** How many voices, how many of them play each note, how far apart in cents, and how wide */
    setVoices(voices: number, copies: number, detune: number, spread: number): void {
        const { unison } = this, before = unison.copies;
        unison.change(voices, copies, detune, spread);
        /* Other notes will need these generators */
        for (let i = 0; i < VOICES; i++) if (this.voices[i].active && this.voices[i].drumPad < 0 && (unison.copies !== before || i >= unison.notes)) this.voices[i].choke();
    }

    /** Returns a number that names this note, for noteOff() */
    noteOn(note: number, velocity: number, live: boolean): number {
        /* What you play yourself always has the track's own sound */
        const patch = live ? this.own : this.stepPatch;
        patch.snapJumps();
        const pad = patch.now[P.source] ? note - FIRST_PAD_NOTE : -1;
        const isDrum = patch.now[P.source] === SOURCE.drum, first = isDrum ? clamp(pad, 0, PADS - 1) * VOICES_PER_PAD : 0, last = isDrum ? first + VOICES_PER_PAD : this.unison.notes;
        for (const voice of this.voices) if (chokes(pad, voice.drumPad)) voice.choke();
        let place = first;
        for (let i = first + 1; i < last; i++) if (this.isBetter(this.voices[i], this.voices[place])) place = i;
        const chosen = this.voices[place];
        if (live) this.hands.keys[note] = this.wanted.keys[note] = 0;
        this.newest = chosen;
        chosen.start(++this.serial, note, velocity, live, patch, isDrum ? 0 : place * this.unison.copies);
        this.effectMoves.start(patch, this.serial);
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

    get isDrum(): boolean {
        return this.own.now[P.source] === SOURCE.drum;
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

    /** "note" is the key pressed harder, or -1 for all */
    press(note: number, value: number): void {
        if (note < 0) this.wanted.touch = value;
        else this.wanted.keys[note] = value;
    }

    turnWheel(value: number): void {
        this.wanted.wheel = value;
    }

    /** In semitones */
    bendPitch(value: number): void {
        this.wanted.bend = value;
    }

    /** The music starts over, and LFOs that run on with it */
    restart(): void {
        this.seconds = 0;
        this.own.turns.fill(0);
    }

    /** Six numbers for the screen: how far each LFO has come and where it is, the age of the newest note
        in seconds, or -1 when nothing sounds, and which note that is */
    describe(into: number[], at: number): void {
        const { newest, own } = this, { lfos, age } = newest.modulation;
        for (let i = 0; i < LFOS; i++) {
            into[at + i] = own.turns[i];
            into[at + LFOS + i] = newest.active ? lfos[i].value : 0;
        }
        into[at + 4] = newest.active ? age : -1;
        into[at + 5] = newest.serial;
    }

    /* ---------- Sound ---------- */

    /** Fills left and right with n samples of what this track plays by itself, before the fader.
        progress is how far the current step has come, 0 to 1 */
    renderNotes(n: number, progress: number, bpm = 120): void {
        const { left, right, voices, own } = this, { now } = own;
        this.seconds += n / this.sampleRate;
        this.moveHands(n);
        own.bpm = bpm;
        own.advance(n, progress);
        this.unison.advance();
        for (let i = 0; i < VOICES; i++) if (voices[i].active) voices[i].patch.sounds = true;
        for (let i = 0; i < this.guests.length; i++) {
            const guest = this.guests[i];
            guest.bpm = bpm;
            if (guest !== this.stepPatch && !guest.sounds) continue;
            guest.sounds = false;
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
        this.effectMoves.advance(n, this.newest.active ? this.newest.patch : own, this.newest, this.hands, now[P.audible] > 0);
        if (now[P.driveAfter]) this.driveWholeTrack(n);
        /* Drums have sent themselves. What the tape adds from here on goes by the track's own sends:
           by taking away what is there now, only the tape is left when all of it is added in finish() */
        if (now[P.source] === SOURCE.drum) this.addToBuses(n, -1);
    }

    private moveHands(n: number): void {
        const { hands, wanted } = this, amount = glideAmount(n, this.sampleRate, HAND_GLIDE);
        hands.wheel += (wanted.wheel - hands.wheel) * amount;
        hands.touch += (wanted.touch - hands.touch) * amount;
        /* Arrives for good, so that a note at rest costs no sums */
        hands.bend = Math.abs(wanted.bend - hands.bend) < 1e-4 ? wanted.bend : hands.bend + (wanted.bend - hands.bend) * amount;
        for (let i = 0; i < this.voices.length; i++) {
            const { live, note } = this.voices[i];
            if (live) hands.keys[note] += (wanted.keys[note] - hands.keys[note]) * amount;
        }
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
        this.drive.process(left, right, n, this.driveSettings(n));
        for (let i = 0; i < n; i++) {
            left[i] /= DRIVE_BOOST;
            right[i] /= DRIVE_BOOST;
        }
    }

    /** One drive for all notes cannot follow each of them, so it follows the newest */
    private driveSettings(n: number): Float64Array {
        const { own, driveNow, newest } = this, from = own.moves && newest.active && newest.patch === own ? newest.modulation.settings : own.now, amount = glideAmount(n, this.sampleRate, .005);
        driveNow[P.driveType] = own.now[P.driveType];
        for (let i = P.drive; i <= P.driveLevel; i++) driveNow[i] += (from[i] - driveNow[i]) * (own.moves ? amount : 1);
        return driveNow;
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
