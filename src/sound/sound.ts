/* The bridge between the interface and the audio engine.

   The interface owns all settings. After every change it calls sync(), which works out
   what the engine needs to hear about and sends only that. Nothing here makes sound or
   keeps time; it also reports back what is being heard right now, for the lights. */

import { DRIVE_NAMES, EFFECT, FIRST_PAD_SETTING, P, PADS, PAD_SETTINGS, SETTINGS, SOURCE, SYNTH, TRACKS, type ParameterName } from '../engine/parameters.ts';
import type { Condition, FromEngine, Lock, Step, ToEngine } from '../engine/messages.ts';

/* ---------- What the interface looks like from here ---------- */

interface UiParameter {
    unit: string;
}
interface UiStep {
    notes: { note: number; velocity: number; length: number }[];
    ratchet: number;
    chance: number;
    condition: string;
    locks: Record<string, ({ v: number; glide: boolean } | null)[]>;
}
interface UiTrack {
    source: 'synth' | 'drum';
    variant: Record<string, string>;
    values: Record<string, number[]>;
    alts: Record<string, number[]>;
    steps: UiStep[];
}
interface UiState {
    tracks: UiTrack[];
    shared: Pick<UiTrack, 'variant' | 'values' | 'alts'>;
    bpm: number;
    swing: number;
    signature: [number, number];
    click: boolean;
    pattern: { playing: boolean; recording: boolean };
    tape: { playing: boolean };
}
declare const state: UiState;
declare const PAGES: Record<string, { variants: Record<string, { params: (UiParameter | null)[] }> }>;
declare const SWING: UiParameter;
declare function toReal(parameter: UiParameter, unit: number): number;
declare function audible(track: number): boolean;
declare function toast(text: string): void;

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
function valueOf(variant: string, knob: number, position: number): number {
    const parameter = parametersFor(variant)[knob];
    if (!parameter) return 0;
    const real = toReal(parameter, position);
    return parameter.unit === '%' ? real / 100 : real;
}

/** The engine setting behind a knob, or -1 if this track does not use it at the moment */
function settingFor(track: UiTrack, variant: string, knob: number): number {
    if (variant.startsWith('drum-')) return FIRST_PAD_SETTING + Number(variant.slice(5)) * PAD_SETTINGS + knob;
    if (variant in KNOBS) return P[KNOBS[variant][knob]];
    const page = ['synth', 'filter', 'drive'].find(id => track.variant[id] === variant);
    return page ? P[KNOBS[page][knob]] : -1;
}

function settingsOf(track: UiTrack, index: number): Float64Array {
    const all = new Float64Array(SETTINGS), { synth, filter, drive } = track.variant, put = (name: ParameterName, value: number) => { all[P[name]] = value; };
    const variants = [synth, filter, drive, 'env-amp', 'env-filter', 'track', ...Array.from({ length: PADS }, (_, pad) => `drum-${pad}`)];
    for (const id of variants) for (let knob = 0; knob < 4; knob++) all[settingFor(track, id, knob)] = valueOf(id, knob, track.values[id][knob]);
    put('source', SOURCE[track.source]);
    put('synth', SYNTH[synth as keyof typeof SYNTH] ?? SYNTH.analog);
    put('filterType', FILTERS.indexOf(filter));
    put('filterFollow', track.alts[filter][0]);
    put('filterEnvelopeDown', track.alts[filter][3]);
    put('driveType', DRIVE_NAMES.findIndex(name => drive === `drive-${name}`));
    put('driveAfter', track.alts[drive][0]);
    const [ampAttack, ampDecay, , ampRelease] = track.alts['env-amp'], [modAttack, modDecay, , modRelease] = track.alts['env-filter'];
    put('ampAttackCurve', ampAttack);
    put('ampDecayCurve', ampDecay);
    put('ampReleaseCurve', ampRelease);
    put('modAttackCurve', modAttack);
    put('modDecayCurve', modDecay);
    put('modReleaseCurve', modRelease);
    put('audible', audible(index) ? 1 : 0);
    return all;
}

/* ---------- Steps ---------- */

function conditionOf(text: string): Condition {
    if (text === 'First') return { every: 0, on: 1 };
    if (text === 'Not first') return { every: 0, on: 0 };
    const [on, every] = text.split(':').map(Number);
    return every ? { every, on } : { every: 1, on: 1 };
}

function stepOf(track: UiTrack, step: UiStep): Step {
    const locks: Lock[] = Object.entries(step.locks).flatMap(([variant, knobs]) => knobs.flatMap((lock, knob) => {
        const setting = lock ? settingFor(track, variant, knob) : -1;
        return lock && setting >= 0 ? [{ setting, value: valueOf(variant, knob, lock.v), glide: lock.glide }] : [];
    }));
    return { notes: step.notes, repeats: step.ratchet, chance: step.chance / 100, condition: conditionOf(step.condition), locks };
}

/* ---------- The bridge itself ---------- */

const REMEMBERED_STEPS = 256;
type Status = Extract<FromEngine, { type: 'status' }>;

class Sound {
    /** Why there is no sound, in plain words, or empty */
    problem = '';
    levels: number[] = new Array(TRACKS).fill(0);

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
            return;
        }
        this.levels = message.levels;
        this.status = message;
    }

    /* ---------- Telling the engine ---------- */

    /** Sends whatever changed since last time */
    sync(): void {
        if (!this.port) return;
        state.tracks.forEach((track, index) => this.syncTrack(track, index));
        (['fx1', 'fx2'] as const).forEach((page, slot) => {
            const { variant, values, alts } = state.shared, id = variant[page], kind = EFFECT[id.split('-')[1] as keyof typeof EFFECT] ?? EFFECT.none;
            const knobs: [number, number, number] = [valueOf(id, 0, values[id][0]), valueOf(id, 1, values[id][1]), valueOf(id, 2, values[id][2])];
            this.tell(page, { type: 'effect', slot, settings: { kind, knobs, sync: alts[id][0] === 1 } });
        });
        this.tell('tempo', { type: 'tempo', bpm: state.bpm, swing: toReal(SWING, state.swing) / 100, beatsInBar: state.signature[0], click: state.click });
        this.syncTransport();
    }

    private syncTrack(track: UiTrack, index: number): void {
        const now = settingsOf(track, index), before = this.toldSettings[index], changes: [number, number][] = [];
        now.forEach((value, setting) => { if (value !== before[setting]) changes.push([setting, value]); });
        if (changes.length) this.send({ type: 'settings', track: index, changes });
        this.toldSettings[index] = now;
        this.tell(`pattern ${index}`, { type: 'pattern', track: index, steps: track.steps.map(step => stepOf(track, step)) });
    }

    private syncTransport(): void {
        const pattern = state.pattern.playing, clock = pattern || state.tape.playing || state.click;
        const restart = (pattern && !this.wasPlaying) || (clock && !this.wasCounting);
        if (restart) this.run++;
        this.wasPlaying = pattern;
        this.wasCounting = clock;
        this.tell('transport', { type: 'transport', clock, pattern, recording: pattern && state.pattern.recording, restart, run: this.run });
    }

    private tell(subject: string, message: ToEngine): void {
        const text = JSON.stringify(message.type === 'transport' ? { ...message, restart: false } : message);
        if (this.told.get(subject) === text) return;
        this.told.set(subject, text);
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
        return `${(status.load * 100).toFixed(0)}% load, ${status.voices} voices, ${delay} ms to the speaker, ${context.sampleRate / 1000} kHz${status.limiter < .99 ? ', limiting' : ''}`;
    }
}

(globalThis as { sound?: Sound }).sound = new Sound();
