'use strict';
/* humdrum design mock-up. No sound yet: this file is the control surface only.
   Rule: the device is built once and never rearranged. Pages change what the
   four knobs mean; drawers slide over the top. Nothing moves underneath. */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const device = $('#device'), body = document.body;

/* ======================================================================
   State. Every track is live: its own sound, effects and pattern of up to
   four bars. A step holds notes and locks (knob settings for that step only).
   ====================================================================== */
const STEPS = 16, MAX_BARS = 4;
const allVariants = Object.values(PAGES).flatMap(page => Object.entries(page.variants));
const newStep = (...notes) => ({ notes: notes.map(note => ({ note, velocity: .8, length: .8 })), locks: {} });
function newTrack(source, engine, bars) {
    return {
        source,
        variant: { synth: engine, drum: 'drum-0', filter: 'filter-Low-pass', envelope: 'env-amp', fx1: 'fx1-delay', fx2: 'fx2-reverb', motion: 'lfo-1' },
        values: Object.fromEntries(allVariants.map(([id, v]) => [id, v.params.map(p => p ? p.start : 0)])),
        alts: Object.fromEntries(allVariants.map(([id]) => [id, [0, 0, 0, 0]])),
        /* One character per step: a dot is empty, 0-9 and a-f are notes */
        steps: bars.flatMap(bar => [...bar.padEnd(STEPS, '.')].map(c => c === '.' ? newStep() : newStep(parseInt(c, 16)))),
    };
}
const state = {
    style: 'aluminium', colours: 'standard', hints: false, debug: new URLSearchParams(location.search).get('debug') === 'true',
    mode: 'synth', page: 'sound', knob: 0, lastFx: 'fx1', input: 'notes', octave: 0,
    tracks: [newTrack('synth', 'analog', ['0.7.3..a0.7.3..5', '0.7.3..a0.c.7.53']), newTrack('drum', 'analog', ['0.3.1.3.0.301.33']), newTrack('synth', 'chord', ['...4...4...4..4.']), newTrack('synth', 'string', ['7.......5.......', 'c.......a.......']), newTrack('synth', 'fm', ['..0...0...0...0.']), newTrack('synth', 'noise', ['................'])],
    selected: new Set([0]), lead: 0, bar: 0, cursor: 0, edit: null, lastNotes: [0],
    pattern: { playing: false, recording: false }, tape: { playing: false, recording: false }, link: true,
    clips: [[{ a: .02, b: .3 }, { a: .36, b: .62 }], [{ a: .02, b: .7 }], [{ a: .14, b: .4 }], [{ a: .3, b: .7 }], [], []],
    bpm: 104, swing: .16, click: false, mixerView: 'track', shared: { values: {}, alts: {} },
    browse: { view: 'icons', size: 6 },
};
for (const id of ['tape', 'master']) { state.shared.values[id] = PAGES[id === 'tape' ? 'tape' : 'mixer'].variants[id].params.map(p => p.start); state.shared.alts[id] = [0, 0, 0, 0]; }
state.tracks.forEach((track, i) => { track.values.track = [[.8, .5], [.74, .5], [.5, .25], [.6, .72], [.42, .6], [.7, .5]][i].concat(0, 0); });
state.tracks[0].steps[4].locks.analog = [.8, null, null, null];
try { Object.assign(state.browse, JSON.parse(localStorage.getItem('humdrum-browse')) || {}); } catch { /* private window: start from the defaults */ }

const TEMPO = { name: 'Tempo', lo: 20, hi: 300, unit: 'BPM', start: (120 - 20) / 280 };
const SWING = { name: 'Swing', lo: 50, hi: 75, unit: '%', start: 0 };

const track = () => state.tracks[state.lead];
const pageId = () => state.mode === 'tape' || state.mode === 'mixer' ? state.mode : state.page === 'sound' ? state.mode : state.page;
const variantId = () => state.mode === 'tape' ? 'tape' : state.mode === 'mixer' ? state.mixerView : track().variant[pageId()];
const variant = () => PAGES[pageId()].variants[variantId()];
const store = () => state.shared.values[variantId()] ? state.shared : track();
const values = () => store().values[variantId()];
const alts = () => store().alts[variantId()];
const canLock = () => store() === track() && !variant().perTrack;

/* A locked step wins over the knob, while you edit it and while it plays */
const lockOf = (step, i) => step?.locks[variantId()]?.[i] ?? null;
const activeStep = () => !canLock() ? null : state.edit !== null ? track().steps[state.edit] : state.pattern.playing ? track().steps[live.position % track().steps.length] : null;
const shownValue = i => lockOf(activeStep(), i) ?? values()[i];

const live = { held: new Set(), levels: Array(TRACKS).fill(0), energy: 0, phase: 0, beats: 0, position: -1, shown: [0, 0, 0, 0], shownFor: '', press: null };
const running = () => state.pattern.playing || state.tape.playing;
const ticking = () => running() || state.click;
const undoStack = [];
const remember = () => { undoStack.push(structuredClone({ tracks: state.tracks, shared: state.shared, bpm: state.bpm, swing: state.swing, clips: state.clips })); if (undoStack.length > 60) undoStack.shift(); };

/* ======================================================================
   Commands: the one shared layer. Mouse, touch, computer keys and later
   MIDI all call run(), so the debug log sees every action.
   ====================================================================== */
