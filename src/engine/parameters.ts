/* Every setting a track has, by number. The interface and the engine share this list.

   Units: percentages arrive as 0 to 1, everything else in its own unit (Hz, ms, dB,
   semitones). The interface does the converting, so the engine never sees a knob. */

export const TRACKS = 6;
export const PADS = 16;
export const FIRST_PAD_NOTE = 36;

const NAMES = [
    /* These jump straight to their new value */
    'source', 'synth', 'filterType', 'filterSlope', 'filterFollow', 'filterEnvelopeDown', 'driveType', 'driveAfter',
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
export const PAD_SETTINGS = 7;
export const PAD_SENDS = 5;
export const SETTINGS = NAMES.length + PADS * PAD_SETTINGS;

export const SOURCE = { synth: 0, drum: 1 } as const;
export const SYNTH = { analog: 0, fm: 1, string: 2 } as const;
export const FILTER = { lowPass: 0, bandPass: 1, highPass: 2 } as const;
export const EFFECT_SLOTS = 2;
export const EFFECT = { none: 0, delay: 1, reverb: 2 } as const;
export const DRIVE_NAMES = ['saturator', 'tube', 'overdrive', 'distortion', 'fuzz', 'fold'] as const;
