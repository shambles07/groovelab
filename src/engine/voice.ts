/* One sounding note: generator > (drive) > filter > loudness. A track owns several. */

import { P, FIRST_PAD_SETTING, PAD_SETTINGS, FIRST_PAD_NOTE, PADS, PAD_LEVEL, PAD_SENDS, EFFECT_SLOTS, SOURCE } from './parameters.ts';
import { CHUNK, clamp, glideAmount, noteToHz } from './maths.ts';
import { Envelope } from './envelope.ts';
import { StereoFilter } from './filter.ts';
import { Drive } from './drive.ts';
import { playableHz, type Generator, type Playing } from './synths.ts';
import { phaseOf, type Unison } from './unison.ts';
import { DrumMachine } from './drums.ts';
import type { Patch } from './patch.ts';
import { Modulation, type Hands } from './modulation.ts';

/** How far the filter envelope can push the cutoff, in octaves */
const ENVELOPE_REACH = 7;
const MIDDLE_C = 60;
/** One note this loud leaves room for others on the same track */
const VOICE_LEVEL = .3;
/** When a note is cut off by a new one, what is left of it fades out over this many seconds */
const TAIL = .004;
/** A choked drum is gone after this many seconds: at once to the ear, but without a click */
const CHOKE = .008;

/** How fast a send follows its knob, in seconds */
const SEND_GLIDE = .008;

/** What goes to one effect */
export interface Bus {
    readonly left: Float32Array;
    readonly right: Float32Array;
}

/** Panning turns the other side down, as on the mixer. "toward" is above 0 when the sound moves to this side */
const sideGain = (toward: number): number => (toward < 0 ? Math.cos(toward * Math.PI / 2) : 1);

/* Scratch space for one copy of a note in unison */
const copyLeft = new Float32Array(CHUNK), copyRight = new Float32Array(CHUNK);

export class Voice {
    /** Raised at every start. A note-off must name the start it belongs to */
    serial = 0;
    note = 0;
    /** Played on the keys, rather than by the pattern */
    live = false;
    /** The sound this note plays with */
    patch: Patch;

    /** What moves this note's settings while it sounds */
    readonly modulation: Modulation;

    private readonly trackPatch: Patch;
    private readonly hands: Hands;
    private readonly loudness: Envelope;
    private readonly movement: Envelope;
    /** The generators of the whole track. This note uses "copies" of them, from "first" on */
    private readonly generators: Generator[][];
    private readonly unison: Unison;
    private first = 0;
    private copies = 1;
    private readonly copy: Playing = { hz: 440.5, energy: .5 };
    private readonly drums: DrumMachine;
    private readonly filter: StereoFilter;
    private readonly drive: Drive;
    private readonly left = new Float32Array(CHUNK);
    private readonly right = new Float32Array(CHUNK);
    private readonly sampleRate: number;
    private readonly tailFade: number;

    private isDrum = false;
    private synth = 0;
    private pad = 0;
    private readonly playing: Playing = { hz: 440.5, energy: .5 };
    private velocity = 0;
    /** Pitch of the note before anything moves it */
    private hz = 440.5;
    /** How far it has been moved, in semitones */
    private bend = 0;
    /** Volume at the end of the last chunk, and that of each side */
    private gain = 0;
    private sideLeft = 1;
    private sideRight = 1;
    /** 1 while the note may sound. Being choked takes it to 0 */
    private open = 1;
    private choked = false;
    private tailLeft = 0;
    private tailRight = 0;
    private lastLeft = 0;
    private lastRight = 0;
    /** How much of this drum goes to each effect at the moment */
    private readonly sent = new Float64Array(EFFECT_SLOTS);

    constructor(sampleRate: number, seed: number, trackPatch: Patch, hands: Hands, generators: Generator[][], unison: Unison) {
        this.sampleRate = sampleRate;
        this.patch = this.trackPatch = trackPatch;
        this.tailFade = Math.exp(-1 / (sampleRate * TAIL));
        this.loudness = new Envelope(sampleRate);
        this.movement = new Envelope(sampleRate);
        this.modulation = new Modulation(sampleRate, trackPatch, hands, this.loudness, this.movement);
        this.generators = generators;
        this.unison = unison;
        this.hands = hands;
        this.drums = new DrumMachine(sampleRate, seed + 7);
        this.filter = new StereoFilter(sampleRate);
        this.drive = new Drive(sampleRate);
    }