const commands = {
    mode(id) { state.mode = id; state.page = 'sound'; state.edit = null; if (id === 'synth' || id === 'drum') track().source = id; },
    page(id) { if (state.mode === 'tape' || state.mode === 'mixer') state.mode = track().source; state.page = id; if (id.startsWith('fx')) state.lastFx = id; },
    fx() { commands.page(state.lastFx); },
    variant(by) {
        const ids = Object.keys(PAGES[pageId()].variants), next = ids[(ids.indexOf(variantId()) + by + ids.length) % ids.length];
        commands.variantTo(next);
    },
    variantTo(id) { if (state.mode === 'mixer') state.mixerView = id; else if (state.mode !== 'tape') track().variant[pageId()] = id; },
    knob(i) { state.knob = (i + 4) % 4; },
    turn(i, by) {
        if (!variant().params[i]) return;
        state.knob = i;
        if (state.edit !== null && canLock()) {
            const step = track().steps[state.edit], locks = step.locks[variantId()] ??= [null, null, null, null];
            locks[i] = clamp((locks[i] ?? values()[i]) + by);
            if (live.press) live.press.used = true;
            return;
        }
        /* In the mixer, every selected track moves together */
        const targets = variant().perTrack ? [...state.selected].map(n => state.tracks[n].values.track) : [values()];
        targets.forEach(v => { v[i] = clamp(v[i] + by); });
    },
    set(i, value) { if (value !== null) { remember(); state.knob = i; if (state.edit !== null && canLock()) (track().steps[state.edit].locks[variantId()] ??= [null, null, null, null])[i] = value; else values()[i] = value; } },
    reset(i) { if (variant().params[i]) commands.set(i, variant().params[i].start); },
    alt(i) { const p = variant().params[i]; if (p?.alt) { remember(); alts()[i] = (alts()[i] + 1) % p.alt.states.length; state.knob = i; } },
    track(i, add) {
        if (!add) state.selected = new Set([i]);
        else if (state.selected.has(i) && state.selected.size > 1) state.selected.delete(i);
        else state.selected.add(i);
        state.lead = state.selected.has(i) ? i : [...state.selected][0]; state.edit = null; state.bar = 0;
        if (state.mode === 'synth' || state.mode === 'drum') state.mode = track().source;
    },
    step(i) {
        remember();
        const steps = track().steps, step = steps[i]; if (!step) return;
        step.notes = step.notes.length ? [] : newStep(...state.lastNotes).notes; state.cursor = i % STEPS;
    },
    editStep(i) { state.edit = i; },
    clearLocks() { if (state.edit !== null) { remember(); track().steps[state.edit].locks = {}; } },
    cursor(by) { state.cursor = (state.cursor + by + STEPS) % STEPS; },
    /* Look at a bar. Asking for one that is not there yet adds it, as a copy of the last */
    bar(i) {
        const steps = track().steps; state.edit = null;
        while (steps.length <= i * STEPS) { remember(); track().steps.push(...structuredClone(track().steps.slice(-STEPS))); }
        state.bar = i; live.follow = false;
    },
    dropBar() { if (track().steps.length > STEPS) { remember(); track().steps.length -= STEPS; state.bar = Math.min(state.bar, track().steps.length / STEPS - 1); state.edit = null; } },
    input(kind) { state.input = kind || (state.input === 'notes' ? 'steps' : 'notes'); live.held.clear(); },
    octave(by) { state.octave = clamp(state.octave + by, -3, 3); },

    /* Two transports. Linked, either Play or Stop drives both; Record is always separate. */
    play(which) { const on = !state[which].playing; start(which, on); if (state.link) start(which === 'tape' ? 'pattern' : 'tape', on); },
    stop(which) { start(which, false); if (state.link) start(which === 'tape' ? 'pattern' : 'tape', false); },
    stopAll() { start('tape', false); start('pattern', false); state.edit = null; },
    record(which) {
        const deck = state[which]; deck.recording = !deck.recording;
        if (which === 'tape') { if (deck.recording) openClips(); else closeClips(); }
        if (deck.recording) { if (which === 'pattern') remember(); if (!deck.playing) commands.play(which); }
    },
    link() { state.link = !state.link; },
    rewind() { state.shared.values.tape[0] = 0; },
    fader(i, value) { state.tracks[i].values.track[0] = clamp(value); },
    trackAlt(i, which) { remember(); state.tracks[i].alts.track[which] ^= 1; },
    view(kind) { state.browse.view = kind; saveBrowse(); },
    size(value) { state.browse.size = value; saveBrowse(); },
    tempo(bpm) { state.bpm = clamp(Math.round(bpm), 20, 300); },
    tap() {
        const now = performance.now(); taps = taps.filter(t => now - t < 2500).concat(now);
        if (taps.length > 2) commands.tempo(60000 * (taps.length - 1) / (taps.at(-1) - taps[0]));
    },
    swing(unit) { state.swing = clamp(unit); },
    click() { state.click = !state.click; },
    undo() { const last = undoStack.pop(); if (last) Object.assign(state, last); },
    style(id) { state.style = id; }, colours(id) { state.colours = id; }, hints(on) { state.hints = on; }, debug(on) { state.debug = on; },
    drawer(id, pinned) { drawer = drawer.id === id && (drawer.pinned || !pinned) ? { id: '' } : { id, pinned }; },
};
let taps = [], drawer = { id: '' }, via = 'start';
function run(name, ...args) { commands[name](...args); log(name, args); refresh(); }

const saveBrowse = () => { try { localStorage.setItem('humdrum-browse', JSON.stringify(state.browse)); } catch { /* not saved in private windows */ } };

/* A fresh start puts the shared clock back on the first beat */
function start(which, on) {
    const deck = state[which]; if (deck.playing === on) return;
    if (on && !running()) { live.beats = 0; live.position = -1; }
    if (on && which === 'pattern') { live.beats = 0; live.position = -1; live.follow = true; }
    deck.playing = on;
    if (!on) { if (which === 'tape') closeClips(); deck.recording = false; if (which === 'pattern') live.position = -1; }
}
/* Recording to tape draws a growing clip on every selected track */
function openClips() { remember(); const at = state.shared.values.tape[0]; state.selected.forEach(i => state.clips[i].push({ a: at, b: at, from: at, live: true })); }
function closeClips() { state.clips.forEach(lane => { lane.forEach(clip => { delete clip.live; delete clip.from; }); }); state.clips = state.clips.map(lane => lane.filter(clip => clip.b - clip.a > .001)); }

function noteOn(note) {
    if (!live.held.size) state.lastNotes = [];
    live.held.add(note); live.energy = 1; if (!state.lastNotes.includes(note)) state.lastNotes.push(note);
    /* Live recording: the note lands on the nearest step */
    if (state.pattern.recording && state.pattern.playing) {
        const steps = track().steps, step = steps[Math.round(live.beats * 4) % steps.length];
        if (!step.notes.some(n => n.note === note)) step.notes.push(...newStep(note).notes);
        log('recordNote', [note]);
    } live.levels[state.lead] = 1;
    if (state.mode === 'drum') { track().variant.drum = `drum-${note}`; refresh(); }
    log('noteOn', [note]); paintKeys(); wake();
}
function noteOff(note) { live.held.delete(note); log('noteOff', [note]); paintKeys(); }

/* ======================================================================
   Debug log
   ====================================================================== */
const entries = [], stats = { frames: 0, fps: 0, draw: 0, since: performance.now() };
function log(name, args) {
    const text = `${name}(${args.map(a => typeof a === 'number' ? +a.toFixed(3) : a).join(', ')})`, last = entries.at(-1);
    if (last && last.name === name && (name === 'turn' || name === 'tempo') && (name === 'tempo' || last.key === args[0]) && last.via === via) { last.count++; last.text = text; }
    else entries.push({ name, key: args[0], text, via, count: 1, at: performance.now() });
    if (entries.length > 200) entries.shift();
    if (state.debug) paintDebug();
}
const deckWords = deck => (deck.playing ? 'playing' : 'stopped') + (deck.recording ? ', recording' : '');
function paintDebug() {
    const t = track(), at = id => t.variant[id], value = (id, i) => print(PAGES[id].variants[at(id)].params[i], t.values[at(id)][i]);
    $('#facts').textContent = [
        `Picture   ${stats.fps} fps (rests when nothing moves), ${stats.draw.toFixed(1)} ms per draw`,
        `Audio     engine not built yet`,
        `Page      ${state.mode} / ${pageId()} / ${variantId()}`,
        `Pattern   ${deckWords(state.pattern)}, step ${live.position < 0 ? '-' : live.position % t.steps.length + 1} of ${t.steps.length}`,
        `Tape      ${deckWords(state.tape)}, ${toReal(PAGES.tape.variants.tape.params[0], state.shared.values.tape[0]).toFixed(1)} s${state.link ? ', linked' : ''}`,
        `Clock     beat ${live.beats.toFixed(2)} at ${state.bpm} BPM`,
        `Levels    ${live.levels.map(l => l.toFixed(1)).join(' ')}`, '',
        `Track ${state.lead + 1} path`,
        `  ${t.source} ${PAGES[t.source].variants[at(t.source)].name}`,
        `  > ${PAGES.filter.variants[at('filter')].name} ${value('filter', 0)}`,
        `  > amp ${value('envelope', 0)} / ${value('envelope', 1)}`,
        `  > FX 1 ${PAGES.fx1.variants[at('fx1')].name}, ${value('fx1', 3)}`,
        `  > FX 2 ${PAGES.fx2.variants[at('fx2')].name}, ${value('fx2', 3)}`,
        `  > tape ${state.lead + 1} > mixer > master`,
    ].join('\n');
    $('#log').textContent = entries.slice(-60).reverse().map(e => `${(e.at / 1000).toFixed(2).padStart(7)} ${e.text}${e.count > 1 ? ` x${e.count}` : ''}  [${e.via}]`).join('\n');
}

/* ======================================================================
   Building the device, once
   ====================================================================== */
