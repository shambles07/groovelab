'use strict';
/* The tape as the interface sees it: bars, lanes, takes and files. The engine moves
   the head and keeps the sound; see src/engine/tape.ts.

   On screen, positions are 0..1 of the whole tape. Clips are in samples. Everything in
   between is in seconds, and bars follow the tempo the tape was recorded at. */

/* A new loop or window never leaves the head hanging a hair before the next bar */
const HAIR = 1e-6, FEWEST_BARS = 8;

const barSeconds = () => state.signature[0] * 4 / state.signature[1] * 60 / state.tapeBpm;
const tapeKnobs = () => state.shared.values.tape;
/** A place on the tape, from 0 to 1, as bar.beat.sixteenth */
const tapePlace = unit => barText(unit * TAPE_SECONDS * state.tapeBpm / 60, state.signature);
const headSeconds = () => tapeKnobs()[0] * TAPE_SECONDS;
const isReversed = () => state.shared.alts.tape[1] === 1;
const hasTape = (track = null) => track === null ? state.clips.some(lane => lane.length) : state.clips[track].length > 0;
const clipEnd = () => Math.max(0, ...state.clips.flat().map(clip => clip.to)) / sound.rate;

/* A loop is two knobs and a switch: one set for the whole tape, and one for each track. Loop points
   set by hand are kept in "exact", in quarter notes, for as long as the knob is not turned */
const wholeTape = () => ({
    values: state.shared.values.tape, alts: state.shared.alts.tape,
    get exact() { return state.shared.exact; }, set exact(points) { state.shared.exact = points; },
});
/** The one that the knobs show */
const knobPath = () => state.tapeScope === 'track' ? state.paths[state.lead] : wholeTape();
const newPath = () => ({ values: PAGES.tape.variants.tape.params.map(p => p.start), alts: [0, 0, 0, 1], exact: {} });
const quarterSeconds = () => 60 / state.tapeBpm;
const quartersInBar = () => state.signature[0] * 4 / state.signature[1];
/** "2 bars" in quarter notes */
const quartersOf = words => { const [count, unit] = words.split(' '); return count * (unit.startsWith('beat') ? 4 / state.signature[1] : quartersInBar()); };

function loopQuarters({ values, exact }) {
    const [, , first, length] = PAGES.tape.variants.tape.params;
    return { from: exact.from ?? (toReal(first, values[2]) - 1) * quartersInBar(), length: exact.length ?? quartersOf(printReal(length, toReal(length, values[3]))) };
}
/* Where a loop starts and ends, or null when it is off */
function loopOf(path) {
    if (path.alts[3]) return null;
    const { from, length } = loopQuarters(path), start = from * quarterSeconds();
    return [start, Math.min(TAPE_SECONDS, start + length * quarterSeconds())];
}
const loopSeconds = () => loopOf(wholeTape());
/* For the bridge: how one track goes its own way */
const laneOf = i => ({ reversed: state.paths[i].alts[1] === 1, loop: loopOf(state.paths[i]) });

/* The lanes always start at bar 1. They show 8 bars, and twice as many whenever that is not enough */
function shownBars() {
    const bar = barSeconds(), end = Math.max(clipEnd(), loopSeconds()?.[1] ?? 0, headSeconds(), ...range(TRACKS).map(i => laneOf(i).loop?.[1] ?? 0));
    let bars = FEWEST_BARS;
    while (bars * bar < end - HAIR) bars *= 2;
    return bars;
}
/* The share of the lanes' width where something lies */
const onLanes = (seconds, shown = shownBars()) => seconds / (shown * barSeconds());

/* An empty tape takes over the tempo of the song */
function followTempo() { if (!hasTape() && !state.snippets.some(Boolean) && !state.tape.recording) state.tapeBpm = state.bpm; }

/* ---------- Commands ---------- */

