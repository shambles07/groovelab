'use strict';
/* Everything the interface needs to know about parameters, pages and words.
   Adding a page means adding data here; the knobs and layout do not change. */

/* ---------- Parameter kinds. Values are stored 0..1 and printed from these ---------- */
const percent = (name, start) => ({ name, lo: 0, hi: 100, unit: '%', start });
const logScale = (name, lo, hi, unit, start) => ({ name, lo, hi, unit, start, log: true });
const stepped = (name, lo, hi, step, unit, start) => ({ name, lo, hi, step, unit, start });
const signed = (name, unit, reach, start = .5) => ({ name, lo: -reach, hi: reach, unit, start, signed: true });
/* with() adds the small button under the knob: a list of states it cycles through */
const withAlt = (param, about, ...states) => ({ ...param, alt: { about, states } });

/* A knob that picks from a list of words */
const choice = (name, options, start = 0) => ({ name, options, lo: 0, hi: options.length - 1, step: 1, unit: '', start });

const CURVES = ['Linear', 'Exp', 'Log'];
const curve = param => withAlt(param, 'Curve of this stage', ...CURVES);
const sync = param => withAlt(param, 'Run free or follow the tempo', 'Free', 'Sync');

/* The Decay knob of the envelopes and the drums, in milliseconds */
const LONGEST_DECAY = 10000, SHORTEST_DRUM = 20;
const TAPE_SECONDS = 360;          /* length of the tape at normal speed */
const LOOP_LENGTHS = ['1 beat', '2 beats', '1 bar', '2 bars', '3 bars', '4 bars', '6 bars', '8 bars', '12 bars', '16 bars', '24 bars', '32 bars', '64 bars'];

/* How much faster the bending wave runs than the note. "snap" is what one press of an arrow moves it by */
const RATIO = { ...stepped('Ratio', .125, 8, .125, '', 3 / 7), snap: .5, prefix: 'x' };

/* The LFOs. "Expo" and Ramp only push one way, the others both ways */
const LFO_WAVES = ['Triangle', 'Sine', 'Square', 'Saw', 'Expo', 'Ramp', 'Random'];
/* What a note does to it. Free runs on, Trig starts again, Hold keeps the value it finds, One and Half stop after one turn or half of one */
const LFO_MODES = ['Free', 'Trig', 'Hold', 'One', 'Half'];
/* How long one turn takes in step with the tempo: in quarter notes, or in bars */
const LFO_LENGTHS = [['8 bars', 0, 8], ['4 bars', 0, 4], ['2 bars', 0, 2], ['1 bar', 0, 1], ['1/2', 2], ['1/4.', 1.5], ['1/2T', 4 / 3], ['1/4', 1], ['1/8.', .75], ['1/4T', 2 / 3], ['1/8', .5], ['1/16.', .375], ['1/8T', 1 / 3], ['1/16', .25], ['1/16T', 1 / 6], ['1/32', .125], ['1/64', .0625]];
const LFO_RATE = logScale('Rate', .02, 100, 'Hz', .5), LFO_FADE = { ...signed('Fade', 's', 5), fine: true, note: 'Left of the middle fades in, right fades out' };

/* ---------- Pages. "variants" fill the slot at the top of the picture. "later" marks
   what the sound engine cannot do yet: it is shown, but cannot be chosen, or says so ---------- */
