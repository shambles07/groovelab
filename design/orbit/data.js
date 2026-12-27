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

const CURVES = ['Linear', 'Exp', 'Log'];
const curve = param => withAlt(param, 'Curve of this stage', ...CURVES);
const sync = param => withAlt(param, 'Run free or follow the tempo', 'Free', 'Sync');

const TAPE_SPAN = 60;          /* seconds of tape shown at once in this mock-up */

/* ---------- Pages. "variants" fill the slot at the top of the picture ---------- */
const PAGES = {
    synth: {
        name: 'Sound', about: 'Engine', variants: {
            analog: { name: 'Analog', params: [percent('Shape', .3), percent('Detune', .35), percent('Sub', .4), percent('Width', .55)] },
            fm: { name: 'Two-op', params: [stepped('Ratio', .5, 8, .5, ':1', .4), percent('Depth', .5), percent('Feedback', .3), percent('Width', .5)] },
            string: { name: 'String', params: [percent('Pluck', .28), percent('Bright', .5), logScale('Decay', 100, 8000, 'ms', .6), percent('Width', .5)] },
            shaper: { name: 'Shaper', params: [percent('Fold', .55), percent('Shape', .3), percent('Bias', .2), percent('Width', .5)] },
            wavetable: { name: 'Wavetable', params: [percent('Position', .4), percent('Warp', .3), percent('Detune', .25), percent('Width', .6)] },
            chord: { name: 'Chord', params: [stepped('Notes', 2, 6, 1, 'notes', .5), percent('Spread', .5), percent('Shape', .3), percent('Width', .6)] },
            modal: { name: 'Modal', params: [percent('Material', .4), percent('Bright', .5), logScale('Decay', 100, 8000, 'ms', .55), percent('Width', .5)] },
            speech: { name: 'Speech', params: [percent('Vowel', .5), percent('Throat', .5), percent('Breath', .25), percent('Width', .4)] },
            noise: { name: 'Noise', params: [percent('Density', .5), percent('Colour', .5), percent('Resonance', .3), percent('Width', .7)] },
        },
    },
    drum: { name: 'Kit', about: 'Drum', variants: {} },
    filter: {
        name: 'Filter', about: 'Filter type', variants: Object.fromEntries(['Low-pass', 'Band-pass', 'High-pass'].map(name => [`filter-${name}`, {
            name, kind: 'filter', params: [withAlt(logScale('Cutoff', 30, 18000, 'Hz', .62), 'Cutoff follows the keyboard', 'Fixed', 'Follow'), percent('Resonance', .4), stepped('Slope', 6, 24, 6, 'dB', .67), withAlt(percent('Envelope', .35), 'Push the cutoff up or down', 'Up', 'Down')],
        }])),
    },
    envelope: {
        name: 'Envelope', about: 'Which envelope', toggle: true, variants: {
            'env-amp': { name: 'Amp', kind: 'envelope', params: [curve(logScale('Attack', 1, 4000, 'ms', .2)), curve(logScale('Decay', 1, 4000, 'ms', .6)), percent('Sustain', .5), curve(logScale('Release', 1, 6000, 'ms', .65))] },
            'env-filter': { name: 'Filter', kind: 'envelope', params: [curve(logScale('Attack', 1, 4000, 'ms', .45)), curve(logScale('Decay', 1, 4000, 'ms', .7)), percent('Sustain', .2), curve(logScale('Release', 1, 6000, 'ms', .5))] },
        },
    },
    fx1: { name: 'FX 1', about: 'Effect', variants: {} },
    fx2: { name: 'FX 2', about: 'Effect', variants: {} },
    motion: {
        name: 'Motion', about: 'Which LFO', toggle: true, variants: Object.fromEntries([1, 2].map(n => [`lfo-${n}`, {
            name: `LFO ${n}`, kind: 'motion', params: [sync(logScale('Rate', .05, 1100, 'Hz', n === 1 ? .4 : .25)), percent('Shape', n === 1 ? .1 : .8), percent('Fade in', .3), withAlt(percent('Amount', .6), 'Flip the direction', 'Up', 'Down')],
        }])),
    },
    tape: { name: 'Tape', about: '', variants: { tape: { name: 'Loop', params: [{ name: 'Position', lo: 0, hi: TAPE_SPAN, unit: 's', start: 0 }, withAlt(logScale('Speed', 25, 200, '%', 2 / 3), 'Tape direction', 'Forward', 'Reverse'), percent('Loop start', .12), withAlt(percent('Loop length', .5), 'Loop on or off', 'Loop on', 'Loop off')] } } },
    mixer: { name: 'Mixer', about: 'Track or master', toggle: true, variants: {} },
};
const EFFECTS = {
    delay: { name: 'Delay', params: [sync(logScale('Time', 20, 1500, 'ms', .65)), percent('Repeats', .55), percent('Tone', .5), percent('Mix', .4)] },
    reverb: { name: 'Reverb', params: [percent('Size', .7), logScale('Decay', 400, 6000, 'ms', .55), percent('Tone', .45), percent('Mix', .35)] },
    chorus: { name: 'Chorus', params: [logScale('Rate', .05, 10, 'Hz', .5), percent('Depth', .5), percent('Spread', .6), percent('Mix', .5)] },
    drive: { name: 'Drive', params: [percent('Amount', .5), percent('Tone', .5), percent('Bias', .2), percent('Mix', .8)] },
};
for (const slot of ['fx1', 'fx2']) for (const [id, fx] of Object.entries(EFFECTS)) PAGES[slot].variants[`${slot}-${id}`] = { ...fx, kind: id };