/* Before the tape starts: into the loop, and onto a bar line if the pattern plays along */
function cueTape() {
    const loop = loopSeconds(), bar = barSeconds(), knobs = tapeKnobs();
    let at = headSeconds();
    if (loop && (at < loop[0] - HAIR || at >= loop[1] - HAIR)) at = loop[isReversed() ? 1 : 0];
    else if (!loop && isReversed() && at <= HAIR) at = clipEnd();
    else if (!loop && !isReversed() && at >= TAPE_SECONDS - HAIR) at = 0;
    if ((state.link || state.pattern.playing) && !isReversed()) at = Math.max(loop?.[0] ?? 0, Math.floor(at / bar + HAIR) * bar);
    knobs[0] = clamp(at / TAPE_SECONDS);
}
/* Called by the bridge */
function tapeStopped(reason) {
    if (reason === 'end') start('tape', false); else state.tape.recording = false;
    toast(reason === 'end' ? 'End of the tape' : 'The tape is full. Erase a track to make room');
    refresh();
}
/* Each pass over the loop is one layer, and one step back with Undo */
function addTakes(from, to, takes) {
    remember();
    state.clips = state.clips.map((lane, i) => takes[i] ? [...lane, { take: takes[i], from, to, shift: 0 }] : lane);
    refresh();
}
const clipsOf = ({ clips, snippets }) => [...clips.flat(), ...snippets.flatMap(snippet => snippet ? snippet.lanes.flatMap(lane => lane.clips) : [])];
const takesInUse = () => new Set([state, ...undoStack].flatMap(clipsOf).map(clip => clip.take));
function eraseTape() {
    const lanes = [...state.selected].filter(i => hasTape(i));
    if (!lanes.length) return toast('Nothing to erase on this track');
    remember();
    state.clips = state.clips.map((lane, i) => lanes.includes(i) ? [] : lane);
    toast(`Erased ${tapeTracks(lanes)}. Undo brings it back`);
}
const tapeTracks = lanes => `${lanes.length > 1 ? 'tracks' : 'track'} ${lanes.map(i => i + 1).sort().join(' ')}`;

/* ---------- Painting ---------- */

let paintedLanes = '';
/** The most recordings on top of each other. Pieces one after the other are one layer */
const tapeLayers = lane => Math.max(0, ...lane.map(({ from }) => lane.filter(clip => clip.from <= from && clip.to > from).length));
/** The loop of a single track, and a small head where that track is */
function ownLoop(i, share) {
    const { loop } = laneOf(i);
    return (loop ? `<div class="ownloop" style="left:${share(loop[0])}%;width:${share(loop[1] - loop[0])}%"></div>` : '') + (goesOwnWay(i) ? `<div class="own" data-own="${i}" hidden></div>` : '');
}
function paintLanes() {
    if (state.mode !== 'tape') return;
    paintSplice();
    const shown = shownBars(), loop = loopSeconds(), share = seconds => onLanes(seconds, shown) * 100, key = JSON.stringify([shown, loop, barSeconds(), state.clips, state.paths, [...state.selected]]);
    if (key !== paintedLanes) {
        paintedLanes = key;
        $('[data-do=erase]').disabled = ![...state.selected].some(i => hasTape(i));
        const marks = shown > 32 ? shown / 32 : 1;
        $('#reel').innerHTML = range(shown / marks - 1).map(i => `<u style="left:${(i + 1) * marks / shown * 100}%"></u>`).join('')
            + state.clips.map((lane, i) => `<div class="lane ${state.selected.has(i) ? 'on' : ''}"><em>${i + 1}${tapeLayers(lane) > 1 ? `<small>x${tapeLayers(lane)}</small>` : ''}${state.paths[i].alts[1] ? `<small class="turned">${ICONS.turned}</small>` : ''}</em>${ownLoop(i, share)}${lane.map(clip => `<i style="left:${share(clip.from / sound.rate)}%;width:${share((clip.to - clip.from) / sound.rate)}%"></i>`).join('')}<i class="live" hidden></i></div>`).join('')
            + (loop ? `<div class="loop" style="left:${share(loop[0])}%;width:${share(loop[1] - loop[0])}%"></div>` : '') + '<div class="head"></div>';
    }
    const head = headSeconds(), from = sound.recordingFrom();
    $$('#reel .own').forEach(el => { const at = sound.placeOf(+el.dataset.own); el.hidden = at === null; if (at !== null) el.style.left = `${share(at)}%`; });
    $('#reel .head').style.left = `${share(head)}%`;
    $$('#reel .live').forEach((el, i) => {
        el.hidden = from === null || !state.selected.has(i) || goesOwnWay(i); if (el.hidden) return;
        const start = from / sound.rate; el.style.left = `${share(Math.min(start, head))}%`; el.style.width = `${share(Math.abs(head - start))}%`;
    });
}
/* For the round picture: the same window as the lanes, one lap */
/* Turns of a reel for one second of tape. The reels follow the tape itself, so they slow down, stop and run backwards with it */
const REEL_TURNS = .4;
function turnReels() { if (!calm.matches) $$('.modes, .clocks').forEach(el => el.style.setProperty('--reel', `${r1(headSeconds() * REEL_TURNS % 1 * 360)}deg`)); }
function tapeForArt() {
    const shown = shownBars(), loop = loopSeconds();
    return { turned: headSeconds() * REEL_TURNS % 1, head: onLanes(headSeconds(), shown), loop: loop && loop.map(s => onLanes(s, shown)), lanes: state.clips.map(lane => lane.map(clip => ({ a: onLanes(clip.from / sound.rate, shown), b: onLanes(clip.to / sound.rate, shown) }))) };
}

