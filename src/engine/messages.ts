/* What the interface and the audio thread say to each other. */

export interface Note {
    note: number;
    velocity: number;
    /** Part of the step it sounds for, 0 to 1 */
    length: number;
}

/** A setting that one step changes. "glide" slides there during the step */
export interface Lock {
    setting: number;
    value: number;
    glide: boolean;
}

/** Plays on pass "on" of every "every". When every is 0: on 1 is the first pass only, on 0 all but the first */
export interface Condition {
    every: number;
    on: number;
}

export interface Step {
    notes: Note[];
    repeats: number;
    /** 0 to 1 */
    chance: number;
    condition: Condition;
    locks: Lock[];
}

/** A send effect: what it is and its three knobs */
export interface EffectSettings {
    kind: number;
    knobs: [number, number, number];
    sync: boolean;
}

export type ToEngine =
    | { type: 'settings'; track: number; changes: [setting: number, value: number][] }
    | { type: 'pattern'; track: number; steps: Step[] }
    | { type: 'effect'; slot: number; settings: EffectSettings }
    | { type: 'tempo'; bpm: number; swing: number; beatsInBar: number; click: boolean }
    /** "clock" counts beats. The pattern plays only while "pattern" is on. "restart" goes back to the
        first beat. "run" comes back in every report, to tell news from before a restart apart */
    | { type: 'transport'; clock: boolean; pattern: boolean; recording: boolean; restart: boolean; run: number }
    /** "delay" is in seconds, for strummed chords */
    | { type: 'noteOn'; track: number; note: number; velocity: number; delay: number }
    | { type: 'noteOff'; track: number; note: number }
    | { type: 'allNotesOff' };

export type FromEngine =
    /** Sent about 45 times a second. "time" is the audio clock when "beat" was true */
    | { type: 'status'; time: number; beat: number; levels: number[]; load: number; voices: number; limiter: number; run: number }
    /** A step began. "played" has one bit for each track that sounded */
    | { type: 'step'; position: number; played: number; run: number };
