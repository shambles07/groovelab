/* The bridge between the interface and the audio engine.

   The interface owns all settings. After every change it calls sync(), which works out
   what the engine needs to hear about and sends only that. Nothing here makes sound or
   keeps time; it also reports back what is being heard right now, for the lights. */

import { EFFECT_KNOBS, FIRST_EFFECT_KNOB, COLUMNS, COLUMN_SETTINGS, DRIVE_NAMES, EFFECT, FIRST_AMOUNT, FIRST_COLUMN, FIRST_PAD_NOTE, FIRST_PAD_SETTING, LFO, P, PADS, PAD_LEVEL, PAD_SENDS, PAD_SETTINGS, PITCH, SETTINGS, SOURCE, SYNTH, TOUCH_MODE, TRACKS, type ParameterName } from '../engine/parameters.ts';
import { filterCurve } from '../engine/filter.ts';
import { ENVELOPE_REACH } from '../engine/voice.ts';
import { fadeAt, lengthOf, lfoSetting, restOf, waveAt } from '../engine/lfo.ts';
import { PAGE_SIZE } from '../engine/tape.ts';
import { ClockReader, ClockSender } from './midi-clock.ts';
import type { ClockListener } from './midi-clock.ts';
import type { MixdownJob, MixdownNews } from './mixdown.ts';
import type { Clip, Condition, FromEngine, Lock, Step, TapeSettings, ToEngine } from '../engine/messages.ts';

/* ---------- What the interface looks like from here ---------- */

interface UiParameter {
    unit: string;
    lo: number;
    hi: number;
    log?: boolean;
}
interface UiStep {
    notes: { note: number; velocity: number; length: number }[];
    ratchet: number;
    chance: number;
    condition: string;
    locks: Record<string, ({ v: number; glide: boolean } | null)[]>;
    /** The sound this step brings along, by its name in state.sounds */
    sound: string | null;
}
/** Everything about how a track sounds */
interface UiSound {
    source: 'synth' | 'drum';
    variant: Record<string, string>;
    values: Record<string, number[]>;
    alts: Record<string, number[]>;
}
interface UiTrack extends UiSound {
    steps: UiStep[];
    /** Voices, how many of them play each note, cents and percent */
    stack: { voices: number; unison: number; detune: number; spread: number };
}
interface UiState {
    tracks: UiTrack[];
    /** Sounds that steps bring along. They are only ever added, never changed */
    sounds: Record<string, UiSound>;
    shared: Pick<UiTrack, 'variant' | 'values' | 'alts'>;
    bpm: number;
    swing: number;
    signature: [number, number];
    click: boolean;
    pattern: { playing: boolean; recording: boolean };
    tape: { playing: boolean; recording: boolean };
    /** The tempo the tape was recorded at, and what is on each track */
    tapeBpm: number;
    clips: Clip[][];
    selected: Set<number>;
    nextPattern: { number: number; at: number } | null;
}
declare const state: UiState;
declare const change: { number: number };
declare function waitingSteps(): UiStep[][] | null;
declare const PAGES: Record<string, { variants: Record<string, { params: (UiParameter | null)[] }> }>;
declare const SWING: UiParameter;
/* From modulation.js */
declare function lfoBeats(position: number): number;
declare function targetPlace(sound: UiSound, target: number): { id: string; knob: number } | null;
declare function toReal(parameter: UiParameter, unit: number): number;
declare function audible(track: number): boolean;
declare function toast(text: string): void;
declare function wake(): void;
/* From tape.js */
declare const TAPE_SECONDS: number;
declare function loopSeconds(): [number, number] | null;
declare function laneOf(track: number): { reversed: boolean; loop: [number, number] | null };
declare function barSeconds(): number;
declare function takesInUse(): Set<number>;
declare function addTakes(from: number, to: number, takes: number[]): void;
declare function tapeStopped(reason: 'end' | 'full'): void;

/* ---------- Which knob is which setting ---------- */

/** The four knobs of each page, in order */
const KNOBS: Record<string, ParameterName[]> = {
    synth: ['macro1', 'macro2', 'macro3', 'macro4'],
    filter: ['cutoff', 'resonance', 'filterSlope', 'filterEnvelope'],
    drive: ['drive', 'driveTone', 'driveMix', 'driveLevel'],
    'env-amp': ['ampAttack', 'ampDecay', 'ampSustain', 'ampRelease'],
    'env-filter': ['modAttack', 'modDecay', 'modSustain', 'modRelease'],
    track: ['level', 'pan', 'send1', 'send2'],
};
const FILTERS = ['filter-Low-pass', 'filter-Band-pass', 'filter-High-pass'];

