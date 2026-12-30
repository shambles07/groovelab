'use strict';
/* humdrum's control surface. The sound engine runs on its own; see src/sound/sound.ts.
  
   Rule: the device is built once and never rearranged. Pages change what the
   four knobs mean; drawers slide over the top. Nothing moves underneath. */

const device = $('#device'), body = document.body;

/* ======================================================================
   State. Every track is live: its own sound, effects and pattern of up to
   128 steps on eight pages. A step holds notes (as MIDI numbers), how it
   plays, and locks: knob settings for that step only.
   ====================================================================== */
const STEPS = 16, MAX_PAGES = 8;
const allVariants = Object.values(PAGES).flatMap(page => Object.entries(page.variants));
const newStep = (...midi) => ({ notes: midi.map(note => ({ note, velocity: .8, length: .8 })), ratchet: 1, chance: 100, condition: 'Always', locks: {}, sound: null });
/* Drums start with the filter open and an envelope that lets each drum ring for as long as its own Decay */
/* Where the level of a drum begins: 0 dB. A quarter is left to go up */
const USUAL_LEVEL = .75;
const DRUM_START = { 'env-amp': [0, .9, 1, 1], 'filter-Low-pass': [1, .15, .67, .5], 'filter-Band-pass': [.62, .15, .33, .5], 'filter-High-pass': [.2, .15, .33, .5] };
const newSound = source => ({
    /* "pads" is what each drum sends to the first effect, then to the second */
    values: { pads: Array(PADS_IN_KIT * 2).fill(0), padLevels: Array(PADS_IN_KIT).fill(USUAL_LEVEL), ...newMatrix(source).values, ...Object.fromEntries(allVariants.map(([id, v]) => [id, v.params.map(p => p ? p.start : 0)])), ...(source === 'drum' ? structuredClone(DRUM_START) : {}) },
    alts: { ...newMatrix(source).alts, ...Object.fromEntries(allVariants.map(([id, v]) => [id, [...v.alts || [0, 0, 0, 0]]])) },
});
function newTrack(source, engine, bars, root = 60) {
    return {
        source, stack: newStack(),
        variant: { synth: engine, drum: 'drum-0', filter: 'filter-Low-pass', drive: 'drive-saturator', envelope: 'env-amp', motion: 'lfo-1', chord: 'chord-off' },
        ...newSound(source),
        /* One character per step: a dot is empty, 0-9 and a-f are notes */
        steps: bars.flatMap(bar => [...bar.padEnd(STEPS, '.')].map(c => c === '.' ? newStep() : newStep((source === 'drum' ? DRUM_BASE : root) + parseInt(c, 16)))),
    };
}
const state = {
    light: 'day', palette: 'toybox', colours: 'standard', hints: false, debug: new URLSearchParams(location.search).get('debug') === 'true',
    mode: 'synth', page: 'sound', knob: 0, input: 'notes', octave: 0,
    tracks: [newTrack('synth', 'analog', ['0.7.3..a0.7.3..5', '0.7.3..a0.c.7.53']), newTrack('drum', 'analog', ['0.3.1.3.0.301.33']), newTrack('synth', 'analog', ['...4...4...4..4.']), newTrack('synth', 'string', ['7.......5.......', 'c.......a.......']), newTrack('synth', 'fm', ['0.0...0.3.....3.', '5.5...5.7.....7.'], 36), newTrack('synth', 'fm', ['................'])],
    selected: new Set([0]), lead: 0, sheet: 0, cursor: 0, edit: null, glide: false, lastNotes: [60],
    pattern: { playing: false, recording: false }, tape: { playing: false, recording: false }, link: true,
    /* Patterns at rest, which one is open, and the one that waits for the end of the loop; see patterns.js */
    patterns: Array(PATTERNS).fill(null), patternAt: 0, bank: 0, nextPattern: null,
    clips: Array.from({ length: TRACKS }, () => []), paths: Array.from({ length: TRACKS }, newPath), snippets: Array(SNIPPETS).fill(null), snippetAt: 0, tapeScope: 'all', jump: '1/4', saveWhat: 'mix', savePart: 'loop', saveDepth: '24',
    /* Copies of the presets that steps bring along, and the presets themselves; see presets.js */
    sounds: {}, presets: readPresets(),
    bpm: 104, tapeBpm: 104, lastOf: { synth: 0, drum: 1 }, signature: [4, 4], swing: .5, click: false, mixerView: 'track', sendsView: 'tracks',
    /* Used by all tracks: the tape, the master and the two send effects */
    shared: { variant: { fx1: 'fx1-delay', fx2: 'fx2-reverb' }, values: {}, alts: {}, exact: {} },
    /* How it looks, remembered between visits */
    crossing: { source: 0, column: 1 }, scope: 'wave', shimmer: true,
    browse: { view: 'list' }, background: 'alive', tapeStep: 'percent', buttons: 'icons', lanes: Object.keys(STEP_LANES), laneTop: 0, screen: 'fine', layout: 'auto', zoom: 1, deskZoom: null, mini: false, look: 3, helper: false, laneSizes: {}, lanesOpen: false, stepHides: [],
};
for (const [id, v] of allVariants) if (/^(tape|master|fx[12]-.*)$/.test(id)) { state.shared.values[id] = v.params.map(p => p.start); state.shared.alts[id] = [0, 0, 0, 0]; }
state.tracks.forEach((track, i) => { track.values.track = [[.8, .5, .35, .2], [.74, .5, 0, .1], [.5, .25, .15, .5], [.6, .72, .3, .6], [.42, .6, .5, .25], [.7, .5, 0, .4]][i];      /* level, pan, two sends */
    if (track.source === 'drum') track.values.pads = FX_SLOTS.flatMap(fx => Array(PADS_IN_KIT).fill(track.values.track[2 + fx])); });
