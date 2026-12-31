'use strict';
/* Working with the tape by hand: jumping along it, setting loops, turning tracks round, and
   cutting pieces out to use them again. No sound is ever copied. A piece only says which part
   of which recording to play, and where.

   Musical positions count quarter notes from the start of the tape. */

const SNIPPETS = 6, SIXTEENTH = .25;
/* How far one tap jumps. Bars follow the time signature */
const JUMPS = [['1/16', () => .25], ['1/8', () => .5], ['1/4', () => 1], ['1/2', () => 2], ['1 bar', () => quartersInBar()], ['2 bars', () => quartersInBar() * 2], ['4 bars', () => quartersInBar() * 4]];
const JUMP_NAMES = JUMPS.map(([name]) => name);
const jumpSize = () => JUMPS.find(([name]) => name === state.jump)[1]();
/** The head on the nearest sixteenth. A tap is never exact, and the loop has to stay in time */
const headSixteenth = () => Math.round(headSeconds() / quarterSeconds() / SIXTEENTH) * SIXTEENTH;
const toSamples = quarters => Math.round(quarters * quarterSeconds() * sound.rate);

/* ---------- The whole tape, or single tracks ---------- */

/** What the loop knobs, the loop points and the direction button work on */
const loopTargets = () => state.tapeScope === 'track' ? [...state.selected].map(i => state.paths[i]) : [wholeTape()];
const goesOwnWay = i => state.paths[i].alts[1] === 1 || !state.paths[i].alts[3];
/** After a loop knob has been turned, it says where the loop is, and not the point set by hand */
function turnedLoopKnob(i) { for (const path of loopTargets()) { delete path.exact[i === 2 ? 'from' : 'length']; if (state.tapeScope === 'track') path.alts[3] = 0; } }

function setLoop(path, from, length) {
    const [, , start, long] = PAGES.tape.variants.tape.params, sizes = LOOP_LENGTHS.map(quartersOf), nearest = sizes.reduce((best, size, i) => Math.abs(size - length) < Math.abs(sizes[best] - length) ? i : best, 0);
    path.values[2] = toUnit(start, clamp(Math.round(from / quartersInBar()) + 1, start.lo, start.hi)); path.values[3] = nearest / (sizes.length - 1);
    path.exact = { from, length }; path.alts[3] = 0;
}

/* ---------- Words for loops that are not on whole bars ---------- */

