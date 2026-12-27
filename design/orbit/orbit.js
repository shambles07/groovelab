'use strict';
/* humdrum design mock-up. No sound yet: this file is the control surface only.
   Rule: the device is built once and never rearranged. Pages change what the
   four knobs mean; drawers slide over the top. Nothing moves underneath. */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const device = $('#device'), body = document.body;

/* ======================================================================
   State. Each track owns a sound, its effects and a 16-step pattern.
   ====================================================================== */
const allVariants = Object.values(PAGES).flatMap(page => Object.entries(page.variants));
function newTrack(source, engine, pattern) {
    return {
        source,
        variant: { synth: engine, drum: 'drum-0', filter: 'filter-Low-pass', envelope: 'env-amp', fx1: 'fx1-delay', fx2: 'fx2-reverb', motion: 'lfo-1' },
        values: Object.fromEntries(allVariants.map(([id, v]) => [id, v.params.map(p => p ? p.start : 0)])),
        alts: Object.fromEntries(allVariants.map(([id]) => [id, [0, 0, 0, 0]])),
        steps: range(16).map(i => ({ on: pattern[i] !== undefined && pattern[i] !== '.', note: +pattern[i] || 0 })),
    };
}
const state = {
    style: 'graphite', colours: 'standard', hints: false, debug: new URLSearchParams(location.search).get('debug') === 'true',
    mode: 'synth', page: 'sound', knob: 0, lastFx: 'fx1', input: 'notes', octave: 0,
    tracks: [newTrack('synth', 'analog', '0.7.3..70.7.3..5'), newTrack('drum', 'analog', '0.3.1.3.0.301.33'), newTrack('synth', 'fm', '...4...4...4..4.'), newTrack('synth', 'string', '7.......5.......'), newTrack('synth', 'analog', '..0...0...0...0.'), newTrack('synth', 'fm', '')],
    selected: new Set([0]), lead: 0, playing: false, recording: false, step: -1, cursor: 0, lastNote: 0,
    bpm: 104, swing: .16, click: false, tapeTime: 0, mixerView: 'track', shared: { values: {}, alts: {} },
};
for (const id of ['tape', 'master']) { state.shared.values[id] = PAGES[id === 'tape' ? 'tape' : 'mixer'].variants[id].params.map(p => p.start); state.shared.alts[id] = [0, 0, 0, 0]; }
state.tracks.forEach((track, i) => { track.values.track = [[.8, .5], [.74, .5], [.5, .25], [.6, .72], [.42, .6], [.7, .5]][i].concat(0, 0); });

const TEMPO = { name: 'Tempo', lo: 20, hi: 300, unit: 'BPM', start: (120 - 20) / 280 };
const SWING = { name: 'Swing', lo: 50, hi: 75, unit: '%', start: 0 };

const track = () => state.tracks[state.lead];
const pageId = () => state.mode === 'tape' || state.mode === 'mixer' ? state.mode : state.page === 'sound' ? state.mode : state.page;
const variantId = () => state.mode === 'tape' ? 'tape' : state.mode === 'mixer' ? state.mixerView : track().variant[pageId()];
const variant = () => PAGES[pageId()].variants[variantId()];
const store = () => state.shared.values[variantId()] ? state.shared : track();
const values = () => store().values[variantId()];
const alts = () => store().alts[variantId()];

const live = { held: new Set(), levels: Array(TRACKS).fill(0), energy: 0, phase: 0, clock: 0, shown: [0, 0, 0, 0], shownFor: '' };
const undoStack = [];
const remember = () => { undoStack.push(structuredClone({ tracks: state.tracks, shared: state.shared, bpm: state.bpm, swing: state.swing })); if (undoStack.length > 100) undoStack.shift(); };

/* ======================================================================
   Commands: the one shared layer. Mouse, touch, computer keys and later
   MIDI all call run(), so the debug log sees every action.
   ====================================================================== */