/* A few steps that show what a step can hold */
{
    const steps = state.tracks[0].steps, lock = (v, glide = false) => ({ v, glide });
    steps[4].locks = { analog: [lock(.8), lock(.7, true), null, null], 'filter-Low-pass': [lock(.35, true), null, null, null] };
    state.tracks[0].values['drive-saturator'][0] = .3;
    steps[7].ratchet = 3; steps[8].locks = { analog: [null, null, lock(.9), null] }; steps[10].chance = 60; steps[12].condition = '1:2';
    steps[15].ratchet = 2; steps[15].notes[0].velocity = .45; steps[2].notes[0].velocity = .55;
    [[0, 1, .9], [2, .55, .5], [4, .85, 1], [7, .7, 1], [8, 1, .7], [10, .6, .4], [12, .9, 1], [15, .45, .9]].forEach(([i, velocity, length]) => Object.assign(steps[i].notes[0], { velocity, length }));
    state.tracks[1].steps.forEach((step, i) => step.notes.forEach(n => { n.velocity = i % 4 ? .45 + i % 3 * .15 : 1; n.length = .5; })); state.tracks[1].steps[7].ratchet = 2; state.tracks[1].steps[15].chance = 50;
    state.tracks[2].steps.forEach((step, i) => { if (step.notes.length) step.notes = newStep(...[[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [60, 64, 67, 74]][i >> 2]).notes; });
}
/* Everything that belongs to the music and not to the screen */
const PROJECT = ['tracks', 'shared', 'patterns', 'patternAt', 'bpm', 'tapeBpm', 'signature', 'swing', 'lastOf', 'clips', 'paths', 'snippets', 'sounds'];
const FIRST_PROJECT = structuredClone(Object.fromEntries(PROJECT.map(key => [key, state[key]])));
const PREFS = ['background', 'jump', 'tapeStep', 'saveDepth', 'light', 'palette', 'colours', 'browse', 'buttons', 'lanes', 'screen', 'layout', 'zoom', 'deskZoom', 'mini', 'helper', 'laneSizes', 'lanesOpen', 'stepHides', 'shimmer', 'look'];
try { const saved = JSON.parse(localStorage.getItem('humdrum-look')) || {};
    /* The Toybox look came with its own palette. Show it once; the others are still in Settings */
    if (saved.look !== 3) for (const key of ['palette', 'look']) delete saved[key];
    PREFS.forEach(key => { if (key in saved) state[key] = saved[key]; }); } catch { /* private window: start from the defaults */ }
state.lanes = cleanLanes(state.lanes);

/* Common tempos. They fill in the number pad; Set makes the change */
const TEMPO_STYLES = [['Ambient', 70], ['Lo-fi', 80], ['Hip-hop', 90], ['Reggaeton', 95], ['Synthpop', 110], ['Disco', 118], ['House', 124], ['Techno', 132], ['Trance', 138], ['Dubstep', 140], ['Footwork', 160], ['DnB', 174]];
const TEMPO = { name: 'Tempo', lo: 20, hi: 300, unit: 'BPM', start: (120 - 20) / 280, quick: TEMPO_STYLES.map(([, bpm]) => bpm), names: TEMPO_STYLES.map(([name]) => name) };
const LENGTH = { name: 'Length', lo: 1, hi: STEPS * MAX_PAGES, step: 1, unit: 'steps', start: 15 / 127, quick: [16, 32, 64, 128] };
const COUNT = { name: 'Beats in a bar', lo: 1, hi: 16, step: 1, unit: '', start: 3 / 15 };
const UNIT = { name: 'Beat length', lo: 1, hi: 16, step: 1, unit: '', start: 3 / 15 };
/* Where the second step of each pair falls: 50% is straight, less is early, more is late */
const SWING = { name: 'Swing', lo: 20, hi: 80, unit: '%', start: .5 };
const swingFeel = percent => percent === 50 ? 'straight' : percent < 50 ? 'early' : percent === 67 ? 'triplet' : 'late';

const track = () => state.tracks[state.lead];
/* A send is named after what it belongs to. On a phone there is no room, and the bars show it */
function knobTitle(p, i, chosen) {
    const own = pageId() === 'sends' && i < 2, name = track().source === 'drum' && (p.send || drumBars()) ? DRUMS[padChosen(track())] : chosen;
    if (state.mode === 'tape' && state.tapeScope === 'track' && i >= 2 && !body.classList.contains('narrow')) return `${chosen} ${p.name.toLowerCase().replace('loop ', '')}`;
    if (p.send) return `${name} send`;
    return own && !body.classList.contains('narrow') ? `${name} to ${p.name}` : p.name;
}
const pageId = () => state.mode === 'tape' || state.mode === 'mixer' ? state.mode : state.page === 'sound' ? state.mode : state.page;
/* While you hold open a step that brings its own sound, the knobs show that sound */
const guestShown = () => guestOf(editing()), HAS_KNOBS_OF_SOUND = /^(synth|drum|filter|drive|envelope|motion)$/;
const loaded = page => state.shared.variant[page] ?? (/^(synth|filter|drive)$/.test(page) && guestShown() || track()).variant[page];
const variantId = () => state.mode === 'tape' ? 'tape' : state.mode === 'mixer' ? state.mixerView : pageId() === 'sends' ? `sends-${drumBars() ? 'drums' : 'tracks'}` : loaded(pageId());
const variant = () => PAGES[pageId()].variants[variantId()];
const store = () => state.shared.values[variantId()] ? state.shared : HAS_KNOBS_OF_SOUND.test(pageId()) && guestShown() || track();
/* Where knob i keeps its value. A send belongs to the track, even on the page of a shared
   effect. "lock" names the setting inside a step, or is null if a step cannot hold it. */
function slot(i) {
    const page = pageId(), id = variantId(), t = track();
    if (page === 'sends' && i >= 2) return { list: [average(sendLevels(i - 2))], at: 0, lock: null };
    if (page === 'sends' && !drumBars()) return { list: t.values.track, at: 2 + i, lock: null };
    if (page === 'sends' || variant().params[i]?.send) {
        const fx = page === 'sends' ? i : page === 'fx1' ? 0 : 1, sound = page !== 'sends' && guestShown() || t;
        if (t.source === 'drum') { const at = padSend(fx, padChosen(t)); return { list: sound.values.pads, at, lock: page === 'sends' ? null : ['pads', at] }; }
        return { list: sound.values.track, at: 2 + fx, lock: ['track', 2 + fx] };
    }
    if (page === 'motion' && i === 3 && matrixOpen()) { const at = crossing(state.crossing.source, state.crossing.column); return { list: store().values.matrix, at, lock: ['matrix', at] }; }
    if (page === 'tape' && i >= 2) return { list: knobPath().values, at: i, lock: null };
    return { list: store().values[id], at: i, lock: store() !== state.shared && !variant().perTrack && page !== 'chord' ? [id, i] : null };
}
const values = () => range(4).map(i => { const { list, at } = slot(i); return list[at]; });
const alts = () => state.mode === 'tape' ? knobPath().alts : store().alts[variantId()];

/* A locked step wins over the knob, while you edit it and while it plays.
   A lock either jumps to its value or glides there from the step before. */
const lockOf = (step, i) => { const { lock } = slot(i); return lock && step?.locks[lock[0]]?.[lock[1]] || null; };
const editing = () => state.edit === null ? null : track().steps[state.edit];
const locking = i => editing() && slot(i).lock;
function shownValue(i) {
    const base = values()[i], steps = track().steps;
    if (editing()) return lockOf(editing(), i)?.v ?? base;
    if (!slot(i).lock || !state.pattern.playing || live.position < 0) return base;
    const now = stepAt(live.position, steps.length), lock = lockOf(steps[now], i);
    if (!lock || guestOf(steps[now])) return base;
    return lock.glide ? mix(lockOf(steps[(now + steps.length - 1) % steps.length], i)?.v ?? base, lock.v, live.progress) : lock.v;
}
function setLock(i, v, step = editing()) {
    const [id, at] = slot(i).lock, locks = step.locks[id] ??= [null, null, null, null];
    locks[at] = { v: clamp(v), glide: locks[at]?.glide ?? state.glide };
}
const allLocks = step => Object.values(step.locks).flat().filter(Boolean);

const live = { turning: [], held: new Map(), taking: new Map(), glow: new Map(), fires: [], progress: 0, elapsed: 0, seq: { notes: [], until: 0 }, chord: null, chordKey: '', shift: { latch: false, held: false }, speed: null, levels: Array(TRACKS).fill(0), lamps: Array(TRACKS).fill(0), loudest: Array(TRACKS).fill(0), energy: 0, phase: 0, beats: 0, position: -1, start: 0, shown: [0, 0, 0, 0], shownFor: '', press: null };
const running = () => state.pattern.playing || state.tape.playing;
const ticking = () => running() || state.click;
const undoStack = [];
const remember = () => { undoStack.push({ ...structuredClone({ tracks: state.tracks, shared: state.shared, bpm: state.bpm, tapeBpm: state.tapeBpm, signature: state.signature, swing: state.swing, clips: state.clips, paths: state.paths, snippets: state.snippets }), sounds: state.sounds, patterns: state.patterns, patternAt: state.patternAt }); if (undoStack.length > 60) undoStack.shift(); };

/* ======================================================================
   Commands: the one shared layer. Mouse, touch and
   computer keys all call run(), and MIDI plays notes the way they do, so the debug
   log sees every action.
   ====================================================================== */
/* Shift changes what a few buttons do. Hold it on a keyboard, or switch it on by touch */
const shifted = event => live.shift.latch || live.shift.held || !!event?.shiftKey;
const SOURCES = { synth: 'a synth', drum: 'drums' };
const commands = {
    /* Synth and Drum go to the track of that kind you used last. With Shift, they change this track */
    mode(id) {
        if (id in SOURCES) {
            if (shifted()) commands.makeTrack(id);
            else if (track().source !== id) {
                const found = [state.lastOf[id], ...range(TRACKS)].find(i => state.tracks[i].source === id);
                if (found === undefined) { toast(`No ${id} track yet. Shift and ${id === 'drum' ? 'Drum' : 'Synth'} makes this one ${SOURCES[id]}`); return; }
                commands.track(found);
            }
        }
        state.mode = id; state.page = 'sound'; state.edit = null;
    },
    /* Each kind keeps its own pattern on the track, so changing back loses nothing */
    makeTrack(id) {
        const t = track(); if (t.source === id) return;
        remember();
        const { steps, values, alts, parked } = t, other = parked || { steps: steps.map(() => newStep()), ...newSound(id) };
        Object.assign(t, other, { parked: { steps, values, alts } });
        t.values.track = values.track; t.alts.track = alts.track;          /* the fader stays where it is */
        if (id === 'drum' && !parked) t.values.pads = FX_SLOTS.flatMap(fx => Array(PADS_IN_KIT).fill(values.track[2 + fx]));
        t.source = id; state.lastOf[id] = state.lead; state.sheet = 0; state.cursor = 0; toast(`Track ${state.lead + 1} is now ${SOURCES[id]}`);
    },
    shift() { live.shift.latch = !live.shift.latch; },
    page(id) { if (state.mode === 'tape' || state.mode === 'mixer') state.mode = track().source; state.page = id; },
    variant(by) {
        if (state.mode === 'tape') return commands.speedTo(nextSpeed(by));
        const ids = Object.entries(PAGES[pageId()].variants).filter(([, v]) => !v.later || state.mode === 'mixer').map(([id]) => id), next = ids[(ids.indexOf(variantId()) + by + ids.length) % ids.length];
        commands.variantTo(next);
    },
    variantTo(id) { if (guestShown() && /^(synth|filter|drive)$/.test(pageId())) return toast(`Part of ${guestName(editing().sound)}, the sound of this step`); if (pageId() === 'sends') return commands.sends(id.slice(6)); if (state.mode === 'mixer') state.mixerView = id; else if (state.mode !== 'tape') (pageId() in state.shared.variant ? state.shared : track()).variant[pageId()] = id; if (state.mode !== 'mixer') live.energy = 1; },
    knob(i) { state.knob = (i + 4) % 4; },
    turn(i, by) {
        if (!paramAt(i)) return;
        state.knob = i;
        if (paramAt(i).speed) return turnSpeed(by);
        if (paramAt(i).clock) by *= shownBars() * barSeconds() / TAPE_SECONDS;
        if (locking(i)) {
            setLock(i, (lockOf(editing(), i)?.v ?? values()[i]) + by);
            if (live.press) live.press.used = true;
            return;
        }
        if (pageId() === 'sends' && i >= 2) return moveAllSends(i - 2, by);
        /* Mixer knobs and sends move every selected track together */
        const { list, at } = slot(i);
        if (list === track().values.track && at >= 2) return state.selected.forEach(n => moveTrackSend(state.tracks[n], at - 2, state.tracks[n].values.track[at] + by));
        const loopKnob = pageId() === 'tape' && i >= 2, targets = loopKnob ? loopTargets().map(path => path.values) : variant().perTrack ? [...state.selected].map(n => state.tracks[n].values.track) : [list];
        targets.forEach(v => { v[at] = clamp(v[at] + by); });
        if (loopKnob) turnedLoopKnob(i);
    },
    set(i, value) { if (value !== null) { remember(); state.knob = i; if (paramAt(i).speed) value = snapSpeed(value); if (locking(i)) setLock(i, value); else if (pageId() === 'tape' && i >= 2) { loopTargets().forEach(path => { path.values[i] = value; }); turnedLoopKnob(i); } else if (pageId() === 'sends' && i >= 2) sendLevels(i - 2).forEach((_, n) => setSendAt(i - 2, n, value)); else { const { list, at } = slot(i); if (list === track().values.track && at >= 2) moveTrackSend(track(), at - 2, value); else list[at] = value; } } },
    /* One press of an arrow, for knobs that have musical steps */
    snap(i, by) { commands.set(i, snapped(paramAt(i), shownValue(i), by)); },
    reset(i) { if (paramAt(i)) commands.set(i, paramAt(i).start); },
    /* Tape speed, where 1 is the project tempo */
    speedTo(speed) { remember(); state.knob = 1; state.shared.values.tape[1] = toUnit(SPEED, speed * 100); },
    tapeStep(kind) { state.tapeStep = kind; if (kind === 'fraction') state.shared.values.tape[1] = snapSpeed(state.shared.values.tape[1]); },
    alt(i) { if (store() === guestShown()) return toast(`Part of ${guestName(editing().sound)}, the sound of this step`); const p = paramAt(i); if (p?.alt) { remember(); const next = (alts()[i] + 1) % p.alt.states.length; (state.mode === 'tape' ? loopTargets().map(path => path.alts) : [alts()]).forEach(list => { list[i] = next; }); if (pageId() === 'motion' && i === 1) keepRate(); state.knob = i; } },
    track(i, add) {
        if (!add) state.selected = new Set([i]);
        else if (state.selected.has(i) && state.selected.size > 1) state.selected.delete(i);
        else state.selected.add(i);
        state.lead = state.selected.has(i) ? i : [...state.selected][0]; state.lastOf[track().source] = state.lead; state.edit = null; state.sheet = 0;
        if (state.mode === 'synth' || state.mode === 'drum') state.mode = track().source;
    },
    step(i) {
        remember();
        const steps = track().steps, step = steps[i]; if (!step) return;
        step.notes = step.notes.length ? [] : newStep(...notesInHand()).notes; state.cursor = i % STEPS;
    },
    editStep(i) { state.edit = i; },
    clearLocks() { if (state.edit !== null) { remember(); track().steps[state.edit].locks = {}; } },
    cursor(by) { state.cursor = (state.cursor + by + STEPS) % STEPS; },
    glide(on) { state.glide = on; const lock = editing() && lockOf(editing(), state.knob); if (lock) { remember(); lock.glide = on; } },
    /* Look at a page of 16 steps. Asking for one that is not there yet makes the pattern longer */
    sheet(i) { state.edit = null; if (i * STEPS >= track().steps.length) commands.length((i + 1) * STEPS); state.sheet = i; live.follow = false; },
    nextSheet(by = 1) { const pages = sheetCount(); commands.sheet((state.sheet + +by + pages) % pages); },
    /* A longer pattern repeats what is there; a shorter one drops the end. Undo brings it back */
    length(n) {
        remember();
        const steps = track().steps, was = steps.length; n = clamp(Math.round(n), 1, STEPS * MAX_PAGES);
        while (steps.length < n) steps.push(structuredClone(steps[steps.length - was]));
        steps.length = n; state.sheet = Math.min(state.sheet, sheetCount() - 1); if (state.edit >= n) state.edit = null;
    },
    signature(which, n) { remember(); state.signature = state.signature.with(which, which ? [1, 2, 4, 8, 16].reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a) : clamp(Math.round(n), 1, 16)); },
    input(kind) { state.input = kind || (state.input === 'notes' ? 'steps' : 'notes'); releaseAll(); },
    octave(by) { if (shifted()) by = -state.octave; state.octave = clamp(state.octave + by, -3, 3); },

    /* Two transports. Linked, either Play or Stop drives both; Record is always separate. */
    play(which) { const on = !state[which].playing; start(which, on); if (state.link) start(which === 'tape' ? 'pattern' : 'tape', on); },
    stop(which) { start(which, false); if (state.link) start(which === 'tape' ? 'pattern' : 'tape', false); },
    stopAll() { start('tape', false); start('pattern', false); state.edit = null; },
    record(which) {
        const deck = state[which];
        if (which === 'tape' && !deck.recording && [...state.selected].some(goesOwnWay)) {
            toast('To record on a track, turn its own loop and Reverse off first');
            if ([...state.selected].every(goesOwnWay)) return;
        }
        if (which === 'pattern') finishTakes();
        deck.recording = !deck.recording;
        if (deck.recording) { if (which === 'pattern') remember(); if (!deck.playing) commands.play(which); }
    },
    link() { state.link = !state.link; },
    rewind() { state.shared.values.tape[0] = 0; }, erase() { eraseTape(); }, download() { saveFiles(); },
    saveWhat(what) { state.saveWhat = what; }, savePart(part) { state.savePart = part; }, saveDepth(depth) { state.saveDepth = depth; },
    fader(i, value) { state.tracks[i].values.track[0] = clamp(value); },
    trackAlt(i, which) { remember(); state.tracks[i].alts.track[which] ^= 1; },
    view(kind) { state.browse.view = kind; },
    buttons(kind) { state.buttons = kind; }, screen(kind) { state.screen = kind; }, background(kind) { state.background = kind; wake(); }, mini() { state.mini = !state.mini; },
    zoom(by) { if (large()) return zoomDesk(by); state.zoom = clamp(Math.round((state.zoom + by) * 10) / 10, .5, 1); toast(state.zoom === 1 ? 'Zoom 100%, fills the window' : `Zoom ${Math.round(state.zoom * 100)}%`); },
    tempo(bpm) { if (clockRuns()) return toast(`The tempo comes from ${clock.device}`); state.bpm = clamp(Math.round(bpm), 20, 300); },
    tap() {
        const now = performance.now(); taps = taps.filter(t => now - t < 2500).concat(now);
        if (taps.length > 2) commands.tempo(60000 * (taps.length - 1) / (taps.at(-1) - taps[0]));
    },
    swing(unit) { state.swing = clamp(unit); },
    click() { state.click = !state.click; },
    ...stepCommands, ...patternCommands, ...sendCommands, ...spliceCommands, ...saveCommands, ...presetCommands, ...deskCommands, ...matrixCommands, ...voiceCommands, ...hitCommands, ...midiCommands, ...learnCommands, ...launchCommands,
    shimmer(on) { state.shimmer = on; },
    /* How loud one drum is, next to the others */
    padLevel(pad, level) { track().values.padLevels[pad] = clamp(level); toast(`${DRUMS[pad]} ${padDecibels(clamp(level))}`); },
    undo() { const { lostPreset, ...last } = undoStack.pop() ?? {}; if (lostPreset) bringBack(lostPreset); if (last.tracks) { const moved = last.patternAt !== state.patternAt; Object.assign(state, last); if (moved) settlePattern(); state.sheet = Math.min(state.sheet, sheetCount() - 1); if (state.mode in SOURCES) state.mode = track().source; } },
    light(id) { state.light = id; }, dayNight() { state.light = isNight() ? 'day' : 'night'; }, palette(id) { state.palette = id; },  colours(id) { state.colours = id; }, hints(on) { state.hints = on; }, helper(on) { state.helper = on; }, debug(on) { state.debug = on; },
    drawer(id, pinned) { if (inPlace(id)) return; drawer = drawer.id === id && (drawer.pinned || !pinned) ? { id: '' } : { id, pinned }; },
};
let taps = [], drawer = { id: '' }, via = 'start';
function run(name, ...args) { const before = desk.view && `${desk.view} ${pageId()}`; commands[name](...args); followView(name, args, before); log(name, args); savePrefs(); saveSoon(); refresh(); }

let savedPrefs = '';
function savePrefs() {
    const text = JSON.stringify(Object.fromEntries(PREFS.map(key => [key, state[key]])));
    if (text === savedPrefs) return;
    savedPrefs = text; try { localStorage.setItem('humdrum-look', text); } catch { /* not saved in private windows */ }
}
let toastTimer = 0;
/* Tape speed: single percents, or fractions of the project tempo */
const SPEED = PAGES.tape.variants.tape.params[1], speedNow = () => toReal(SPEED, state.shared.values.tape[1]) / 100;
const snapSpeed = unit => {
    const real = toReal(SPEED, unit) / 100;
    if (state.tapeStep === 'percent') return toUnit(SPEED, real < .1275 ? 12.5 : Math.round(real * 100));
    return toUnit(SPEED, 100 * SPEEDS.reduce((best, [s]) => Math.abs(Math.log(s / real)) < Math.abs(Math.log(best / real)) ? s : best, 1));
};
/* A slow drag adds up, even when each move is less than one step */
function turnSpeed(by) {
    const tape = state.shared.values.tape; if (live.speed?.set !== tape[1]) live.speed = { raw: tape[1] };
    live.speed.raw = clamp(live.speed.raw + by); tape[1] = live.speed.set = snapSpeed(live.speed.raw);
}
const nextSpeed = by => { const now = speedNow(), list = SPEEDS.map(([s]) => s); return by > 0 ? list.find(s => s > now * 1.001) ?? 4 : list.findLast(s => s < now * .999) ?? 1 / 8; };
const stepSpeed = by => state.tapeStep === 'fraction' ? nextSpeed(by) : Math.min(400, Math.max(12.5, by > 0 ? Math.floor(speedNow() * 100 + 1.001) : Math.ceil(speedNow() * 100 - 1.001))) / 100;
const speedName = () => { const match = state.tapeStep === 'fraction' && SPEEDS.find(([s]) => Math.abs(s / speedNow() - 1) < .001); return match ? `${match[1]}x` : ''; };
function toast(text) { const el = $('#toast'); el.textContent = text; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 900 + text.length * 35); }

