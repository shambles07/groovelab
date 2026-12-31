'use strict';
/* Keeps your work in this browser, on this device: patterns, sounds and tempo.
   Recordings are not kept yet.

   The browser has two places to keep things. The small one (localStorage) saves at once, even
   while the page closes, but has no room for 128 full patterns. The large one (IndexedDB)
   needs a moment. So the sounds and the pattern you are in go to the small one. The other
   patterns go to the large one, and stay in the small one too until they have arrived there. */

const SAVED_AS = 'humdrum-project', SAVE_AFTER = 500;
const tidy = value => Math.round(value * 1e4) / 1e4;

/* ---------- Steps, written short. An untouched step is 0 ---------- */

function packStep(step) {
    const packed = {};
    if (step.notes.length) packed.n = step.notes.map(n => [n.note, tidy(n.velocity), tidy(n.length)]);
    if (step.ratchet !== 1) packed.r = step.ratchet;
    if (step.chance !== 100) packed.c = step.chance;
    if (step.condition !== 'Always') packed.w = step.condition;
    if (allLocks(step).length) packed.l = step.locks;
    if (step.sound) packed.s = step.sound;
    return Object.keys(packed).length ? packed : 0;
}
function unpackStep(packed) {
    const step = newStep(); if (!packed) return step;
    step.notes = (packed.n || []).map(([note, velocity, length]) => ({ note, velocity, length }));
    step.ratchet = packed.r ?? 1; step.chance = packed.c ?? 100; step.condition = packed.w ?? 'Always'; step.locks = packed.l ?? {}; step.sound = packed.s ?? null;
    return step;
}
const eachStep = (pattern, change) => pattern && pattern.map(track => Object.fromEntries(Object.entries(track).map(([kind, steps]) => [kind, steps.map(change)])));

/* ---------- The whole project ---------- */

const packPattern = pattern => pattern && eachStep(pattern, packStep);
const packProject = () => ({
    version: 6, bpm: state.bpm, signature: state.signature, swing: state.swing, lastOf: state.lastOf, shared: state.shared, patternAt: state.patternAt,
    tracks: state.tracks.map(({ source, stack, variant, values, alts, parked }) => ({ source, stack, variant, values, alts, parked: parked && { values: parked.values, alts: parked.alts } })),
    sounds: packSounds(), pattern: packPattern(takeOut()),
    waiting: Object.fromEntries(range(PATTERNS).filter(i => state.patterns[i] !== shelf.has[i]).map(i => [i, packPattern(state.patterns[i])])),
});
/** Version 1 had 16 patterns in one list, and an FM ratio that began at 0.5 */
function upgrade(saved) {
    const ratio = v => toUnit(RATIO, Math.round((.5 + v * 7.5) * 2) / 2);
    for (const sound of saved.tracks.flatMap(t => [t, t.parked])) if (sound?.values.fm) sound.values.fm[0] = ratio(sound.values.fm[0]);
    for (const step of saved.patterns.flatMap(p => p || []).flatMap(t => Object.values(t)).flat()) if (step?.l?.fm?.[0]) step.l.fm[0].v = ratio(step.l.fm[0].v);
    const { patterns, ...rest } = saved;
    return { ...rest, version: 2, pattern: patterns[saved.patternAt], waiting: Object.fromEntries(patterns.map((p, i) => [i, i === saved.patternAt ? null : p])) };
}
/* Up to version 2 the Decay knob ended at 4 seconds. The same length now sits lower on the knob */
const shorterDecay = (id, v) => { const lo = id.startsWith('drum-') ? SHORTEST_DRUM : 1; return v * Math.log(4000 / lo) / Math.log(LONGEST_DECAY / lo); };
const hasDecay = id => /^(env-|drum-)/.test(id);
function stretchLocks(step) {
    for (const [id, locks] of Object.entries(step?.l || {})) if (hasDecay(id) && locks[1]) locks[1].v = shorterDecay(id, locks[1].v);
    return step;
}
function stretchDecay(saved) {
    for (const sound of saved.tracks.flatMap(t => [t, t.parked])) for (const [id, values] of Object.entries(sound?.values || {})) if (hasDecay(id)) values[1] = shorterDecay(id, values[1]);
    for (const pattern of [saved.pattern, ...Object.values(saved.waiting)]) eachStep(pattern, stretchLocks);
    return { ...saved, version: 3 };
}
/** Takes known settings from "from" and leaves the rest of "to" alone, so that work from an older version still opens */
function fill(to, from) {
    for (const [id, was] of Object.entries(to)) if (Array.isArray(from?.[id]) && from[id].length === was.length) to[id] = from[id].map((v, i) => Number.isFinite(v) ? v : was[i]);
}
const known = (variants, from) => Object.fromEntries(Object.entries(variants).map(([page, id]) => [page, PAGES[page]?.variants[from?.[page]] && !PAGES[page].variants[from[page]].later ? from[page] : id]));
/* Before there was a grid, the LFOs made no sound and their knobs meant something else */
const isLfo = id => id.startsWith('lfo-'), withoutLfos = lists => Object.fromEntries(Object.entries(lists || {}).filter(([id]) => !isLfo(id)));
function fillSound(to, from) {
    const old = !from.values?.matrix;
    fill(to.values, old ? withoutLfos(from.values) : from.values); fill(to.alts, old ? withoutLfos(from.alts) : from.alts);
    return to;
}
function dropLfoLocks(step) { if (step?.l) step.l = withoutLfos(step.l); return step; }
function dropOldLfos(saved) {
    for (const pattern of [saved.pattern, ...Object.values(saved.waiting)]) eachStep(pattern, dropLfoLocks);
    return { ...saved, version: 4 };
}