const DRUMS = ['Kick', 'Snare', 'Clap', 'Closed hat', 'Open hat', 'Low tom', 'High tom', 'Cymbal', 'Deep kick', 'Rim', 'Snap', 'Shaker', 'Ride', 'Conga', 'Cowbell', 'Block'];
DRUMS.forEach((name, i) => { PAGES.drum.variants[`drum-${i}`] = { name, kind: 'drum', index: i, params: [signed('Pitch', 'st', 24, .5), logScale('Decay', 20, 4000, 'ms', .3 + (i * 7 % 10) / 20), percent('Tone', .3 + (i * 3 % 7) / 12), percent('Punch', .5)] }; });
const TRACKS = 6;
PAGES.mixer.variants.track = { name: 'Track', kind: 'mixer', perTrack: true, params: [withAlt({ ...percent('Level', .7) }, 'Silence this track', 'Mute', 'Muted'), withAlt(signed('Pan', '%', 100), 'Hear only this track', 'Solo', 'Soloed'), null, null] };
PAGES.mixer.variants.master = { name: 'Master', kind: 'master', params: [signed('Tone', 'dB', 12), percent('Drive', .2), percent('Squeeze', .35), signed('Ceiling', 'dB', 12, .48)] };

const MODES = ['synth', 'drum', 'tape', 'mixer'];
const HUES = { synth: 0, drum: 1, tape: 2, mixer: 3 };

/* ---------- Printing and typing values ---------- */
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a, b, t) => a + (b - a) * t;
const toReal = (p, v) => { const real = p.log ? p.lo * (p.hi / p.lo) ** v : mix(p.lo, p.hi, v); return p.step ? Math.round(real / p.step) * p.step : real; };
const toUnit = (p, real) => clamp(p.log ? Math.log(Math.max(real, 1e-6) / p.lo) / Math.log(p.hi / p.lo) : (real - p.lo) / (p.hi - p.lo));
function printReal(p, real) {
    if (p.unit === 'ms' && real >= 1000) return `${(real / 1000).toFixed(2)} s`;
    if (p.unit === 'Hz' && real >= 1000) return `${(real / 1000).toFixed(1)} kHz`;
    const digits = p.unit === '%' || p.signed || p.step >= 1 || real >= 10 ? 0 : p.step ? 1 : 2;
    const text = real.toFixed(digits), plus = p.signed && +text > 0 ? '+' : '';
    return plus + text + (p.unit === '%' || p.unit === ':1' ? '' : ' ') + p.unit;
}
const print = (p, v) => printReal(p, toReal(p, v));
function parse(p, text) {
    const match = text.trim().toLowerCase().replace(',', '.').match(/^([+-]?\d*\.?\d+)\s*(k|s$)?/);
    return match ? toUnit(p, +match[1] * (match[2] ? 1000 : 1)) : null;
}

/* ---------- Visual styles on offer ---------- */
const STYLES = {
    graphite: { name: 'Graphite', words: 'Technical, matte, hairline, condensed' },
    aluminium: { name: 'Aluminium', words: 'Industrial, Swiss, machined, condensed' },
    harbour: { name: 'Harbour', words: 'Soft-modern, flat, calm, tonal' },
    sunset: { name: 'Sunset', words: 'Retro-futurist, neon-noir, angular, thin' },
};
const COLOURS = {
    standard: { name: 'Standard', swatch: null },
    redgreen: { name: 'Red-green safe', swatch: ['#ffb000', '#ffffff', '#4aa8ff', '#009e73'] },
    blueyellow: { name: 'Blue-yellow safe', swatch: ['#e0561b', '#ffb000', '#ffffff', '#56b4e9'] },
    mono: { name: 'Greyscale', swatch: ['#ffffff', '#cfcfcf', '#9d9d9d', '#777777'] },
};