const parameterOf = new Map<string, (UiParameter | null)[]>();
function parametersFor(variant: string): (UiParameter | null)[] {
    if (!parameterOf.size) for (const page of Object.values(PAGES)) for (const [id, { params }] of Object.entries(page.variants)) parameterOf.set(id, params);
    return parameterOf.get(variant) ?? [];
}

/** A knob position as a value the engine understands: percentages become 0 to 1 */
function valueOf(variant: string, knob: number, position: number, track?: UiSound): number {
    if (variant === 'pads') return position;
    if (variant === 'matrix') return position * 2 - 1;
    /* In step with the tempo, the Rate knob picks a note length */
    if (isLfo(variant) && knob === 1 && track?.alts[variant][1]) return 1 / lfoBeats(position);
    const parameter = parametersFor(variant)[knob];
    if (!parameter) return 0;
    const real = toReal(parameter, position);
    return parameter.unit === '%' ? real / 100 : real;
}

const LFO_KNOBS = [LFO.wave, LFO.rate, LFO.start, LFO.fade];
const isLfo = (variant: string): boolean => variant.startsWith('lfo-');

/** The sends of the drums: 16 for the first effect, then 16 for the second */
const padSetting = (at: number): number => FIRST_PAD_SETTING + (at % PADS) * PAD_SETTINGS + PAD_SENDS + Math.floor(at / PADS);

/** The engine setting behind a knob, or -1 if this track does not use it at the moment */
function settingFor(track: UiSound, variant: string, knob: number): number {
    if (variant.startsWith('drum-')) return FIRST_PAD_SETTING + Number(variant.slice(5)) * PAD_SETTINGS + knob;
    if (variant === 'pads') return padSetting(knob);
    if (variant === 'matrix') return FIRST_AMOUNT + knob;
    if (isLfo(variant)) return lfoSetting(Number(variant.slice(4)) - 1, LFO_KNOBS[knob]);
    if (variant in KNOBS) return P[KNOBS[variant][knob]];
    const page = ['synth', 'filter', 'drive'].find(id => track.variant[id] === variant);
    return page ? P[KNOBS[page][knob]] : -1;
}

/** How far a full push takes a drum's or a synth's pitch, in semitones, and how loud a drum is with its level at the usual place */
const PITCH_REACH = 12, USUAL_LEVEL = .75;
/** A level from 0 to 1 in dB, with the same curve as the faders */
const levelInDb = (level: number): number => (level > 0 ? 40 * Math.log10(level / USUAL_LEVEL) : -120);

/** One column of the grid: what it moves, how far, whether that is a factor, and the limits */
function columnOf(track: UiSound, target: number): number[] {
    const place = targetPlace(track, target);
    if (!place) return target === 1 ? [PITCH, PITCH_REACH, 0, -48, 48] : [0, 0, 0, 0, 0];
    const { id, knob } = place;
    /* The engine knows how far these go: it depends on the effect, which is not part of the track */
    if (id.startsWith('fx')) return [FIRST_EFFECT_KNOB + (Number(id[2]) - 1) * EFFECT_KNOBS + knob, 0, 0, 0, 0];
    /* Each drum has its own sends */
    if (track.source === 'drum' && id === 'track' && knob >= 2) return [FIRST_PAD_SETTING + PAD_SENDS + knob - 2, 1, 0, 0, 1];
    const setting = settingFor(track, id, knob), parameter = parametersFor(id)[knob];
    if (!parameter) return [0, 0, 0, 0, 0];
    if (isLfo(id)) return [setting, 1000, 1, .005, 200];
    /* A full push takes the envelope amount from nothing to all of it, not from one end to the other */
    if (id.startsWith('filter-') && knob === 3) return [setting, 1, 0, -1, 1];
    const share = parameter.unit === '%' ? 100 : 1, lowest = parameter.lo / share, highest = parameter.hi / share;
    return parameter.log ? [setting, highest / lowest, 1, lowest, highest] : [setting, highest - lowest, 0, lowest, highest];
}