    get active(): boolean {
        return this.loudness.active;
    }

    get releasing(): boolean {
        return this.loudness.releasing;
    }

    /** The drum this voice plays, or -1 */
    get drumPad(): number {
        return this.active && this.isDrum ? this.pad : -1;
    }

    /** "first" is the first generator this note may use */
    start(serial: number, note: number, velocity: number, live: boolean, patch: Patch, first: number): void {
        const settings = patch.now;
        /* A voice that is still sounding would jump to the new note. Its last value
           fades out underneath instead, so there is nothing to hear */
        this.tailLeft = this.active ? this.lastLeft : 0;
        this.tailRight = this.active ? this.lastRight : 0;
        this.serial = serial;
        this.note = note;
        this.velocity = velocity;
        this.live = live;
        this.patch = patch;
        this.isDrum = settings[P.source] === SOURCE.drum;
        this.synth = settings[P.synth];
        this.pad = clamp(note - FIRST_PAD_NOTE, 0, PADS - 1);
        this.modulation.start(patch, note, velocity, live, serial, this.isDrum ? this.pad : -1);
        this.hz = noteToHz(note);
        this.playing.hz = this.bentHz();
        this.gain = 0;
        this.sideLeft = sideGain(-this.modulation.pan);
        this.sideRight = sideGain(this.modulation.pan);
        this.filter.reset();
        this.drive.reset();
        this.playing.energy = 0;
        this.loudness.reset();
        this.movement.reset();
        this.loudness.start();
        this.movement.start();
        this.open = 1;
        this.choked = false;
        for (let s = 0; s < EFFECT_SLOTS; s++) this.sent[s] = this.sendOf(s);
        if (this.isDrum) this.drums.start(this.pad, settings[FIRST_PAD_SETTING + this.pad * PAD_SETTINGS + 4] === 1);
        else {
            this.first = first;
            this.copies = this.unison.copies;
            for (let i = 0; i < this.copies; i++) this.generators[first + i][this.synth].start(this.copyOf(i), this.modulation.knobs, phaseOf(i));
        }
    }

    private copyOf(i: number): Playing {
        this.copy.hz = playableHz(this.playing.hz * this.unison.ratios[i], this.sampleRate);
        this.copy.energy = this.playing.energy;
        return this.copy;
    }

    /** Fills left and right with all copies together */
    private generate(n: number, knobs: Float64Array): void {
        const { left, right, generators, first, copies, synth, unison } = this;
        if (copies === 1) {
            generators[first][synth].render(left, right, n, this.playing, knobs);
            return;
        }
        left.fill(0);
        right.fill(0);
        for (let c = 0; c < copies; c++) {
            generators[first + c][synth].render(copyLeft, copyRight, n, this.copyOf(c), knobs);
            const toLeft = unison.toLeft[c], toRight = unison.toRight[c];
            for (let i = 0; i < n; i++) {
                left[i] += copyLeft[i] * toLeft;
                right[i] += copyRight[i] * toRight;
            }
        }
    }

    /** What the grid and the pitch wheel make of the note together, in semitones */
    private get pitch(): number {
        return this.modulation.pitch + this.hands.bend;
    }

    private bentHz(): number {
        this.bend = this.pitch;
        return playableHz(this.hz * 2 ** (this.bend / 12), this.sampleRate);
    }

    release(): void {
        this.loudness.release();
        this.movement.release();
    }

    /** Stops a drum almost at once, whatever its envelope says */
    choke(): void {
        this.choked = true;
    }