/* Up to version 4 the envelope of the filter had an amount and a direction. Now the middle of the knob is nothing,
   and it opens the filter to the right and closes it to the left */
const ENVELOPE_TARGET = 8, isFilter = id => id.startsWith('filter-'), bothWays = (v, down) => .5 + (down ? -v : v) / 2;
function pushSound({ values = {}, alts = {}, ...rest }, filter) {
    /* A crossing of the grid that moved the amount of a closing envelope now works the other way round */
    const turned = values.matrix && alts[filter]?.[3] ? { matrix: values.matrix.map((v, at) => values.columns?.[at % GRID_COLUMNS] === ENVELOPE_TARGET ? 1 - v : v) } : {};
    const change = (lists, last) => Object.fromEntries(Object.entries(lists).map(([id, list]) => [id, isFilter(id) ? [...list.slice(0, 3), last(id, list[3])] : list]));
    return { ...rest, values: { ...change(values, (id, v) => bothWays(v, alts[id]?.[3])), ...turned }, alts: change(alts, () => 0) };
}
/** "saved" says which way each envelope went. The locks of a step that brings its own sound went the way of that sound */
function pushPattern(pattern, saved) {
    const push = (step, sound) => {
        if (!step?.l) return step;
        /* Copies, because two steps can share the same locks */
        const { alts } = step.s && saved?.sounds?.[step.s] || sound || {}, turn = (id, lock) => lock && { ...lock, v: bothWays(lock.v, alts?.[id]?.[3]) };
        return { ...step, l: Object.fromEntries(Object.entries(step.l).map(([id, locks]) => [id, isFilter(id) ? [...locks.slice(0, 3), turn(id, locks[3])] : locks])) };
    };
    return pattern && pattern.map((track, n) => Object.fromEntries(Object.entries(track).map(([kind, steps]) => { const now = saved?.tracks?.[n], sound = now?.source === kind ? now : now?.parked; return [kind, steps.map(step => push(step, sound))]; })));
}
function pushProject(saved) {
    const tracks = saved.tracks.map(t => ({ ...pushSound(t, t.variant.filter), ...(t.parked && { parked: pushSound(t.parked, t.variant.filter) }) }));
    return { ...saved, version: 5, tracks, pattern: pushPattern(saved.pattern, saved), waiting: Object.fromEntries(Object.entries(saved.waiting).map(([i, pattern]) => [i, pushPattern(pattern, saved)])) };
}

/* Up to version 5 the shortest delay time was 20 ms. The same time now sits higher on the knob */
function shortenEcho(saved) {
    const values = { ...saved.shared.values };
    for (const slot of ['fx1', 'fx2']) { const id = `${slot}-delay`; if (values[id]) values[id] = [toUnit(PAGES[slot].variants[id].params[0], 20 * 75 ** values[id][0]), ...values[id].slice(1)]; }
    return { ...saved, version: 6, shared: { ...saved.shared, values } };
}