const commands = {
    mode(id) { state.mode = id; state.page = 'sound'; if (id === 'synth' || id === 'drum') track().source = id; },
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
        /* In the mixer, every selected track moves together */
        const targets = variant().perTrack ? [...state.selected].map(n => state.tracks[n].values.track) : [values()];
        targets.forEach(v => { v[i] = clamp(v[i] + by); });
    },
    set(i, value) { if (value !== null) { remember(); values()[i] = value; state.knob = i; } },
    reset(i) { if (variant().params[i]) commands.set(i, variant().params[i].start); },
    alt(i) { const p = variant().params[i]; if (p?.alt) { remember(); alts()[i] = (alts()[i] + 1) % p.alt.states.length; state.knob = i; } },
    track(i, add) {
        if (!add) state.selected = new Set([i]);
        else if (state.selected.has(i) && state.selected.size > 1) state.selected.delete(i);
        else state.selected.add(i);
        state.lead = state.selected.has(i) ? i : [...state.selected][0];
        if (state.mode === 'synth' || state.mode === 'drum') state.mode = track().source;
    },
    step(i) { remember(); const step = track().steps[i]; step.on = !step.on; if (step.on) step.note = state.lastNote; state.cursor = i; },
    cursor(by) { state.cursor = (state.cursor + by + 16) % 16; },
    input(kind) { state.input = kind || (state.input === 'notes' ? 'steps' : 'notes'); live.held.clear(); },
    octave(by) { state.octave = clamp(state.octave + by, -3, 3); },
    play() { state.playing = !state.playing; if (state.playing) { state.step = -1; live.clock = 1; } else commands.stop(); },
    stop() { state.playing = state.recording = false; state.step = -1; },
    record() { state.recording = !state.recording; if (state.recording) { state.tapeTime = 0; if (!state.playing) commands.play(); } },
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