/* ---------- Files ---------- */

const saving = { busy: false, share: 0 };
const SAVE_WHAT = [['mix', 'Mix'], ['track', 'This track'], ['tracks', 'All tracks']], SAVE_PART = [['loop', 'Loop'], ['whole', 'Whole tape']], SAVE_DEPTH = [['16', '16-bit'], ['24', '24-bit']];

/* Tracks worth a file of their own: something is on the tape or in the pattern */
const soundingTracks = () => range(TRACKS).filter(i => hasTape(i) || state.tracks[i].steps.some(step => step.notes.length));

async function saveFiles() {
    if (saving.busy) { saving.busy = false; sound.cancelMixdown(); paintSaving(); return; }
    const { saveWhat: what, savePart: part, saveDepth } = state, name = track => `humdrum-track-${track + 1}.wav`;
    const tracks = what === 'mix' ? [-1] : what === 'track' ? [state.lead] : soundingTracks();
    if (!tracks.length) return toast('There is nothing to save yet');
    if (part === 'loop' && !loopSeconds()) return toast('The loop is off. Switch it on, or choose Whole tape');
    const files = tracks.map(track => ({ track, name: track < 0 ? `humdrum-mix-${state.bpm}-bpm.wav` : name(track) }));
    const job = saving.job = Symbol(); Object.assign(saving, { busy: true, share: 0 }); paintSaving();
    try {
        const file = await sound.mixdown({ files, part, depth: +saveDepth }, share => { if (saving.job === job) { saving.share = share; paintSaving(); } });
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: files.length > 1 ? 'humdrum-tracks.zip' : files[0].name });
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        toast(`Saved ${link.download}, ${(file.size / 1e6).toFixed(1)} MB`);
    } catch (error) { toast(`Not saved: ${error.message}`); }
    if (saving.job === job) { saving.busy = false; paintSaving(); }
}
function paintSaving() {
    const button = $('#save'); button.style.setProperty('--done', saving.busy ? saving.share : 0);
    $('span', button).textContent = saving.busy ? `${Math.round(saving.share * 100)}%. Click to cancel` : 'Download';
}

/* The recordings live in memory for now, so leaving asks first */
addEventListener('beforeunload', event => { if (hasTape() || state.snippets.some(Boolean)) event.preventDefault(); });