    /** What this note adds to an effect by itself. A synth goes there with its whole track, so a note
        with another sound only adds the difference. It may be less than nothing */
    private sendOf(slot: number): number {
        const { settings } = this.modulation;
        if (this.isDrum) return settings[FIRST_PAD_SETTING + this.pad * PAD_SETTINGS + PAD_SENDS + slot] ** 2;
        if (settings === this.trackPatch.now || settings[P.driveAfter]) return 0;
        return settings[P.send1 + slot] ** 2 - this.trackPatch.now[P.send1 + slot] ** 2;
    }

    /** Adds n samples of this note to the track. Drums also add themselves to the effects, each as much as it wants */
    render(trackLeft: Float32Array, trackRight: Float32Array, n: number, buses: Bus[]): void {
        const { left, right, loudness, movement, modulation } = this;
        modulation.advance(n);
        const { settings, knobs, amp, mod } = modulation;
        if (this.isDrum) {
            this.drums.render(left, right, n, settings, FIRST_PAD_SETTING + this.pad * PAD_SETTINGS);
            if (this.drums.finished) loudness.reset();
        } else {
            if (this.pitch !== this.bend) this.playing.hz = this.bentHz();
            this.playing.energy = loudness.level * this.velocity;
            this.generate(n, knobs);
        }

        if (!settings[P.driveAfter]) this.drive.process(left, right, n, settings);

        movement.advance(n, mod);
        const push = movement.level * settings[P.filterEnvelope] * ENVELOPE_REACH * (settings[P.filterEnvelopeDown] ? -1 : 1);
        const follow = settings[P.filterFollow] ? (this.note - MIDDLE_C) / 12 : 0;
        this.filter.cutoff = settings[P.cutoff] * 2 ** (push + follow);
        this.filter.resonance = settings[P.resonance];
        this.filter.process(left, right, n, settings[P.filterType], settings[P.filterSlope]);

        /* The loudness slides from where it was to where it is now, with no steps */
        const before = this.gain;
        loudness.advance(n, amp);
        if (this.choked) this.open = Math.max(0, this.open - n / (this.sampleRate * CHOKE));
        this.gain = loudness.level * VOICE_LEVEL * this.velocity ** 1.5 * this.open * modulation.volume * (this.isDrum ? 10 ** (settings[FIRST_PAD_SETTING + this.pad * PAD_SETTINGS + PAD_LEVEL] / 20) : 1);
        const slope = (this.gain - before) / n, fromLeft = this.sideLeft, fromRight = this.sideRight;
        this.sideLeft = sideGain(-modulation.pan);
        this.sideRight = sideGain(modulation.pan);
        const slopeLeft = (this.sideLeft - fromLeft) / n, slopeRight = (this.sideRight - fromRight) / n, fade = this.tailFade;
        let { tailLeft, tailRight } = this, l = 0, r = 0;
        for (let i = 0; i < n; i++) {
            const gain = before + slope * (i + 1);
            l = left[i] * gain * (fromLeft + slopeLeft * (i + 1)) + tailLeft;
            r = right[i] * gain * (fromRight + slopeRight * (i + 1)) + tailRight;
            trackLeft[i] += left[i] = l;
            trackRight[i] += right[i] = r;
            tailLeft *= fade;
            tailRight *= fade;
        }
        for (let s = 0; s < EFFECT_SLOTS; s++) this.send(buses[s], s, n, this.sendOf(s));
        if (!this.open) loudness.reset();
        this.lastLeft = l;
        this.lastRight = r;
        this.tailLeft = loudness.active ? tailLeft : 0;
        this.tailRight = loudness.active ? tailRight : 0;
    }

    private send(bus: Bus, slot: number, n: number, wanted: number): void {
        const { left, right } = this, before = this.sent[slot], after = before + (wanted - before) * glideAmount(n, this.sampleRate, SEND_GLIDE);
        this.sent[slot] = after;
        if (Math.abs(before) < 1e-6 && Math.abs(after) < 1e-6) return;
        for (let i = 0; i < n; i++) {
            const amount = before + (after - before) * i / n;
            bus.left[i] += left[i] * amount;
            bus.right[i] += right[i] * amount;
        }
    }
}