function settingsOf(track: UiSound, isAudible: boolean): Float64Array {
    const all = new Float64Array(SETTINGS), { synth, filter, drive } = track.variant, put = (name: ParameterName, value: number) => { all[P[name]] = value; };
    const variants = [synth, filter, drive, 'env-amp', 'env-filter', 'lfo-1', 'lfo-2', 'track', ...Array.from({ length: PADS }, (_, pad) => `drum-${pad}`)];
    for (const id of variants) for (let knob = 0; knob < 4; knob++) all[settingFor(track, id, knob)] = valueOf(id, knob, track.values[id][knob], track);
    for (let pad = 0; pad < PADS; pad++) all[FIRST_PAD_SETTING + pad * PAD_SETTINGS + 4] = track.alts[`drum-${pad}`][0];
    track.values.pads.forEach((send, at) => { all[padSetting(at)] = send; });
    track.values.padLevels.forEach((level, pad) => { all[FIRST_PAD_SETTING + pad * PAD_SETTINGS + PAD_LEVEL] = levelInDb(level); });
    ['lfo-1', 'lfo-2'].forEach((id, which) => {
        [, all[lfoSetting(which, LFO.sync)], all[lfoSetting(which, LFO.mode)]] = track.alts[id];
    });
    all[TOUCH_MODE] = track.alts.matrix[0];
    track.values.matrix.forEach((amount, at) => { all[FIRST_AMOUNT + at] = valueOf('matrix', at, amount); });
    for (let column = 0; column < COLUMNS; column++) all.set(columnOf(track, track.values.columns[column]), FIRST_COLUMN + column * COLUMN_SETTINGS);
    put('source', SOURCE[track.source]);
    put('synth', SYNTH[synth as keyof typeof SYNTH] ?? SYNTH.analog);
    put('filterType', FILTERS.indexOf(filter));
    put('filterFollow', track.alts[filter][0]);
    put('driveType', DRIVE_NAMES.findIndex(name => drive === `drive-${name}`));
    put('driveAfter', track.alts[drive][0]);
    const [ampAttack, ampDecay, , ampRelease] = track.alts['env-amp'], [modAttack, modDecay, , modRelease] = track.alts['env-filter'];
    put('ampAttackCurve', ampAttack);
    put('ampDecayCurve', ampDecay);
    put('ampReleaseCurve', ampRelease);
    put('modAttackCurve', modAttack);
    put('modDecayCurve', modDecay);
    put('modReleaseCurve', modRelease);
    put('audible', isAudible ? 1 : 0);
    return all;
}

/* ---------- Steps ---------- */

function conditionOf(text: string): Condition {
    if (text === 'First') return { every: 0, on: 1 };
    if (text === 'Not first') return { every: 0, on: 0 };
    const [on, every] = text.split(':').map(Number);
    return every ? { every, on } : { every: 1, on: 1 };
}

/** The engine knows the sounds by number. One it has not heard of yet gets the next */
const soundNumbers = new Map<string, number>();
function soundNumber(id: string): number {
    const number = soundNumbers.get(id) ?? soundNumbers.size + 1;
    soundNumbers.set(id, number);
    return number;
}

function stepOf(track: UiTrack, step: UiStep): Step {
    /* Locks change the sound that plays, so a step with its own sound locks the knobs of that one */
    const guest = step.sound ? state.sounds[step.sound] : undefined, played = guest ?? track;
    const locks: Lock[] = Object.entries(step.locks).flatMap(([variant, knobs]) => knobs.flatMap((lock, knob) => {
        const setting = lock ? settingFor(played, variant, knob) : -1;
        /* A send of the whole track, locked before each drum had its own: it means the drums on this step */
        if (lock && track.source === 'drum' && variant === 'track' && knob >= 2) return step.notes.map(({ note }) => ({ setting: padSetting(note - FIRST_PAD_NOTE + (knob - 2) * PADS), value: lock.v, glide: lock.glide }));
        return lock && setting >= 0 ? [{ setting, value: valueOf(variant, knob, lock.v, played), glide: lock.glide }] : [];
    }));
    return { notes: step.notes, repeats: step.ratchet, chance: step.chance / 100, condition: conditionOf(step.condition), locks, sound: guest ? soundNumber(step.sound!) : 0 };
}

/* ---------- The bridge itself ---------- */

const REMEMBERED_STEPS = 256;
/** Empty tape kept ready, in pages of about 0.7 seconds, and how often it is topped up */
const PAGES_READY = 12, PAGES_READY_RECORDING = 72, TOP_UP_EVERY = 100;
/** The most tape there may be: 3200 pages are 400 MB, or six tracks of six minutes */
const MOST_PAGES = 3200;