/* A fresh start puts the shared clock back on the first beat */
function start(which, on) {
    const deck = state[which]; if (deck.playing === on) return;
    if (which === 'pattern') finishTakes();
    if (on && !running()) { live.beats = 0; live.position = -1; live.start = 0; }
    if (on && which === 'pattern') { live.beats = 0; live.position = -1; live.start = 0; live.elapsed = 0; live.follow = true; }
    if (on && which === 'tape') cueTape();
    deck.playing = on;
    if (!on) { deck.recording = false; if (which === 'pattern') { live.position = -1; live.elapsed = 0; live.fires = []; live.start = 0; if (state.nextPattern) { putBack(state.nextPattern.at); } settlePattern(); } }
}
/* ---------- Playing. A key can sound several notes when chord mode is on ---------- */
function chordSetup() {
    const id = track().variant.chord; if (id === 'chord-off' || track().source === 'drum') return null;
    const params = PAGES.chord.variants[id].params, v = track().values[id], alt = track().alts[id], word = i => printReal(params[i], toReal(params[i], v[i]));
    const inKey = id === 'chord-key';
    return { type: word(0), voicing: word(1), bass: alt[1] === 1, strum: [0, .0625, .125, .25, .5][Math.round(toReal(params[2], v[2]))], order: alt[2], inKey, key: inKey ? NOTE_NAMES.indexOf(word(3)) : 0, scale: Object.keys(SCALES)[inKey ? alt[3] : 0] };
}
const isHeld = midi => [...live.held.values()].some(notes => notes.includes(midi));
const releaseSeconds = t => toReal(PAGES.envelope.variants['env-amp'].params[3], t.values['env-amp'][3]) / 1000;
function light(midi, until = 0) { live.glow.set(midi, { level: 1, until, fade: releaseSeconds(track()) / 3 }); }

/* "key" names what is held. A MIDI keyboard brings its own note, the screen works it out */
function noteOn(key, velocity = .8, midi = null) {
    const drums = face() === 'drums', pad = drums ? midi === null ? key : modulo(midi - DRUM_BASE, DRUMS.length) : null, played = drums ? DRUM_BASE + pad : midi ?? 60 + key + 12 * state.octave, chord = chordSetup();
    const notes = chord ? buildChord(played, chord) : [played];
    if (!live.held.size && !drums) state.lastNotes = [];
    live.held.set(key, notes); live.energy = 1; live.levels[state.lead] = 1; flash(state.lead);
    if (!drums) notes.forEach(n => { if (!state.lastNotes.includes(n)) state.lastNotes.push(n); });
    /* Strum: notes start one after the other, a fraction of a beat apart */
    const order = chord?.order === 1 ? [...notes].reverse() : chord?.order === 2 ? [...notes].sort(() => Math.random() - .5) : notes;
    order.forEach((n, i) => { const wait = i * (chord?.strum || 0) * 60000 / state.bpm; sound.noteOn(state.lead, n, velocity, wait / 1000); if (wait) setTimeout(() => { if (live.held.get(key) === notes) { light(n); wake(); } }, wait); else light(n); });
    /* Live recording: the notes land on the nearest step */
    if (state.pattern.recording && state.pattern.playing) {
        const steps = track().steps, step = steps[stepAt(Math.round(live.beats * 4), steps.length)];
        const added = notes.filter(n => !step.notes.some(have => have.note === n)).flatMap(n => newStep(n).notes.map(note => ({ ...note, velocity })));
        step.notes.push(...added); live.taking.set(key, { notes: added, from: live.beats });
        sound.sync(); saveSoon(); log('recordNote', notes.map(midiName));
    }
    if (drums) { track().variant.drum = `drum-${pad}`; refresh(); }
    log('noteOn', notes.map(midiName)); wake();
}
/* A recorded note is as long as you held its key. That is known when you let go, or when recording stops */
function finishTake(key) {
    const take = live.taking.get(key); if (!take) return;
    live.taking.delete(key); const length = tidyLength((live.beats - take.from) * 4);
    take.notes.forEach(note => { note.length = length; });
    if (take.notes.length) { sound.sync(); saveSoon(); buildSteps(); }
}
const finishTakes = () => { for (const key of [...live.taking.keys()]) finishTake(key); };
function noteOff(key) { const notes = live.held.get(key); if (!notes) return; finishTake(key); live.held.delete(key); notes.forEach(n => { if (!isHeld(n)) sound.noteOff(n); }); log('noteOff', notes.map(midiName)); wake(); }
function releaseAll() { finishTakes(); live.held.clear(); sound.allNotesOff(); wake(); }
/* What you hear on this track right now: held keys first, otherwise the pattern */
const sounding = () => live.held.size ? [...new Set([...live.held.values()].flat())] : state.pattern.playing && live.beats < live.seq.until ? live.seq.notes : [];

/* ======================================================================
   Debug log
   ====================================================================== */
const entries = [], stats = { frames: 0, fps: 0, draw: 0, since: performance.now() };
function log(name, args) {
    const text = `${name}(${args.map(a => typeof a === 'number' ? +a.toFixed(3) : a).join(', ')})`, last = entries.at(-1);
    const key = name === 'dial' ? `${args[0]} ${args[1]} ${args[2]}` : args[0], turns = name === 'turn' || name === 'dial' && args[1] === 'turn';
    if (last && last.name === name && (name === 'tempo' || turns && last.key === key) && last.via === via) { last.count++; last.text = text; }
    else entries.push({ name, key, text, via, count: 1, at: performance.now() });
    if (entries.length > 200) entries.shift();
    if (state.debug) paintDebug();
}
const deckWords = deck => (deck.playing ? 'playing' : 'stopped') + (deck.recording ? ', recording' : '');
function paintDebug() {
    const t = track(), at = loaded, value = (id, i) => print(PAGES[id].variants[at(id)].params[i], t.values[at(id)][i]), send = i => print(PAGES.mixer.variants.track.params[i], t.values.track[i]);
    $('#facts').textContent = [
        `Screen    ${screenRate} pictures a second`,
        `Picture   ${stats.fps} fps (rests when nothing moves), ${stats.draw.toFixed(1)} ms per draw`,
        `Audio     ${sound.describe()}`,
        `Page      ${state.mode} / ${pageId()} / ${variantId()}`,
        `Pattern   ${deckWords(state.pattern)}, step ${live.position < 0 ? '-' : stepAt(live.position, t.steps.length) + 1} of ${t.steps.length}`,
        `Tape      ${deckWords(state.tape)}, ${clockText(headSeconds())}${state.link ? ', linked' : ''}`,
        `Clock     beat ${live.beats.toFixed(2)} at ${state.bpm} BPM, ${state.signature.join('/')}`,
        `Sounding  ${sounding().map(midiName).join(' ') || '-'}`,
        `Levels    ${live.levels.map(l => l.toFixed(1)).join(' ')}`, '',
        `Track ${state.lead + 1} path`,
        `  ${t.source} ${PAGES[t.source].variants[at(t.source)].name}`,
        `  > ${PAGES.filter.variants[at('filter')].name} ${value('filter', 0)}`,
        `  > drive ${PAGES.drive.variants[at('drive')].name} ${value('drive', 0)}, ${t.alts[at('drive')][0] ? 'after' : 'before'} the filter`,
        `  > amp ${value('envelope', 0)} / ${value('envelope', 1)}`,
        `  > tape ${state.lead + 1} > mixer > master`,
        `  send ${send(2)} > FX 1 ${PAGES.fx1.variants[at('fx1')].name} > master`,
        `  send ${send(3)} > FX 2 ${PAGES.fx2.variants[at('fx2')].name} > master`,
    ].join('\n');
    $('#log').textContent = entries.slice(-60).reverse().map(e => `${(e.at / 1000).toFixed(2).padStart(7)} ${e.text}${e.count > 1 ? ` x${e.count}` : ''}  [${e.via}]`).join('\n');
}

/* ======================================================================
   Building the device, once
   ====================================================================== */
const tipFor = (title, about, code = '') => `data-title="${title}" data-about="${about}" data-tipkey="${code}" aria-label="${title}"`;
/* Every key hint looks the same. One that is too wide for its button floats above it */
const hint = code => code ? `<i class="hint" data-code="${code}"></i>` : '';
const tile = (action, name, iconName, about, code, extra = '') => `<button class="tile ${extra}" data-do="${action}" ${tipFor(name, about, code)}>${ICONS[iconName]}<small>${name}</small>${hint(code)}</button>`;
const KNOB_KEYS = ['KeyC', 'KeyV', 'KeyB', 'KeyN'];
const led = (extra = '') => `<i class="led ${extra}"></i>`;
const at = degrees => a => [60 + a * Math.cos(degrees * Math.PI / 180), 60 + a * Math.sin(degrees * Math.PI / 180)];
const sweep = (r, from, to) => line(30, k => at(mix(from, to, k))(r));
/** The arc around a knob. "middle" is a knob with nothing in the middle, so its arc begins there */
const arcOf = (p, v) => { const end = 135 + 270 * v; return p?.middle ? sweep(50, Math.min(270, end - .5), Math.max(270, end + .5)) : sweep(50, 135, end); };