const PAGES = {
    synth: {
        name: 'Sound', about: 'Engine', variants: {
            analog: { name: 'Analog', about: 'Classic waves with a detuned twin and a sub. Good for basses and leads', params: [percent('Shape', .3), percent('Detune', .35), percent('Sub', .4), percent('Width', .55)] },
            fm: { name: 'Two-op', about: 'One sine wave bends another. Bells, electric pianos and hard basses', params: [RATIO, percent('Depth', .5), percent('Feedback', .3), percent('Width', .5)] },
            string: { name: 'String', about: 'A plucked or struck string that rings, then fades', params: [percent('Pluck', .28), percent('Bright', .5), logScale('Decay', 100, 8000, 'ms', .6), percent('Width', .5)] },
            shaper: { later: true, name: 'Shaper', about: 'Folds a simple wave over itself until it growls', params: [percent('Fold', .55), percent('Shape', .3), percent('Bias', .2), percent('Width', .5)] },
            wavetable: { later: true, name: 'Wavetable', about: 'Glides through a row of single-cycle waves. Moving pads and digital leads', params: [percent('Position', .4), percent('Warp', .3), percent('Detune', .25), percent('Width', .6)] },
            chord: { later: true, name: 'Chord', about: 'Several voices stacked from one note, spread across the stereo field', params: [stepped('Notes', 2, 6, 1, 'notes', .5), percent('Spread', .5), percent('Shape', .3), percent('Width', .6)] },
            modal: { later: true, name: 'Modal', about: 'Struck wood, glass and metal, made from ringing resonances', params: [percent('Material', .4), percent('Bright', .5), logScale('Decay', 100, 8000, 'ms', .55), percent('Width', .5)] },
            speech: { later: true, name: 'Speech', about: 'Vowel-like tones shaped by a mouth and throat', params: [percent('Vowel', .5), percent('Throat', .5), percent('Breath', .25), percent('Width', .4)] },
            noise: { later: true, name: 'Noise', about: 'Dust, hiss and wind, from sparse clicks to a solid wall', params: [percent('Density', .5), percent('Colour', .5), percent('Resonance', .3), percent('Width', .7)] },
        },
    },
    drum: { name: 'Kit', about: 'Drum', variants: {} },
    filter: {
        name: 'Filter', about: 'Filter type', variants: Object.fromEntries(['Low-pass', 'Band-pass', 'High-pass'].map(name => [`filter-${name}`, {
            name, kind: 'filter', about: { 'Low-pass': 'Keeps the lows, removes the highs', 'Band-pass': 'Keeps a band in the middle', 'High-pass': 'Keeps the highs, removes the lows' }[name], params: [withAlt(logScale('Cutoff', 30, 18000, 'Hz', .62), 'Cutoff follows the keyboard', 'Fixed', 'Follow'), percent('Resonance', .4), stepped('Slope', 6, 24, 6, 'dB', .67), { ...signed('Envelope', '%', 100, .675), middle: true, about: 'Right of the middle the filter envelope opens the filter, left of it closes it. Double-click to reset' }],
        }])),
    },
    /* Every track has its own drive, next to its own filter */
    drive: { name: 'Drive', about: 'Drive type', variants: {} },
    envelope: {
        name: 'Envelope', about: 'Which envelope', toggle: true, variants: {
            'env-amp': { name: 'Amp', kind: 'envelope', alts: [0, 1, 0, 1], params: [curve(logScale('Attack', 1, 4000, 'ms', .2)), curve(logScale('Decay', 1, LONGEST_DECAY, 'ms', .54)), percent('Sustain', .5), curve(logScale('Release', 1, 6000, 'ms', .65))] },
            'env-filter': { name: 'Filter', kind: 'envelope', alts: [0, 1, 0, 1], params: [curve(logScale('Attack', 1, 4000, 'ms', .45)), curve(logScale('Decay', 1, LONGEST_DECAY, 'ms', .63)), percent('Sustain', .2), curve(logScale('Release', 1, 6000, 'ms', .5))] },
        },
    },
    fx1: { name: 'FX 1', about: 'Effect', variants: {} },
    fx2: { name: 'FX 2', about: 'Effect', variants: {} },
    /* See sends.js. The first two knobs move what is chosen, the last two everything in view */
    sends: { name: 'Sends', about: 'Tracks or drums', toggle: true, variants: Object.fromEntries([['tracks', 'Tracks', 'The six tracks'], ['drums', 'Drums', 'Every sound of a drum track by itself']].map(([id, name, about]) => [`sends-${id}`, { name, about, kind: 'sends', params: [percent('FX 1', 0), percent('FX 2', 0), percent('FX 1, all', 0), percent('FX 2, all', 0)] }])) },
    motion: {
        name: 'Motion', about: 'Which LFO', toggle: true, variants: Object.fromEntries([1, 2].map(n => [`lfo-${n}`, {
            name: `LFO ${n}`, kind: 'motion', params: [choice('Wave', LFO_WAVES, (n - 1) / (LFO_WAVES.length - 1)), { ...sync({ ...LFO_RATE, start: n === 1 ? .55 : .4 }), synced: choice('Rate', LFO_LENGTHS.map(([name]) => name), .5) }, withAlt(percent('Start', 0), 'What a note does to the LFO', ...LFO_MODES), LFO_FADE],
        }])),
    },
    chord: {
        name: 'Chord mode', about: 'Chord mode', toggle: true, variants: {
            'chord-off': { name: 'Off', kind: 'harmony', about: 'One key plays one note', params: [null, null, null, null] },
            'chord-shape': { name: 'Same shape', kind: 'harmony', about: 'Every key plays the same type of chord', params: [choice('Chord', Object.keys(FIXED_CHORDS)), withAlt(choice('Voicing', VOICINGS), 'Add the root an octave below', 'No bass', 'Bass'), withAlt(choice('Strum', STRUMS), 'Order the notes start in', 'Up', 'Down', 'Random'), null] },
            'chord-key': { name: 'In key', kind: 'harmony', about: 'Each key plays the chord that fits the scale', params: [choice('Chord', Object.keys(KEY_CHORDS)), withAlt(choice('Voicing', VOICINGS), 'Add the root an octave below', 'No bass', 'Bass'), withAlt(choice('Strum', STRUMS), 'Order the notes start in', 'Up', 'Down', 'Random'), withAlt(choice('Key', NOTE_NAMES), 'Scale', ...Object.keys(SCALES))] },
        },
    },
    tape: { name: 'Tape', about: '', variants: { tape: { name: 'Loop', params: [{ name: 'Position', lo: 0, hi: TAPE_SECONDS, unit: 's', start: 0, clock: true }, withAlt({ ...logScale('Speed', 12.5, 400, '%', .6), speed: true, note: '100% is the project tempo' }, 'Tape direction', 'Forward', 'Reverse'), { ...stepped('Loop start', 1, 64, 1, '', 0), prefix: 'Bar ' }, withAlt(choice('Loop length', LOOP_LENGTHS, 5 / (LOOP_LENGTHS.length - 1)), 'Loop on or off', 'Loop on', 'Loop off')] } } },
    mixer: { name: 'Mixer', about: 'Track or master', toggle: true, variants: {} },
};
/* The two effects are sends: one of each, shared by every track. Three knobs shape
   the effect for everyone; the fourth is how much of the chosen track goes into it. */