/** What to write to a file. "track" is -1 for the mix */
export interface MixdownRequest {
    files: { name: string; track: number }[];
    part: 'loop' | 'whole';
    depth: 16 | 24;
}
/** How quickly the two clocks of the browser, that of the page and that of the sound, are taken to drift apart, and
    from how many milliseconds on it is no drift but another way out, such as headphones that were just plugged in */
const DRIFT = .05, NEW_OUTPUT = 40;

type Status = Extract<FromEngine, { type: 'status' }>;

class Sound {
    /** Why there is no sound, in plain words, or empty */
    problem = '';
    /** The peak of each track, and its two sides */
    levels: number[] = new Array(TRACKS).fill(0);
    sides: number[] = new Array(TRACKS * 2).fill(0);
    /** What the VU meters read, left and right, and how far the limiter turns the mix down (1 is not at all) */
    loudness: number[] = [0, 0];
    limiter = 1;
    /** The filter and the waves as the engine makes them, for their pictures */
    readonly filter = { curveOf: (id: string, slope: number, cutoff: number, resonance: number) => filterCurve(FILTERS.indexOf(id), slope, cutoff, resonance), reach: ENVELOPE_REACH };
    readonly lfo = { waveAt, fadeAt, lengthOf, restOf };
    /** The newest pattern the engine went to, and the position where it began */
    arrived: { number: number; start: number } | null = null;

    private context: AudioContext | null = null;
    private port: MessagePort | null = null;
    private status: Status | null = null;
    /** Counts restarts, so that news from before a restart can be told apart */
    private run = 0;
    private complained = false;
    private wasCounting = false;
    private wasPlaying = false;
    /** What the engine was last told, by subject */
    private readonly told = new Map<string, string>();
    private readonly toldSettings: Float64Array[] = Array.from({ length: TRACKS }, () => new Float64Array(SETTINGS).fill(NaN));
    /** Which track each held note was started on. The track may have changed since */
    private readonly heldOn = new Map<number, number>();
    private readonly stepAt = new Int32Array(REMEMBERED_STEPS).fill(-1);
    private readonly stepPlayed = new Uint8Array(REMEMBERED_STEPS);
    /** The last message about each subject, so that a mixdown can start from the same place */
    private readonly current = new Map<string, ToEngine>();
    /** Counts the times the interface moved the tape. tapePosition is where the bridge last put it */
    private seek = 0;
    private tapePosition = 0;
    /** All jumps made while playing, added up, in samples */
    private skipped = 0;
    private newestTake = 0;
    private readonly takes = new Set<number>();
    private toppedUpAt = 0;
    private worker: Worker | null = null;
    /** The time on the page's clock when the audio clock is at 0, in ms, as you hear it. NaN until it is known */
    private pageOffset = NaN;
    private readonly clockIn = new ClockReader();
    private following = false;
    private clockOut: { sender: ClockSender; listener: ClockListener }[] = [];

