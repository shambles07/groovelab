/* Every setting a track has, by number. The interface and the engine share this list.

   Units: percentages arrive as 0 to 1, everything else in its own unit (Hz, ms, dB,
   semitones). The interface does the converting, so the engine never sees a knob. */

export const TRACKS = 6;
export const PADS = 16;
export const FIRST_PAD_NOTE = 36;

const NAMES = [
    /* These jump straight to their new value */
    'source', 'synth', 'filterType', 'filterSlope', 'filterFollow', 'driveType', 'driveAfter',
    'ampAttack', 'ampDecay', 'ampRelease', 'ampAttackCurve', 'ampDecayCurve', 'ampReleaseCurve',
    'modAttack', 'modDecay', 'modRelease', 'modAttackCurve', 'modDecayCurve', 'modReleaseCurve',
    /* These slide there in a few milliseconds, so that turning a knob never clicks */
    'macro1', 'macro2', 'macro3', 'macro4', 'cutoff', 'resonance', 'filterEnvelope', 'ampSustain', 'modSustain',
    'drive', 'driveTone', 'driveMix', 'driveLevel', 'level', 'pan', 'send1', 'send2', 'audible',
] as const;

export type ParameterName = (typeof NAMES)[number];

export const P = Object.freeze(Object.fromEntries(NAMES.map((name, index) => [name, index]))) as Readonly<Record<ParameterName, number>>;
export const FIRST_SMOOTH = P.macro1;

/** After the named settings come seven for each drum pad: pitch, decay, tone, punch, 1 for its second drum,
    and how much of it goes to each effect */
export const FIRST_PAD_SETTING = NAMES.length;
export const PAD_SETTINGS = 8;
export const PAD_SENDS = 5;
/** Last, how much louder or softer the drum is, in dB */
export const PAD_LEVEL = 7;

/** Then six for each LFO: its wave, how fast it turns (in Hz, or in turns per beat when it follows the tempo),
    1 if it does, what a note does to it, where the wave starts (for random: how smooth it is), and its fade
    in seconds. A fade below nothing fades in, above it out */
export const LFOS = 2;
export const FIRST_LFO = FIRST_PAD_SETTING + PADS * PAD_SETTINGS;
export const LFO_SETTINGS = 6;
export const LFO = { wave: 0, rate: 1, sync: 2, mode: 3, start: 4, fade: 5 } as const;

/** Then the modulation grid. First, what counts as "velocity and touch" */
export const TOUCH_MODE = FIRST_LFO + LFOS * LFO_SETTINGS;
export const TOUCH = { both: 0, velocity: 1, touch: 2 } as const;
/** Its columns: the setting that is moved (0 for none), how far a full push takes it, 1 if that is a factor
    and not a distance, and the lowest and highest it may get */
export const COLUMNS = 8;
export const FIRST_COLUMN = TOUCH_MODE + 1;
export const COLUMN_SETTINGS = 5;
/** Two things can be moved that are not a knob, or not of one note: these numbers stand for them. A drum's own
    settings are named by those of the first pad */
export const PITCH = P.synth;
/** And its crossings: how much each source moves each column, -1 to 1 */
export const SOURCES = 7;
export const FIRST_AMOUNT = FIRST_COLUMN + COLUMNS * COLUMN_SETTINGS;

export const SETTINGS = FIRST_AMOUNT + SOURCES * COLUMNS;

/** A column can also move a knob of a send effect. All tracks share those, so they are no setting of a track:
    the numbers after the last one stand for them, three for the first effect and three for the second */
export const EFFECT_KNOBS = 3;
export const FIRST_EFFECT_KNOB = SETTINGS;

export const SOURCE = { synth: 0, drum: 1 } as const;
export const SYNTH = { analog: 0, fm: 1, string: 2 } as const;
export const FILTER = { lowPass: 0, bandPass: 1, highPass: 2 } as const;
export const EFFECT_SLOTS = 2;
export const EFFECT = { none: 0, delay: 1, reverb: 2 } as const;
export const DRIVE_NAMES = ['saturator', 'tube', 'overdrive', 'distortion', 'fuzz', 'fold'] as const;