function build() {
    const knob = i => `<div class="enc" data-enc="${i}" style="--c:${C(i)}"><div class="knob" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100">${flowerKnob()}</div><div class="caption"><span class="name"></span><button class="alt"></button><span class="snaps"><button data-snap="-1" aria-label="Down">${ICONS.minus}</button><button data-snap="1" aria-label="Up">${ICONS.plus}</button></span></div><button class="val"></button>${hint(KNOB_KEYS[i])}</div>`;
    const toggle = (name, options) => `<div class="toggle" role="radiogroup" aria-label="${name}">${options.map(([id, label]) => `<button role="radio" data-set="${name}:${id}"><span>${label}</span></button>`).join('')}</div>`;

    const deck = (id, name, play, rec, about) => `<div class="deck" id="${id}deck" role="group" aria-label="${name}">${tile(`play:${id}`, `Play ${id}`, 'play', about[0], play, 'play')}${tile(`stop:${id}`, `Stop ${id}`, 'stop', about[1], '', 'stop')}${tile(`record:${id}`, `Record ${id}`, 'rec', about[2], rec, 'rec')}</div>`;
    const swing = where => `<label for="swing-${where}">Swing</label><b></b><input type="range" id="swing-${where}" min="${SWING.lo}" max="${SWING.hi}" step="1">`;
    const swatch = (id, p) => `<button role="radio" data-set="palette:${id}"><svg viewBox="0 0 72 18" aria-hidden="true">${rect(0, 0, 36, 18, p.day[0])}${rect(36, 0, 36, 18, p.night[0])}${p.knobs.map((c, i) => circle(9 + i * 18, 9, 5, c)).join('')}</svg><span>${p.name}</span></button>`;
    const knobSwatch = (id, c) => `<button role="radio" data-set="colours:${id}"><svg viewBox="0 0 72 18" aria-hidden="true">${range(4).map(i => rect(i * 18, 0, 18, 18, c.swatch ? c.swatch[i] : `var(--own${i})`)).join('')}</svg><span>${c.name}</span></button>`;

    device.innerHTML = `
        ${'<i class="screw"></i>'.repeat(4)}
        <header class="top">
            <div class="box brand"><strong>humdrum</strong></div>
            <nav class="box modes" aria-label="Modes">${tile('mode:synth', 'Synth', 'synth', 'Go to your synth track. Alt 1, or Shift and a click, turns this track into a synth', 'Digit1')}${tile('mode:drum', 'Drum', 'drum', 'Go to your drum track. Alt 2, or Shift and a click, turns this track into drums', 'Digit2')}${tile('mode:tape', 'Tape', 'tape', 'Six stereo tracks. Loop, cut and change speed', 'Digit3')}${tile('mode:mixer', 'Mixer', 'mixer', 'Level, pan, mute and solo, then the master', 'Digit4')}</nav>
            <div class="box tools"><button class="tile" data-do="dayNight" id="daynight"></button>${tile('undo', 'Undo', 'undo', '', 'Backspace')}${tile('settings', 'Settings', 'settings', '', 'Shift+Digit0', 'opener')}${tile('fullscreen', 'Full screen', 'fullscreen', '', 'Alt+Enter')}${tile('zoom:-0.1', 'Smaller', 'minus', 'Smaller parts, and room for more of them', 'Minus', 'zooms')}${tile('zoom:0.1', 'Larger', 'plus', 'Larger parts, and fewer of them', 'Equal', 'zooms')}</div>
        </header>
        ${deskHtml()}
        <section class="box knobs" aria-label="Controls">${range(4).map(knob).join('')}</section>
        <div class="strip">
            <section class="box decks" id="decks" aria-label="Tape and pattern">
                <div class="lcd clocks" id="clocks">${[['tape', 'tape', 'Tape'], ['steps', 'pattern', 'Pattern']].map(([mark, id, name]) => `<div data-title="${name} position" data-about="Bar.beat.sixteenth, then hours:minutes:seconds">${ICONS[mark]}<b id="${id}bars"></b><span id="${id}time"></span></div>`).join('')}</div>
                ${deck('tape', 'Tape', 'Shift+Space', 'Shift+Enter', ['Start or stop the tape', 'Press again to rewind', 'Record the selected tracks to tape'])}
                ${deck('pattern', 'Pattern', 'Space', 'Enter', ['Start or stop the pattern', 'Back to the first step', 'Play along and the notes land on the steps'])}
                ${tile('link', 'Link', 'link', 'Linked: either Play starts tape and pattern together', '', 'link')}</section>
            <div class="box engine"><button class="arrow" data-by="-1">${ICONS.left}</button><div class="selector"><button class="where" id="where" data-do="drawer:browse" tabindex="-1"></button><button class="picture" id="picture" data-do="drawer:browse"><svg viewBox="-250 -168 500 336"><g id="art"></g></svg></button><div id="slot"></div></div><button class="arrow" data-by="1">${ICONS.right}</button></div>
            <button class="lcd notes" id="notes" data-do="page:chord" ${tipFor('Chord', 'Names what you play. Click for chord mode', 'Backslash')}><canvas id="chordscreen"></canvas><i class="shimmer" aria-hidden="true"></i></button>
        </div>
        <div class="box bay" id="bay">
            <div class="seq"><div class="lanenames"></div><div class="steps"></div><div id="seqtools"></div></div>
            <div class="lanes" id="lanes"><div class="reel" id="reel" data-title="Tape" data-about="Drag to move. x2 means two layers on one track"></div>
                ${spliceHtml()}
                <button class="plain" data-do="erase" ${tipFor('Erase', 'Clears the selected tracks. Undo brings them back', '')}>${ICONS.erase}</button><button class="plain chooser" data-do="drawer:download" ${tipFor('Download', 'Save the mix or the tracks as WAV files', '')}>${ICONS.download}</button></div>
            <div class="strips">${mixerHtml()}</div>
            <div class="sendpage">${sendsHtml}</div>
        </div>
        <div class="row">
            <div class="box tracks" id="tracks"><button class="trackmore opens" data-do="trackSettings" ${tipFor('Track settings', 'Voices and unison of this track', 'Alt+Digit3')}>${ICONS.settings}</button>${range(TRACKS).map(i => `<button data-track="${i}" ${tipFor(`Track ${i + 1}`, 'Click to select. Shift-click or hold to select several', `Shift+Digit${i + 1}`)}><i></i><b>${i + 1}</b>${hint(`Shift+Digit${i + 1}`)}</button>`).join('')}</div>
            <div class="box pages">${tile('page:filter', 'Filter', 'filter', 'Synths and drums both pass through here', 'Digit5')}${tile('page:drive', 'Drive', 'drive', 'Six kinds of distortion, for this track only', 'Digit6')}
                <div class="tile fx"><button data-do="page:fx1" ${tipFor('FX 1', '', 'Digit7')}>${effectIcon(1)}${hint('Digit7')}</button><button data-do="page:fx2" ${tipFor('FX 2', '', 'Digit8')}>${effectIcon(2)}${hint('Digit8')}</button><button data-do="sends" ${tipFor('Sends', 'How much of each track, or of each drum, goes to the two effects', 'Shift+Digit7')}><small>Send FX</small>${hint('Shift+Digit7')}</button></div>
                ${tile('page:envelope', 'Envelope', 'envelope', 'Amp and filter envelopes', 'Digit9')}${tile('page:motion', 'Motion', 'motion', 'Two LFOs that move other settings', 'Digit0')}</div>
            <div class="box tempo" id="tempo">
                <button class="bpm" data-entry="tempo" ${tipFor('Tempo', 'Drag up or down, or click for styles, swing and typing', 'KeyM')}><b id="bpm"></b><small>BPM</small></button>
                <div class="signature" role="group" aria-label="Time signature"><button data-entry="count" ${tipFor('Beats in a bar', 'Click to type', '')}></button><button data-entry="unit" ${tipFor('Beat length', '1, 2, 4, 8 or 16', '')}></button></div>
                <span class="beats" id="beats"></span>
                <button class="metro" data-do="drawer:tempo" ${tipFor('Metronome', 'Click for tap tempo, swing and the click', 'Shift+KeyM')}><svg viewBox="0 0 100 64" aria-hidden="true"><path class="scale" d="${line(24, k => { const a = (-130 + 80 * k) * Math.PI / 180; return [50 + 54 * Math.cos(a), 63 + 54 * Math.sin(a)]; })}"/><path class="notch" d="M44 3h12l-6 9z"/><g id="wand"><path class="arm" d="M50 63V12"/><rect class="weight" x="44" y="24" width="12" height="9" rx="1.5"/></g><circle class="pivot" cx="50" cy="61" r="3"/></svg></button></div>
        </div>
        <div class="box side" id="octaves">${tile('octave:-1', 'Down', 'minus', 'Octave down', 'KeyZ')}${tile('octave:1', 'Up', 'plus', 'Octave up', 'KeyX')}${tile('shift', 'Shift', 'shift', 'Changes what the marked buttons do. Press again to turn off', '')}</div>
        <div class="box keys"><div id="keys"></div><div class="mini" id="mini" aria-label="Small keyboard"></div></div>
        <div class="box side" id="inputs"><div class="tile switch">${[['notes', 'Notes', 'piano', 'Letter keys play notes'], ['steps', 'Steps', 'steps', 'Letter keys work the 16 steps, printed on each one']].map(([k, name, mark, about]) => `<button data-input="${k}" ${tipFor(name, about, 'Backquote')}>${ICONS[mark]}<small>${name}</small></button>`).join('')}</div><button class="tile" data-do="mini" id="minibutton" ${tipFor('Keyboard size', 'Shrink the keyboard and give the steps more room', 'Shift+Backquote')}></button></div>
        <section class="drawer settings" data-drawer="settings" aria-label="Settings"><div>
            <div class="line" style="border:0"><span>Light</span>${toggle('light', [['day', 'Day'], ['night', 'Night'], ['auto', 'Auto']])}</div>
            <h3>Palette</h3><div class="swatches" role="radiogroup" aria-label="Palette">${Object.entries(PALETTES).map(([id, p]) => swatch(id, p)).join('')}</div>
            <h3>Knob colours</h3><div class="swatches four" role="radiogroup" aria-label="Knob colours">${Object.entries(COLOURS).map(([id, c]) => knobSwatch(id, c)).join('')}</div>
            <div class="line"><span>Layout</span>${toggle('layout', [['auto', 'Auto'], ['large', 'Large'], ['compact', 'Compact']])}</div></div><div>
            <div class="line" style="border:0"><span>Buttons</span>${toggle('buttons', [['icons', 'Icons'], ['words', 'Icons + text']])}</div>
            <div class="line"><span>Zoom</span><div class="stepper"><button data-do="zoom:-0.1" aria-label="Zoom out">${ICONS.minus}</button><b id="zoomtext"></b><button data-do="zoom:0.1" aria-label="Zoom in">${ICONS.plus}</button></div></div>
            <div class="line"><span>Background</span>${toggle('background', [['still', 'Still'], ['alive', 'Moves with sound']])}</div>
            <div class="line"><span>Chord screen</span>${toggle('screen', SCREENS)}</div>
            <div class="line"><span>Chord screen light</span>${toggle('shimmer', [['false', 'Still'], ['true', 'Shimmer']])}</div>
            <div class="line"><span>Steps show</span><div class="toggle many" role="group" aria-label="Steps show">${STEP_DETAILS.map(([id, name]) => `<button data-do="stepDetail:${id}"><span>${name}</span></button>`).join('')}</div></div>
            <div class="line keyed"><span>Keyboard helper</span>${toggle('helper', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line keyed"><span>Show all key hints</span>${toggle('hints', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line"><span>Debug information</span>${toggle('debug', [['false', 'Off'], ['true', 'On']])}</div>
            <div class="line"><span>MIDI</span><span class="dim" id="midistatus"></span><button class="alt chooser" data-do="midi" ${tipFor('MIDI', 'Devices, clock, and which knob does what', 'Alt+Digit5')}><span>Set up</span></button></div>
            <div class="line"><span>Project</span><span class="dim">Saved on this device</span><button class="alt" data-do="startOver" ${tipFor('Start over', 'Back to the example it came with. Undo brings your work back', '')}><span>Start over</span></button></div></div></section>
        <section class="drawer download" data-drawer="download" aria-label="Download"><h2>Download</h2>
            <div class="line"><span>Save</span>${toggle('saveWhat', SAVE_WHAT)}</div>
            <div class="line"><span>Length</span>${toggle('savePart', SAVE_PART)}</div>
            <div class="line"><span>Quality</span>${toggle('saveDepth', SAVE_DEPTH)}</div>
            <button class="save" id="save" data-do="download"><span></span></button>
            <p class="dim">What you hear: the tape, and the pattern where a track has no tape.${window.parent === window ? '' : ' This preview cannot save files; run humdrum on your own computer for that.'}</p></section>
        <section class="drawer patterns" data-drawer="patterns" aria-label="Patterns">${patternsHtml()}</section>
        <section class="drawer speed" data-drawer="tempo" aria-label="Tempo"><h2>Tempo</h2>
            <div class="line"><span>Speed</span><button class="val" data-entry="tempo"></button><button class="alt" data-do="tap"><span>Tap</span></button></div>
            <div class="line"><div class="swing" id="drawerswing">${swing('drawer')}</div></div>
            <div class="line"><span>Metronome</span>${toggle('click', [['false', 'Off'], ['true', 'On']])}</div></section>
        <section class="drawer presets" data-drawer="presets" aria-label="Presets">${presetsHtml()}</section>
        <section class="drawer midi" data-drawer="midi" aria-label="MIDI">${midiHtml()}</section>
        <section class="drawer voices" data-drawer="voices" aria-label="Track settings">${voicesHtml()}</section>
        <section class="drawer drumgrid" data-drawer="drumgrid" aria-label="All drums">${drumGridHtml()}</section>
        <section class="drawer matrixbox" data-drawer="matrix" aria-label="Modulation">${matrixHtml()}</section>
        <section class="drawer browse" data-drawer="browse" aria-label="Browse sounds"><header>${soundTabs('browse')}<h2 id="browsename"></h2>
            <div class="toggle" role="radiogroup" aria-label="View"><button role="radio" data-view="list" ${tipFor('List', '', '')}>${ICONS.list}</button><button role="radio" data-view="icons" ${tipFor('Icons', '', '')}>${ICONS.grid}</button></div>
            <button class="shut" data-do="drawer:browse" aria-label="Close">${ICONS.close}</button></header><div class="items" id="items"></div></section>
        <div class="menu" id="menu" role="listbox"></div><div class="toast" id="toast" role="status"></div><div class="learnbar">${learnHtml()}</div>
        <div class="pad" id="pad" role="dialog" aria-label="Number pad"><output></output><small id="padrange"></small><div class="which" role="radiogroup" aria-label="Which note"></div><div class="quick" role="group" aria-label="Common values"></div><div class="swing" id="padswing">${swing('pad')}</div><div class="grid">${['7', '8', '9', '⌫', '4', '5', '6', 'Set', '1', '2', '3', '−', '0', '.'].map(k => `<button data-pad="${k}" class="${k === 'Set' ? 'enter word' : ''}">${k}</button>`).join('')}<button class="word" data-pad="Reset" style="grid-column:span 2">Reset</button><button class="word" data-pad="Cancel" style="grid-column:span 2">Cancel</button></div></div>`;

    $('#debug').innerHTML = '<pre id="facts"></pre><pre id="log"></pre>';
}

/* ======================================================================
   Painting
   ====================================================================== */
