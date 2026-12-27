'use strict';
/* Keeps your work in this browser, on this device: patterns, sounds and tempo.
   Recordings are far too large for this, and are not kept yet. */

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
    return Object.keys(packed).length ? packed : 0;
}
function unpackStep(packed) {
    const step = newStep(); if (!packed) return step;
    step.notes = (packed.n || []).map(([note, velocity, length]) => ({ note, velocity, length }));
    step.ratchet = packed.r ?? 1; step.chance = packed.c ?? 100; step.condition = packed.w ?? 'Always'; step.locks = packed.l ?? {};
    return step;
}
const eachStep = (pattern, change) => pattern && pattern.map(track => Object.fromEntries(Object.entries(track).map(([kind, steps]) => [kind, steps.map(change)])));

/* ---------- The whole project ---------- */

const packProject = () => ({
    version: 1, bpm: state.bpm, signature: state.signature, swing: state.swing, lastOf: state.lastOf, shared: state.shared, patternAt: state.patternAt,
    tracks: state.tracks.map(({ source, variant, values, alts, parked }) => ({ source, variant, values, alts, parked: parked && { values: parked.values, alts: parked.alts } })),
    patterns: range(PATTERNS).map(i => isEmptyPattern(i) && !state.patterns[i] ? null : eachStep(patternAt(i), packStep)),
});
/** Takes known settings from "from" and leaves the rest of "to" alone, so that work from an older version still opens */
function fill(to, from) {
    for (const [id, was] of Object.entries(to)) if (Array.isArray(from?.[id]) && from[id].length === was.length) to[id] = from[id].map((v, i) => Number.isFinite(v) ? v : was[i]);
}
const known = (variants, from) => Object.fromEntries(Object.entries(variants).map(([page, id]) => [page, PAGES[page]?.variants[from?.[page]] && !PAGES[page].variants[from[page]].later ? from[page] : id]));
function fillSound(to, from) { fill(to.values, from.values); fill(to.alts, from.alts); return to; }

function unpackProject(saved) {
    const first = structuredClone(FIRST_PROJECT);
    if (saved.version !== 1 || saved.tracks.length !== TRACKS) throw new Error('unknown version');
    const patterns = range(PATTERNS).map(i => eachStep(saved.patterns[i], unpackStep) || null), patternAt = clamp(saved.patternAt, 0, PATTERNS - 1);
    const tracks = first.tracks.map((t, n) => {
        const from = saved.tracks[n], source = from.source === 'drum' ? 'drum' : 'synth', mine = patterns[patternAt]?.[n], track = fillSound({ source, variant: known(t.variant, from.variant), ...newSound(source), steps: mine?.[source] ?? emptySteps() }, from);
        track.values.track = from.values.track; track.alts.track = from.alts.track;
        if (from.parked) track.parked = { ...fillSound(newSound(otherKind(source)), from.parked), steps: mine?.[otherKind(source)] ?? emptySteps() };
        return track;
    });
    const shared = fillSound(first.shared, saved.shared); shared.variant = known(shared.variant, saved.shared.variant); shared.values.tape[0] = 0;
    return { ...first, tracks, shared, patterns: patterns.with(patternAt, null), patternAt, bpm: saved.bpm, tapeBpm: saved.bpm, signature: saved.signature, swing: saved.swing, lastOf: saved.lastOf };
}

let savedProject = '', saveTimer = 0;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, SAVE_AFTER); }
function saveNow() {
    clearTimeout(saveTimer);
    const text = JSON.stringify(packProject()); if (text === savedProject) return;
    try { localStorage.setItem(SAVED_AS, text); savedProject = text; } catch { /* private window, or no room */ }
}
function openSaved() {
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