const SHORTEST_ECHO = .5;
const EFFECTS = {
    delay: { name: 'Delay', about: 'Repeats that fade away', params: [sync({ ...logScale('Time', SHORTEST_ECHO, 1500, 'ms', .81), note: 'Below 20 ms the echoes melt into one tone' }), { ...percent('Repeats', .55), note: 'At 100% the echoes stay until you turn it down' }, percent('Tone', .5)] },
    reverb: { name: 'Reverb', about: 'The sound of a room or hall', params: [percent('Size', .7), logScale('Decay', 400, 6000, 'ms', .55), percent('Tone', .45)] },
    chorus: { later: true, name: 'Chorus', about: 'Slightly detuned copies. Wider and softer', params: [logScale('Rate', .05, 10, 'Hz', .5), percent('Depth', .5), percent('Spread', .6)] },
};
for (const slot of ['fx1', 'fx2']) for (const [id, fx] of Object.entries(EFFECTS)) PAGES[slot].variants[`${slot}-${id}`] = { ...fx, params: [...fx.params, { ...percent('Send', 0), send: true }], kind: id };

/* The same round curve as the engine, so the picture shows what you hear */
const round = x => x / Math.sqrt(1 + x * x);

/* Six drives. "shape" is what comes out for a signal x, from -1 to 1, turned up by gain */
const DRIVES = {
    saturator: { name: 'Saturator', about: 'Rounds the peaks gently. Warm and full', shape: (x, gain) => round(x * gain) },
    tube: { name: 'Tube', about: 'Bends the two halves of the wave differently. Rich and a little uneven', shape: (x, gain) => (round(x * gain + .6) - round(.6)) / (1 + round(.6)) },
    overdrive: { name: 'Overdrive', about: 'Clean when quiet, gritty when loud', shape: (x, gain) => { const v = Math.abs(x * gain) / 1.5; return Math.sign(x) * (v < 1 / 3 ? 2 * v : v < 2 / 3 ? (3 - (2 - 3 * v) ** 2) / 3 : 1); } },
    distortion: { name: 'Distortion', about: 'Cuts the peaks off flat. Hard and buzzy', shape: (x, gain) => clamp((x * gain * 1.5 + 1) / 2) * 2 - 1 },
    fuzz: { name: 'Fuzz', about: 'Almost a square wave. Quiet notes splutter and cut out', shape: (x, gain) => Math.max(-.65, Math.min(1, (x - .05) * gain * 5)) },
    fold: { name: 'Fold', about: 'Peaks turn round and come back. Metallic and wild', shape: (x, gain) => Math.sin(x * gain * 1.4) },
};
const DRIVE_REACH = 32;        /* dB at full drive. 0 dB leaves the sound clean */
for (const [id, drive] of Object.entries(DRIVES)) PAGES.drive.variants[`drive-${id}`] = { ...drive, kind: 'drive', params: [withAlt({ name: 'Drive', lo: 0, hi: DRIVE_REACH, unit: 'dB', start: 0 }, 'Drive first, or filter first', 'Before filter', 'After filter'), logScale('Tone', 500, 16000, 'Hz', .917), percent('Mix', 1), signed('Level', 'dB', 12)] };