let labels = {};
const FIXED = { BracketLeft: '[', BracketRight: ']', Backslash: '\\', Quote: "'", Space: 'Space', Enter: 'Enter', Escape: 'Esc', Semicolon: ';', Backquote: '`', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/' };
const keyLabel = code => (labels[code] || FIXED[code] || code.replace(/Key|Digit/, '').replace(/([a-z])([A-Z])/, '$1 $2')).toUpperCase().replace(/^(SPACE|ENTER|ESC)$/, s => s[0] + s.slice(1).toLowerCase());

/* A key, or several held together, as printed on hints and tips */
const keyText = code => code.split('+').map(part => ({ Shift: '⇧', Alt: /Mac/.test(navigator.platform) ? '⌥' : 'Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', PageUp: 'PgUp', PageDown: 'PgDn', Backspace: '⌫' }[part] || keyLabel(part))).join(' ');

const darkDevice = matchMedia('(prefers-color-scheme: dark)');
const isNight = () => state.light === 'night' || (state.light === 'auto' && darkDevice.matches);
function paintPalette() {
    const night = isNight(), palette = PALETTES[state.palette] || PALETTES.aluminium, [face, panel, ink] = night ? palette.night : palette.day;
    const colours = { face, panel, ink, ...Object.fromEntries(palette.knobs.map((c, i) => [`own${i}`, c])) };
    for (const [name, value] of Object.entries(colours)) body.style.setProperty(`--${name}`, value);
    body.dataset.light = night ? 'night' : 'day'; body.dataset.palette = state.palette;
    const button = $('#daynight'), next = night ? 'Day' : 'Night'; button.innerHTML = `${ICONS[next.toLowerCase()]}<small>${next}</small>`; button.dataset.title = `Switch to ${next.toLowerCase()}`; button.setAttribute('aria-label', button.dataset.title);
}
/* Buttons with a second job say so while Shift is on */
const SHIFTED = { 'mode:synth': 'Make synth', 'mode:drum': 'Make drums', 'octave:-1': 'Middle', 'octave:1': 'Middle' };
function paintShift() {
    const on = shifted(); body.classList.toggle('shifted', on);
    const button = $('[data-do=shift]'); button.classList.toggle('on', on); button.setAttribute('aria-pressed', on);
    for (const [id, words] of Object.entries(SHIFTED)) $(`[data-do="${id}"]`).dataset.shift = words;
}
/* Another mode: what lies in the middle comes in from the side of the button you pressed, whose icon springs up */
let cameFrom = { mode: '', page: '', view: '' };
function moveModes() {
    const view = device.querySelector('.bay').dataset.view, before = cameFrom; cameFrom = { mode: state.mode, page: pageId(), view };
    if (!before.mode) return;
    if (view !== before.view) animate($(`.bay > ${{ steps: '.seq', tape: '.lanes', mixer: '.strips', sends: '.sendpage' }[view]}`), slideIn(Math.sign(MODES.indexOf(state.mode) - MODES.indexOf(before.mode)) || 1));
    if (state.mode !== before.mode) animate($('.modes .active svg'), SPRING);
    if (pageId() !== before.page) { animate($('.tile.active:not(.modes *) svg'), SPRING); for (const id of ['#where', '#slot']) animate($(id), ARRIVE); }
}
function refresh() {
    followTempo();
    const page = PAGES[pageId()], now = variant(), onTrack = state.mode === 'synth' || state.mode === 'drum';
    body.className = [state.hints && 'hints', state.debug && 'debugging', state.input === 'steps' && 'letters-steps', state.buttons === 'icons' && 'icons', state.mini && 'mini-keys', state.shimmer && !calm.matches && 'shimmers', ...state.stepHides.map(id => `no-${id}`), ...['touch', 'narrow', 'compact', 'tall', 'large'].filter(c => body.classList.contains(c))].filter(Boolean).join(' ');
    body.dataset.colours = state.colours; paintPalette(); fit(); arrangeDesk();
    device.style.setProperty('--hue', C(HUES[large() ? track().source : state.mode]));

    $$('[data-do]').forEach(b => {
        const [what, id] = b.dataset.do.split(':');
        if (what === 'mode') b.classList.toggle('active', id === state.mode);
        if (what === 'page') b.classList.toggle(id.startsWith('fx') ? 'on' : 'active', onTrack && id === state.page);
        if (what === 'play') b.classList.toggle('on', state[id].playing);
        if (what === 'record') b.classList.toggle('on', state[id].recording);
        if (what === 'link') b.classList.toggle('on', state.link);
        if (what === 'settings') b.classList.toggle('on', drawer.id === 'settings');
        if (what === 'stepDetail') b.classList.toggle('on', !state.stepHides.includes(id));
        if (/^(mode|page|play|record|link|stepDetail)$/.test(what)) b.setAttribute('aria-pressed', b.matches('.active, .on'));
    });
    $('.fx').classList.toggle('active', onTrack && /^(fx|sends)/.test(state.page)); $('[data-do=sends]').classList.toggle('on', onTrack && state.page === 'sends');
    for (const id of ['fx1', 'fx2']) $(`[data-do="page:${id}"]`).dataset.about = `${PAGES[id].variants[loaded(id)].name}, shared by all tracks`;
    $('#notes').classList.toggle('active', onTrack && state.page === 'chord'); $('#notes').disabled = track().source === 'drum';
    $('#zoomtext').textContent = `${Math.round((large() ? desk.zoom : state.zoom) * 100)}%`; $('#minibutton').innerHTML = state.mini ? ICONS.grow : ICONS.shrink;

    /* One screen: what this is, its picture, which one is chosen. All of it opens the list. Arrows at both ends */
    const ids = Object.keys(page.variants), ready = ids.filter(id => !page.variants[id].later), browsable = !page.toggle && (ids.length > 2);
    $('#slot').innerHTML = state.mode === 'tape' ? `<div class="toggle stack" role="radiogroup" aria-label="Speed steps">${[['percent', 'Percent', 'Speed moves 1% at a time'], ['fraction', 'Fractions', 'Speed snaps to fractions that stay in step with the pattern']].map(([id, name, about]) => `<button role="radio" class="${state.tapeStep === id ? 'on' : ''}" aria-checked="${state.tapeStep === id}" data-tapestep="${id}" data-title="${name}" data-about="${about}"><span>${name}</span></button>`).join('')}</div>`
        : pageId() === 'motion' ? motionSlot()
        : ids.length === 1 ? `<span class="what plain"><span>${now.name}</span></span>`
        : page.toggle ? `<div class="toggle stack" role="radiogroup" aria-label="${page.about}">${ids.map(id => `<button role="radio" aria-checked="${id === variantId()}" class="${id === variantId() ? 'on' : ''}" data-variant="${id}" data-title="${page.variants[id].about ? page.variants[id].name : ''}" data-about="${page.variants[id].about || ''}"><span>${page.variants[id].name}</span></button>`).join('')}</div>`
        : `<button class="what ${/^(browse|presets)$/.test(drawer.id) ? 'on' : ''}" data-do="drawer:browse" aria-expanded="${drawer.id === 'browse'}" data-title="${now.name}" data-about="${now.about || ''}"><span>${now.name}</span><small>${ready.indexOf(variantId()) + 1} of ${ready.length}${ICONS.down}</small></button>`;
    $$('.arrow').forEach((b, i) => { const tape = state.mode === 'tape'; b.disabled = ids.length === 1 && !tape; b.setAttribute('aria-label', tape ? (i ? 'Faster, next fraction' : 'Slower, next fraction') : `${i ? 'Next' : 'Previous'} ${page.about.toLowerCase()}`); });
    const moving = pageId() === 'motion';
    $('#picture').disabled = $('#where').disabled = !browsable && !moving; $('#picture').setAttribute('aria-label', moving ? 'What moves what' : browsable ? `Browse, now ${now.name}` : now.name);
    const pads = pageId() === 'filter'; $('#picture').classList.toggle('xy', pads); $('#picture svg').setAttribute('viewBox', pads ? '-140 -94 280 184' : '-250 -168 500 336'); $('#picture').dataset.title = pads ? 'Cutoff and resonance' : ''; $('#picture').dataset.about = pads ? FILTER_PAD : '';
    for (const id of ['#picture', '#where']) $(id).dataset.do = moving ? 'drawer:matrix' : 'drawer:browse';
    paintShift();
    const everyone = pageId() in state.shared.variant, chosen = state.selected.size > 1 ? `${state.selected.size} tracks` : `Track ${state.lead + 1}`;
    $('#where').innerHTML = everyone ? `<b>${page.name}</b><span>All tracks</span>` : `<b>${page.name}</b><span>${state.selected.size > 1 ? 'Tracks' : 'Track'} ${[...state.selected].sort().map(i => i + 1).join(' ')}</span>`;
    if (page.later || now.later) $('#where span').textContent = 'No sound yet';
    if (!large() && matrixOpen() && !moving) drawer = { id: '' };
    if (gridOpen() && !onDrums()) drawer = { id: '' };
    if (drawer.id === 'browse' && !browsable || drawer.id === 'presets' && !presetsBelong()) drawer = { id: '' };
    if (guestShown() && HAS_KNOBS_OF_SOUND.test(pageId())) $('#where span').textContent = guestName(editing().sound);
    device.querySelector('.bay').dataset.view = large() ? deskView() : state.mode === 'tape' || state.mode === 'mixer' ? state.mode : state.page === 'sends' ? 'sends' : 'steps';

    $$('.enc').forEach((el, i) => {
        const p = paramAt(i), knob = $('.knob', el), val = $('.val', el), alt = $('.alt', el), text = p ? loopWords(i) || (p.speed && speedName()) || print(p, shownValue(i)) : '';
        el.classList.toggle('sel', i === state.knob); el.classList.toggle('blank', !p); el.classList.toggle('locked', state.edit !== null && lockOf(editing(), i) !== null);
        $('.name', el).textContent = p ? knobTitle(p, i, chosen) : 'Not used';
        if (!$('input', val)) setText(val, p?.clock ? `Bar ${tapePlace(tapeKnobs()[0])}` : text); val.setAttribute('aria-label', p ? `${p.name}: ${text}` : 'Not used');
        knob.setAttribute('aria-label', p ? knobTitle(p, i, chosen) : 'Not used'); knob.setAttribute('aria-valuenow', Math.round((values()[i] || 0) * 100)); knob.setAttribute('aria-valuetext', text);
        knob.dataset.title = p ? knobTitle(p, i, chosen) : ''; knob.dataset.about = p?.about || 'Drag, scroll or use the up and down arrows. Double-click to reset'; knob.dataset.tipkey = KNOB_KEYS[i];
        val.dataset.title = p?.options ? text : 'Type a value'; val.dataset.about = p?.options ? 'Click to choose another' : p ? `From ${printReal(p, p.lo)} to ${printReal(p, p.hi)}${p.note ? `. ${p.note}` : ''}` : ''; val.dataset.tipkey = 'Quote';
        const on = p?.alt ? alts()[i] : 0, label = p?.alt?.states[on];
        el.classList.toggle('snapping', !!p?.snap); if (p?.snap) $$('.snaps button', el).forEach(b => { b.dataset.title = `${+b.dataset.snap > 0 ? '+' : '-'}${p.prefix}${p.snap}`; b.dataset.about = `To the next multiple of ${p.snap}. The up and down arrow keys do the same`; });
        alt.disabled = !p?.alt; alt.classList.toggle('lit', on > 0);
        alt.innerHTML = p?.alt ? `${p.alt.states === CURVES ? curveIcon(on, i === 0) : ''}<span>${label}</span>` : '';
        alt.setAttribute('aria-label', p?.alt ? `${p.name}: ${label}` : 'No second setting');
        alt.dataset.title = p?.alt ? label : ''; alt.dataset.about = p?.alt?.about || ''; alt.dataset.tipkey = `Shift+${KNOB_KEYS[i]}`;
    });

    $('[data-entry=count]').textContent = state.signature[0]; $('[data-entry=unit]').textContent = state.signature[1];
    if ($('#beats').childElementCount !== state.signature[0]) $('#beats').innerHTML = led().repeat(state.signature[0]);
    const tempoVal = $('.val[data-entry=tempo]');
    if (!$('input', tempoVal)) tempoVal.textContent = `${state.bpm} BPM`;
    paintSwing($('#drawerswing'), toReal(SWING, state.swing));
    $$('[data-track]').forEach((b, i) => { const drum = state.tracks[i].source === 'drum'; b.classList.toggle('on', state.selected.has(i)); b.setAttribute('aria-pressed', state.selected.has(i)); b.dataset.title = `Track ${i + 1}, ${drum ? 'drums' : 'synth'}`; b.setAttribute('aria-label', b.dataset.title); b.dataset.kind = drum ? 'drum' : 'synth'; b.style.setProperty('--c', trackColour(state.tracks[i].source)); 
    });
    $$('[data-input]').forEach(b => { b.classList.toggle('on', b.dataset.input === state.input); });
    $$('[data-set]').forEach(b => { const [name, id] = b.dataset.set.split(':'), on = String(state[name]) === id; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $$('.drawer').forEach(d => { const open = d.dataset.drawer === drawer.id; if (open && !d.classList.contains('open')) d.style.translate = ''; d.classList.toggle('open', open); });
    $$('[data-code]').forEach(el => { el.textContent = keyText(el.dataset.code); el.classList.toggle('out', el.textContent.length > 3 || !!el.closest('.side, .fx, .tools')); });
    paintSaving(); paintMidi();
    buildKeys(); buildSteps(); paintLanes(); paintStrips(); paintSends(); paintDesk(); paintLamps(); paintPadLevels(); paintMatrix(); paintVoices(); paintDrumGrid(); paintBrowser(); paintPresets(); paintPatterns(); paintSteps(); paintClocks(); paintNotes(true); paintHelper(); paintLearn(); paintLaunch(); placeDrawers(); if (state.debug) paintDebug(); sound.sync(); moveModes(); wake();
}

/* The keyboard is a piano or 16 drum pads. In Steps, the letters move up onto the steps.
   Letters sit where they are on a computer keyboard. */
const LOWER = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'];
const UPPER = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'];
const WHITE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16], BLACK = [null, 1, 3, null, 6, 8, 10, null, 13, 15];
const PADS = [...UPPER.slice(0, 8), ...LOWER.slice(0, 8)];
const padDecibels = level => { const dB = 40 * Math.log10(level / USUAL_LEVEL); return level ? `${dB > .05 ? '+' : ''}${+dB.toFixed(1)} dB` : 'off'; };
function paintPadLevels() { if (face() === 'drums') $$('#keys .padlevel').forEach(el => el.style.setProperty('--level', track().values.padLevels[+el.parentElement.dataset.note])); }
const face = () => track().source === 'drum' ? 'drums' : 'piano';
let builtFace = '', keyParts = new Map();          /* MIDI number to every key that shows it */
function buildKeys() {
    const want = `${face()} ${state.octave} ${Object.keys(labels).length}`;
    if (want === builtFace) return;
    builtFace = want;
    const inside = (code, midi, text) => `<span class="long">${text || raised(midiName(midi))}</span><b class="letter">${keyLabel(code)}</b><em>${midi}</em>`, midiOf = n => 60 + n + 12 * state.octave;
    $('#keys').innerHTML = face() === 'piano'
        ? WHITE.map((n, i) => `<div class="key white" data-note="${n}" data-midi="${midiOf(n)}" style="left:${i * 10}%">${inside(LOWER[i], midiOf(n))}</div>`).join('') + BLACK.map((n, i) => n === null ? '' : `<div class="key black" data-note="${n}" data-midi="${midiOf(n)}" style="left:${i * 10 - 3.2}%">${inside(UPPER[i], midiOf(n))}</div>`).join('')
        : `<div class="pads">${PADS.map((code, i) => { const n = i < 8 ? i + 8 : i - 8; return `<div class="key" data-note="${n}" data-midi="${DRUM_BASE + n}">${DRUM_ICONS[n]}${inside(code, DRUM_BASE + n, DRUMS[n])}<span class="short">${DRUMS_SHORT[n]}</span><i class="padlevel"></i></div>`; }).join('')}</div>`;
    /* The small keyboard: C1 to C8, or the 16 pads */
    const notes = range(85).map(i => 24 + i), whites = notes.filter(n => ![1, 3, 6, 8, 10].includes(n % 12)), wide = 100 / whites.length;
    $('#mini').innerHTML = face() === 'drums' ? DRUMS.map((name, i) => `<i class="pad16" data-midi="${DRUM_BASE + i}" title="${name}"></i>`).join('')
        : whites.map((n, i) => `<i class="white" data-midi="${n}" style="left:${i * wide}%;width:${wide}%">${n % 12 ? '' : `<small>${midiName(n)}</small>`}</i>`).join('') + notes.filter(n => !whites.includes(n)).map(n => `<i class="black" data-midi="${n}" style="left:${(whites.indexOf(n - 1) + .68) * wide}%;width:${wide * .64}%"></i>`).join('');
    keyParts = new Map(); $$('.keys [data-midi]').forEach(el => { const midi = +el.dataset.midi; keyParts.set(midi, [...(keyParts.get(midi) || []), el]); });
}
/* What a letter does right now: exactly what is printed where you see it */
function letterAction(code) {
    if (state.input === 'steps') { const step = PADS.indexOf(code); return step < 0 ? null : { step }; }
    if (face() === 'piano') { const note = LOWER.includes(code) ? WHITE[LOWER.indexOf(code)] : BLACK[UPPER.indexOf(code)]; return note === undefined || note === null ? null : { note }; }
    const i = PADS.indexOf(code);
    return i < 0 ? null : { note: i < 8 ? i + 8 : i - 8 };
}
/* A key lights at once and fades over the release time of the amp envelope */
function paintGlow(dt) {
    let busy = false;
    for (const [midi, glow] of live.glow) {
        const on = isHeld(midi) || (state.pattern.playing && live.beats < glow.until);
        glow.level = on ? 1 : glow.level * Math.exp(-dt / Math.max(.02, glow.fade));
        const level = glow.level > .02 ? glow.level : 0;
        (keyParts.get(midi) || []).forEach(el => { el.style.setProperty('--glow', level.toFixed(2)); el.classList.toggle('down', on); });
        if (level) busy = true; else live.glow.delete(midi);
    }
    return busy;
}
/* The two small screens beside the picture */
function paintClocks() {
    const seconds = headSeconds(), text = { tapetime: clockText(seconds), tapebars: barText(seconds * state.tapeBpm / 60, state.signature), patterntime: clockText(live.elapsed), patternbars: barText(state.pattern.playing ? live.beats : 0, state.signature) };
    for (const [id, value] of Object.entries(text)) { const el = $(`#${id}`); if (el.textContent !== value) el.textContent = value; }
}
/* The browser: every choice for this page, drawn with its own settings */
function paintBrowser() {
    if (drawer.id !== 'browse') return;
    const page = PAGES[pageId()], count = Object.keys(page.variants).length, { view } = state.browse, items = $('#items'), key = `${state.lead} ${pageId()} ${view}`, narrow = body.classList.contains('narrow');
    /* Both views always show every choice. List rows share the height; icons take the row count that makes them largest */
    const list = view === 'list', head = narrow ? 7.4 : 5.6, room = (narrow ? 78 : list && count <= 10 ? 27.4 : 38) - head, wide = narrow ? 46 : 76, label = narrow ? 5 : 4;
    const row = Math.min(narrow ? 6 : 3.4, room / count), fits = range(count).map(n => { const across = Math.ceil(count / (n + 1)); return { across, rows: Math.ceil(count / across), size: Math.min(14, wide / across - 2.4, room / (n + 1) - label) }; }), best = fits.reduce((a, b) => b.size > a.size + .01 ? b : a), size = list ? row - .5 : best.size;
    const box = $('.browse'); box.classList.toggle('aslist', list); box.style.setProperty('--row', `${row}em`); box.style.height = `${(list ? row * count : best.rows * (size + label)) + head}em`;
    $('#browsename').textContent = page.about;
    $$('[data-view]', box).forEach(b => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-checked', b.dataset.view === view); });
    /* Rows of equal length, so nine choices make 5 and 4 */
    items.style.paddingInline = list ? '' : `calc((100% - ${(best.across * (Math.max(size + 1.8, 8.4) + .6) + .4).toFixed(1)}em) / 2)`;
    items.className = `items ${view}`; items.style.setProperty('--thumb', `${size}em`); items.setAttribute('role', 'radiogroup');
    if (items.dataset.key !== key) {
        items.dataset.key = key;
        items.innerHTML = Object.entries(page.variants).map(([id, v]) => `<button role="radio" data-variant="${id}" data-title="${v.name}" data-about="${v.about || ''}${v.later ? '. Not built yet' : ''}" ${v.later ? 'disabled' : ''}><svg viewBox="-168 -168 336 336" aria-hidden="true">${ART[v.kind || id](track().values[id], track().alts[id], 0, 0, { variant: v, thumb: true })}</svg><span>${v.name}</span>${v.later ? '<small>Later</small>' : led()}</button>`).join('');
    }
    $$('button', items).forEach(b => b.setAttribute('aria-checked', b.dataset.variant === variantId()));
}
const sharedArt = new Set(['tape', 'mixer']);          /* drawn wider than the others, so scaled to match */
function paintArt() {
    paintMeters(); if (large()) return;
    const v = variant(), extra = { variant: v, levels: live.levels, selected: state.selected, lead: state.lead, tape: state.mode === 'tape' && tapeForArt(), sounding: sounding().length ? sounding() : (live.chord?.notes || []).map(n => n.midi), trackValues: i => state.tracks[i].values.track };
    $('#art').innerHTML = `<g transform="scale(${sharedArt.has(pageId()) ? .95 : 1.08})">${ART[v.kind || variantId()](live.shown, alts(), live.energy, live.phase, extra)}${FACES.has(v.kind || variantId()) ? smile(live.energy) : ''}</g>`;
    $$('.enc').forEach((el, i) => {
        const turned = v.params[i]?.clock ? clamp(onLanes(headSeconds())) : live.shown[i];          /* the first knob goes round once for all the bars you see */
        $('.fill', el).setAttribute('d', arcOf(v.params[i], turned));
        $('.fill', el).style.strokeWidth = r1(9 + 3 * (live.turning[i] || 0));
        $('.turn', el).setAttribute('transform', `rotate(${r1(-135 + turned * 270)} 60 60)`);
    });
}
/* The arm crosses the notch exactly on each beat. That is the click, and the arm flares and cools */
function paintMetronome() {
    const [count, unit] = state.signature, on = ticking(), beats = live.beats * unit / 4, beat = Math.floor(beats + 1e-6), flare = on ? Math.exp(-(beats - beat) * 5) : 0;
    /* A record button that is on beats along */
    $$('.rec.on').forEach(b => b.style.setProperty('--flare', calm.matches ? 0 : flare.toFixed(2)));
    const angle = !on || calm.matches ? 0 : 40 * Math.sin(Math.PI * beats), svg = $('.metro');
    $('#wand').setAttribute('transform', `rotate(${r1(angle)} 50 63)`);
    svg.style.setProperty('--flare', flare.toFixed(2)); svg.classList.toggle('first', beat % count === 0);
    $$('#beats .led').forEach((el, i) => el.style.setProperty('--level', on && beat % count === i ? Math.max(.25, flare).toFixed(2) : 0));
    /* The page you look at stays lit; the page that is playing blinks */
    const playing = live.position < 0 ? -1 : Math.floor(stepAt(live.position, track().steps.length) / STEPS);
    $$('.sheet .led').forEach((el, i) => el.style.setProperty('--level', i === state.sheet ? 1 : i === playing ? (.2 + .7 * flare).toFixed(2) : 0));
}
/* 1em = 1% of the device width. The whole device always fits the window. */
function fit() {
    const narrow = innerWidth < 640, tall = innerHeight > innerWidth * .9, stage = $('#stage'), big = wantsLarge();
    for (const [name, on] of Object.entries({ narrow, tall, compact: innerWidth < 900, large: big })) body.classList.toggle(name, on);
    const h = stage.clientHeight - (state.debug && tall ? 190 : 0) - 14, beside = state.helper && !narrow && !tall, room = stage.clientWidth - (state.debug && !tall ? 300 : 0) - 12;
    const helper = beside ? helperWidth(big ? room * .2 : room - h / 65 * 100 * state.zoom - 16, h) : 0, w = room - (beside ? helper + 16 : 0);
    $('#helper').style.width = beside ? `${helper}px` : ''; $('#helper').style.fontSize = beside ? `${Math.min(helper / 30, Math.max(9, h / 85))}px` : '';
    device.style.width = big ? `${w}px` : ''; device.style.height = big ? `${h}px` : ''; if (big) { fitDesk(w, h); return; }
    device.style.fontSize = `${state.zoom * (narrow ? Math.min(w / 50, h / 118) : Math.min(w / 100, h / 65))}px`;
}

const audible = i => { const mixer = state.tracks.map(t => t.alts.track), solo = mixer.some(a => a[1]); return !mixer[i][0] && (!solo || mixer[i][1]); };
let raf = 0, last = 0;
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
/* Whether a long note is still going, so that the lights follow its repeats. An undo can empty a step */
const goesOn = fire => fire && fire.step.notes.length && live.position - fire.from < longest(fire.step);
/* Position is worked out from the clock each time, so swing and tempo changes cannot drift */
function advancePattern() {
    const sixteenths = live.beats * 4, pair = Math.floor(sixteenths / 2), late = 2 * toReal(SWING, state.swing) / 100, second = sixteenths - pair * 2 >= late, position = pair * 2 + (second ? 1 : 0);
    live.progress = clamp(second ? (sixteenths - pair * 2 - late) / (2 - late) : (sixteenths - pair * 2) / late);
    if (position !== live.position) {
        const before = live.fires;
        live.position = position;
        if (followPattern(position)) refresh();
        live.fires = state.tracks.map((t, i) => { const step = t.steps[stepAt(position, t.steps.length)], played = sound.played(position, i); if (played !== null) return played && step.notes.length && audible(i) ? step : null; return step.notes.length && audible(i) && conditionMet(step.condition, Math.floor((position - live.start) / t.steps.length)) && Math.random() * 100 < step.chance ? step : null; });
        live.fires = live.fires.map((step, i) => step ? { step, from: position } : goesOn(before[i]) ? before[i] : null);
        const now = stepAt(position, track().steps.length);
        if (live.follow && state.edit === null && Math.floor(now / STEPS) !== state.sheet) { state.sheet = Math.floor(now / STEPS); buildSteps(); }
        else if (state.pattern.recording) buildSteps();
        paintSteps(); if (state.debug) paintDebug();
    }
    /* Repeats split the step into equal parts */
    live.fires.forEach((fire, i) => {
        if (!fire) return;
        const { step, from } = fire, length = Math.max(1, longest(step)), part = Math.min(step.ratchet - 1, Math.floor((live.position - from + live.progress) / length * step.ratchet));
        if (part === fire.part) return;
        fire.part = part; flash(i); if (!sound.running) live.levels[i] = Math.max(.15, state.tracks[i].values.track[0] * step.notes[0].velocity * 1.2);
        if (i !== state.lead) return;
        $$('.step.now .parts i').forEach((cut, n) => cut.classList.toggle('hit', n === part));
        animate($('.step.now'), HIT); live.energy = 1; const hit = length / 4 / step.ratchet;
        const sounds = step.notes.filter(n => n.length * step.ratchet > part * length || length === 1);
        sounds.forEach(n => light(n.note, live.beats + (length > 1 ? Math.min(hit, n.length / 4 - part * hit) : n.length * hit))); live.seq = { notes: sounds.map(n => n.note).sort((a, b) => a - b), until: live.beats + Math.max(.25, hit) };
    });
}
/* The engine moves the tape. This only shows where it is */
function paintTape() {
    sound.followTape(); paintLanes(); turnReels();
    const place = $('.enc .val'); if (state.mode === 'tape' && !large() && !$('input', place)) setText(place, `Bar ${tapePlace(tapeKnobs()[0])}`);
    const resting = sound.onTape(state.lead); if (resting !== live.onTape) { live.onTape = resting; buildSteps(); }
}
/* A lamp flashes when its track plays a step, then fades as the sound does. Each track is
   measured against its own recent loudest moment, so a quiet track flashes as brightly */
function paintLamps() {
    $$('#tracks [data-track]').forEach((el, i) => { const level = (.14 + .86 * live.lamps[i]).toFixed(2); if (el.level !== level) { el.level = level; el.style.setProperty('--level', level); } });
}
function flash(i) { live.lamps[i] = 1; live.loudest[i] = 0; }
function fadeLamps(dt) {
    live.lamps = live.lamps.map((lamp, i) => {
        const level = sound.running ? sound.levels[i] : live.levels[i];
        live.loudest[i] = Math.max(live.loudest[i] * Math.exp(-dt / 4), level, .02);
        const heard = Math.sqrt(level / live.loudest[i]), next = Math.max(heard, lamp * Math.exp(-dt * 14));
        return next > .03 ? next : 0;
    });
    return live.lamps.some(lamp => lamp > 0);
}
function frame(now) {
    const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now; raf = 0;
    let moving = ticking() || live.held.size > 0;
    if (ticking()) {
        /* The engine keeps the time. Until it has started, count along here */
        live.beats = sound.beat() ?? live.beats + dt * state.bpm / 60;
        if (state.pattern.playing) { live.elapsed += dt; advancePattern(); }
    }
    paintTape();
    if (paintGlow(dt)) moving = true;
    paintClocks(); paintNotes();
    live.levels = live.levels.map((l, i) => { const floor = sound.running ? Math.min(1, sound.levels[i] * 1.6) : live.held.size && i === state.lead ? .85 : 0, next = Math.max(floor, l * Math.exp(-dt * 5)); if (next > .01) moving = true; return next > .01 ? next : 0; });
    if (fadeLamps(dt)) moving = true;
    paintLamps();
    if (large() ? runDesk(dt) : pageId() === 'motion' && !calm.matches) moving = true;
    if (runMeters(dt)) moving = true;
    if (runAura(dt)) moving = true;
    live.energy = calm.matches ? 0 : Math.max(live.held.size ? .5 : 0, live.energy * Math.exp(-dt * 5));
    if (!calm.matches) live.phase += dt * (.15 + live.energy);
    const target = values().map((_, i) => shownValue(i)), id = `${state.lead} ${variantId()}`, ease = calm.matches ? 1 : 1 - Math.exp(-dt * 24);
    if (live.shownFor && live.shownFor !== id) animate($('#art'), ARRIVE);
    live.shownFor = id;
    /* Knobs sweep to a new value, also on another page. Their arc swells while they move */
    const gaps = target.map((v, i) => v - (live.shown[i] ?? v));
    live.turning = gaps.map((gap, i) => { const swell = Math.max(calm.matches ? 0 : Math.min(1, Math.abs(gap) * 12), (live.turning[i] || 0) * Math.exp(-dt * 8)); if (swell < .02) return 0; moving = true; return swell; });
    live.shown = target.map((v, i) => { if (Math.abs(gaps[i]) < .0005) return v; moving = true; return v - gaps[i] * (1 - ease); });
    const before = performance.now(); paintArt(); paintMetronome(); stats.draw = mix(stats.draw, performance.now() - before, .1);
    stats.frames++; if (now - stats.since > 500) { stats.fps = Math.round(stats.frames * 1000 / (now - stats.since)); stats.frames = 0; stats.since = now; if (state.debug) paintDebug(); }
    if (moving && !raf) raf = requestAnimationFrame(frame);
}

/* ======================================================================
   Typing numbers: inline with a mouse, a number pad with touch.
   Fields that are not knobs always use the pad
   ====================================================================== */
function entryFor(el) {
    const plain = (p, value, set) => ({ p, get: () => toUnit(p, value), set: v => set(toReal(p, v)) });
    switch (el.dataset.entry) {
        case 'tempo': return plain(TEMPO, state.bpm, v => run('tempo', v));
        case 'count': return plain(COUNT, state.signature[0], v => run('signature', 0, v));
        case 'unit': return plain(UNIT, state.signature[1], v => run('signature', 1, v));
        case 'length': return plain(LENGTH, track().steps.length, v => run('length', v));
    }
    const dial = dialOf(el); if (dial) { const { p, value } = readDial(dial.id, dial.i); return { p, get: () => value, set: v => run('dial', dial.id, 'set', dial.i, v) }; }
    const i = +el.closest('.enc').dataset.enc, p = paramAt(i);
    return p && { p, get: () => shownValue(i), set: v => run('set', i, v) };
}
/* Puts a small window next to the button that opened it: below, or above when there is no room below */
function placeBy(el, anchor) {
    const box = anchor.getBoundingClientRect(), home = device.getBoundingClientRect(), gap = 6, below = box.bottom - home.top + gap, above = box.top - home.top - gap - el.offsetHeight;
    el.style.left = `${clamp(box.left - home.left, gap, home.width - el.offsetWidth - gap)}px`;
    el.style.top = `${below + el.offsetHeight <= home.height ? below : Math.max(gap, above)}px`;
}
/* A short list of words to pick from */
function openMenu(anchor, options, current, pick) {
    const menu = $('#menu');
    menu.innerHTML = options.map(o => `<button role="option" aria-selected="${o === current}">${raised(o)}</button>`).join('');
    $$('button', menu).forEach((b, i) => { b.onclick = () => { closeMenu(); pick(options[i], i); }; });
    menu.style.translate = ''; menu.classList.remove('intervals'); menu.classList.toggle('many', options.length > 12); menu.classList.add('open'); placeBy(menu, anchor);
}
function closeMenu() { $('#menu').classList.remove('open'); }
/* Click or press ' on a value: pick a word, type in place, or use the number pad on touch */
function editValue(el) {
    const entry = entryFor(el); if (!entry) return;
    const { p } = entry;
    if (p.options) openMenu(el, p.options, print(p, entry.get()), (word, i) => entry.set(i / (p.options.length - 1)));
    else if (!el.matches('.val') || body.classList.contains('touch')) openPad(entry, el); else openInline(el);
}
/* The pad only collects a value. Nothing changes until Set or Enter; anything else throws it away */
let padEntry = null, padText = '', padFilled = false, padSwing = null;
const paintSwing = (el, percent) => { percent = Math.round(percent); $('input', el).value = percent; $('b', el).textContent = `${percent}% ${swingFeel(percent)}`; };
/* With a mouse the pad is small and sits by its button. With touch it is large and in the middle */
function openPad(entry, anchor) {
    const pad = $('#pad'), { quick = [], names } = entry.p;
    closeMenu(); padEntry = entry; padText = ''; padSwing = entry.p === TEMPO ? toReal(SWING, state.swing) : null;
    $('.quick', pad).innerHTML = quick.map((n, i) => `<button data-quick="${n}">${names ? `<small>${names[i]}</small>` : ''}<b>${n}</b></button>`).join('');
    $('.which', pad).innerHTML = (entry.parts || []).map((name, i) => `<button role="radio" data-part="${i}">${raised(name)}</button>`).join('');
    pad.classList.toggle('styles', !!names); $('#padswing').hidden = padSwing === null; if (padSwing !== null) paintSwing($('#padswing'), padSwing);
    pad.style.translate = ''; pad.classList.add('open'); paintPad();
    if (body.classList.contains('touch')) pad.style.left = pad.style.top = ''; else placeBy(pad, anchor);
}
function closePad() { padEntry = null; $('#pad').classList.remove('open'); }
function paintPad() {
    $('#pad output').innerHTML = `<span class="${padText ? '' : 'whole'}">${padText || editText(padEntry.p, padEntry.get())}</span><i>${padEntry.p.unit}</i><small>${padEntry.p.name}</small>`;
    const shown = padText === '' ? Math.round(toReal(padEntry.p, padEntry.get())) : +padText;
    $$('[data-quick]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.quick === shown));
    $$('[data-part]').forEach(b => b.setAttribute('aria-checked', +b.dataset.part === padEntry.part));
    $('#pad [data-pad=Reset]').textContent = padEntry.clear ? 'Unlock' : 'Reset';
    $('#padrange').textContent = `${printReal(padEntry.p, padEntry.p.lo).replace(' steps', '')} to ${printReal(padEntry.p, padEntry.p.hi)}`;
}
function pressPad(key) {
    if (key === 'Cancel') return closePad();
    if (key === 'Reset' && padEntry.clear) { const { clear } = padEntry; closePad(); return clear(); }
    if (key === 'Reset') return fillPad(editText(padEntry.p, padEntry.p.start));
    if (key === 'Set') {
        const entry = padEntry, v = parse(entry.p, padText), swing = padSwing === null ? null : toUnit(SWING, padSwing);
        closePad(); if (v !== null) entry.set(v, entry.part);
        if (swing !== null && Math.abs(swing - state.swing) > .001) run('swing', swing);
        return;
    }
    if (padFilled && key !== '⌫') padText = '';          /* typing replaces a filled-in value */
    padFilled = false;
    padText = key === '⌫' ? padText.slice(0, -1) : key === '−' ? (padText[0] === '-' ? padText.slice(1) : `-${padText}`) : (padText + key).slice(0, 8);
    paintPad();
}
/* A preset or Reset puts its value in the pad, ready for Set */
function fillPad(text) { padText = String(text); padFilled = true; paintPad(); }
function openInline(el) {
    const entry = entryFor(el), input = document.createElement('input');
    if (!entry || $('input', el)) return;
    input.value = editText(entry.p, entry.get()); input.id = 'typed-value'; input.autocomplete = 'off'; input.inputMode = 'decimal'; input.setAttribute('aria-label', `${entry.p.name}, ${entry.p.unit}`);
    /* Only the number can be edited. The unit sits beside it */
    const unit = Object.assign(document.createElement('span'), { className: 'unit', textContent: entry.p.unit });
    const widen = () => { input.style.width = `${Math.max(2, input.value.length) + .6}ch`; };
    input.oninput = () => { const clean = digitsOnly(entry.p, input.value); if (clean !== input.value) input.value = clean; widen(); };
    el.replaceChildren(input, unit); widen(); input.focus(); input.select();
    const finish = keep => { if (!input.isConnected) return; const v = keep ? parse(entry.p, input.value) : null; el.replaceChildren(); via = 'typed'; if (v !== null) entry.set(v); else refresh(); };
    input.onblur = () => finish(true);
    input.onkeydown = event => { event.stopPropagation(); if (event.key === 'Enter') finish(true); if (event.key === 'Escape') finish(false); };
}

/* ======================================================================
   Mouse and touch
   ====================================================================== */
const pointers = new Map();
let dismissed = null, skipClick = false, holdTimer = 0, pressedIn = null;
const popupOf = el => el.closest('#pad, #menu');
/* Touch has no hover: hold a button to read its tip */
function holdForTip(event) {
    clearTimeout(holdTimer); const el = event.target.closest('.items button, .tile[data-do], .fx button, .plain, .toggle [data-title]');
    if (el?.dataset.title) holdTimer = setTimeout(() => { skipClick = true; showTip(el, event.clientX, event.clientY); }, 480);
}
addEventListener('pointerdown', event => {
    via = event.pointerType; body.classList.toggle('touch', event.pointerType === 'touch'); hideTip(); pressedIn = popupOf(event.target);
    const t = event.target, knob = t.closest('.knob'), key = t.closest('#keys [data-note]'), hit = t.closest('.tick'), hitName = t.closest('.hitname'), step = t.closest('.step'), grip = t.closest('.grip'), cell = t.closest('.cell'), lane = t.closest('.lanename'), cross = t.closest('.crossing'), fader = t.closest('[data-fader]'), send = t.closest('[data-send]'), lanes = t.closest('.reel'), edge = t.closest('.edge'), dot = t.closest('[data-track]'), tempo = t.closest('#tempo');
    if (isRightPress(event) && (step || cell)) { closeMenu(); if (padEntry) closePad(); openTranspose(step ? state.sheet * STEPS + +step.dataset.step : cellStep(cell), step || cell); return; }
    /* The first press outside something open only closes it */
    dismissed = null;
    const opener = t.closest('.opens, .what, .where, .picture, .chooser, .opener, .metro, [data-entry], .cell, .lanename, .val');
    if ($('#menu').classList.contains('open') && !t.closest('#menu')) { closeMenu(); dismissed = opener; return; }
    if (padEntry && !t.closest('#pad')) { closePad(); dismissed = opener; return; }
    const besideGrid = matrixOpen() && t.closest('.knobs, .engine, .keys, .decks, #octaves, #tracks') || large() && drawer.id === 'matrix' && t.closest('.panel, .keys, .decks, #octaves, #tracks') || drawer.id === 'voices' && t.closest('.keys, .decks, #octaves, #tracks') || gridOpen() && t.closest('.knobs, .engine, .decks');          /* so that you can turn, play and listen while you connect */
    if (drawer.id && !besideGrid && !t.closest('.drawer:not(.placed), #pad, #menu') && !(t.closest('.opener') && !drawer.pinned)) { drawer = { id: '' }; dismissed = opener; refresh(); return; }
    if (event.pointerType === 'touch') holdForTip(event);
    if (t.id === 'swing-drawer' || t.dataset.stack) remember();
    skipClick = false; const base = { x: event.clientX, y: event.clientY, moved: 0 };
    const dial = knob && dialOf(knob), filter = filterScreen(t), box = !filter && windowAt(t);
    if (filter) { skipClick = true; remember(); const held = { ...base, kind: 'filter', ...filter }; pointers.set(event.pointerId, held); dragFilter(held, event); }
    else if (dial) { remember(); run('dial', dial.id, 'knob', dial.i); pointers.set(event.pointerId, { ...base, kind: 'dial', ...dial }); }
    else if (knob) { const i = +knob.parentElement.dataset.enc; remember(); run('knob', i); pointers.set(event.pointerId, { ...base, kind: 'knob', i }); }
    else if (cross) { remember(); runGrid('cross', ...cross.dataset.cross.split(':').map(Number)); pointers.set(event.pointerId, { ...base, kind: 'crossing' }); }
    else if (hit) { const held = pressHit(hit, event); if (held) { t.releasePointerCapture?.(event.pointerId); pointers.set(event.pointerId, held); } }
    else if (hitName) { auditionDrum(+hitName.dataset.hitname); pointers.set(event.pointerId, { kind: 'audition', note: +hitName.dataset.hitname }); }
    else if (key && face() === 'drums' && shifted(event)) { remember(); if (t.hasPointerCapture?.(event.pointerId)) t.releasePointerCapture(event.pointerId); const pad = +key.dataset.note; pointers.set(event.pointerId, { ...base, kind: 'padlevel', pad }); run('padLevel', pad, track().values.padLevels[pad]); }
    else if (key) { if (t.hasPointerCapture?.(event.pointerId)) t.releasePointerCapture(event.pointerId); noteOn(+key.dataset.note); pointers.set(event.pointerId, { kind: 'key', note: +key.dataset.note }); }
    else if (edge) pointers.set(event.pointerId, pressEdge(edge, event));
    else if (grip && (event.pointerType !== 'touch' || state.edit === +grip.dataset.grip)) pointers.set(event.pointerId, pressGrip(grip, event));
    else if (step) { pressStep(+step.dataset.step); pointers.set(event.pointerId, { kind: 'step', sheet: state.sheet }); }
    else if (cell) { const held = pressCell(cell, event); if (held) pointers.set(event.pointerId, held); }
    else if (lane) pointers.set(event.pointerId, pressLane(lane, event));
    else if (fader) { remember(); const i = +fader.dataset.fader; const box = fader.getBoundingClientRect(); run('track', i); run('fader', i, (box.bottom - event.clientY) / box.height); pointers.set(event.pointerId, { kind: 'fader', i, box }); }
    else if (send) { remember(); const [fx, i] = send.dataset.send.split(':').map(Number), box = send.getBoundingClientRect(); run('sendTo', fx, i, (box.bottom - event.clientY) / box.height); pointers.set(event.pointerId, { kind: 'send', fx, i, box }); }
    else if (t.closest('[data-skim]')) { holdSkim(t.closest('[data-skim]')); pointers.set(event.pointerId, { kind: 'skim' }); }
    else if (t.closest('.strip6 b')) run('track', +t.closest('.strip6').dataset.strip, shifted(event));
    else if (lanes) { const box = lanes.getBoundingClientRect(), i = Math.min(5, Math.floor((event.clientY - box.top) / box.height * 6)); run('track', i, shifted(event)); const width = shownBars() * barSeconds(); scrub(event, box, width); pointers.set(event.pointerId, { kind: 'scrub', box, width }); }
    else if (dot) { const i = +dot.dataset.track, held = { ...base, kind: 'track', i }; held.timer = setTimeout(() => { held.done = true; run('track', i, true); }, 420); pointers.set(event.pointerId, held); }
    else if (tempo) { remember(); pointers.set(event.pointerId, { ...base, kind: 'tempo', bpm: state.bpm }); }
    else if (box) pointers.set(event.pointerId, pressWindow(box, event));
});
/* "width" is how many seconds the lanes show. It stays the same during the whole drag */
function scrub(event, box, width) { tapeKnobs()[0] = clamp(clamp((event.clientX - box.left) / box.width) * width / TAPE_SECONDS); refresh(); }

addEventListener('pointermove', event => {
    const held = pointers.get(event.pointerId);
    moveTip(event);
    if (!held) return;
    const dx = event.clientX - held.x, dy = held.y - event.clientY;
    if (held.kind === 'knob') { via = event.pointerType; run('turn', held.i, (dx + dy) / 240 * (shifted(event) ? .2 : 1)); held.x = event.clientX; held.y = event.clientY; }
    if (held.kind === 'dial' || held.kind === 'crossing') { via = event.pointerType; const by = (dx + dy) / 240 * (shifted(event) ? .2 : 1); if (held.kind === 'dial') run('dial', held.id, 'turn', held.i, by); else runGrid('turn', 3, by); held.x = event.clientX; held.y = event.clientY; }
    if (held.kind === 'padlevel') { run('padLevel', held.pad, track().values.padLevels[held.pad] + dy / 160); held.y = event.clientY; }
    if (held.kind === 'fader') run('fader', held.i, (held.box.bottom - event.clientY) / held.box.height);
    if (held.kind === 'send') run('sendTo', held.fx, held.i, (held.box.bottom - event.clientY) / held.box.height);
    if (held.kind === 'scrub') scrub(event, held.box, held.width);
    if (held.kind === 'cell') { via = event.pointerType; dragCell(held, event); }
    if (held.kind === 'step') { via = event.pointerType; drawStep(held, event); }
    if (held.kind === 'filter') { via = event.pointerType; dragFilter(held, event); }
    if (held.kind === 'window') dragWindow(held, event);
    if (held.kind === 'grip') { via = event.pointerType; dragGrip(held, event); }
    if (held.kind === 'hit') { via = event.pointerType; dragHit(held, event); }
    if (held.kind === 'lane') dragLane(held, event);
    if (held.kind === 'edge') dragEdge(held, event);
    if (held.kind === 'tempo') { held.moved = Math.max(held.moved, Math.abs(dy)); if (held.moved > 4) { skipClick = true; run('tempo', held.bpm + dy / 3); } }
    if (held.kind === 'key') {
        const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('#keys [data-note]'), note = key ? +key.dataset.note : null;
        if (note !== held.note) { if (held.note !== null) noteOff(held.note); held.note = note; if (note !== null) noteOn(note); }
    }
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, event => {
    const held = pointers.get(event.pointerId); pointers.delete(event.pointerId); clearTimeout(holdTimer); if (held?.kind === 'skim') releaseSkim(); if (held?.kind === 'edge') delete body.dataset.sizing; if (event.pointerType === 'touch') hideTip();
    if (held?.kind === 'key' && held.note !== null) noteOff(held.note);
    if (held?.kind === 'audition') { noteOff(held.note); if (!onDrums()) sound.noteOff(DRUM_BASE + held.note); }
    /* A drag ends without a click, and the space bar should play, not press this cell again */
    if (held?.kind === 'hit') document.activeElement?.blur();
    if (held?.kind === 'step') releaseStep();
    if (type === 'pointerup' && held?.kind === 'cell' && !held.moved) typeCell(held);
    if (type === 'pointerup' && held?.kind === 'lane' && !held.moved) pickLane(held.el);
    if (held?.kind === 'track') { clearTimeout(held.timer); if (!held.done && type === 'pointerup') run('track', held.i, shifted(event)); }
});
/* One undo step for each time you scroll, not one for each notch */
let lastScroll = 0;
function rememberScroll() { const now = performance.now(); if (now - lastScroll > 600) remember(); lastScroll = now; }
addEventListener('wheel', event => {
    if (event.target.closest?.('.items, .linklist')) return;
    const enc = event.target.closest?.('.enc'), dial = dialOf(event.target); event.preventDefault();
    const repeats = event.target.closest?.('.cell[data-lane=repeat]');
    if (repeats) { via = 'scroll'; wheelRepeats(repeats, event); }
    else if (event.target.closest?.('.seq')) { via = 'scroll'; wheelLanes(event); }
    const cross = event.target.closest?.('.crossing'), pad = face() === 'drums' && event.target.closest?.('#keys [data-note]'), by = -(event.deltaY + event.deltaX) / 1600;
    if (cross) { via = 'scroll'; const [source, column] = cross.dataset.cross.split(':').map(Number); if (source !== state.crossing.source || column !== state.crossing.column) runGrid('cross', source, column); rememberScroll(); runGrid('turn', 3, by); }
    if (pad) { via = 'scroll'; rememberScroll(); run('padLevel', +pad.dataset.note, track().values.padLevels[+pad.dataset.note] + by); }
    if (dial) { via = 'scroll'; rememberScroll(); run('dial', dial.id, 'turn', dial.i, by); }
    if (enc) { via = 'scroll'; run('turn', +enc.dataset.enc, -(event.deltaY + event.deltaX) / 1600); }
}, { passive: false });
for (const type of ['contextmenu', 'gesturestart']) addEventListener(type, event => event.preventDefault());

/* On a touch screen the browser sends a click after the finger lifts, to whatever is there by then. When the tap
   has just opened the number pad or a list, that click would press a button in it. So it only counts where it began */
addEventListener('click', event => { if (event.detail && (popupOf(event.target) !== pressedIn || movedWindow)) event.stopImmediatePropagation(); }, true);
addEventListener('click', event => {
    const t = event.target.closest('button'); if (!t || t.closest('#menu')) return;
    const d = t.dataset, keyed = event.detail === 0;
    if (!keyed && (skipClick || (dismissed && dismissed === t.closest('.opens, .what, .where, .picture, .chooser, .opener, .metro, [data-entry], .cell, .lanename, .val')))) { skipClick = false; dismissed = null; return; }
    if (d.hardware && clickMidi(t)) { /* a button of one MIDI device took it */ }
    else if (clickDesk(t)) { /* a panel of the large layout took it */ }
    else if (d.pad) pressPad(d.pad);
    else if (d.part) { padEntry.part = +d.part; padText = ''; paintPad(); }
    else if (d.quick) fillPad(d.quick);
    else if (d.variant) run('variantTo', d.variant);
    else if (d.by) run('variant', +d.by);
    else if (d.cross) { if (keyed) runGrid('cross', ...d.cross.split(':').map(Number)); }
    else if (d.column) pickTarget(t);
    else if (d.source) { if (+d.source === SOURCE_ROWS.length - 1) pickTouch(t); else runGrid('cross', +d.source, state.crossing.column); }
    else if (t.matches('.lanename')) { if (keyed) pickLane(t); }
    else if (d.input) run('input', d.input);
    else if (d.track && keyed) run('track', +d.track, shifted(event));
    else if (d.set) { const [name, id] = d.set.split(':'); if (name === 'click') { if (String(state.click) !== id) run('click'); } else run(name, /^(true|false)$/.test(id) ? id === 'true' : id); }
    else if (d.sheet) run('sheet', +d.sheet);
    else if (d.slot) run('pattern', state.bank * BANK + +d.slot);
    else if (d.bank) run('bank', +d.bank);
    else if (d.preset) run(shelfView.arranging ? 'nameBox' : 'loadPreset', d.preset);
    else if (d.sound !== undefined) run('lockSound', drawer.step, d.sound || null);
    else if (d.skim) { if (keyed) run('skim', +d.skim); }
    else if (d.snippet) run('snippet', +d.snippet);
    else if (d.do === 'jumpMenu') openMenu(t, JUMP_NAMES, state.jump, name => run('jump', name));
    else if (d.tapestep) run('tapeStep', d.tapestep);
    else if (d.glide) run('glide', d.glide === '1');
    else if (d.entry && !t.matches('.val')) editValue(t);
    else if (d.view) run('view', d.view);
    else if (d.trackalt) run('trackAlt', ...d.trackalt.split(':').map(Number));
    else if (d.do === 'editStep:none') run('editStep', null);
    else if (/^drawer:/.test(d.do)) run('drawer', d.do.slice(7), true);
    else if (d.do === 'stop:tape' && !state.tape.playing) run('rewind');
    else if (d.do === 'settings') run('drawer', 'settings', true);
    else if (d.do) { const [name, arg] = d.do.split(':'); run(name, ...(arg === undefined ? [] : [/^(octave|zoom|laneScroll)$/.test(name) ? +arg : arg])); }
    else if (d.snap) run('snap', +t.closest('.enc').dataset.enc, +d.snap);
    else if (t.matches('.alt')) run('alt', +t.closest('.enc').dataset.enc);
    else if (t.matches('.val') && !$('input', t)) editValue(t);
    if (!keyed && document.activeElement?.tagName !== 'INPUT') document.activeElement?.blur();
});
addEventListener('dblclick', event => {
    const enc = event.target.closest('.enc');
    const hit = enc && event.target.closest('.knob, .val'), typed = enc && $('input', enc); if (typed) { typed.onblur = null; typed.parentElement.replaceChildren(); }
    if (hit) { closeMenu(); run('reset', +enc.dataset.enc); }
    if (event.target.closest('.crossing')) runGrid('reset', 3);
    const dial = event.target.closest('.knob, .val') && dialOf(event.target); if (dial) { const typing = $('input', event.target.closest('.dial')); if (typing) { typing.onblur = null; typing.parentElement.replaceChildren(); } closeMenu(); run('dial', dial.id, 'reset', dial.i); }
    const { late } = event.target.dataset; if (late) run('deviceLate', late, 0);
    const pad = face() === 'drums' && shifted(event) && event.target.closest('#keys [data-note]'); if (pad) run('padLevel', +pad.dataset.note, USUAL_LEVEL);
});

/* Swing: in the tempo drawer it moves the beat at once, on the number pad it waits for Set */
$('#stage').addEventListener('input', event => {
    if (event.target.type !== 'range') return;
    const percent = +event.target.value; via = 'slider';
    if (event.target.dataset.late) { run('deviceLate', event.target.dataset.late, percent); return; }
    if (event.target.dataset.stack) { run('stack', event.target.dataset.stack, percent); return; }
    if (event.target.id === 'swing-drawer') run('swing', toUnit(SWING, percent)); else { padSwing = percent; paintSwing($('#padswing'), percent); }
});
$('#stage').addEventListener('change', event => { if (event.target.type === 'range') event.target.blur(); });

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
function showTip(el, x, y) {
    const flipX = x > innerWidth - 270, flipY = y > innerHeight - 90, finger = body.classList.contains('touch') ? 46 : 0;
    tip.style.transform = `translate(${x + (flipX ? -14 : 14)}px, ${y - finger + (flipY || finger ? -14 : 18)}px) translate(${flipX ? '-100%' : '0'}, ${flipY || finger ? '-100%' : '0'})`;
    if (tipOn === el) return;
    tipOn = el;
    const keys = el.dataset.tipkey && !finger ? keyText(el.dataset.tipkey) : '';
    tip.replaceChildren(...(keys ? [Object.assign(document.createElement('kbd'), { className: 'hint', textContent: keys })] : []), Object.assign(document.createElement('b'), { textContent: el.dataset.title }), document.createElement('br'), el.dataset.about || '');
    tip.classList.add('show');
}
function hideTip() { clearTimeout(tipTimer); tip.classList.remove('show'); tipOn = null; }
function moveTip(event) {
    if (event.pointerType !== 'mouse') return;
    if (event.buttons) return hideTip();
    const el = event.target.closest?.('[data-title]');
    if (!el || !el.dataset.title || el.matches('.opener')) return hideTip();
    const { clientX, clientY } = event;
    if (tipOn === el || tip.classList.contains('show')) return showTip(el, clientX, clientY);
    clearTimeout(tipTimer); tipTimer = setTimeout(() => showTip(el, clientX, clientY), 350);
}
document.addEventListener('pointerleave', hideTip);

/* ======================================================================
   Computer keyboard. By key position, so other layouts work too.
   These always work. The two letter rows do what the on-screen keys say.
   ====================================================================== */
/* One press moves a stepped or worded knob by one whole step */
const speedKnob = () => paramAt(state.knob)?.speed;
const snapKnob = () => paramAt(state.knob)?.snap;
const arrowStep = (p, fine) => p?.step ? p.step / (p.hi - p.lo) : fine ? .005 : .025, nudge = e => arrowStep(paramAt(state.knob), e.shiftKey);
const KEYS = {
    Space: e => run('play', e.shiftKey ? 'tape' : 'pattern'), Enter: e => run('record', e.shiftKey ? 'tape' : 'pattern'), Backspace: () => run('undo'), Escape: () => $('#menu').classList.contains('open') ? closeMenu() : learn.on ? run('learn') : padEntry ? closePad() : drawer.id ? run('drawer', drawer.id) : state.edit !== null ? run('editStep', null) : run('stopAll'),
    Backquote: e => run(e.shiftKey ? 'mini' : 'input'), IntlBackslash: () => run('input'), KeyZ: () => run('octave', -1), KeyX: () => run('octave', 1), Minus: () => run('zoom', -.1), Equal: () => run('zoom', .1),
    BracketLeft: e => run(e.shiftKey ? 'patternBy' : 'nextSheet', -1), BracketRight: e => run(e.shiftKey ? 'patternBy' : 'nextSheet', 1), Backslash: e => { if (e.shiftKey) run('lanes'); else if (track().source !== 'drum') run('page', 'chord'); },
    ArrowUp: e => large() && matrixDrawer() ? runGrid('turn', 3, nudge(e)) : speedKnob() ? run('speedTo', stepSpeed(1)) : snapKnob() ? run('snap', state.knob, 1) : run('turn', state.knob, nudge(e)), ArrowDown: e => large() && matrixDrawer() ? runGrid('turn', 3, -nudge(e)) : speedKnob() ? run('speedTo', stepSpeed(-1)) : snapKnob() ? run('snap', state.knob, -1) : run('turn', state.knob, -nudge(e)), ArrowLeft: () => matrixDrawer() ? runGrid('crossBy', 0, -1) : run('variant', -1), ArrowRight: () => matrixDrawer() ? runGrid('crossBy', 0, 1) : run('variant', 1),
    PageUp: () => run('laneScroll', -1), PageDown: () => run('laneScroll', 1),
    Comma: e => matrixDrawer() ? runGrid('crossBy', -1, 0) : state.mode !== 'tape' ? run('cursor', -1) : e.shiftKey ? run('loopPoint', 'in') : run('skim', -1), Period: e => matrixDrawer() ? runGrid('crossBy', 1, 0) : state.mode !== 'tape' ? run('cursor', 1) : e.shiftKey ? run('loopPoint', 'out') : run('skim', 1), Slash: e => e.shiftKey ? run('hints', !state.hints) : run('step', state.sheet * STEPS + state.cursor),
    Quote: e => e.shiftKey ? run('helper', !state.helper) : editValue(chosenValue()), KeyM: e => run(e.shiftKey ? 'click' : 'tap'),
    /* Once for the LFOs, again for the grid */
    Digit0: e => e.shiftKey ? run('drawer', 'settings', true) : pageId() === 'motion' ? run('matrix') : run('page', 'motion'),
    ...Object.fromEntries(KNOB_KEYS.map((code, i) => [code, e => run(e.shiftKey ? 'alt' : 'knob', i)])),
    ...Object.fromEntries(MODES.map((id, i) => [`Digit${i + 1}`, () => run('mode', id)])),
    ...Object.fromEntries(['filter', 'drive', 'fx1', 'fx2', 'envelope'].map((id, i) => [`Digit${i + 5}`, e => e.shiftKey && id === 'fx1' ? run('sends') : run('page', id)])),
};
const heldKeys = new Map(); let heldStep = '';
const holdShift = on => { if (live.shift.held !== on) { live.shift.held = on; paintShift(); } };
addEventListener('keydown', event => {
    if (event.key === 'Shift') holdShift(true);
    if (event.target.tagName === 'INPUT') return;
    if (!event.metaKey && !event.ctrlKey) helperKey(event, true);
    via = `key ${keyLabel(event.code)}`;
    if ((event.metaKey || event.ctrlKey) && event.code === 'KeyZ') { event.preventDefault(); run('undo'); return; }
    if (event.metaKey || event.ctrlKey) return;
    if (padEntry && !event.altKey) {          /* the number pad takes the number keys too */
        const press = { Backspace: '⌫', Enter: 'Set', NumpadEnter: 'Set', Escape: 'Cancel', '-': '−' }[event.key] || (/^[\d.]$/.test(event.key) ? event.key : '');
        if (press) { event.preventDefault(); if (press !== 'Set' || !event.repeat) pressPad(press); return; }
    }
    const digit = event.shiftKey && event.code.match(/^Digit([1-6])$/);
    if (digit) { event.preventDefault(); if (!event.repeat) run('track', +digit[1] - 1, event.altKey); return; }
    const opens = event.altKey && { Digit3: 'trackSettings', Digit4: 'allDrums', Digit5: 'midi', Enter: 'fullscreen' }[event.code];
    if (opens) { event.preventDefault(); if (!event.repeat) run(opens); return; }
    const turnInto = event.altKey && { Digit1: 'synth', Digit2: 'drum' }[event.code];
    if (turnInto) { event.preventDefault(); if (!event.repeat) { run('makeTrack', turnInto); run('mode', turnInto); } return; }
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
addEventListener('keyup', event => { if (event.key === 'Shift') holdShift(false); helperKey(event, false); if (event.code === heldStep) { heldStep = ''; releaseStep(); }  if (heldKeys.has(event.code)) { via = `key ${keyLabel(event.code)}`; noteOff(heldKeys.get(event.code)); heldKeys.delete(event.code); } });
addEventListener('blur', () => { holdShift(false); pressed.clear(); paintHelper(); heldKeys.clear(); releaseAll(); });
addEventListener('resize', () => { if (device.childElementCount) refresh(); });

/* ======================================================================
   Start
   ====================================================================== */
if (matchMedia('(pointer: coarse)').matches) body.classList.add('touch');
/* #sunset or #sunset-night in the address opens that look */
function lookFromAddress() {
    const [palette, light] = location.hash.slice(1).split('-');
    if (PALETTES[palette]) { state.palette = palette; state.light = light === 'night' ? 'night' : light === 'day' ? 'day' : state.light; }
}
addEventListener('hashchange', () => { lookFromAddress(); refresh(); }); darkDevice.addEventListener('change', () => refresh());
openSaved().then(() => {
    lookFromAddress(); build(); fit(); measureScreen(); refresh(); reconnectMidi();
    document.fonts?.ready.then(() => paintNotes(true));
});
navigator.keyboard?.getLayoutMap?.().then(map => { labels = Object.fromEntries(map); if (device.childElementCount) refresh(); }).catch(() => {});