    constructor() {
        this.prepare().catch(error => { this.problem = `Sound could not start: ${error.message}`; });
        /* Browsers keep sound off until the first key press or tap. Several kinds, because
           an iPad accepts only the end of a tap */
        for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) addEventListener(type, () => this.wake(), true);
    }

    get running(): boolean {
        return this.context?.state === 'running' && this.status !== null;
    }

    /** Loads the engine right away, so that the first note does not have to wait for it */
    private async prepare(): Promise<void> {
        if (!window.isSecureContext || typeof AudioWorkletNode === 'undefined') {
            this.problem = 'Sound needs a secure page (https or localhost)';
            return;
        }
        const context = new AudioContext({ latencyHint: 'interactive' });
        this.context = context;
        /* Without this, an iPhone or iPad with its silent switch on plays nothing */
        const session = (navigator as { audioSession?: { type: string } }).audioSession;
        if (session) session.type = 'playback';
        await context.audioWorklet.addModule('engine.js');
        const node = new AudioWorkletNode(context, 'humdrum', { numberOfInputs: 0, outputChannelCount: [2] });
        node.onprocessorerror = () => { this.problem = 'The sound engine stopped. Reload the page'; };
        node.connect(context.destination);
        this.port = node.port;
        this.port.onmessage = ({ data }: MessageEvent<FromEngine>) => this.hear(data);
        /* Record may be the very first button pressed, so there must be tape from the start */
        this.sendPages(PAGES_READY);
        this.sync();
    }

    private wake(): void {
        if (this.problem && !this.complained) {
            this.complained = true;
            toast(this.problem);
        }
        if (this.context && this.context.state !== 'running') this.context.resume().catch(() => { /* not allowed yet; the next tap tries again */ });
    }

    private hear(message: FromEngine): void {
        if (message.type === 'step') {
            if (message.run !== this.run) return;
            this.stepAt[message.position % REMEMBERED_STEPS] = message.position;
            this.stepPlayed[message.position % REMEMBERED_STEPS] = message.played;
            if (message.number !== this.arrived?.number || message.start !== this.arrived.start) this.arrived = { number: message.number, start: message.start };
            return;
        }
        if (message.type === 'takes') {
            this.newestTake = Math.max(this.newestTake, ...message.takes);
            message.takes.forEach(take => { if (take) this.takes.add(take); });
            addTakes(message.from, message.to, message.takes);
            return;
        }
        this.sides = message.levels;
        this.levels = this.levels.map((_, i) => Math.max(message.levels[i * 2], message.levels[i * 2 + 1]));
        this.loudness = message.loudness;
        this.limiter = message.limiter;
        this.status = message;
        this.topUp(message);
        this.compareClocks();
        this.sendClock(message);
        if (message.tape.seek !== this.seek) return;
        if (state.tape.playing && message.tape.atEnd) tapeStopped('end');
        else if (state.tape.recording && message.tape.full && this.isFull(message.tape)) tapeStopped('full');
        else if (!state.tape.playing && message.tape.speed === 0 && this.showHead(message.tape.head)) wake();
    }

    /* ---------- Telling the engine ---------- */

    /** Sends whatever changed since last time */
    sync(): void {
        if (!this.port) return;
        for (const [id, sound] of Object.entries(state.sounds)) {
            const number = soundNumber(id);
            if (!this.current.has(`sound ${number}`)) this.tell(`sound ${number}`, { type: 'sound', number, settings: [...settingsOf(sound, true)] });
        }
        state.tracks.forEach((track, index) => this.syncTrack(track, index));
        const waiting = waitingSteps();
        this.tell('nextPattern', { type: 'nextPattern', number: state.nextPattern?.number ?? 0, tracks: waiting ? waiting.map((steps, i) => steps.map(step => stepOf(state.tracks[i], step))) : [] });
        (['fx1', 'fx2'] as const).forEach((page, slot) => {
            const { variant, values, alts } = state.shared, id = variant[page], kind = EFFECT[id.split('-')[1] as keyof typeof EFFECT] ?? EFFECT.none;
            const knobs: [number, number, number] = [valueOf(id, 0, values[id][0]), valueOf(id, 1, values[id][1]), valueOf(id, 2, values[id][2])];
            this.tell(page, { type: 'effect', slot, settings: { kind, knobs, sync: alts[id][0] === 1 } });
        });
        state.clips.forEach((_, track) => {
            const { reversed, loop } = laneOf(track), [from, to] = loop ?? [0, 0];
            this.tell(`lane ${track}`, { type: 'lane', track, lane: { reversed, loopFrom: from * this.rate, loopTo: to * this.rate } });
        });
        state.clips.forEach((clips, track) => this.tell(`clips ${track}`, { type: 'clips', track, clips, heard: this.newestTake }));
        this.forgetTakes();
        this.tell('tempo', { type: 'tempo', bpm: state.bpm, swing: toReal(SWING, state.swing) / 100, beatsInBar: state.signature[0], click: state.click });
        this.syncTransport();
    }

    private syncTrack(track: UiTrack, index: number): void {
        const now = settingsOf(track, audible(index)), before = this.toldSettings[index], changes: [number, number][] = [];
        now.forEach((value, setting) => { if (value !== before[setting]) changes.push([setting, value]); });
        if (changes.length) this.send({ type: 'settings', track: index, changes });
        this.toldSettings[index] = now;
        const { voices, unison, detune, spread } = track.stack;
        this.tell(`voices ${index}`, { type: 'voices', track: index, voices, unison, detune, spread: spread / 100 });
        this.tell(`pattern ${index}`, { type: 'pattern', track: index, number: change.number, steps: track.steps.map(step => stepOf(track, step)) });
    }

    private syncTransport(): void {
        const pattern = state.pattern.playing, clock = pattern || state.tape.playing || state.click;
        const restart = (pattern && !this.wasPlaying) || (clock && !this.wasCounting);
        if (restart) {
            this.run++;
            this.arrived = null;
        }
        this.wasPlaying = pattern;
        this.wasCounting = clock;
        this.tell('transport', { type: 'transport', clock, pattern, recording: pattern && state.pattern.recording, restart, run: this.run, tape: this.tapeSettings() });
    }

    /* ---------- Tape ---------- */

    /** Samples a second. Clips are measured in samples */
    get rate(): number {
        return this.context?.sampleRate ?? 48000;
    }

    private tapeSettings(): TapeSettings {
        const { rate } = this, [position, speed] = state.shared.values.tape, loop = loopSeconds() ?? [0, 0], { playing, recording } = state.tape;
        if (position !== this.tapePosition) {
            this.tapePosition = position;
            this.seek++;
        }
        let tracks = 0;
        if (recording) for (const track of state.selected) tracks |= 1 << track;
        return {
            playing,
            recording: tracks,
            speed: this.tapeSpeed(speed),
            bpm: state.tapeBpm,
            loopFrom: loop[0] * rate,
            loopTo: loop[1] * rate,
            end: TAPE_SECONDS * rate,
            bar: barSeconds() * rate,
            seek: this.seek,
            head: position * TAPE_SECONDS * rate,
            skipped: this.skipped,
        };
    }

    /** Jumps while the tape plays, without losing the beat */
    skip(seconds: number): void {
        this.skipped += seconds * this.rate;
    }

    /** Where a track is that goes its own way, in seconds, or null */
    placeOf(track: number): number | null {
        const place = this.status?.tape.places[track] ?? -1;
        return place < 0 ? null : place / this.rate;
    }

    private tapeSpeed(position: number): number {
        return valueOf('tape', 1, position) * (state.shared.alts.tape[1] ? -1 : 1);
    }

    /** Sends new empty tape before the engine runs out */
    private topUp({ tape }: Status): void {
        const wanted = state.tape.recording ? PAGES_READY_RECORDING : PAGES_READY, now = performance.now();
        if (tape.spare >= wanted || this.isFull(tape) || now - this.toppedUpAt < TOP_UP_EVERY) return;
        this.toppedUpAt = now;
        this.sendPages(wanted - tape.spare);
    }

    private isFull({ spare, used }: Status['tape']): boolean {
        return spare + used >= MOST_PAGES;
    }

    private sendPages(count: number): void {
        const pages = Array.from({ length: count }, () => new Int16Array(PAGE_SIZE));
        this.port?.postMessage({ type: 'pages', pages } satisfies ToEngine, pages.map(page => page.buffer));
    }

    /** Lets go of recordings that neither the tape nor undo can bring back */
    private forgetTakes(): void {
        if (!this.takes.size) return;
        const inUse = takesInUse(), gone = [...this.takes].filter(take => !inUse.has(take));
        if (!gone.length) return;
        gone.forEach(take => this.takes.delete(take));
        this.send({ type: 'forget', takes: gone });
    }

    /** Returns whether the head on the screen moved */
    private showHead(cell: number): boolean {
        const position = Math.min(1, Math.max(0, cell / this.rate / TAPE_SECONDS));
        if (position === this.tapePosition && position === state.shared.values.tape[0]) return false;
        /* The interface has just moved the head, and the engine is about to hear of it */
        if (state.shared.values.tape[0] !== this.tapePosition) return false;
        this.tapePosition = state.shared.values.tape[0] = position;
        return true;
    }

    /** Moves the head on the screen to where you hear it */
    followTape(): void {
        const { status, rate } = this;
        if (!status || !this.running || status.tape.seek !== this.seek || !state.tape.playing) return;
        const { head, speed, sinceJump, looped } = status.tape, loop = loopSeconds(), passed = (this.heardTime() - status.time) * rate;
        if (speed === 0) return;
        let now = head + speed * passed;
        if (loop) {
            const [from, to] = [loop[0] * rate, loop[1] * rate], length = to - from;
            if (passed > 0 && speed > 0 && head < to && now >= to) now -= length;
            else if (passed > 0 && speed < 0 && head > from && now <= from) now += length;
            else if (-passed > sinceJump && looped) now += Math.sign(speed) * length;
        }
        if (-passed > sinceJump && !looped) now = head - speed * sinceJump;
        this.showHead(now);
    }

    /** What is being recorded, in samples along the tape, or null */
    recordingFrom(): number | null {
        const tape = this.status?.tape;
        return tape?.recording && state.tape.recording ? tape.passFrom : null;
    }

    /** Whether the pattern of this track rests because the tape plays it */
    onTape(track: number): boolean {
        return this.running && ((this.status?.tape.covered ?? 0) >> track & 1) === 1;
    }

    /** How full the tape is, 0 to 1 */
    get tapeUsed(): number {
        return (this.status?.tape.used ?? 0) / MOST_PAGES;
    }

    /* ---------- Files ---------- */

    /** Plays everything again, faster than real time, into a file. The music goes on meanwhile */
    mixdown({ files, part, depth }: MixdownRequest, progress: (share: number) => void): Promise<Blob> {
        this.cancelMixdown();
        this.sync();
        const { rate, port } = this, { port1, port2 } = new MessageChannel(), settings = this.toldSettings.map((all, track): ToEngine => ({ type: 'settings', track, changes: [...all].map((value, i): [number, number] => [i, value]) }));
        const messages = [...settings, ...[...this.current].filter(([subject]) => subject !== 'transport' && subject !== 'nextPattern').map(([, message]) => message)];
        const lastClip = Math.max(0, ...state.clips.flat().map(clip => clip.to)), loop = loopSeconds() ?? [0, TAPE_SECONDS];
        const [from, to] = part === 'loop' || !lastClip ? loop.map(seconds => seconds * rate) : [0, lastClip];
        const worker = this.worker = new Worker('mixdown.js');
        port?.postMessage({ type: 'library', port: port1 } satisfies ToEngine, [port1]);
        const job: MixdownJob = { rate, depth, files, messages, from, to, loop: part === 'loop', bpm: state.bpm, tapeBpm: state.tapeBpm, speed: this.tapeSpeed(state.shared.values.tape[1]), library: port2 };
        worker.postMessage(job, [port2]);
        return new Promise<Blob>((resolve, reject) => {
            worker.onmessage = ({ data }: MessageEvent<MixdownNews>) => { if (data.file) resolve(data.file); else progress(data.progress); };
            worker.onerror = event => reject(new Error(event.message || 'the file could not be made'));
        }).finally(() => { if (this.worker === worker) this.cancelMixdown(); });
    }

    cancelMixdown(): void {
        this.worker?.terminate();
        this.worker = null;
    }

    /* ---------- Sending ---------- */

    private tell(subject: string, message: ToEngine): void {
        const text = JSON.stringify(message.type === 'transport' ? { ...message, restart: false } : message);
        if (this.told.get(subject) === text) return;
        this.told.set(subject, text);
        this.current.set(subject, message);
        this.send(message);
    }

    private send(message: ToEngine): void {
        this.port?.postMessage(message);
    }

    /** delay is in seconds, for strummed chords */
    noteOn(track: number, note: number, velocity: number, delay = 0): void {
        this.heldOn.set(note, track);
        this.send({ type: 'noteOn', track, note, velocity, delay });
    }

    noteOff(note: number): void {
        const track = this.heldOn.get(note);
        if (track === undefined) return;
        this.heldOn.delete(note);
        this.send({ type: 'noteOff', track, note });
    }

    /** The modulation wheel, and pressure on one key, or on all when "note" is -1. Both 0 to 1 */
    wheel(track: number, value: number): void {
        this.send({ type: 'wheel', track, value });
    }

    touch(track: number, note: number, value: number): void {
        this.send({ type: 'touch', track, note, value });
    }

    /** What the LFOs of a track are doing as you hear it, or null without sound. "now" is a time in seconds,
        "turns" how far the ones that run on have come, "age" how long the newest note has sounded, or below 0 */
    motion(track: number): { now: number; turns: number[]; age: number; serial: number } | null {
        const { status } = this;
        if (!status || !this.running) return null;
        const at = track * 6, now = this.heardTime(), passed = now - status.time, [one, two, , , age, serial] = status.lfos.slice(at, at + 6);
        return { now, turns: [one, two].map((turns, i) => turns + passed * this.lfoSpeed(track, i)), age: age < 0 ? -1 : Math.max(0, age + passed), serial };
    }

    /** Turns per second */
    private lfoSpeed(track: number, which: number): number {
        const settings = this.toldSettings[track];
        return settings[lfoSetting(which, LFO.rate)] * (settings[lfoSetting(which, LFO.sync)] ? state.bpm / 60 : 1);
    }

    /** The pitch wheel, in semitones */
    bend(track: number, value: number): void {
        this.send({ type: 'bend', track, value });
    }

    /* ---------- MIDI clock ---------- */

    /** Counts the starts from the first beat */
    get starts(): number {
        return this.run;
    }

    /** The tempo of the clock that comes in, or 0 while it is unknown */
    get clockBpm(): number {
        return this.clockIn.bpm;
    }

    /** One tick of another device, at a time on the page's clock. "beat" is where in the song it is, or -1.
        "late" is how many ms after its ticks the device sounds: we play that much later too */
    followTick(time: number, beat: number, late: number): void {
        this.clockIn.tick(time);
        this.following = true;
        if (Number.isNaN(this.pageOffset)) return;
        this.send({ type: 'follow', bpm: this.clockIn.bpm || state.bpm, beat, time: (this.clockIn.time + late - this.pageOffset) / 1000 });
    }

    stopFollowing(): void {
        if (!this.following) return;
        this.following = false;
        this.send({ type: 'follow', bpm: 0, beat: -1, time: 0 });
    }

    /** Hands our own clock to these devices, each message with the time it is due on the page's clock. None turns it off.
        Each has a sender of its own, because a device that sounds late gets its ticks earlier than the others */
    clockTo(listeners: ClockListener[]): void {
        for (const { sender } of this.clockOut) sender.stop(performance.now());
        this.clockOut = listeners.map(listener => ({ listener, sender: new ClockSender((message, time) => listener.send(message, time)) }));
    }

    /** The engine's reports set the pace here, so a hidden page keeps time too. Its timers would not */
    private sendClock(status: Status): void {
        if (!this.clockOut.length || Number.isNaN(this.pageOffset) || status.run !== this.run) return;
        const playing = state.pattern.playing || state.tape.playing, bpm = this.following && this.clockIn.bpm || state.bpm;
        const time = this.pageOffset + status.time * 1000, now = performance.now();
        for (const { sender, listener } of this.clockOut) sender.update({ playing, run: status.run, beat: status.beat, bpm, time: time - listener.late(), now });
    }

    private compareClocks(): void {
        if (this.context?.state !== 'running') return;
        const offset = performance.now() - this.heardTime() * 1000;
        this.pageOffset = Math.abs(offset - this.pageOffset) < NEW_OUTPUT ? this.pageOffset + (offset - this.pageOffset) * DRIFT : offset;
    }

    allNotesOff(): void {
        this.heldOn.clear();
        this.send({ type: 'allNotesOff' });
    }

    /* ---------- What is being heard right now ---------- */

    /** The moment on the audio clock that is leaving the speaker now */
    private heardTime(): number {
        const context = this.context as AudioContext, stamp = context.getOutputTimestamp?.();
        if (stamp?.contextTime && stamp.performanceTime) return stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000;
        return context.currentTime - (context.outputLatency || context.baseLatency || 0);
    }

    /** The beat you hear, or null while the engine is not in charge of the time */
    beat(): number | null {
        const { status } = this;
        if (!status || !this.running) return null;
        if (status.run !== this.run) return 0;
        return Math.max(0, status.beat + (this.heardTime() - status.time) * state.bpm / 60);
    }

    /** Whether a track sounded on a step, or null if the engine has not said */
    played(position: number, track: number): boolean | null {
        const at = position % REMEMBERED_STEPS;
        return this.running && this.stepAt[at] === position ? (this.stepPlayed[at] >> track & 1) === 1 : null;
    }

    /** One line for the debug view */
    describe(): string {
        if (this.problem) return this.problem;
        const { context, status } = this;
        if (!context || !status || !this.running) return 'waiting for the first tap or key';
        const delay = ((context.outputLatency || context.baseLatency || 0) * 1000).toFixed(0);
        return `${(status.load * 100).toFixed(0)}% load, ${status.voices} voices, ${delay} ms to the speaker, ${context.sampleRate / 1000} kHz${status.limiter < .99 ? ', limiting' : ''}, tape ${(this.tapeUsed * 100).toFixed(0)}% full`;
    }
}

(globalThis as { sound?: Sound }).sound = new Sound();