function placeWords(quarters) {
    const bar = quartersInBar(), beat = 4 / state.signature[1], inBar = modulo(quarters, bar);
    return `Bar ${[Math.floor(quarters / bar) + 1, Math.floor(inBar / beat) + 1, Math.floor(inBar % beat / SIXTEENTH) + 1].join('.').replace(/\.1\.1$/, '').replace(/^(\d+\.\d+)\.1$/, '$1')}`;
}
function lengthWords(quarters) {
    const say = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`, bars = quarters / quartersInBar(), beats = quarters * state.signature[1] / 4;
    return Number.isInteger(bars) ? say(bars, 'bar') : Number.isInteger(beats) ? say(beats, 'beat') : `${Math.round(quarters / SIXTEENTH)}/16`;
}
/** What a loop knob says, if its loop was set by hand */
function loopWords(i) {
    if (state.mode !== 'tape' || i < 2) return '';
    const { from, length } = knobPath().exact;
    return i === 2 ? (from === undefined ? '' : placeWords(from)) : length === undefined ? '' : lengthWords(length);
}

/* ---------- Pieces ---------- */

/** What lies between two samples, counted from the first of them */
const pieceOf = (lane, from, to) => lane.filter(clip => clip.from < to && clip.to > from).map(clip => ({ take: clip.take, from: Math.max(clip.from, from) - from, to: Math.min(clip.to, to) - from, shift: (clip.shift || 0) - from }));
const without = (lane, from, to) => lane.flatMap(clip => clip.from >= to || clip.to <= from ? [clip] : [{ ...clip, to: from }, { ...clip, from: to }].filter(part => part.to > part.from));

function takePiece(cut) {
    const loop = loopOf(knobPath()), verb = cut ? 'Lifted' : 'Copied';
    if (!loop) return toast('First mark the part you want with In and Out');
    const [from, to] = loop.map(seconds => Math.round(seconds * sound.rate));
    const lanes = [...state.selected].sort().map(track => ({ track, clips: pieceOf(state.clips[track], from, to) })).filter(({ clips }) => clips.length);
    if (!lanes.length) return toast(`Nothing on ${tapeTracks([...state.selected])} between In and Out`);
    remember();
    /* The chosen place if it is free, else the first free one, else the chosen one after all */
    const free = state.snippets.findIndex(snippet => !snippet), at = state.snippets[state.snippetAt] && free >= 0 ? free : state.snippetAt;
    state.snippets = state.snippets.with(at, { lanes, length: to - from }); state.snippetAt = at;
    if (cut) state.clips = state.clips.map((lane, i) => state.selected.has(i) ? without(lane, from, to) : lane);
    toast(`${verb} ${tapeTracks(lanes.map(({ track }) => track))} to ${at + 1}`);
}
function dropPiece() {
    const snippet = state.snippets[state.snippetAt], end = Math.round(TAPE_SECONDS * sound.rate);
    if (!snippet) return toast('This place is empty. Lift or Copy fills it');
    const at = state.tape.playing ? toSamples(headSixteenth()) : Math.round(headSeconds() * sound.rate);
    remember();
    for (const { track, clips } of snippet.lanes) {
        /* From one track, it goes to the one you are on. From several, each goes back to its own */
        const to = snippet.lanes.length === 1 ? state.lead : track;
        const placed = clips.map(clip => ({ take: clip.take, from: clip.from + at, to: Math.min(end, clip.to + at), shift: clip.shift + at })).filter(clip => clip.to > clip.from);
        state.clips = state.clips.map((lane, i) => i === to ? [...lane, ...placed] : lane);
    }
}

/* ---------- Commands ---------- */

const spliceCommands = {
    tapeScope(scope) { state.tapeScope = scope; },
    jump(size) { state.jump = size; },
    skim(by) {
        const size = jumpSize(), step = by * size * quarterSeconds();
        /* While it plays, the engine jumps by itself, to the sample */
        if (state.tape.playing && sound.running) return sound.skip(step);
        const units = headSeconds() / quarterSeconds() / size, next = by > 0 ? Math.floor(units + 1e-6) + 1 : Math.ceil(units - 1e-6) - 1;
        tapeKnobs()[0] = clamp(next * size * quarterSeconds() / TAPE_SECONDS);
    },
    loopPoint(which) {
        const at = headSixteenth(); if (which === 'out' && at <= 0) return toast('Out has to come after the start of the tape');
        remember();
        for (const path of loopTargets()) {
            const { from, length } = loopQuarters(path);
            if (which === 'in') setLoop(path, at, at < from + length && !path.alts[3] ? from + length - at : length);
            else if (at > from) setLoop(path, from, at - from);
            else setLoop(path, Math.max(0, at - length), Math.min(at, length));
        }
    },
    lift() { takePiece(true); }, copy() { takePiece(false); }, drop() { dropPiece(); },
    snippet(i) { state.snippetAt = i; },
};

/* ---------- On the page ---------- */

const spliceHtml = () => `<div class="splice">
    <div class="toggle" id="tapescope" role="radiogroup" aria-label="What the loop belongs to">${[['all', 'Whole tape', 'Loop and direction of all tracks together'], ['track', 'Track', 'A loop and direction only for the selected tracks']].map(([id, name, about]) => `<button role="radio" data-do="tapeScope:${id}" data-title="${name}" data-about="${about}"><span>${name}</span></button>`).join('')}</div>
    <div class="group"><button class="plain" data-skim="-1" ${tipFor('Back', 'Tap to jump, hold to skim', 'Comma')}>${ICONS.back}</button><button class="plain wide" id="jumpsize" data-do="jumpMenu" ${tipFor('Jump size', 'How far one tap goes', '')}><span></span></button><button class="plain" data-skim="1" ${tipFor('Forward', 'Tap to jump, hold to skim', 'Period')}>${ICONS.ahead}</button></div>
    <div class="group"><button class="plain" data-do="loopPoint:in" ${tipFor('In', 'The loop starts at the head', 'Shift+Comma')}>${ICONS.loopIn}</button><button class="plain" data-do="loopPoint:out" ${tipFor('Out', 'The loop ends at the head', 'Shift+Period')}>${ICONS.loopOut}</button></div>
    <div class="group"><button class="plain" data-do="lift" ${tipFor('Lift', 'Cuts the loop out of the selected tracks', '')}>${ICONS.lift}</button><button class="plain" data-do="copy" ${tipFor('Copy', 'Takes the loop and leaves it on the tape too', '')}>${ICONS.copy}</button><button class="plain" data-do="drop" ${tipFor('Drop', 'Puts the chosen piece on the tape at the head, as often as you like', '')}>${ICONS.drop}</button></div>
    <div class="snippets" role="radiogroup" aria-label="Pieces of tape">${range(SNIPPETS).map(i => `<button role="radio" data-snippet="${i}"></button>`).join('')}</div>
</div>`;
function paintSplice() {
    $$('#tapescope button').forEach(b => { const on = b.dataset.do.endsWith(`:${state.tapeScope}`); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $('#tapescope span').textContent = body.classList.contains('narrow') ? 'Tape' : 'Whole tape';
    $('#tapescope button:last-child span').textContent = state.selected.size > 1 ? `${state.selected.size} tracks` : `Track ${state.lead + 1}`;
    $('#jumpsize span').textContent = state.jump;
    $('[data-do=drop]').disabled = !state.snippets[state.snippetAt];
    $$('[data-snippet]').forEach((b, i) => {
        const piece = state.snippets[i], words = piece ? lengthWords(Math.round(piece.length / sound.rate / quarterSeconds() / SIXTEENTH) * SIXTEENTH) : '', from = piece ? tapeTracks(piece.lanes.map(({ track }) => track)) : '';
        b.classList.toggle('on', i === state.snippetAt); b.classList.toggle('full', !!piece); b.setAttribute('aria-checked', i === state.snippetAt);
        b.innerHTML = `<b>${i + 1}</b>${piece ? `<small>${words}</small>` : ''}`;
        b.dataset.title = piece ? `Piece ${i + 1}: ${words}` : `Place ${i + 1}`; b.dataset.about = piece ? `From ${from}. Choose it, then Drop` : 'Empty. Lift and Copy fill it';
    });
}
/* Holding a skim button goes on, a little faster than an eighth at 120 */
let skimTimer = 0;
function holdSkim(button) {
    const by = +button.dataset.skim; run('skim', by);
    skimTimer = setTimeout(function again() { run('skim', by); skimTimer = setTimeout(again, 130); }, 380);
}
const releaseSkim = () => clearTimeout(skimTimer);