function unpackProject(saved) {
    const first = structuredClone(FIRST_PROJECT);
    if (saved.version === 1) saved = upgrade(saved);
    if (saved.version === 2) saved = stretchDecay(saved);
    if (saved.version === 3) saved = dropOldLfos(saved);
    if (saved.version === 4) saved = pushProject(saved);
    if (saved.version === 5) saved = shortenEcho(saved);
    if (saved.version !== 6 || saved.tracks.length !== TRACKS) throw new Error('unknown version');
    const patterns = shelf.has.map((kept, i) => i in saved.waiting ? eachStep(saved.waiting[i], unpackStep) : kept), patternAt = clamp(saved.patternAt, 0, PATTERNS - 1), now = eachStep(saved.pattern, unpackStep);
    const tracks = first.tracks.map((t, n) => {
        const from = saved.tracks[n], source = from.source === 'drum' ? 'drum' : 'synth', mine = now?.[n], track = fillSound({ source, stack: savedStack(from.stack), variant: known(t.variant, from.variant), ...newSound(source), steps: mine?.[source] ?? emptySteps() }, from);
        track.values.track = from.values.track; track.alts.track = from.alts.track;
        /* Before each drum had its own sends, all went by the track's */
        if (source === 'drum' && !from.values.pads) track.values.pads = FX_SLOTS.flatMap(fx => Array(PADS_IN_KIT).fill(track.values.track[2 + fx]));
        if (from.parked) track.parked = { ...fillSound(newSound(otherKind(source)), from.parked), steps: mine?.[otherKind(source)] ?? emptySteps() };
        return track;
    });
    const shared = fillSound(first.shared, saved.shared); shared.variant = known(shared.variant, saved.shared.variant); shared.values.tape[0] = 0;
    return { ...first, tracks, shared, patterns, patternAt, sounds: unpackSounds(saved.sounds), bpm: saved.bpm, tapeBpm: saved.bpm, signature: saved.signature, swing: saved.swing, lastOf: saved.lastOf };
}

/* ---------- The large place, for patterns at rest ---------- */

/** "has" is what lies there now, one for each pattern. They are never changed, only replaced, so comparing is enough */
const shelf = { base: null, has: Array(PATTERNS).fill(null), busy: false };
const finished = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function openShelf() {
    const request = indexedDB.open('humdrum', 4);
    request.onupgradeneeded = ({ oldVersion }) => {
        if (oldVersion < 1) { request.result.createObjectStore('patterns'); return; }
        /* Which way the envelopes went is in the small place */
        let project = null; try { project = JSON.parse(localStorage.getItem(SAVED_AS)); } catch { /* nothing there to ask */ }
        const walk = request.transaction.objectStore('patterns').openCursor();
        walk.onsuccess = () => { const at = walk.result; if (!at) return;
            let pattern = at.value;
            if (oldVersion < 2) pattern = eachStep(pattern, stretchLocks);
            if (oldVersion < 3) pattern = eachStep(pattern, dropLfoLocks);
            at.update(pushPattern(pattern, project)); at.continue(); };
    };
    const base = await finished(request), store = base.transaction('patterns').objectStore('patterns');
    const [places, kept] = await Promise.all([finished(store.getAllKeys()), finished(store.getAll())]);
    places.forEach((place, i) => { shelf.has[place] = eachStep(kept[i], unpackStep); });
    shelf.base = base;
}
function fillShelf() {
    const patterns = state.patterns, changed = range(PATTERNS).filter(i => patterns[i] !== shelf.has[i]);
    if (!shelf.base || shelf.busy || !changed.length) return;
    const work = shelf.base.transaction('patterns', 'readwrite'), store = work.objectStore('patterns');
    changed.forEach(i => patterns[i] ? store.put(packPattern(patterns[i]), i) : store.delete(i));
    shelf.busy = true;
    work.oncomplete = () => { shelf.busy = false; changed.forEach(i => { shelf.has[i] = patterns[i]; }); saveNow(); };
    work.onabort = () => { shelf.busy = false; };          /* they stay in the small place, and are tried again with the next change */
}

let savedProject = '', saveTimer = 0;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, SAVE_AFTER); }
function saveNow() {
    clearTimeout(saveTimer); fillShelf();
    const text = JSON.stringify(packProject()); if (text === savedProject) return;
    try { localStorage.setItem(SAVED_AS, text); savedProject = text; } catch { /* private window, or no room */ }
}
async function openSaved() {
    /* Without the large place, in some private windows, everything stays in the small one */
    try { await openShelf(); } catch (error) { console.warn('humdrum has no room for many patterns here', error); }
    let text = null; try { text = localStorage.getItem(SAVED_AS); } catch { /* private window */ }
    if (!text) return;
    try { Object.assign(state, unpackProject(JSON.parse(text))); savedProject = text; }
    catch (error) {
        /* Never throw work away: put it aside and begin with the example */
        console.warn('humdrum could not open the saved project', error);
        try { localStorage.setItem(`${SAVED_AS}-unread`, text); } catch { /* no room */ }
    }
}
const saveCommands = {
    startOver() { remember(); commands.stopAll(); Object.assign(state, structuredClone(FIRST_PROJECT)); state.selected = new Set([0]); state.lead = 0; state.sheet = 0; settlePattern(); if (state.mode in SOURCES) state.mode = track().source; toast('Back to the example. Undo brings your work back'); },
};
addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