const tipFor = (title, about, code = '') => `data-title="${title}" data-about="${about}" data-tipkey="${code}" aria-label="${title}"`;
const hint = code => `<i class="hint" data-code="${code}"></i>`;
const tile = (action, name, iconName, about, code, extra = '') => `<button class="tile ${extra}" data-do="${action}" ${tipFor(name, about, code)}>${ICONS[iconName]}<small>${name}</small>${hint(code)}</button>`;
const KNOB_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV'];
const at = degrees => a => [60 + a * Math.cos(degrees * Math.PI / 180), 60 + a * Math.sin(degrees * Math.PI / 180)];
const sweep = (r, from, to) => line(30, k => at(mix(from, to, k))(r));

function build() {
    const ticks = range(11).map(i => { const p = at(135 + i * 27); return `M${p(52).map(r1).join(' ')}L${p(57).map(r1).join(' ')}`; }).join('');
    const knob = i => `<div class="enc" data-enc="${i}" style="--c:${C(i)}"><div class="knob" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"><svg viewBox="0 0 120 120" fill="none" stroke-linecap="round"><path class="ticks" d="${ticks}"/><path class="track" d="${sweep(46, 135, 405)}"/><path class="fill"/><circle class="disc" cx="60" cy="60" r="36"/><g class="turn"><path class="mark" d="M60 30V42"/></g></svg></div><span class="name"></span><button class="val"></button><button class="alt"></button>${hint(KNOB_KEYS[i])}</div>`;
    const toggle = (name, options) => `<div class="toggle" role="radiogroup" aria-label="${name}">${options.map(([id, label]) => `<button role="radio" data-set="${name}:${id}"><span>${label}</span></button>`).join('')}</div>`;

    device.innerHTML = `
        <svg width="0" height="0" style="position:absolute"><linearGradient id="metal" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fbfbfb"/><stop offset="1" stop-color="#b9bcbf"/></linearGradient></svg>
        ${range(4).map(knob).join('')}
        <nav class="modes" aria-label="Modes">${tile('mode:synth', 'Synth', 'synth', 'Play and shape a synth sound', 'Digit1')}${tile('mode:drum', 'Drum', 'drum', 'Play and shape a drum kit', 'Digit2')}${tile('mode:tape', 'Tape', 'tape', 'Six stereo tracks. Loop, cut and change speed', 'Digit3')}${tile('mode:mixer', 'Mixer', 'mixer', 'Level, pan, mute and solo, then the master', 'Digit4')}</nav>
        <div class="strip"><div class="where" id="where"></div><div class="picture"><svg viewBox="-168 -168 336 336"><circle r="164" fill="var(--screen)"/><circle r="164" fill="none" stroke="var(--hue)" stroke-width="4"/><g id="art"></g></svg></div><div class="pick" id="slot"></div></div>
        <div class="bay" id="bay">
            <div class="seq"><header id="seqhead"></header><div class="steps">${range(STEPS).map(i => `<div class="step" data-step="${i}" role="button" aria-label="Step ${i + 1}"></div>`).join('')}</div></div>
            <div class="lanes" id="lanes"></div>
            <div class="strips">${range(TRACKS).map(i => `<div class="strip6" data-strip="${i}"><b></b><div class="fader" data-fader="${i}" role="slider" aria-label="Track ${i + 1} level"><i></i><u></u></div><button data-trackalt="${i}:0">Mute</button><button data-trackalt="${i}:1">Solo</button></div>`).join('')}</div>
        </div>
        <div class="transport">${[['tape', 'Tape', 'tape', 'Space', 'Enter'], ['pattern', 'Pattern', 'steps', 'Space', 'Enter']].map(([id, name, mark, play, rec], n) => { const shift = n ? '' : 'Shift+'; return `${n ? `<button class="tile link" data-do="link" ${tipFor('Link', 'Linked: either Play starts tape and pattern together', '')}>${ICONS.link}<small>Link</small></button>` : ''}<section class="deck" aria-label="${name}"><h2>${ICONS[mark]}<span id="${id}name">${name}</span></h2>${tile(`play:${id}`, 'Play', 'play', n ? 'Start or stop the pattern' : 'Start or stop the tape', shift + play, 'play')}${tile(`stop:${id}`, 'Stop', 'stop', n ? 'Stop the pattern' : 'Stop the tape. Press again to rewind', '', 'stop')}${tile(`record:${id}`, 'Rec', 'rec', n ? 'Play along and the notes land on the steps' : 'Record the selected tracks to tape', shift + rec, 'rec')}</section>`; }).join('')}</div>
        <div class="row">
            <div class="tile tracks" id="tracks">${range(TRACKS).map(i => `<button data-track="${i}" ${tipFor(`Track ${i + 1}`, 'Click to select. Shift-click or hold to select several', '')}><i></i><span>${i + 1}</span></button>`).join('')}</div>
            <div class="pages">${tile('page:filter', 'Filter', 'filter', 'Synths and drums both pass through here', 'Digit5')}${tile('page:envelope', 'Envelope', 'envelope', 'Amp and filter envelopes', 'Digit6')}
                <div class="tile fx"><button data-do="page:fx1" ${tipFor('FX 1', 'First effect', 'Digit7')}>${effectIcon(1)}</button><button data-do="page:fx2" ${tipFor('FX 2', 'Second effect, after FX 1', 'Digit8')}>${effectIcon(2)}</button><button data-do="fx" ${tipFor('Effects', 'Back to the effect you used last', '')}><small id="fxnames"></small></button></div>
                ${tile('page:motion', 'Motion', 'motion', 'Two LFOs that move other settings', 'Digit9')}</div>
            <div class="tile tempo" id="tempo" role="button" tabindex="0" ${tipFor('Tempo', 'Drag up or down, or click for swing, tap and click', 'KeyM')}><b id="bpm"></b><small>BPM</small><span class="beats">${'<i></i>'.repeat(4)}</span><svg class="metro" viewBox="0 0 100 62" aria-hidden="true"><path class="scale" d="${line(24, k => { const a = (-128 + 76 * k) * Math.PI / 180; return [50 + 54 * Math.cos(a), 60 + 54 * Math.sin(a)]; })}"/><g id="wand"><path class="wand" d="M50 60V9"/><rect class="weight" x="44" y="20" width="12" height="9" rx="1.5"/></g><circle class="weight" cx="50" cy="60" r="3"/></svg></div>
        </div>
        <div class="lower"><div class="keys" id="keys"></div><div class="side"><div class="tile switch">${['notes', 'steps'].map(k => `<button data-input="${k}" ${tipFor(k === 'notes' ? 'Notes' : 'Steps', k === 'notes' ? 'Letter keys play notes' : 'Letter keys work the 16 steps, printed on each one', 'Backquote')}><small>${k === 'notes' ? 'Notes' : 'Steps'}</small></button>`).join('')}</div><button class="tile" data-do="octave:-1" ${tipFor('Octave down', '', 'Minus')}>${ICONS.minus}</button><button class="tile" data-do="octave:1" ${tipFor('Octave up', '', 'Equal')}>${ICONS.plus}</button></div></div>
        <section class="drawer settings" data-drawer="settings" aria-label="Settings"><h2>Settings</h2>
            <div class="line"><span>Style</span>${toggle('style', Object.entries(STYLES).map(([id, st]) => [id, st.name]))}</div>
            <div class="swatches" role="radiogroup" aria-label="Colours">${Object.entries(COLOURS).map(([id, c]) => `<button role="radio" data-set="colours:${id}"><svg width="26" height="26" viewBox="0 0 26 26" style="flex:none;width:26px;height:26px">${range(4).map(i => rect(i % 2 * 13, (i >> 1) * 13, 13, 13, c.swatch ? c.swatch[i] : `var(--own${i})`)).join('')}</svg>${c.name}</button>`).join('')}</div>
            <div class="line"><span>Show all key hints</span>${toggle('hints', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line"><span>Debug information</span>${toggle('debug', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line"><span>Microphone</span><span class="dim">Not built yet</span></div><div class="line"><span>MIDI devices</span><span class="dim">Not built yet</span></div><div class="line"><span>Projects</span><span class="dim">Not built yet</span></div></section>
        <section class="drawer speed" data-drawer="tempo" aria-label="Tempo"><h2>Tempo</h2>
            <div class="line"><span>Speed</span><button class="val" data-entry="tempo"></button><button class="alt" data-do="tap"><span>Tap</span></button></div>
            <div class="line"><span>Swing</span><button class="val" data-entry="swing"></button></div>
            <div class="line"><span>Metronome</span>${toggle('click', [['false', 'Off'], ['true', 'On']])}</div></section>
        <section class="drawer browse" data-drawer="browse" aria-label="Browse sounds"><header><h2 id="browsename"></h2>
            <label for="thumbsize">Size <input id="thumbsize" type="range" min="3" max="13" step=".5"><output id="thumbout"></output></label>
            <div class="toggle" role="radiogroup" aria-label="View"><button role="radio" data-view="list">${ICONS.list}<span>List</span></button><button role="radio" data-view="icons">${ICONS.grid}<span>Icons</span></button></div>
            <button class="shut" data-do="drawer:browse" aria-label="Close">${ICONS.close}</button></header><div class="items" id="items"></div></section>
        <div class="pad" id="pad" role="dialog" aria-label="Number pad"><output></output><small id="padrange"></small><div class="grid">${['7', '8', '9', '⌫', '4', '5', '6', 'k', '1', '2', '3', 'Set', '−', '0', '.'].map(k => `<button data-pad="${k}" class="${k === 'Set' ? 'enter word' : ''}">${k}</button>`).join('')}<button class="word" data-pad="Reset" style="grid-column:span 2">Reset</button><button class="word" data-pad="Cancel" style="grid-column:span 2">Cancel</button></div></div>`;

    $('#bar').innerHTML = `<strong>humdrum</strong><button data-do="undo" ${tipFor('Undo', '', 'Backspace')}>${ICONS.undo}<span>Undo</span></button><button class="opener" data-do="settings" ${tipFor('Settings', '', 'Digit0')}>${ICONS.settings}<span>Settings</span></button>`;
    $('#debug').innerHTML = '<pre id="facts"></pre><pre id="log"></pre>';
}

