'use strict';
/* Eight banks of sixteen patterns. Each pattern holds the steps of all six tracks; the sounds are shared.

   The pattern you hear and edit lives in state.tracks. The others rest in state.patterns
   and are never changed there, only replaced, so that undo can keep them without copying.

   While the music plays, a new pattern waits for the end of the loop. The engine makes the
   change, on the exact sample, and the screen follows when you hear it. */

const BANKS = 8, BANK = 16, PATTERNS = BANKS * BANK;
const bankOf = i => Math.floor(i / BANK), bankName = bank => 'ABCDEFGH'[bank], patternName = i => `${bankName(bankOf(i))}${i % BANK + 1}`;
const emptySteps = () => range(STEPS).map(() => newStep());
const otherKind = kind => kind === 'synth' ? 'drum' : 'synth';
const inUse = step => step.notes.length > 0 || allLocks(step).length > 0 || !!step.sound;

/* "number" counts pattern changes and names the one on the screen. The engine takes no steps from an older one */
const change = { number: 0, last: 0, asked: new Map(), copying: false };

/* ---------- To and from the shelf ---------- */

/** The steps of every track as they are now. A track that was both synth and drum keeps both */
const takeOut = () => state.tracks.map(t => structuredClone({ [t.source]: t.steps, ...(t.parked && { [otherKind(t.source)]: t.parked.steps }) }));
const patternAt = i => i === state.patternAt ? takeOut() : state.patterns[i];
const isEmptyPattern = i => i === state.patternAt ? !state.tracks.some(t => t.steps.some(inUse)) : !state.patterns[i]?.some((t, n) => t[state.tracks[n].source]?.some(inUse));
const stepsOf = (pattern, n) => pattern?.[n]?.[state.tracks[n].source] ?? emptySteps();

function putBack(i) {
    state.patterns = state.patterns.with(state.patternAt, takeOut());
    const pattern = structuredClone(state.patterns[i]);
    state.tracks.forEach((t, n) => {
        t.steps = stepsOf(pattern, n);
        if (t.parked) t.parked.steps = pattern?.[n]?.[otherKind(t.source)] ?? emptySteps();
    });
    state.patternAt = i; state.bank = bankOf(i); state.sheet = 0; state.cursor = 0; state.edit = null;
}
/** For changes that do not wait: the engine takes whatever is on the screen from now on */
function settlePattern() { state.nextPattern = null; change.number = change.last; }
function goTo(i) {
    if (!state.pattern.playing) { putBack(i); settlePattern(); return; }
    change.asked.set(++change.last, i);
    state.nextPattern = { number: change.last, at: i };
}

const patternCommands = {
    pattern(i) {
        if (change.copying) {
            change.copying = false;
            if (i === state.patternAt) return;
            remember(); state.patterns = state.patterns.with(i, takeOut()); toast(`Copied to ${patternName(i)}`);
        }
        if (i === state.patternAt) state.nextPattern = null; else goTo(i);
        /* While playing it stays open, so that you can play patterns like pads */
        if (!state.pattern.playing && drawer.id === 'patterns') drawer = { id: '' };
    },
    /* From the one that is waiting, so that two quick presses go two along */
    patternBy(by) { const from = state.nextPattern?.at ?? state.patternAt; commands.pattern(bankOf(from) * BANK + modulo(from + by, BANK)); },
    /* Only shows another bank. What plays goes on until you choose a pattern */
    bank(i) { state.bank = i; },
    newPattern() {
        const free = range(PATTERNS).map(i => (state.bank * BANK + i) % PATTERNS).find(isEmptyPattern); change.copying = false;
        if (free === undefined) toast('Every pattern is in use. Clear one first');
        else { commands.pattern(free); toast(`Pattern ${patternName(free)} is empty`); }
    },
    copyPattern() { change.copying = !change.copying; if (change.copying) toast('Now choose where the copy goes'); },
    clearPattern() {
        remember(); change.copying = false; state.edit = null; state.sheet = 0;
        state.tracks.forEach(t => { t.steps = emptySteps(); if (t.parked) t.parked.steps = emptySteps(); });
        toast(`Pattern ${patternName(state.patternAt)} is empty. Undo brings it back`);
    },
};

/** What the engine should play after this loop, for sound.ts */
const waitingSteps = () => state.nextPattern && state.tracks.map((_, n) => stepsOf(state.patterns[state.nextPattern.at], n));