/* Tape speeds that stay in step with the pattern */
const SPEEDS = [[1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'], [1, '1'], [3 / 2, '1½'], [2, '2'], [3, '3'], [4, '4']];

const DRUM_BASE = 36;          /* MIDI note of the first pad */
const DRUMS = ['Kick', 'Snare', 'Clap', 'Closed hat', 'Open hat', 'Low tom', 'High tom', 'Cymbal', 'Deep kick', 'Rim', 'Snap', 'Shaker', 'Ride', 'Conga', 'Cowbell', 'Block'];
/* How long each one rings, in milliseconds */
const DRUM_DECAYS = [460, 220, 260, 60, 380, 500, 455, 1600, 900, 60, 180, 70, 1200, 260, 650, 80];
/* How each drum is drawn: corners, and what is on it */
const DRUM_LOOKS = [[6, 'skin'], [8, 'wires'], [5, 'wires'], [16, 'metal'], [10, 'metal'], [5, 'skin'], [3, 'skin'], [20, 'metal'], [8, 'skin'], [6, 'block'], [3, 'wires'], [4, 'wires'], [12, 'metal'], [4, 'skin'], [5, 'metal'], [4, 'block']];
/* Pads with a second drum: the button under Pitch swaps them */
const SECOND_DRUMS = { 14: ['Cowbell', 'Clang'] };
/* On hats, cymbal, ride and cowbell the fourth knob sets how badly their tones fit together. See drums.ts */
const METAL_DRUMS = new Set([3, 4, 7, 12, 14]);
DRUMS.forEach((name, i) => { PAGES.drum.variants[`drum-${i}`] = { name, kind: 'drum', index: i, about: `Pad ${i + 1}, MIDI note ${DRUM_BASE + i}`, params: [SECOND_DRUMS[i] ? withAlt(signed('Pitch', 'st', 24, .5), 'Which drum', ...SECOND_DRUMS[i]) : signed('Pitch', 'st', 24, .5), logScale('Decay', SHORTEST_DRUM, LONGEST_DECAY, 'ms', Math.log(DRUM_DECAYS[i] / SHORTEST_DRUM) / Math.log(LONGEST_DECAY / SHORTEST_DRUM)), percent('Tone', .5), METAL_DRUMS.has(i) ? { ...percent('Inharmonicity', .5), note: 'Low is close to a clear note, 50% is the drum as designed, high is a wild clash' } : percent('Punch', .5)] }; });
const TRACKS = 6;
PAGES.mixer.variants.track = { name: 'Track', kind: 'mixer', perTrack: true, params: [withAlt({ ...percent('Level', .7) }, 'Silence this track', 'Mute', 'Muted'), withAlt(signed('Pan', '%', 100), 'Hear only this track', 'Solo', 'Soloed'), percent('Send to FX 1', 0), percent('Send to FX 2', 0)] };
PAGES.mixer.variants.master = { later: true, name: 'Master', kind: 'master', params: [signed('Tone', 'dB', 12), percent('Drive', .2), percent('Squeeze', .35), signed('Ceiling', 'dB', 12, .48)] };

const MODES = ['synth', 'drum', 'tape', 'mixer'];
const HUES = { synth: 0, drum: 1, tape: 2, mixer: 3 };

/* ---------- Printing and typing values ---------- */
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a, b, t) => a + (b - a) * t;
const toReal = (p, v) => { const real = p.log ? p.lo * (p.hi / p.lo) ** v : mix(p.lo, p.hi, v); return p.step ? Math.round(real / p.step) * p.step : real; };
const toUnit = (p, real) => clamp(p.log ? Math.log(Math.max(real, 1e-6) / p.lo) / Math.log(p.hi / p.lo) : (real - p.lo) / (p.hi - p.lo));
function printReal(p, real) {
    if (p.speed) return `${+real.toFixed(1)}%`;
    if (p.options) return p.options[Math.round(real)];
    if (p.clock) return clockText(real);
    if (p.unit === 'ms' && real >= 1000) return `${(real / 1000).toFixed(real < 9995 ? 2 : 1)} s`;
    if (p.unit === 'Hz' && real >= 1000) return `${(real / 1000).toFixed(1)} kHz`;
    if (p.unit === 'dB' && !p.signed) return `${+real.toFixed(1)} dB`;
    if (p.snap) return `${p.prefix}${real}`;
    if (p.fine) return `${real > 0 ? '+' : ''}${+real.toFixed(1)} ${p.unit}`;
    const digits = p.unit === '%' || p.signed || p.step >= 1 || real >= 10 ? 0 : p.step ? 1 : 2;
    const text = real.toFixed(digits), plus = p.signed && +text > 0 ? '+' : '';
    return (p.prefix || '') + plus + text + (p.unit === '%' || p.unit === ':1' ? '' : ' ') + p.unit;
}
/* The next multiple of the knob's snap, or its end */
function snapped(p, v, by) {
    const real = toReal(p, v), next = by > 0 ? Math.floor(real / p.snap) + 1 : Math.ceil(real / p.snap) - 1;
    return toUnit(p, clamp(next * p.snap, p.lo, p.hi));
}
const print = (p, v) => printReal(p, toReal(p, v));
/* Typing is always digits only, in the unit shown beside the box */
function editText(p, v) { const real = toReal(p, v); return String(+real.toFixed(p.speed || p.fine ? 1 : p.snap ? 3 : p.unit === '%' || p.signed || p.step >= 1 || real >= 100 ? 0 : 2)); }
const digitsOnly = (p, text) => { const minus = p.signed && text.trim().startsWith('-') ? '-' : ''; return minus + text.replace(',', '.').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); };
function parse(p, text) { const clean = digitsOnly(p, text); return /\d/.test(clean) ? toUnit(p, +clean) : null; }

