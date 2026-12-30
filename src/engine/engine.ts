/* The whole instrument, from notes to the final stereo mix.

   It runs on the browser's audio thread and keeps its own time: the pattern is stepped
   by counting samples, right here, so notes land on the exact sample whatever the
   screen is doing. It knows nothing about the browser, so the same code can also
   render a song to a file, or run in a test. */

import { EFFECT_KNOBS, EFFECT_SLOTS, TRACKS } from './parameters.ts';
import { CHUNK, clamp, Noise, TAU } from './maths.ts';
import type { Step, ToEngine } from './messages.ts';
import { Track } from './track.ts';
import { EffectSlot } from './effects.ts';
import { Limiter } from './limiter.ts';
import { Tape } from './tape.ts';
import { conditionMet, placeBeat, stepBeat, STEPS_IN_BEAT } from './sequencer.ts';

const NOTE_ON = 1, NOTE_OFF = 2, LIVE_NOTE_ON = 3;
const MOST_EVENTS = 512;
/** While another device keeps the time: how long catching up with it takes, in seconds, and how much
    faster or slower than its tempo that may go. Further off than this many beats, jump there */
const CATCH_UP = .2, MOST_NUDGE = .15, JUMP_FROM = 1;
/** Brings a normal mix close to full level. The limiter catches what goes over */
const MASTER_LEVEL = 1.4;

/** Things that will happen at a certain time. A fixed set of slots, reused */
class Agenda {
    readonly time = new Float64Array(MOST_EVENTS).fill(Infinity);
    readonly kind = new Uint8Array(MOST_EVENTS);
    readonly track = new Uint8Array(MOST_EVENTS);
    readonly note = new Uint8Array(MOST_EVENTS);
    readonly velocity = new Float32Array(MOST_EVENTS);
    /** NOTE_ON: how long it sounds. NOTE_OFF: which note it ends */
    readonly extra = new Float64Array(MOST_EVENTS);
    /** For long notes: the position of the step they belong to */
    readonly from = new Float64Array(MOST_EVENTS);
    /** The time of the next one */
    next = Infinity;

    add(time: number, kind: number, track: number, note: number, velocity: number, extra: number, from = 0): void {
        const slot = this.time.indexOf(Infinity);
        if (slot < 0) return;
        this.time[slot] = time;
        this.kind[slot] = kind;
        this.track[slot] = track;
        this.note[slot] = note;
        this.velocity[slot] = velocity;
        this.extra[slot] = extra;
        this.from[slot] = from;
        this.next = Math.min(this.next, time);
    }

    remove(slot: number): void {
        this.time[slot] = Infinity;
    }

    findNext(): void {
        this.next = Infinity;
        for (let i = 0; i < MOST_EVENTS; i++) if (this.time[i] < this.next) this.next = this.time[i];
    }

    /** Forgets notes that have not started yet */
    clear(kind: number): void {
        for (let i = 0; i < MOST_EVENTS; i++) if (this.kind[i] === kind) this.time[i] = Infinity;
        this.findNext();
    }
}

export class Engine {
    readonly tracks: Track[];
    /** Sounds that single steps bring along */
    private readonly sounds = new Map<number, Float64Array>();
    readonly limiter: Limiter;
    readonly tape: Tape;
    /** Samples since the engine started */
    clock = 0;
    beat = 0;
    /** When the engine started, in samples on the audio clock of the browser */
    startedAt = 0;
    /** Which start of the transport this is, see messages.ts */
    run = 0;
    /** Which pattern is playing, see messages.ts */
    patternNumber = 0;
    /** The position where it began */
    patternStart = 0;
    /** What the VU meters read: the sum of the finished mix without its sign, side by side, and how many samples went in */
    loudLeft = 0;
    loudRight = 0;
    loudCount = 0;
    /** Called when a step begins, for the lights */
    onStep: (position: number, clock: number, played: number) => void = () => {};