function noteOn(note) {
    live.held.add(note); live.energy = 1; state.lastNote = note; live.levels[state.lead] = 1;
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
function paintDebug() {
    const t = track(), at = id => t.variant[id], value = (id, i) => print(PAGES[id].variants[at(id)].params[i], t.values[at(id)][i]);
    $('#facts').textContent = [
        `Picture   ${stats.fps} fps (rests when nothing moves), ${stats.draw.toFixed(1)} ms per draw`,
        `Audio     engine not built yet`,
        `Page      ${state.mode} / ${pageId()} / ${variantId()}`,
        `Transport ${state.playing ? 'playing' : 'stopped'}${state.recording ? ', recording' : ''}, step ${state.step + 1 || '-'}`,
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
    const knob = i => `<div class="enc" data-enc="${i}" style="--c:${C(i)}"><div class="knob" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"><svg viewBox="0 0 120 120" fill="none" stroke-linecap="round"><path class="ticks" d="${ticks}"/><path class="track" d="${sweep(46, 135, 405)}"/><path class="fill"/><circle class="disc" cx="60" cy="60" r="36"/><g class="turn"><path class="mark" d="M60 30V42"/></g></svg></div><span class="name"></span><button class="val"></button><br><button class="alt"></button>${hint(KNOB_KEYS[i])}</div>`;
    const toggle = (name, options) => `<div class="toggle" role="radiogroup" aria-label="${name}">${options.map(([id, label]) => `<button role="radio" data-set="${name}:${id}"><span>${label}</span></button>`).join('')}</div>`;

    device.innerHTML = `
        <svg width="0" height="0" style="position:absolute"><linearGradient id="metal" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fbfbfb"/><stop offset="1" stop-color="#b9bcbf"/></linearGradient></svg>
        ${range(4).map(knob).join('')}
        <nav class="modes" aria-label="Modes">${tile('mode:synth', 'Synth', 'synth', 'Play and shape a synth sound', 'Digit1')}${tile('mode:drum', 'Drum', 'drum', 'Play and shape a drum kit', 'Digit2')}${tile('mode:tape', 'Tape', 'tape', 'Six stereo tracks. Loop, cut and change speed', 'Digit3')}${tile('mode:mixer', 'Mixer', 'mixer', 'Level, pan, mute and solo, then the master', 'Digit4')}</nav>
        <div class="picture"><svg viewBox="-205 -205 410 410"><circle r="174" fill="var(--screen)"/><circle r="174" fill="none" stroke="var(--hue)" stroke-width="1.5"/><g class="ring">${range(16).map(i => `<path data-step="${i}" role="button" aria-label="Step ${i + 1}" d="${wedge(180, 203, (i + .05) / 16, (i + .95) / 16)}"/>`).join('')}</g><g transform="translate(0 4)"><g id="art"></g></g></svg><div class="slot top" id="slot"></div><div class="slot bottom" id="where"></div></div>
        <div class="transport">${tile('play', 'Play', 'play', 'Start or stop the pattern', 'Space', 'play')}${tile('stop', 'Stop', 'stop', 'Stop everything', 'Escape', 'stop')}${tile('record', 'Record', 'rec', 'Record the selected tracks to tape', 'Enter', 'rec')}${tile('settings', 'Settings', 'settings', 'Colours, key hints, inputs and debug', 'Digit0', 'opener')}</div>
        <div class="row">
            <div class="tile tracks" id="tracks">${range(TRACKS).map(i => `<button data-track="${i}" ${tipFor(`Track ${i + 1}`, 'Click to select. Shift-click or hold to select several', '')}><i></i><span>${i + 1}</span></button>`).join('')}</div>
            <div class="pages">${tile('page:filter', 'Filter', 'filter', 'Synths and drums both pass through here', 'Digit5')}${tile('page:envelope', 'Envelope', 'envelope', 'Amp and filter envelopes', 'Digit6')}
                <div class="tile fx"><button data-do="page:fx1" ${tipFor('FX 1', 'First effect', 'Digit7')}>${effectIcon(1)}</button><button data-do="page:fx2" ${tipFor('FX 2', 'Second effect, after FX 1', 'Digit8')}>${effectIcon(2)}</button><button data-do="fx" ${tipFor('Effects', 'Back to the effect you used last', '')}><small id="fxnames"></small></button></div>
                ${tile('page:motion', 'Motion', 'motion', 'Two LFOs that move other settings', 'Digit9')}</div>
            <div class="tile tempo" id="tempo" role="button" tabindex="0" ${tipFor('Tempo', 'Drag up or down, or click for swing, tap and click', 'KeyM')}><b id="bpm"></b><small>BPM</small><span class="beats">${'<i></i>'.repeat(4)}</span></div>
        </div>
        <div class="lower"><div class="keys" id="keys"></div><div class="side"><div class="tile switch">${['notes', 'steps'].map(k => `<button data-input="${k}" ${tipFor(k === 'notes' ? 'Notes' : 'Steps', k === 'notes' ? 'Keys play notes' : 'Keys switch the 16 steps on and off', 'Backquote')}><small>${k === 'notes' ? 'Notes' : 'Steps'}</small></button>`).join('')}</div><button class="tile" data-do="octave:-1" ${tipFor('Octave down', '', 'Minus')}>${ICONS.minus}</button><button class="tile" data-do="octave:1" ${tipFor('Octave up', '', 'Equal')}>${ICONS.plus}</button></div></div>
        <section class="drawer settings" data-drawer="settings" aria-label="Settings"><h2>Settings</h2>
            <div class="swatches" role="radiogroup" aria-label="Colours">${Object.entries(COLOURS).map(([id, c]) => `<button role="radio" data-set="colours:${id}"><svg width="26" height="26" viewBox="0 0 26 26" style="flex:none;width:26px;height:26px">${range(4).map(i => rect(i % 2 * 13, (i >> 1) * 13, 13, 13, c.swatch ? c.swatch[i] : `var(--own${i})`)).join('')}</svg>${c.name}</button>`).join('')}</div>
            <div class="line"><span>Show all key hints</span>${toggle('hints', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line"><span>Debug information</span>${toggle('debug', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line"><span>Microphone</span><span class="dim">Not built yet</span></div><div class="line"><span>MIDI devices</span><span class="dim">Not built yet</span></div><div class="line"><span>Projects</span><span class="dim">Not built yet</span></div></section>
        <section class="drawer speed" data-drawer="tempo" aria-label="Tempo"><h2>Tempo</h2>
            <div class="line"><span>Speed</span><button class="val" data-entry="tempo"></button><button class="alt" data-do="tap"><span>Tap</span></button></div>
            <div class="line"><span>Swing</span><button class="val" data-entry="swing"></button></div>
            <div class="line"><span>Metronome</span>${toggle('click', [['false', 'Off'], ['true', 'On']])}</div></section>
        <div class="pad" id="pad" role="dialog" aria-label="Number pad"><output></output><small id="padrange"></small><div class="grid">${['7', '8', '9', '⌫', '4', '5', '6', 'k', '1', '2', '3', 'Set', '−', '0', '.'].map(k => `<button data-pad="${k}" class="${k === 'Set' ? 'enter word' : ''}">${k}</button>`).join('')}<button class="word" data-pad="Reset" style="grid-column:span 2">Reset</button><button class="word" data-pad="Cancel" style="grid-column:span 2">Cancel</button></div></div>`;

    $('#styles').innerHTML = Object.entries(STYLES).map(([id, s]) => `<button role="radio" data-style="${id}">${s.name}</button>`).join('');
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
    body.className = [state.style, state.hints && 'hints', state.debug && 'debugging', ...['touch', 'narrow', 'compact', 'tall'].filter(c => body.classList.contains(c))].filter(Boolean).join(' ');
    body.dataset.colours = state.colours;
    device.style.setProperty('--hue', C(HUES[state.mode]));
    $('#words').textContent = STYLES[state.style].words;
    $$('[data-style]').forEach(b => b.setAttribute('aria-checked', b.dataset.style === state.style));

    $$('[data-do]').forEach(b => {
        const [what, id] = b.dataset.do.split(':');
        if (what === 'mode') b.classList.toggle('active', id === state.mode);
        if (what === 'page') b.classList.toggle(id.startsWith('fx') ? 'on' : 'active', sound && id === state.page);
        if (what === 'play') b.classList.toggle('on', state.playing);
        if (what === 'record') b.classList.toggle('on', state.recording);
        if (b.matches('.tile, .fx button') && what !== 'octave') b.setAttribute('aria-pressed', b.matches('.active, .on'));
    });
    $('.fx').classList.toggle('active', sound && state.page.startsWith('fx'));
    $('#fxnames').textContent = ['fx1', 'fx2'].map(id => PAGES[id].variants[track().variant[id]].name).join(' + ');

    /* The slot at the top of the picture always picks the kind of thing on this page */
    const ids = Object.keys(page.variants);
    $('#slot').innerHTML = ids.length === 1 ? `<span class="what">${now.name}</span>`
        : page.toggle ? `<div class="toggle" role="radiogroup" aria-label="${page.about}">${ids.map(id => `<button role="radio" aria-checked="${id === variantId()}" class="${id === variantId() ? 'on' : ''}" data-variant="${id}"><span>${page.variants[id].name}</span></button>`).join('')}</div>`
        : `<button class="arrow" data-by="-1" aria-label="Previous ${page.about.toLowerCase()}">${ICONS.left}</button><span class="what">${now.name}</span><button class="arrow" data-by="1" aria-label="Next ${page.about.toLowerCase()}">${ICONS.right}</button>`;
    $('#where').textContent = state.recording ? `Recording ${Math.floor(state.tapeTime / 60)}:${String(Math.floor(state.tapeTime % 60)).padStart(2, '0')}` : `${page.name}, ${state.selected.size > 1 ? 'tracks' : 'track'} ${[...state.selected].sort().map(i => i + 1).join(' ')}`;

    $$('.enc').forEach((el, i) => {
        const p = now.params[i], knob = $('.knob', el), val = $('.val', el), alt = $('.alt', el), text = p ? print(p, values()[i]) : '';
        el.classList.toggle('sel', i === state.knob); el.classList.toggle('blank', !p);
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
    buildKeys(); paintSteps(); paintKeys(); fit(); if (state.debug) paintDebug(); wake();
}

/* The keyboard has three faces. Letters sit where they are on a computer keyboard. */
const LOWER = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'];
const UPPER = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'];
const WHITE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16], BLACK = [null, 1, 3, null, 6, 8, 10, null, 13, 15];
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const PADS = [...UPPER.slice(0, 8), ...LOWER.slice(0, 8)];
const face = () => state.input === 'steps' ? 'steps' : state.mode === 'drum' ? 'drums' : 'piano';
const noteName = n => NOTE_NAMES[n % 12] + (4 + state.octave + Math.floor(n / 12));
let builtFace = '';
function buildKeys() {
    const want = `${face()} ${state.octave} ${Object.keys(labels).length}`;
    if (want === builtFace) return;
    builtFace = want;
    const inside = (code, text) => `<b class="letter">${keyLabel(code)}</b><span>${text}</span>`;
    $('#keys').innerHTML = face() === 'piano'
        ? WHITE.map((n, i) => `<div class="key white" data-note="${n}" style="left:${i * 10}%">${inside(LOWER[i], noteName(n))}</div>`).join('') + BLACK.map((n, i) => n === null ? '' : `<div class="key black" data-note="${n}" style="left:${i * 10 - 3.2}%">${inside(UPPER[i], noteName(n))}</div>`).join('')
        : `<div class="pads">${PADS.map((code, i) => { const n = i < 8 ? i + 8 : i - 8; return face() === 'steps' ? `<div class="key" data-step="${i}">${inside(code, i + 1)}</div>` : `<div class="key" data-note="${n}">${inside(code, DRUMS[n])}</div>`; }).join('')}</div>`;
}
/* What a letter does right now: exactly what its on-screen key says */
function letterAction(code) {
    if (face() === 'piano') { const note = LOWER.includes(code) ? WHITE[LOWER.indexOf(code)] : BLACK[UPPER.indexOf(code)]; return note === undefined || note === null ? null : { note }; }
    const i = PADS.indexOf(code);
    return i < 0 ? null : face() === 'steps' ? { step: i } : { note: i < 8 ? i + 8 : i - 8 };
}
function paintKeys() { $$('#keys [data-note]').forEach(el => el.classList.toggle('down', live.held.has(+el.dataset.note))); }
function paintSteps() {
    const steps = track().steps;
    $$('.ring path').forEach((el, i) => {
        el.setAttribute('fill', i === state.step ? 'var(--hue)' : steps[i].on ? 'var(--ink)' : 'var(--step)');
        el.setAttribute('stroke', i === state.cursor ? 'var(--hue)' : 'none'); el.setAttribute('stroke-width', 2.5);
    });
    $$('#keys [data-step]').forEach((el, i) => { el.classList.toggle('lit', steps[i].on); el.classList.toggle('now', i === state.step); });
    $$('.beats i').forEach((el, i) => el.classList.toggle('on', state.step >= 0 && Math.floor(state.step / 4) === i));
}
const sharedArt = new Set(['tape', 'mixer']);          /* drawn to the rim, so scaled to clear the labels */
function paintArt() {
    const v = variant(), extra = { variant: v, levels: live.levels, selected: state.selected, lead: state.lead, tapeTime: state.tapeTime, trackValues: i => state.tracks[i].values.track };
    $('#art').innerHTML = `<g transform="scale(${sharedArt.has(pageId()) ? .8 : 1})">${ART[v.kind || variantId()](live.shown, alts(), live.energy, live.phase, extra)}</g>`;
    $$('.enc').forEach((el, i) => {
        $('.fill', el).setAttribute('d', sweep(46, 135, 135 + 270 * live.shown[i]));
        $('.turn', el).setAttribute('transform', `rotate(${r1(-135 + live.shown[i] * 270)} 60 60)`);
    });
    $$('.tracks i').forEach((el, i) => el.style.setProperty('--level', (.12 + .88 * live.levels[i]).toFixed(2)));
}
/* 1em = 1% of the device width. The whole device always fits the window. */
function fit() {
    const narrow = innerWidth < 640, tall = innerHeight > innerWidth * .9, stage = $('#stage');
    for (const [name, on] of Object.entries({ narrow, tall, compact: innerWidth < 900 })) body.classList.toggle(name, on);
    const w = stage.clientWidth - (state.debug && !tall ? 300 : 0) - 12, h = stage.clientHeight - (state.debug && tall ? 190 : 0) - 14;
    device.style.fontSize = `${narrow ? Math.min(w / 50, h / 103) : Math.min(w / 100, h / 60)}px`;
}

const audible = i => { const mixer = state.tracks.map(t => t.alts.track), solo = mixer.some(a => a[1]); return !mixer[i][0] && (!solo || mixer[i][1]); };
let raf = 0, last = 0;
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
function frame(now) {
    const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now; raf = 0;
    let moving = state.playing || live.held.size > 0;
    if (state.playing) {
        live.clock += dt * state.bpm / 15;
        if (live.clock >= 1 + (state.step % 2 === 0 ? state.swing * .5 : 0)) {
            live.clock = 0; state.step = (state.step + 1) % 16;
            state.tracks.forEach((t, i) => { if (t.steps[state.step].on && audible(i)) live.levels[i] = t.values.track[0]; });
            if (track().steps[state.step].on && audible(state.lead)) live.energy = 1;
            paintSteps(); if (state.debug) paintDebug();
        }
        state.tapeTime += dt;
        if (state.recording) $('#where').textContent = `Recording ${Math.floor(state.tapeTime / 60)}:${String(Math.floor(state.tapeTime % 60)).padStart(2, '0')}`;
    }
    live.levels = live.levels.map((l, i) => { const floor = live.held.size && i === state.lead ? .5 : 0, next = Math.max(floor, l * Math.exp(-dt * 5)); if (next > .01) moving = true; return next > .01 ? next : 0; });
    live.energy = calm.matches ? 0 : Math.max(live.held.size ? .5 : 0, live.energy * Math.exp(-dt * 5));
    if (!calm.matches) live.phase += dt * (.15 + live.energy);
    const target = values(), id = `${state.lead} ${variantId()}`, ease = calm.matches || live.shownFor !== id ? 1 : 1 - Math.exp(-dt * 24);
    live.shownFor = id;
    live.shown = target.map((v, i) => { const gap = v - live.shown[i]; if (Math.abs(gap) < .0005) return v; moving = true; return live.shown[i] + gap * ease; });
    const before = performance.now(); paintArt(); stats.draw = mix(stats.draw, performance.now() - before, .1);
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
    const t = event.target, knob = t.closest('.knob'), key = t.closest('#keys [data-note]'), step = t.closest('path[data-step], .key[data-step]'), dot = t.closest('[data-track]'), tempo = t.closest('#tempo');
    if (drawer.id && !t.closest('.drawer, .opener, #tempo')) { drawer = { id: '' }; refresh(); }
    if (padEntry && !t.closest('#pad, .val')) closePad();
    const base = { x: event.clientX, y: event.clientY, moved: 0 };
    if (knob) { const i = +knob.parentElement.dataset.enc; remember(); run('knob', i); pointers.set(event.pointerId, { ...base, kind: 'knob', i }); }
    else if (key) { if (t.hasPointerCapture?.(event.pointerId)) t.releasePointerCapture(event.pointerId); noteOn(+key.dataset.note); pointers.set(event.pointerId, { kind: 'key', note: +key.dataset.note }); }
    else if (step) run('step', +step.dataset.step);
    else if (dot) { const i = +dot.dataset.track, held = { ...base, kind: 'track', i }; held.timer = setTimeout(() => { held.done = true; run('track', i, true); }, 420); pointers.set(event.pointerId, held); }
    else if (tempo) { remember(); pointers.set(event.pointerId, { ...base, kind: 'tempo', bpm: state.bpm }); }
});
addEventListener('pointermove', event => {
    const held = pointers.get(event.pointerId);
    moveTip(event);
    if (!held) return;
    const dx = event.clientX - held.x, dy = held.y - event.clientY;
    if (held.kind === 'knob') { via = event.pointerType; run('turn', held.i, (dx + dy) / 240 * (event.shiftKey ? .2 : 1)); held.x = event.clientX; held.y = event.clientY; }
    if (held.kind === 'tempo') { held.moved = Math.max(held.moved, Math.abs(dy)); if (held.moved > 4) run('tempo', held.bpm + dy / 3); }
    if (held.kind === 'key') {
        const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('#keys [data-note]'), note = key ? +key.dataset.note : null;
        if (note !== held.note) { if (held.note !== null) noteOff(held.note); held.note = note; if (note !== null) noteOn(note); }
    }
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, event => {
    const held = pointers.get(event.pointerId); pointers.delete(event.pointerId);
    if (held?.kind === 'key' && held.note !== null) noteOff(held.note);
    if (held?.kind === 'track') { clearTimeout(held.timer); if (!held.done && type === 'pointerup') run('track', held.i, event.shiftKey); }
    if (held?.kind === 'tempo' && held.moved <= 4 && type === 'pointerup') run('drawer', 'tempo', true);
});
addEventListener('wheel', event => {
    const enc = event.target.closest?.('.enc'); event.preventDefault();
    if (enc) { via = 'scroll'; run('turn', +enc.dataset.enc, -(event.deltaY + event.deltaX) / 1600); }
}, { passive: false });
for (const type of ['contextmenu', 'gesturestart']) addEventListener(type, event => event.preventDefault());

let typing = 0;
addEventListener('click', event => {
    const t = event.target.closest('button, #tempo'); if (!t) return;
    const d = t.dataset, keyed = event.detail === 0;
    if (d.style) run('style', d.style);
    else if (d.pad) pressPad(d.pad);
    else if (d.variant) run('variantTo', d.variant);
    else if (d.by) run('variant', +d.by);
    else if (d.input) run('input', d.input);
    else if (d.track && keyed) run('track', +d.track, event.shiftKey);
    else if (d.set) { const [name, id] = d.set.split(':'); if (name === 'click') { if (String(state.click) !== id) run('click'); } else run(name, name === 'colours' ? id : id === 'true'); }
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
device.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    if (event.target.closest('.drawer, .opener')) clearTimeout(closing);
    if (event.target.closest('.opener') && !drawer.id) { via = 'hover'; drawer = { id: 'settings' }; log('drawer', ['settings']); refresh(); }
    else if (drawer.id && !drawer.pinned && !event.target.closest('.drawer, .opener')) { clearTimeout(closing); closing = setTimeout(() => { if (!drawer.pinned) { drawer = { id: '' }; refresh(); } }, 280); }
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
    Space: () => run('play'), Enter: () => run('record'), Backspace: () => run('undo'), Escape: () => padEntry ? closePad() : drawer.id ? run('drawer', drawer.id) : run('stop'),
    Backquote: () => run('input'), IntlBackslash: () => run('input'), Minus: () => run('octave', -1), Equal: () => run('octave', 1),
    ArrowUp: e => run('turn', state.knob, e.shiftKey ? .005 : .025), ArrowDown: e => run('turn', state.knob, e.shiftKey ? -.005 : -.025), ArrowLeft: () => run('variant', -1), ArrowRight: () => run('variant', 1),
    Comma: () => run('cursor', -1), Period: () => run('cursor', 1), Slash: e => e.shiftKey ? run('hints', !state.hints) : run('step', state.cursor),
    KeyN: () => { const el = $$('.enc')[state.knob]; openInline($('.val', el)); }, KeyM: () => run('tap'), KeyB: () => run('click'), Digit0: () => run('drawer', 'settings', true),
    ...Object.fromEntries(KNOB_KEYS.map((code, i) => [code, e => run(e.shiftKey ? 'alt' : 'knob', i)])),
    ...Object.fromEntries(MODES.map((id, i) => [`Digit${i + 1}`, () => run('mode', id)])),
    ...Object.fromEntries(['filter', 'envelope', 'fx1', 'fx2', 'motion'].map((id, i) => [`Digit${i + 5}`, () => run('page', id)])),
};
const heldKeys = new Map();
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
    else if (letter.step !== undefined) run('step', letter.step);
    else { heldKeys.set(event.code, letter.note); noteOn(letter.note); }
});
addEventListener('keyup', event => { if (heldKeys.has(event.code)) { via = `key ${keyLabel(event.code)}`; noteOff(heldKeys.get(event.code)); heldKeys.delete(event.code); } });
addEventListener('blur', () => { heldKeys.clear(); live.held.clear(); paintKeys(); });
addEventListener('resize', fit);
device.addEventListener('keydown', event => { if (event.target.id === 'tempo' && /^(Enter|Space)$/.test(event.code)) { event.preventDefault(); event.stopPropagation(); run('drawer', 'tempo', true); } });

/* ======================================================================
   Start
   ====================================================================== */
if (matchMedia('(pointer: coarse)').matches) body.classList.add('touch');
if (STYLES[location.hash.slice(1)]) state.style = location.hash.slice(1);
addEventListener('hashchange', () => { if (STYLES[location.hash.slice(1)]) run('style', location.hash.slice(1)); });
build(); fit(); refresh();
navigator.keyboard?.getLayoutMap?.().then(map => { labels = Object.fromEntries(map); refresh(); }).catch(() => {});