/* ---------- Palettes: face, button and ink for day and for night, then four knob
   colours. orbit.css mixes everything else from these, so a custom palette is just
   one more entry here. ---------- */
const PALETTES = {
    toybox: { name: 'Toybox', day: ['#ffe9c4', '#fffaf0', '#3a2440'], night: ['#452b52', '#5b3f69', '#fff0d6'], knobs: ['#ff6f61', '#ffb627', '#2fbf9f', '#5b8def'] },
    aluminium: { name: 'Aluminium', day: ['#d6d8da', '#ebecee', '#17181a'], night: ['#34373b', '#44484d', '#f0f0ee'], knobs: ['#ff7352', '#f2c14e', '#5fd0b5', '#7aa7ff'] },
    graphite: { name: 'Graphite', day: ['#b9bdc2', '#cfd2d6', '#141517'], night: ['#232528', '#313438', '#ececea'], knobs: ['#ff6b4a', '#f2c14e', '#5fd0b5', '#7aa7ff'] },
    sand: { name: 'Sand', day: ['#ddd0b8', '#efe6d5', '#2a2118'], night: ['#3d352b', '#50463a', '#f6ecdc'], knobs: ['#e8663d', '#f0b429', '#6bbf9c', '#6fa3c7'] },
    harbour: { name: 'Harbour', day: ['#bcd6d5', '#d9ebe9', '#0a2d34'], night: ['#144751', '#205b66', '#eaf6f3'], knobs: ['#ff8fa3', '#ffe08a', '#7fe0d4', '#c5b4ff'] },
    moss: { name: 'Moss', day: ['#c6d0b6', '#dfe6d3', '#1c2616'], night: ['#303c2d', '#41503d', '#eef4e6'], knobs: ['#f08a4b', '#f3d250', '#8ed16f', '#7fc4d6'] },
    sunset: { name: 'Sunset', day: ['#edc9c4', '#f8e1dc', '#34142f'], night: ['#3f1d47', '#54295d', '#ffeef2'], knobs: ['#ff5c8a', '#ffb054', '#4fd6e0', '#c79bff'] },
};
const DRUMS_SHORT = ['Kick', 'Snare', 'Clap', 'Hat', 'Open', 'Lo tom', 'Hi tom', 'Crash', 'Deep', 'Rim', 'Snap', 'Shaker', 'Ride', 'Conga', 'Bell', 'Block'];
const COLOURS = {
    standard: { name: 'Standard', swatch: null },
    redgreen: { name: 'Red-green safe', swatch: ['#ffb000', '#ffffff', '#4aa8ff', '#009e73'] },
    blueyellow: { name: 'Blue-yellow safe', swatch: ['#e0561b', '#ffb000', '#ffffff', '#56b4e9'] },
    mono: { name: 'Greyscale', swatch: ['#ffffff', '#cfcfcf', '#9d9d9d', '#777777'] },
};