    private readonly sampleRate: number;
    private readonly slots: EffectSlot[];
    private readonly mixLeft = new Float32Array(CHUNK);
    private readonly mixRight = new Float32Array(CHUNK);
    /** Everything within one step, in samples */
    private readonly agenda = new Agenda();
    /** The later part of notes longer than a step. In steps, so that they follow tempo and swing */
    private readonly held = new Agenda();
    private readonly dice = new Noise(977);

    private bpm = 120;
    /** The device that keeps the time: its tempo or 0, and the beat it was on at a sample, or -1 */
    private leadBpm = 0;
    private leadBeat = -1;
    private leadClock = 0;
    /** How much faster than its tempo the beat runs now, to catch up */
    private nudge = 1;
    /** The music has just begun, so the beat may still move to the right place unheard */
    private joining = false;
    private swing = .5;
    private beatsInBar = 4;
    private clicking = false;
    private counting = false;
    private patternOn = false;
    private recording = false;
    private position = -1;
    /** The pattern that comes next */
    private waiting: Extract<ToEngine, { type: 'nextPattern' }> | null = null;
    private nextStepBeat = 0;
    private stepStartBeat = 0;
    private nextClickBeat = 0;
    private clickAge = Infinity;
    private clickHz = 0;
    /** When each note was last played by hand, so that a note being recorded is not heard twice */
    private readonly playedAt = new Float64Array(TRACKS * 128).fill(-Infinity);
    /** The last step whose locks each track took on */
    private readonly enteredAt = new Float64Array(TRACKS);
    /** The keys that are down now */
    private readonly keysDown = new Uint8Array(TRACKS * 128);

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.tracks = Array.from({ length: TRACKS }, (_, i) => new Track(sampleRate, i + 1));
        this.slots = Array.from({ length: EFFECT_SLOTS }, () => new EffectSlot(sampleRate));
        this.limiter = new Limiter(sampleRate);
        this.tape = new Tape(sampleRate);
    }

    get beatsPerSample(): number {
        return (this.leadBpm || this.bpm) / 60 / this.sampleRate * this.nudge;
    }

    handle(message: ToEngine): void {
        switch (message.type) {
            case 'settings': {
                const track = this.tracks[message.track];
                for (const [setting, value] of message.changes) track.change(setting, value);
                track.settle();
                break;
            }
            case 'voices': this.tracks[message.track].setVoices(message.voices, message.unison, message.detune, message.spread); break;
            case 'sound': this.sounds.set(message.number, Float64Array.from(message.settings)); break;
            case 'pattern':
                if (message.number < this.patternNumber) break;
                this.patternNumber = message.number;
                if (this.waiting && this.waiting.number <= message.number) this.waiting = null;
                this.tracks[message.track].steps = message.steps;
                this.reviseLongNotes(message.track);
                break;
            case 'nextPattern': this.waiting = message.tracks.length && message.number > this.patternNumber ? message : null; break;
            case 'effect': this.slots[message.slot].change(message.settings); break;
            case 'tempo':
                this.bpm = message.bpm;
                if (!this.leadBpm) this.tape.setTempo(message.bpm);
                this.swing = message.swing;
                this.beatsInBar = message.beatsInBar;
                if (message.click && !this.clicking) this.nextClickBeat = Math.ceil(this.beat);
                this.clicking = message.click;
                /* The step on its way moves with the swing at once */
                if (this.position >= 0) this.nextStepBeat = stepBeat(this.position + 1, this.swing);
                break;
            case 'transport':
                this.run = message.run;
                this.setTransport(message.clock, message.pattern, message.recording, message.restart);
                this.tape.change(message.tape, message.pattern && !message.restart ? this.beat : -1);
                break;
            case 'noteOn': this.agenda.add(this.clock + Math.round(message.delay * this.sampleRate), LIVE_NOTE_ON, message.track, message.note, message.velocity, 0); break;
            case 'noteOff':
                this.keysDown[message.track * 128 + message.note] = 0;
                this.forgetLiveNote(message.track, message.note);
                this.tracks[message.track].liveNoteOff(message.note);
                break;
            case 'wheel': this.tracks[message.track].turnWheel(message.value); break;
            case 'bend': this.tracks[message.track].bendPitch(message.value); break;
            case 'follow': this.follow(message.bpm, message.beat, message.time); break;
            case 'touch': this.tracks[message.track].press(message.note, message.value); break;
            case 'allNotesOff':
                this.agenda.clear(LIVE_NOTE_ON);
                this.keysDown.fill(0);
                for (const track of this.tracks) track.releaseAll(true);
                break;
            case 'lane': this.tape.setLane(message.track, message.lane); break;
            case 'clips': this.tape.setClips(message.track, message.clips, message.heard); break;
            case 'pages': this.tape.addPages(message.pages); break;
            case 'forget': this.tape.forget(message.takes);
        }
    }

    /** Fills both sides with new sound. Any length will do */
    render(outLeft: Float32Array, outRight: Float32Array): void {
        const length = outLeft.length;
        this.keepUp();
        for (let at = 0; at < length;) {
            this.runDue();
            const n = Math.min(CHUNK, length - at, this.samplesToNext(), this.tape.samplesToTurn());
            this.renderChunk(n);
            for (let i = 0; i < n; i++) {
                outLeft[at + i] = this.mixLeft[i];
                outRight[at + i] = this.mixRight[i];
            }
            at += n;
            this.clock += n;
            this.tape.advance(n);
            if (this.counting) this.beat += n * this.beatsPerSample;
        }
    }

    /* ---------- Time ---------- */

    private setTransport(clock: boolean, pattern: boolean, recording: boolean, restart: boolean): void {
        this.counting = clock;
        this.recording = recording;
        if (!pattern || restart) {
            this.agenda.clear(NOTE_ON);
            this.held.clear(NOTE_ON);
            this.held.clear(NOTE_OFF);
            for (const track of this.tracks) {
                track.releaseAll(false);
                track.leaveStep();
            }
        }
        if (restart) {
            for (const track of this.tracks) track.restart();
            this.beat = this.nextStepBeat = this.nextClickBeat = 0;
            this.position = -1;
            this.patternStart = 0;
            this.leadBeat = -1;
            this.joining = true;
        }
        this.patternOn = pattern;
    }

    /* ---------- Following another device ---------- */

    private follow(bpm: number, beat: number, time: number): void {
        this.leadBpm = bpm;
        this.leadBeat = bpm ? beat : -1;
        this.leadClock = time * this.sampleRate - this.startedAt;
        this.tape.setTempo(bpm || this.bpm);
        if (this.leadBeat >= 0 && this.counting && this.joining) this.join();
    }

    /** The beat the other device is on now */
    private get wantedBeat(): number {
        return this.leadBeat + (this.clock - this.leadClock) * this.leadBpm / 60 / this.sampleRate;
    }

    /** The news of a start always comes a moment late. The first step sounds at once, and the next one already on time */
    private join(): void {
        const late = this.wantedBeat - this.beat;
        this.joining = false;
        if (this.position > 0 || late <= 0) return;
        if (late < 1 / STEPS_IN_BEAT) this.beat += late;
        else this.jumpTo(this.wantedBeat);
    }

    /** Runs a little faster or slower until both are together, once for each block */
    private keepUp(): void {
        this.nudge = 1;
        if (!this.leadBpm || this.leadBeat < 0 || !this.counting) return;
        const behind = this.wantedBeat - this.beat;
        if (Math.abs(behind) > JUMP_FROM) this.jumpTo(Math.max(0, this.wantedBeat));
        else this.nudge = 1 + clamp(behind / (CATCH_UP * this.leadBpm / 60), -MOST_NUDGE, MOST_NUDGE);
    }

    /** Goes on from another beat. What was on its way is forgotten */
    private jumpTo(beat: number): void {
        this.agenda.clear(NOTE_ON);
        this.held.clear(NOTE_ON);
        this.held.clear(NOTE_OFF);
        for (const track of this.tracks) {
            track.releaseAll(false);
            track.leaveStep();
        }
        this.beat = beat;
        /* The step that comes next is the first one that has not begun yet */
        this.position = Math.max(-1, Math.floor(beat / 2 * STEPS_IN_BEAT) * 2 - 1);
        while (stepBeat(this.position + 1, this.swing) < beat - 1e-6) this.position++;
        this.stepStartBeat = this.position < 0 ? 0 : stepBeat(this.position, this.swing);
        this.nextStepBeat = stepBeat(this.position + 1, this.swing);
        this.nextClickBeat = Math.ceil(beat - 1e-6);
    }

    /** Samples until something happens. Rendering stops exactly there */
    private samplesToNext(): number {
        let beats = Infinity;
        if (this.counting && this.patternOn) {
            beats = this.nextStepBeat - this.beat;
            if (this.held.next < this.position + 1) beats = Math.min(beats, placeBeat(this.held.next, this.swing) - this.beat);
        }
        if (this.counting && this.clicking) beats = Math.min(beats, this.nextClickBeat - this.beat);
        return Math.max(1, Math.min(this.agenda.next - this.clock, Math.ceil(beats / this.beatsPerSample - 1e-6)));
    }

    private runDue(): void {
        /* Half a sample of slack absorbs rounding, so a step never lands one sample late */
        const now = this.beat + this.beatsPerSample / 2;
        if (this.agenda.next <= this.clock) this.runAgenda();
        if (!this.counting) return;
        if (this.patternOn) {
            if (this.held.next < Infinity && now >= placeBeat(this.held.next, this.swing)) this.runLongNotes(now);
            if (now >= this.nextStepBeat) this.startStep();
        }
        if (this.clicking && now >= this.nextClickBeat) {
            this.clickAge = 0;
            this.clickHz = this.nextClickBeat % this.beatsInBar === 0 ? 1800 : 1200;
            this.nextClickBeat++;
        }
    }

    private runAgenda(): void {
        const { agenda, clock } = this;
        /* Ends before starts, so that a repeated note frees its voice first */
        for (let i = 0; i < MOST_EVENTS; i++) if (agenda.time[i] <= clock && agenda.kind[i] === NOTE_OFF) {
            this.tracks[agenda.track[i]].noteOff(agenda.extra[i]);
            agenda.remove(i);
        }
        for (let i = 0; i < MOST_EVENTS; i++) if (agenda.time[i] <= clock) {
            const track = agenda.track[i], note = agenda.note[i], live = agenda.kind[i] === LIVE_NOTE_ON, length = agenda.extra[i];
            agenda.remove(i);
            const serial = this.tracks[track].noteOn(note, agenda.velocity[i], live);
            if (live) {
                this.playedAt[track * 128 + note] = clock;
                this.keysDown[track * 128 + note] = 1;
            }
            else agenda.add(clock + length, NOTE_OFF, track, note, 0, serial);
        }
        agenda.findNext();
    }

    private startStep(): void {
        const position = ++this.position;
        this.stepStartBeat = stepBeat(position, this.swing);
        this.nextStepBeat = stepBeat(position + 1, this.swing);
        const samples = (this.nextStepBeat - this.stepStartBeat) / this.beatsPerSample;
        let played = 0;
        if (this.waiting && this.atLoopEnd(position)) this.changePattern(this.waiting, position);
        const place = position - this.patternStart;
        for (let i = 0; i < TRACKS; i++) {
            const track = this.tracks[i], count = track.steps.length;
            if (!count) continue;
            const step = track.steps[place % count];
            /* Where a track has tape, the tape plays it. Otherwise every loop would double the pattern */
            const covered = this.tape.covers(i);
            const plays = !covered && step.notes.length > 0 && conditionMet(step.condition, Math.floor(place / count)) && (this.dice.next() + 1) / 2 < step.chance;
            if (covered) this.endLongNotes(i);
            /* Long notes keep the locks of their step, until a step with something on it brings others */
            if (!plays && !step.locks.length && !step.sound && this.holdsLongNote(i, this.enteredAt[i])) track.stayOnStep();
            else {
                track.enterStep(step, step.sound ? this.sounds.get(step.sound) : undefined);
                this.enteredAt[i] = position;
            }
            if (!plays) continue;
            played |= 1 << i;
            this.playStep(i, step, samples);
        }
        this.onStep(position, this.clock, played);
        if (this.agenda.next <= this.clock) this.runAgenda();
    }

    /** The longest track decides how long the loop is */
    private atLoopEnd(position: number): boolean {
        let longest = 1;
        for (const { steps } of this.tracks) longest = Math.max(longest, steps.length);
        const place = position - this.patternStart;
        return place > 0 && place % longest === 0;
    }

    private changePattern({ number, tracks }: Extract<ToEngine, { type: 'nextPattern' }>, position: number): void {
        for (let i = 0; i < TRACKS; i++) this.tracks[i].steps = tracks[i];
        this.patternNumber = number;
        this.patternStart = position;
        this.waiting = null;
    }

    /** Repeats split the step into equal parts, each with its own notes. When the longest note is longer than the step, they split that note */
    private playStep(track: number, step: Step, samples: number): void {
        let longest = 1;
        for (const { length } of step.notes) longest = Math.max(longest, length);
        for (const { note, velocity, length } of step.notes) {
            /* Notes sound together, but the same note starts afresh. A drum rings on under its next hit */
            if (!this.tracks[track].isDrum) this.endLongNotes(track, note);
            if (this.recording && this.justPlayed(track, note)) continue;
            if (longest > 1) this.playLongNote(track, note, velocity, length, longest / step.repeats);
            else for (let i = 0, part = samples / step.repeats; i < step.repeats; i++) this.agenda.add(this.clock + Math.round(i * part), NOTE_ON, track, note, velocity, Math.max(1, Math.round(part * length)));
        }
    }

    /** While recording, a note you have just played or still hold is already heard */
    private justPlayed(track: number, note: number): boolean {
        const key = track * 128 + note;
        return (this.keysDown[key] === 1 && !this.tracks[track].isDrum) || this.clock - this.playedAt[key] < this.sampleRate * 60 / this.bpm / STEPS_IN_BEAT;
    }

    /* ---------- Notes longer than a step ---------- */

    /** "part" is the time from one repeat to the next, in steps. In a chord, a short note leaves out the last ones */
    private playLongNote(track: number, note: number, velocity: number, length: number, part: number): void {
        const { held, position } = this;
        for (let at = 0; at < length - 1e-6; at += part) {
            const sounds = Math.min(part, length - at);
            if (at === 0) held.add(position + sounds, NOTE_OFF, track, note, 0, this.tracks[track].noteOn(note, velocity, false), position);
            else held.add(position + at, NOTE_ON, track, note, velocity, sounds, position);
        }
    }

    private runLongNotes(now: number): void {
        const { held, swing } = this;
        for (let i = 0; i < MOST_EVENTS; i++) if (held.kind[i] === NOTE_OFF && held.time[i] < Infinity && placeBeat(held.time[i], swing) <= now) this.endLongNote(i);
        for (let i = 0; i < MOST_EVENTS; i++) if (held.kind[i] === NOTE_ON && held.time[i] < Infinity && placeBeat(held.time[i], swing) <= now) {
            const track = held.track[i], note = held.note[i], ends = held.time[i] + held.extra[i];
            held.remove(i);
            held.add(ends, NOTE_OFF, track, note, 0, this.tracks[track].noteOn(note, held.velocity[i], false), held.from[i]);
        }
        held.findNext();
    }

    private endLongNote(slot: number): void {
        const { held } = this;
        if (held.kind[slot] === NOTE_OFF) this.tracks[held.track[slot]].noteOff(held.extra[slot]);
        held.remove(slot);
    }

    /** "note" is the one to end, or -1 for all */
    private endLongNotes(track: number, note = -1): void {
        const { held } = this;
        for (let i = 0; i < MOST_EVENTS; i++) if (held.time[i] < Infinity && held.track[i] === track && (note < 0 || held.note[i] === note)) this.endLongNote(i);
        held.findNext();
    }

    /** Whether a note of the step at position "from" still sounds */
    private holdsLongNote(track: number, from: number): boolean {
        const { held } = this;
        for (let i = 0; i < MOST_EVENTS; i++) if (held.time[i] < Infinity && held.track[i] === track && held.from[i] === from) return true;
        return false;
    }

    /** The steps have changed. A long note that was taken out stops at once, and one with another length ends there instead */
    private reviseLongNotes(track: number): void {
        const { held } = this, { steps } = this.tracks[track];
        for (let i = 0; i < MOST_EVENTS; i++) if (held.time[i] < Infinity && held.track[i] === track) {
            const from = held.from[i], step = steps[Math.max(0, from - this.patternStart) % steps.length], note = step?.notes.find(({ note }) => note === held.note[i]);
            if (!note) this.endLongNote(i);
            else if (step.repeats === 1 && held.kind[i] === NOTE_OFF) held.time[i] = from + note.length;
        }
        held.findNext();
    }

    /** A strummed note that is let go before it starts never sounds */
    private forgetLiveNote(track: number, note: number): void {
        const { agenda } = this;
        for (let i = 0; i < MOST_EVENTS; i++) if (agenda.kind[i] === LIVE_NOTE_ON && agenda.track[i] === track && agenda.note[i] === note && agenda.time[i] > this.clock) agenda.remove(i);
        agenda.findNext();
    }

    /* ---------- Sound ---------- */

    private renderChunk(n: number): void {
        const { mixLeft, mixRight, slots } = this, progress = this.position < 0 ? 0 : (this.beat - this.stepStartBeat) / (this.nextStepBeat - this.stepStartBeat);
        mixLeft.fill(0);
        mixRight.fill(0);
        for (let t = 0; t < TRACKS; t++) {
            const track = this.tracks[t];
            track.renderNotes(n, Math.min(1, progress), this.bpm);
            this.tape.render(t, track.left, track.right, n);
            track.finish(n);
            for (let s = 0; s < EFFECT_SLOTS; s++) slots[s].push(track.effectMoves.pushes, s * EFFECT_KNOBS);
            for (let i = 0; i < n; i++) {
                mixLeft[i] += track.left[i];
                mixRight[i] += track.right[i];
            }
            for (let s = 0; s < EFFECT_SLOTS; s++) {
                const bus = track.buses[s], { inLeft, inRight } = slots[s];
                for (let i = 0; i < n; i++) {
                    inLeft[i] += bus.left[i];
                    inRight[i] += bus.right[i];
                }
            }
        }
        for (const slot of slots) slot.render(mixLeft, mixRight, n, this.bpm);
        for (let i = 0; i < n; i++) {
            mixLeft[i] *= MASTER_LEVEL;
            mixRight[i] *= MASTER_LEVEL;
        }
        if (this.clickAge < .03) this.renderClick(n);
        this.limiter.process(mixLeft, mixRight, n);
        for (let i = 0; i < n; i++) {
            this.loudLeft += Math.abs(mixLeft[i]);
            this.loudRight += Math.abs(mixRight[i]);
        }
        this.loudCount += n;
    }

    private renderClick(n: number): void {
        for (let i = 0; i < n; i++) {
            const click = Math.sin(TAU * this.clickHz * this.clickAge) * Math.exp(-this.clickAge * 160) * .35;
            this.mixLeft[i] += click;
            this.mixRight[i] += click;
            this.clickAge += 1 / this.sampleRate;
        }
    }
}