/* ======================================================================
   Painting
   ====================================================================== */
let labels = {};
const FIXED = { Space: 'Space', Enter: 'Enter', Escape: 'Esc', Semicolon: ';', Backquote: '`', Minus: '-', Equal: '=' };
const keyLabel = code => (labels[code] || FIXED[code] || code.replace(/Key|Digit/, '').replace(/([a-z])([A-Z])/, '$1 $2')).toUpperCase().replace(/^(SPACE|ENTER|ESC)$/, s => s[0] + s.slice(1).toLowerCase());

function refresh() {
    const page = PAGES[pageId()], now = variant(), sound = state.mode === 'synth' || state.mode === 'drum';
    body.className = [state.style, state.hints && 'hints', state.debug && 'debugging', state.input === 'steps' && 'letters-steps', ...['touch', 'narrow', 'compact', 'tall'].filter(c => body.classList.contains(c))].filter(Boolean).join(' ');
    body.dataset.colours = state.colours;
    device.style.setProperty('--hue', C(HUES[state.mode]));

    $$('[data-do]').forEach(b => {
        const [what, id] = b.dataset.do.split(':');
        if (what === 'mode') b.classList.toggle('active', id === state.mode);
        if (what === 'page') b.classList.toggle(id.startsWith('fx') ? 'on' : 'active', sound && id === state.page);
        if (what === 'play') b.classList.toggle('on', state[id].playing);
        if (what === 'record') b.classList.toggle('on', state[id].recording);
        if (what === 'link') b.classList.toggle('on', state.link);
        if (what === 'settings') b.classList.toggle('on', drawer.id === 'settings');
        if (/^(mode|page|play|record|link)$/.test(what)) b.setAttribute('aria-pressed', b.matches('.active, .on'));
    });
    $('.fx').classList.toggle('active', sound && state.page.startsWith('fx'));
    $('#fxnames').textContent = ['fx1', 'fx2'].map(id => PAGES[id].variants[track().variant[id]].name).join(' + ');

    /* Beside the picture: always the kind of thing on this page. The name opens the browser. */
    const ids = Object.keys(page.variants);
    $('#slot').innerHTML = ids.length === 1 ? `<span class="what plain">${now.name}</span>`
        : page.toggle ? `<div class="toggle" role="radiogroup" aria-label="${page.about}">${ids.map(id => `<button role="radio" aria-checked="${id === variantId()}" class="${id === variantId() ? 'on' : ''}" data-variant="${id}"><span>${page.variants[id].name}</span></button>`).join('')}</div>`
        : `<button class="arrow" data-by="-1" aria-label="Previous ${page.about.toLowerCase()}">${ICONS.left}</button><button class="what ${drawer.id === 'browse' ? 'on' : ''}" data-do="drawer:browse" aria-expanded="${drawer.id === 'browse'}" data-title="Browse" data-about="See every choice as a list or as icons"><span>${now.name}</span>${ICONS.down}</button><button class="arrow" data-by="1" aria-label="Next ${page.about.toLowerCase()}">${ICONS.right}</button>`;
    $('#where').innerHTML = `<b>${page.name}</b><span>${state.selected.size > 1 ? 'Tracks' : 'Track'} ${[...state.selected].sort().map(i => i + 1).join(' ')}</span>`;
    if (drawer.id === 'browse' && (page.toggle || ids.length < 3)) drawer = { id: '' };
    device.querySelector('.bay').dataset.view = state.mode === 'tape' || state.mode === 'mixer' ? state.mode : 'steps';

    $$('.enc').forEach((el, i) => {
        const p = now.params[i], knob = $('.knob', el), val = $('.val', el), alt = $('.alt', el), text = p ? print(p, shownValue(i)) : '';
        el.classList.toggle('sel', i === state.knob); el.classList.toggle('blank', !p); el.classList.toggle('locked', state.edit !== null && lockOf(activeStep(), i) !== null);
        $('.name', el).textContent = p ? p.name : 'Not used';
        if (!$('input', val)) val.textContent = p ? text : '-';
        knob.setAttribute('aria-label', p ? p.name : 'Not used'); knob.setAttribute('aria-valuenow', Math.round((values()[i] || 0) * 100)); knob.setAttribute('aria-valuetext', text);
        knob.dataset.title = p ? p.name : ''; knob.dataset.about = 'Drag, scroll or use the up and down arrows. Double-click to reset'; knob.dataset.tipkey = KNOB_KEYS[i];
        val.dataset.title = 'Type a value'; val.dataset.about = p ? `From ${printReal(p, p.lo)} to ${printReal(p, p.hi)}` : ''; val.dataset.tipkey = 'KeyN';
        const on = p?.alt ? alts()[i] : 0, label = p?.alt?.states[on];
        alt.disabled = !p?.alt; alt.classList.toggle('lit', on > 0);
        alt.innerHTML = p?.alt ? `${p.alt.states === CURVES ? curveIcon(on, i === 0) : ''}<span>${label}</span>` : '';
        alt.setAttribute('aria-label', p?.alt ? `${p.name}: ${label}` : 'No second setting');
        alt.dataset.title = p?.alt ? label : ''; alt.dataset.about = p?.alt?.about || ''; alt.dataset.tipkey = `Shift+${KNOB_KEYS[i]}`;
    });

    $('#bpm').textContent = state.bpm;
    const tempoVal = $('[data-entry=tempo]'), swingVal = $('[data-entry=swing]');
    if (!$('input', tempoVal)) tempoVal.textContent = `${state.bpm} BPM`;
    if (!$('input', swingVal)) swingVal.textContent = print(SWING, state.swing);
    $$('[data-track]').forEach((b, i) => { b.classList.toggle('on', state.selected.has(i)); b.setAttribute('aria-pressed', state.selected.has(i)); });
    $$('[data-input]').forEach(b => { b.classList.toggle('on', b.dataset.input === state.input); });
    $$('[data-set]').forEach(b => { const [name, id] = b.dataset.set.split(':'), on = String(state[name]) === id; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $$('.drawer').forEach(d => d.classList.toggle('open', d.dataset.drawer === drawer.id));
    $$('[data-code]').forEach(el => { el.textContent = keyLabel(el.dataset.code); });
    buildKeys(); buildSteps(); paintLanes(); paintStrips(); paintBrowser(); paintSteps(); paintKeys(); fit(); if (state.debug) paintDebug(); wake();
}

/* The keyboard is a piano or 16 drum pads. In Steps, the letters move up onto the steps.
   Letters sit where they are on a computer keyboard. */
const LOWER = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'];
const UPPER = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'];
const WHITE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16], BLACK = [null, 1, 3, null, 6, 8, 10, null, 13, 15];
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const PADS = [...UPPER.slice(0, 8), ...LOWER.slice(0, 8)];
const face = () => state.mode === 'drum' ? 'drums' : 'piano';
const noteName = n => NOTE_NAMES[n % 12] + (4 + state.octave + Math.floor(n / 12));
let builtFace = '';
function buildKeys() {
    const want = `${face()} ${state.octave} ${Object.keys(labels).length}`;
    if (want === builtFace) return;
    builtFace = want;
    const inside = (code, text) => `<b class="letter">${keyLabel(code)}</b><span>${text}</span>`;
    $('#keys').innerHTML = face() === 'piano'
        ? WHITE.map((n, i) => `<div class="key white" data-note="${n}" style="left:${i * 10}%">${inside(LOWER[i], noteName(n))}</div>`).join('') + BLACK.map((n, i) => n === null ? '' : `<div class="key black" data-note="${n}" style="left:${i * 10 - 3.2}%">${inside(UPPER[i], noteName(n))}</div>`).join('')
        : `<div class="pads">${PADS.map((code, i) => { const n = i < 8 ? i + 8 : i - 8; return `<div class="key" data-note="${n}">${inside(code, DRUMS[n])}</div>`; }).join('')}</div>`;
}
/* What a letter does right now: exactly what is printed where you see it */
function letterAction(code) {
    if (state.input === 'steps') { const step = PADS.indexOf(code); return step < 0 ? null : { step }; }
    if (face() === 'piano') { const note = LOWER.includes(code) ? WHITE[LOWER.indexOf(code)] : BLACK[UPPER.indexOf(code)]; return note === undefined || note === null ? null : { note }; }
    const i = PADS.indexOf(code);
    return i < 0 ? null : { note: i < 8 ? i + 8 : i - 8 };
}
function paintKeys() { $$('#keys [data-note]').forEach(el => el.classList.toggle('down', live.held.has(+el.dataset.note))); }
const barCount = () => track().steps.length / STEPS;
function buildSteps() {
    const steps = track().steps, first = state.bar * STEPS, drums = track().source === 'drum', edit = state.edit === null ? null : steps[state.edit];
    $('#seqhead').innerHTML = edit
        ? `<b>Step ${state.edit + 1}</b><p style="margin:0">Turn a knob to lock it on this step only</p><button data-do="clearLocks" style="margin-left:auto"><span>Clear locks</span></button><button data-do="editStep:none"><span>Done</span></button>`
        : `<b>Bars</b><div class="bars">${range(MAX_BARS).map(i => `<button class="${i < barCount() ? 'has' : 'none'} ${i === state.bar ? 'view' : ''}" data-bar="${i}" aria-label="${i < barCount() ? 'Bar' : 'Add bar'} ${i + 1}"><span>${i < barCount() ? i + 1 : '+'}</span></button>`).join('')}</div>${barCount() > 1 ? '<button data-do="dropBar" aria-label="Remove the last bar"><span>Remove last</span></button>' : ''}<p>Tap a step to switch it. Hold it and turn a knob to lock.</p>`;
    $$('.steps .step').forEach((el, i) => {
        const step = steps[first + i], high = drums ? 15 : 16, locked = Object.values(step.locks).some(l => l.some(v => v !== null));
        el.classList.toggle('lit', step.notes.length > 0); el.classList.toggle('cur', i === state.cursor); el.classList.toggle('edit', state.edit === first + i);
        el.setAttribute('aria-pressed', step.notes.length > 0);
        el.innerHTML = step.notes.map(n => `<i style="bottom:${24 + n.note / high * 62}%;width:${n.length * 80}%;opacity:${.35 + n.velocity * .65}"></i>`).join('') + `<em>${first + i + 1}</em>${locked ? '<u></u>' : ''}<b class="letter">${keyLabel(PADS[i])}</b>`;
    });
}
function paintSteps() {
    const now = live.position < 0 ? -1 : live.position % track().steps.length, beat = ticking() ? Math.floor(live.beats) % 4 : -1;
    $$('.steps .step').forEach((el, i) => el.classList.toggle('now', now === state.bar * STEPS + i));
    $$('.bars button').forEach((el, i) => el.classList.toggle('playing', now >= 0 && Math.floor(now / STEPS) === i));
    $$('.beats i').forEach((el, i) => el.classList.toggle('on', beat === i));
}
/* Tape lanes and mixer strips share the steps' place, one set per mode */
function paintLanes() {
    const [position, , from, length] = state.shared.values.tape, off = state.shared.alts.tape[3];
    $('#tapename').textContent = `${(position * TAPE_SPAN).toFixed(1)} s`;
    if (state.mode !== 'tape') return;
    $('#lanes').innerHTML = state.clips.map((lane, i) => `<div class="lane ${state.selected.has(i) ? 'on' : ''}"><em>${i + 1}</em>${lane.map(c => `<i class="${c.live ? 'live' : ''}" style="left:${c.a * 100}%;width:${(c.b - c.a) * 100}%"></i>`).join('')}</div>`).join('')
        + (off ? '' : `<div class="loop" style="left:${from * 100}%;width:${Math.min(1 - from, length) * 100}%"></div>`) + `<div class="head" style="left:${position * 100}%"></div>`;
}
function paintStrips() {
    if (state.mode !== 'mixer') return;
    $$('.strip6').forEach((el, i) => {
        const t = state.tracks[i]; el.classList.toggle('on', state.selected.has(i));
        $('b', el).textContent = `${i + 1} ${t.source === 'drum' ? 'Drums' : PAGES.synth.variants[t.variant.synth].name}`; $('.fader i', el).style.height = `${t.values.track[0] * 100}%`;
        $$('button', el).forEach((b, n) => { b.classList.toggle('on', !!t.alts.track[n]); b.setAttribute('aria-pressed', !!t.alts.track[n]); });
    });
}

/* The browser: every choice for this page, drawn with its own settings */
function paintBrowser() {
    if (drawer.id !== 'browse') return;
    const page = PAGES[pageId()], { view, size } = state.browse, items = $('#items'), key = `${state.lead} ${pageId()} ${view} ${Object.keys(page.variants).length}`;
    $('#browsename').textContent = page.about; const count = document.createElement('span'); $('#browsename').append(count); $('#thumbsize').value = size; $('#thumbout').textContent = size.toFixed(1);
    $$('[data-view]', $('.browse')).forEach(b => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-checked', b.dataset.view === view); });
    items.className = `items ${view}`; items.style.setProperty('--thumb', `${size}em`); items.setAttribute('role', 'radiogroup');
    if (items.dataset.key !== key) {
        items.dataset.key = key;
        items.innerHTML = Object.entries(page.variants).map(([id, v]) => `<button role="radio" data-variant="${id}"><svg viewBox="-168 -168 336 336" aria-hidden="true">${ART[v.kind || id](track().values[id], track().alts[id], 0, 0, { variant: v })}</svg><span>${v.name}</span></button>`).join('');
    }
    $$('button', items).forEach(b => b.setAttribute('aria-checked', b.dataset.variant === variantId()));
    const more = items.scrollHeight > items.clientHeight + 4 || items.scrollWidth > items.clientWidth + 4;
    count.textContent = `${Object.keys(page.variants).length}${more ? ', scroll for more' : ''}`;
}
const sharedArt = new Set(['tape', 'mixer']);          /* drawn wider than the others, so scaled to match */
function paintArt() {
    const v = variant(), extra = { variant: v, levels: live.levels, selected: state.selected, lead: state.lead, clips: state.clips, trackValues: i => state.tracks[i].values.track };
    $('#art').innerHTML = `<g transform="scale(${sharedArt.has(pageId()) ? .95 : 1.08})">${ART[v.kind || variantId()](live.shown, alts(), live.energy, live.phase, extra)}</g>`;
    if (state.mode === 'mixer') $$('.fader u').forEach((el, i) => { el.style.height = `${live.levels[i] * 92}%`; });
    $$('.enc').forEach((el, i) => {
        $('.fill', el).setAttribute('d', sweep(46, 135, 135 + 270 * live.shown[i]));
        $('.turn', el).setAttribute('transform', `rotate(${r1(-135 + live.shown[i] * 270)} 60 60)`);
    });
    $$('.tracks i').forEach((el, i) => el.style.setProperty('--level', (.12 + .88 * live.levels[i]).toFixed(2)));
}
/* One swing per beat: the wand reaches an end exactly on the beat, and the weight flashes */
function paintMetronome() {
    const on = ticking(), within = live.beats % 1, hit = on && within < .16, angle = !on || calm.matches ? 0 : 36 * Math.cos(Math.PI * live.beats);
    $('#wand').setAttribute('transform', `rotate(${r1(angle)} 50 60)`);
    $('#wand .weight').setAttribute('class', hit && Math.floor(live.beats) % 4 === 0 ? 'weight hit' : 'weight');
    $('#wand').style.opacity = calm.matches && on && !hit ? .35 : 1;
}
/* 1em = 1% of the device width. The whole device always fits the window. */
function fit() {
    const narrow = innerWidth < 640, tall = innerHeight > innerWidth * .9, stage = $('#stage');
    for (const [name, on] of Object.entries({ narrow, tall, compact: innerWidth < 900 })) body.classList.toggle(name, on);
    const w = stage.clientWidth - (state.debug && !tall ? 300 : 0) - 12, h = stage.clientHeight - (state.debug && tall ? 190 : 0) - 14;
    device.style.fontSize = `${narrow ? Math.min(w / 50, h / 104) : Math.min(w / 100, h / 60)}px`;
}

const audible = i => { const mixer = state.tracks.map(t => t.alts.track), solo = mixer.some(a => a[1]); return !mixer[i][0] && (!solo || mixer[i][1]); };
let raf = 0, last = 0;
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
/* Position is worked out from the clock each time, so swing and tempo changes cannot drift */
function advancePattern() {
    const sixteenths = live.beats * 4, pair = Math.floor(sixteenths / 2), late = 2 * toReal(SWING, state.swing) / 100, position = pair * 2 + (sixteenths - pair * 2 >= late ? 1 : 0);
    if (position === live.position) return;
    live.position = position;
    state.tracks.forEach((t, i) => { if (t.steps[position % t.steps.length].notes.length && audible(i)) live.levels[i] = Math.max(.15, t.values.track[0]); });
    const now = position % track().steps.length;
    if (track().steps[now].notes.length && audible(state.lead)) live.energy = 1;
    if (live.follow && state.edit === null && Math.floor(now / STEPS) !== state.bar) { state.bar = Math.floor(now / STEPS); buildSteps(); }
    if (state.pattern.recording) buildSteps();
    paintSteps(); if (state.debug) paintDebug();
}
function advanceTape(dt) {
    const tape = state.shared.values.tape, [reverse, loopOff] = [state.shared.alts.tape[1], state.shared.alts.tape[3]], speed = toReal(PAGES.tape.variants.tape.params[1], tape[1]) / 100 * (reverse ? -1 : 1);
    const from = loopOff ? 0 : tape[2], to = loopOff ? 1 : Math.min(1, tape[2] + Math.max(.02, tape[3])), before = tape[0];
    tape[0] += dt * speed / TAPE_SPAN;
    const wrapped = tape[0] >= to && before < to || tape[0] < from && before >= from || tape[0] > 1 || tape[0] < 0;
    if (wrapped) { tape[0] = speed > 0 ? from : to - .0001; if (state.tape.recording) { closeClips(); state.selected.forEach(i => state.clips[i].push({ a: tape[0], b: tape[0], from: tape[0], live: true })); } }
    state.clips.forEach((lane, i) => lane.forEach(clip => {
        if (clip.live) { clip.a = Math.min(clip.from, tape[0]); clip.b = Math.max(clip.from, tape[0]); }
        else if (tape[0] >= clip.a && tape[0] < clip.b && audible(i)) live.levels[i] = Math.max(live.levels[i], state.tracks[i].values.track[0] * (.45 + .3 * Math.abs(Math.sin(tape[0] * 900 + i))));
    }));
    paintLanes();
    if (state.mode === 'tape') $$('.val').slice(0, 1).forEach(el => { if (!$('input', el)) el.textContent = print(variant().params[0], tape[0]); });
}
function frame(now) {
    const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now; raf = 0;
    let moving = ticking() || live.held.size > 0;
    if (ticking()) {
        const beatBefore = Math.floor(live.beats);
        live.beats += dt * state.bpm / 60;
        if (state.pattern.playing) advancePattern();
        if (Math.floor(live.beats) !== beatBefore) paintSteps();
    }
    if (state.tape.playing) advanceTape(dt);
    live.levels = live.levels.map((l, i) => { const floor = live.held.size && i === state.lead ? .5 : 0, next = Math.max(floor, l * Math.exp(-dt * 5)); if (next > .01) moving = true; return next > .01 ? next : 0; });
    live.energy = calm.matches ? 0 : Math.max(live.held.size ? .5 : 0, live.energy * Math.exp(-dt * 5));
    if (!calm.matches) live.phase += dt * (.15 + live.energy);
    const target = values().map((_, i) => shownValue(i)), id = `${state.lead} ${variantId()}`, ease = calm.matches || live.shownFor !== id ? 1 : 1 - Math.exp(-dt * 24);
    live.shownFor = id;
    live.shown = target.map((v, i) => { const gap = v - live.shown[i]; if (Math.abs(gap) < .0005) return v; moving = true; return live.shown[i] + gap * ease; });
    const before = performance.now(); paintArt(); paintMetronome(); stats.draw = mix(stats.draw, performance.now() - before, .1);
    stats.frames++; if (now - stats.since > 500) { stats.fps = Math.round(stats.frames * 1000 / (now - stats.since)); stats.frames = 0; stats.since = now; if (state.debug) paintDebug(); }
    if (moving) raf = requestAnimationFrame(frame);
}

/* ======================================================================
   Typing numbers: inline with a mouse, a number pad with touch
   ====================================================================== */
function entryFor(el) {
    if (el.dataset.entry === 'tempo') return { p: TEMPO, get: () => toUnit(TEMPO, state.bpm), set: v => run('tempo', toReal(TEMPO, v)) };
    if (el.dataset.entry === 'swing') return { p: SWING, get: () => state.swing, set: v => run('swing', v) };
    const i = +el.closest('.enc').dataset.enc, p = variant().params[i];
    return p && { p, get: () => values()[i], set: v => run('set', i, v) };
}
let padEntry = null, padText = '';
function openPad(entry) { padEntry = entry; padText = ''; $('#pad').classList.add('open'); paintPad(); }
function closePad() { padEntry = null; $('#pad').classList.remove('open'); }
function paintPad() {
    $('#pad output').innerHTML = `<span>${padText || print(padEntry.p, padEntry.get())}</span><small>${padEntry.p.name}</small>`;
    $('#padrange').textContent = `${printReal(padEntry.p, padEntry.p.lo)} to ${printReal(padEntry.p, padEntry.p.hi)}`;
}
function pressPad(key) {
    if (key === 'Cancel') return closePad();
    if (key === 'Reset') { padEntry.set(padEntry.p.start); return closePad(); }
    if (key === 'Set') { const v = parse(padEntry.p, padText); if (v !== null) padEntry.set(v); return closePad(); }
    padText = key === '⌫' ? padText.slice(0, -1) : key === '−' ? (padText[0] === '-' ? padText.slice(1) : `-${padText}`) : (padText + key).slice(0, 8);
    paintPad();
}
function openInline(el) {
    const entry = entryFor(el), input = document.createElement('input');
    if (!entry || $('input', el)) return;
    input.value = el.textContent; input.id = 'typed-value'; input.autocomplete = 'off'; input.inputMode = 'decimal'; input.setAttribute('aria-label', entry.p.name);
    el.replaceChildren(input); input.focus(); input.select();
    const finish = keep => { if (!input.isConnected) return; const v = keep ? parse(entry.p, input.value) : null; el.replaceChildren(); via = 'typed'; if (v !== null) entry.set(v); else refresh(); };
    input.onblur = () => finish(true);
    input.onkeydown = event => { event.stopPropagation(); if (event.key === 'Enter') finish(true); if (event.key === 'Escape') finish(false); };
}

/* ======================================================================
   Mouse and touch
   ====================================================================== */
const pointers = new Map();
addEventListener('pointerdown', event => {
    via = event.pointerType; body.classList.toggle('touch', event.pointerType === 'touch'); hideTip();
    const t = event.target, knob = t.closest('.knob'), key = t.closest('#keys [data-note]'), step = t.closest('.step'), fader = t.closest('[data-fader]'), lanes = t.closest('.lanes'), dot = t.closest('[data-track]'), tempo = t.closest('#tempo');
    if (drawer.id && drawer.id !== 'browse' && !t.closest('.drawer, .opener, #tempo')) { drawer = { id: '' }; refresh(); }
    if (padEntry && !t.closest('#pad, .val')) closePad();
    const base = { x: event.clientX, y: event.clientY, moved: 0 };
    if (knob) { const i = +knob.parentElement.dataset.enc; remember(); run('knob', i); pointers.set(event.pointerId, { ...base, kind: 'knob', i }); }
    else if (key) { if (t.hasPointerCapture?.(event.pointerId)) t.releasePointerCapture(event.pointerId); noteOn(+key.dataset.note); pointers.set(event.pointerId, { kind: 'key', note: +key.dataset.note }); }
    else if (step) { pressStep(+step.dataset.step); pointers.set(event.pointerId, { kind: 'step' }); }
    else if (fader) { remember(); const i = +fader.dataset.fader; const box = fader.getBoundingClientRect(); run('track', i); run('fader', i, (box.bottom - event.clientY) / box.height); pointers.set(event.pointerId, { kind: 'fader', i, box }); }
    else if (t.closest('.strip6 b')) run('track', +t.closest('.strip6').dataset.strip, event.shiftKey);
    else if (lanes) { const box = lanes.getBoundingClientRect(), i = Math.min(5, Math.floor((event.clientY - box.top) / box.height * 6)); run('track', i, event.shiftKey); scrub(event, box); pointers.set(event.pointerId, { kind: 'scrub', box }); }
    else if (dot) { const i = +dot.dataset.track, held = { ...base, kind: 'track', i }; held.timer = setTimeout(() => { held.done = true; run('track', i, true); }, 420); pointers.set(event.pointerId, held); }
    else if (tempo) { remember(); pointers.set(event.pointerId, { ...base, kind: 'tempo', bpm: state.bpm }); }
});
/* A quick press switches a step. Holding it opens it for locks; if you turned a knob
   while holding, letting go closes it again. Letter keys behave the same way. */
function pressStep(i) {
    const n = state.bar * STEPS + i;
    if (state.edit !== null) { live.press = { done: true, used: false }; run('editStep', state.edit === n ? null : n); return; }
    const press = live.press = { n, used: false, done: false };
    press.timer = setTimeout(() => { press.done = true; run('editStep', n); }, 260);
}
function releaseStep() {
    const press = live.press; live.press = null; if (!press) return;
    clearTimeout(press.timer);
    if (!press.done) run('step', press.n); else if (press.used) run('editStep', null);
}
function scrub(event, box) { run('set', 0, clamp((event.clientX - box.left) / box.width)); }

addEventListener('pointermove', event => {
    const held = pointers.get(event.pointerId);
    moveTip(event);
    if (!held) return;
    const dx = event.clientX - held.x, dy = held.y - event.clientY;
    if (held.kind === 'knob') { via = event.pointerType; run('turn', held.i, (dx + dy) / 240 * (event.shiftKey ? .2 : 1)); held.x = event.clientX; held.y = event.clientY; }
    if (held.kind === 'fader') run('fader', held.i, (held.box.bottom - event.clientY) / held.box.height);
    if (held.kind === 'scrub') { state.shared.values.tape[0] = clamp((event.clientX - held.box.left) / held.box.width); refresh(); }
    if (held.kind === 'tempo') { held.moved = Math.max(held.moved, Math.abs(dy)); if (held.moved > 4) run('tempo', held.bpm + dy / 3); }
    if (held.kind === 'key') {
        const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('#keys [data-note]'), note = key ? +key.dataset.note : null;
        if (note !== held.note) { if (held.note !== null) noteOff(held.note); held.note = note; if (note !== null) noteOn(note); }
    }
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, event => {
    const held = pointers.get(event.pointerId); pointers.delete(event.pointerId);
    if (held?.kind === 'key' && held.note !== null) noteOff(held.note);
    if (held?.kind === 'step') releaseStep();
    if (held?.kind === 'track') { clearTimeout(held.timer); if (!held.done && type === 'pointerup') run('track', held.i, event.shiftKey); }
    if (held?.kind === 'tempo' && held.moved <= 4 && type === 'pointerup') run('drawer', 'tempo', true);
});
addEventListener('wheel', event => {
    if (event.target.closest?.('.items')) return;
    const enc = event.target.closest?.('.enc'); event.preventDefault();
    if (enc) { via = 'scroll'; run('turn', +enc.dataset.enc, -(event.deltaY + event.deltaX) / 1600); }
}, { passive: false });
for (const type of ['contextmenu', 'gesturestart']) addEventListener(type, event => event.preventDefault());

let typing = 0;
addEventListener('click', event => {
    const t = event.target.closest('button, #tempo'); if (!t) return;
    const d = t.dataset, keyed = event.detail === 0;
    if (d.pad) pressPad(d.pad);
    else if (d.variant) run('variantTo', d.variant);
    else if (d.by) run('variant', +d.by);
    else if (d.input) run('input', d.input);
    else if (d.track && keyed) run('track', +d.track, event.shiftKey);
    else if (d.set) { const [name, id] = d.set.split(':'); if (name === 'click') { if (String(state.click) !== id) run('click'); } else run(name, name === 'colours' || name === 'style' ? id : id === 'true'); }
    else if (d.bar) run('bar', +d.bar);
    else if (d.view) run('view', d.view);
    else if (d.trackalt) run('trackAlt', ...d.trackalt.split(':').map(Number));
    else if (d.do === 'editStep:none') run('editStep', null);
    else if (d.do === 'drawer:browse') run('drawer', 'browse', true);
    else if (d.do === 'stop:tape' && !state.tape.playing) run('rewind');
    else if (d.do === 'settings') run('drawer', 'settings', true);
    else if (d.do) { const [name, arg] = d.do.split(':'); run(name, ...(arg === undefined ? [] : [name === 'octave' ? +arg : arg])); }
    else if (t.matches('.alt')) run('alt', +t.closest('.enc').dataset.enc);
    else if (t.matches('.val') && !$('input', t)) {
        if (body.classList.contains('touch')) { const entry = entryFor(t); if (entry) openPad(entry); }
        else if (keyed) openInline(t); else { clearTimeout(typing); typing = setTimeout(() => openInline(t), 230); }
    }
    if (!keyed && document.activeElement?.tagName !== 'INPUT') document.activeElement?.blur();
});
addEventListener('dblclick', event => {
    const enc = event.target.closest('.enc');
    if (enc && event.target.closest('.knob, .val') && event.target.tagName !== 'INPUT') { clearTimeout(typing); run('reset', +enc.dataset.enc); }
});

/* Settings also open on hover; a click or tap pins them open */
let closing = 0;
document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    if (event.target.closest('.drawer, .opener')) clearTimeout(closing);
    if (event.target.closest('.opener') && !drawer.id) { via = 'hover'; drawer = { id: 'settings' }; log('drawer', ['settings']); refresh(); }
    else if (drawer.id === 'settings' && !drawer.pinned && !event.target.closest('.drawer, .opener')) { clearTimeout(closing); closing = setTimeout(() => { if (!drawer.pinned) { drawer = { id: '' }; refresh(); } }, 280); }
});

/* Tooltip beside the cursor, mouse only */
const tip = $('#tip'); let tipTimer = 0, tipOn = null;
function hideTip() { clearTimeout(tipTimer); tip.classList.remove('show'); tipOn = null; }
function moveTip(event) {
    if (event.pointerType !== 'mouse' || event.buttons) return hideTip();
    const el = event.target.closest?.('[data-title]');
    if (!el || !el.dataset.title || el.matches('.opener')) return hideTip();
    const flipX = event.clientX > innerWidth - 270, flipY = event.clientY > innerHeight - 90;
    tip.style.transform = `translate(${event.clientX + (flipX ? -14 : 14)}px, ${event.clientY + (flipY ? -14 : 18)}px) translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`;
    if (tipOn === el) return;
    clearTimeout(tipTimer); tipOn = el;
    const keys = el.dataset.tipkey ? el.dataset.tipkey.split('+').map(keyLabel).map(k => k === 'SHIFT' ? 'Shift' : k).join(' ') : '';
    tip.replaceChildren(...(keys ? [Object.assign(document.createElement('kbd'), { textContent: keys })] : []), Object.assign(document.createElement('b'), { textContent: el.dataset.title }), document.createElement('br'), el.dataset.about);
    tipTimer = setTimeout(() => tip.classList.add('show'), tip.classList.contains('show') ? 0 : 350);
}
document.addEventListener('pointerleave', hideTip);

/* ======================================================================
   Computer keyboard. By key position, so other layouts work too.
   These always work. The two letter rows do what the on-screen keys say.
   ====================================================================== */
const KEYS = {
    Space: e => run('play', e.shiftKey ? 'tape' : 'pattern'), Enter: e => run('record', e.shiftKey ? 'tape' : 'pattern'), Backspace: () => run('undo'), Escape: () => padEntry ? closePad() : drawer.id ? run('drawer', drawer.id) : state.edit !== null ? run('editStep', null) : run('stopAll'),
    Backquote: () => run('input'), IntlBackslash: () => run('input'), Minus: () => run('octave', -1), Equal: () => run('octave', 1),
    ArrowUp: e => run('turn', state.knob, e.shiftKey ? .005 : .025), ArrowDown: e => run('turn', state.knob, e.shiftKey ? -.005 : -.025), ArrowLeft: () => run('variant', -1), ArrowRight: () => run('variant', 1),
    Comma: () => run('cursor', -1), Period: () => run('cursor', 1), Slash: e => e.shiftKey ? run('hints', !state.hints) : run('step', state.bar * STEPS + state.cursor),
    KeyN: () => { const el = $$('.enc')[state.knob]; openInline($('.val', el)); }, KeyM: () => run('tap'), KeyB: () => run('click'), Digit0: () => run('drawer', 'settings', true),
    ...Object.fromEntries(KNOB_KEYS.map((code, i) => [code, e => run(e.shiftKey ? 'alt' : 'knob', i)])),
    ...Object.fromEntries(MODES.map((id, i) => [`Digit${i + 1}`, () => run('mode', id)])),
    ...Object.fromEntries(['filter', 'envelope', 'fx1', 'fx2', 'motion'].map((id, i) => [`Digit${i + 5}`, () => run('page', id)])),
};
const heldKeys = new Map(); let heldStep = '';
addEventListener('keydown', event => {
    if (event.target.tagName === 'INPUT') return;
    via = `key ${keyLabel(event.code)}`;
    if ((event.metaKey || event.ctrlKey) && event.code === 'KeyZ') { event.preventDefault(); run('undo'); return; }
    if (event.metaKey || event.ctrlKey) return;
    const digit = event.shiftKey && event.code.match(/^Digit([1-6])$/);
    if (digit) { event.preventDefault(); if (!event.repeat) run('track', +digit[1] - 1, event.altKey); return; }
    if (event.altKey || (/^(Space|Enter)$/.test(event.code) && event.target.matches('button:focus-visible, [role=button]:focus-visible'))) return;
    const always = KEYS[event.code], letter = letterAction(event.code);
    if (!always && !letter) return;
    event.preventDefault();
    if (event.repeat && !/^(Arrow(Up|Down)|Comma|Period)/.test(event.code)) return;
    if (/^Arrow(Up|Down)/.test(event.code) && !event.repeat) remember();
    if (always) always(event);
    else if (letter.step !== undefined) { heldStep = event.code; pressStep(letter.step); }
    else { heldKeys.set(event.code, letter.note); noteOn(letter.note); }
});
addEventListener('keyup', event => { if (event.code === heldStep) { heldStep = ''; releaseStep(); }  if (heldKeys.has(event.code)) { via = `key ${keyLabel(event.code)}`; noteOff(heldKeys.get(event.code)); heldKeys.delete(event.code); } });
addEventListener('blur', () => { heldKeys.clear(); live.held.clear(); paintKeys(); });
addEventListener('resize', fit);
addEventListener('input', event => { if (event.target.id === 'thumbsize') { via = 'slider'; run('size', +event.target.value); } });
device.addEventListener('keydown', event => { if (event.target.id === 'tempo' && /^(Enter|Space)$/.test(event.code)) { event.preventDefault(); event.stopPropagation(); run('drawer', 'tempo', true); } });

/* ======================================================================
   Start
   ====================================================================== */
if (matchMedia('(pointer: coarse)').matches) body.classList.add('touch');
if (STYLES[location.hash.slice(1)]) state.style = location.hash.slice(1);
addEventListener('hashchange', () => { if (STYLES[location.hash.slice(1)]) run('style', location.hash.slice(1)); });
build(); fit(); refresh();
navigator.keyboard?.getLayoutMap?.().then(map => { labels = Object.fromEntries(map); refresh(); }).catch(() => {});