/** Called while playing, with the step you hear now. Returns whether the pattern changed */
function followPattern(position) {
    let arrived = null;
    if (sound.running) { if (sound.arrived && position >= sound.arrived.start) arrived = sound.arrived; }
    else if (state.nextPattern && position > live.start && (position - live.start) % Math.max(...state.tracks.map(t => t.steps.length)) === 0) arrived = { number: state.nextPattern.number, start: position };
    if (!arrived) return false;
    live.start = arrived.start;
    if (arrived.number <= change.number) return false;
    finishTakes(); putBack(change.asked.get(arrived.number)); change.number = arrived.number; live.follow = true;
    if (state.nextPattern?.number === arrived.number) state.nextPattern = null;
    return true;
}
/** Which step of a pattern of this length plays at this position */
const stepAt = (position, length) => modulo(position - live.start, length);

/* ---------- The window: a row of banks, and the sixteen patterns of one ---------- */

const patternsHtml = () => `<div class="banks" role="radiogroup" aria-label="Bank">${range(BANKS).map(i => `<button role="radio" data-bank="${i}"><b>${bankName(i)}</b><i></i></button>`).join('')}</div>
    <div class="slots">${range(BANK).map(i => `<button data-slot="${i}"><b>${i + 1}</b><svg viewBox="0 0 32 12" preserveAspectRatio="none" aria-hidden="true"></svg></button>`).join('')}</div>
    <div class="slottools"><button class="plain" data-do="newPattern" ${tipFor('New', 'Goes to the first empty pattern', '')}><span>New</span></button><button class="plain" data-do="copyPattern" ${tipFor('Copy', 'Then choose where the copy goes', '')}><span>Copy</span></button><button class="plain" data-do="clearPattern" ${tipFor('Clear', 'Empties this pattern on all tracks', '')}><span>Clear</span></button></div>`;

/** A tiny picture of a pattern: a row for each track, and its first 32 steps */
const patternPicture = i => (patternAt(i) || []).map((_, n) => {
    const steps = i === state.patternAt ? state.tracks[n].steps : stepsOf(state.patterns[i], n), wide = steps.length > STEPS ? 1 : 2;
    return steps.slice(0, 32).map((step, at) => step.notes.length ? `<rect x="${at * wide}" y="${n * 2}" width="${wide * .8}" height="1.4" fill="${trackColour(state.tracks[n].source)}"/>` : '').join('');
}).join('');

function paintPatterns() {
    if (drawer.id !== 'patterns') { change.copying = false; state.bank = bankOf(state.patternAt); return; }
    $$('[data-bank]').forEach((el, bank) => {
        const shown = bank === state.bank, used = range(BANK).some(i => !isEmptyPattern(bank * BANK + i));
        el.className = `${shown ? 'on' : ''} ${used ? 'used' : ''} ${bank === bankOf(state.patternAt) ? 'here' : ''}`; el.setAttribute('aria-checked', shown);
        el.setAttribute('aria-label', `Bank ${bankName(bank)}, ${used ? 'has patterns' : 'empty'}`);
    });
    $$('[data-slot]').forEach((el, slot) => {
        const i = state.bank * BANK + slot;
        const here = i === state.patternAt, next = state.nextPattern?.at === i, empty = isEmptyPattern(i);
        el.className = `${here ? 'on' : ''} ${next ? 'next' : ''} ${empty ? 'empty' : ''}`; el.setAttribute('aria-pressed', here);
        el.setAttribute('aria-label', `Pattern ${patternName(i)}, ${here ? 'open' : next ? 'next' : empty ? 'empty' : 'filled'}`);
        $('svg', el).innerHTML = patternPicture(i);
    });
    $('[data-do=copyPattern]').classList.toggle('on', change.copying);
}
const patternButton = () => { const next = state.nextPattern; return `<button class="field chooser ${next ? 'waiting' : ''}" data-do="drawer:patterns" aria-expanded="${drawer.id === 'patterns'}" ${tipFor('Pattern', 'Eight banks of 16 patterns, each with the steps of all tracks', 'Shift+BracketRight')}><small>Pattern</small><b>${patternName(state.patternAt)}${next ? `<i>›${patternName(next.at)}</i>` : ''}</b></button>`; };
