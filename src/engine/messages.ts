/* What the interface and the audio thread say to each other. */

export interface Note {
    note: number;
    velocity: number;
    /** How long it sounds, in steps. More than 1 holds it over the steps after its own */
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
    /** The number of another sound for this step, see the "sound" message. Without it, or with 0, the track's own */
    sound?: number;
}

/** A send effect: what it is and its three knobs */
export interface EffectSettings {
    kind: number;
    knobs: [number, number, number];
    sync: boolean;
}

/** One recorded take on a track, and the stretch of tape it covers, in samples along the tape */
export interface Clip {
    take: number;
    from: number;
    to: number;
    /** How far it has been moved from where it was recorded. Several clips can play the same take */
    shift?: number;
}

/** How one track goes its own way: backwards, or round a loop of its own. No loop when both are the same */
export interface Lane {
    reversed: boolean;
    loopFrom: number;
    loopTo: number;
}

export interface TapeSettings {
    playing: boolean;
    /** Tracks to record, one bit each */
    recording: number;
    /** 1 follows the song's tempo. Negative runs backwards */
    speed: number;
    /** The tempo the tape was recorded at */
    bpm: number;
    /** The loop, in samples along the tape. No loop when both are the same */
    loopFrom: number;
    loopTo: number;
    /** Length of the whole tape */
    end: number;
    /** Length of a bar. A tape that starts while the pattern runs joins in at the same place in the bar */
    bar: number;
    /** When this number changes, the head moves to "head" */
    seek: number;
    head: number;
    /** All jumps so far added up, in samples along the tape. When it changes, the head jumps by the difference.
        That keeps the beat, which moving to "head" would not, as the interface knows the head only roughly */
    skipped: number;
}

export type ToEngine =
    /** A sound that steps can play instead of their track's own: every setting, in order. It never changes */
    | { type: 'sound'; number: number; settings: number[] }
    /** Voices of a synth track: how many, how many of them play each note, cents from the middle to the outermost, and 0 to 1 */
    | { type: 'voices'; track: number; voices: number; unison: number; detune: number; spread: number }
    | { type: 'settings'; track: number; changes: [setting: number, value: number][] }
    /** "number" counts pattern changes. Steps that belong to an older one come too late and are left out */
    | { type: 'pattern'; track: number; number: number; steps: Step[] }
    /** The pattern to go to when the longest track reaches its end: the steps of every track. No tracks takes it back */
    | { type: 'nextPattern'; number: number; tracks: Step[][] }
    | { type: 'effect'; slot: number; settings: EffectSettings }
    | { type: 'tempo'; bpm: number; swing: number; beatsInBar: number; click: boolean }
    /** "clock" counts beats. The pattern plays only while "pattern" is on. "restart" goes back to the
        first beat. "run" comes back in every report, to tell news from before a restart apart */
    | { type: 'transport'; clock: boolean; pattern: boolean; recording: boolean; restart: boolean; run: number; tape: TapeSettings }
    /** "delay" is in seconds, for strummed chords */
    | { type: 'noteOn'; track: number; note: number; velocity: number; delay: number }
    | { type: 'noteOff'; track: number; note: number }
    | { type: 'allNotesOff' }
    /** The modulation wheel, and pressure on the keys: "note" is one key, or -1 for all. Both 0 to 1 */
    | { type: 'wheel'; track: number; value: number }
    | { type: 'touch'; track: number; note: number; value: number }
    /** The pitch wheel, in semitones. It bends every synth note of the track */
    | { type: 'bend'; track: number; value: number }
    /** Another device keeps the time: its tempo, and the beat it was on at "time", in seconds on the audio clock.
        A beat below 0 means only the tempo is known. A tempo of 0 stops following */
    | { type: 'follow'; bpm: number; beat: number; time: number }
    /** "heard" is the newest take the interface knows of */
    | { type: 'clips'; track: number; clips: Clip[]; heard: number }
    | { type: 'lane'; track: number; lane: Lane }
    /** Empty tape, ready to record on */
    | { type: 'pages'; pages: Int16Array[] }
    /** Takes that can no longer be undone or played */
    | { type: 'forget'; takes: number[] }
    /** A line for others, such as the mixdown, to ask for copies of recorded pages */
    | { type: 'library'; port: MessagePort };

export interface PageRequest {
    take: number;
    pages: number[];
}
export interface PageReply {
    take: number;
    pages: { page: number; data: Int16Array }[];
}

/** The tape as it was at the time of a report */
export interface TapeStatus {
    /** Where the head was, how fast it moved, in cells per sample, and where this pass began */
    head: number;
    speed: number;
    passFrom: number;
    recording: boolean;
    /** Samples since the head last jumped, and whether that was the loop going round */
    sinceJump: number;
    looped: boolean;
    seek: number;
    atEnd: boolean;
    full: boolean;
    /** Empty pages waiting, and pages with sound on them */
    spare: number;
    used: number;
    /** Tracks whose pattern rests because the tape plays, one bit each */
    covered: number;
    /** Where each track is that goes its own way, or -1 for those that follow the head */
    places: number[];
}

export type FromEngine =
    /** Sent about 45 times a second. "time" is the audio clock when "beat" was true. "levels" are the
        peaks of each track, left then right. "lfos" has six numbers for each track, see describe() in track.ts. "loudness" is the average of the finished mix, left and right */
    | { type: 'status'; time: number; beat: number; levels: number[]; lfos: number[]; loudness: number[]; load: number; voices: number; limiter: number; run: number; tape: TapeStatus }
    /** A step began. "played" has one bit for each track that sounded. "number" is the pattern it is from,
        and "start" the position where that pattern began */
    | { type: 'step'; position: number; played: number; number: number; start: number; run: number }
    /** A pass was recorded: one take number for each track, or 0 */
    | { type: 'takes'; from: number; to: number; takes: number[] };
