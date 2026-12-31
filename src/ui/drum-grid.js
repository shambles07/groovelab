'use strict';
/* All drums at once: a row for each of the 16 drums and a column for each step of this page.
   Click to switch a hit on or off, and drag to draw or erase many. */

/* A drawer over a drum track. In the large layout it has its own place, and shows the last drum track you used */
const gridOpen = () => drawer.id === 'drumgrid';
const gridShown = () => gridTrack() !== undefined && (gridOpen() || inPlace('drumgrid'));
const gridTrack = () => onDrums() ? state.lead : [state.lastOf.drum, ...range(TRACKS)].find(i => state.tracks[i].source === 'drum');
const gridSteps = () => state.tracks[gridTrack()].steps;
const gridSheet = () => Math.min(state.sheet, Math.ceil(gridSteps().length / STEPS) - 1);
/** Lets you hear a drum without leaving the track you are on */
function auditionDrum(pad) { if (onDrums()) noteOn(pad); else { sound.noteOn(gridTrack(), DRUM_BASE + pad, .8, 0); flash(gridTrack()); wake(); } }

const hitCommands = {
    hit(n, pad, on) {
        const step = gridSteps()[n], note = DRUM_BASE + pad, has = step.notes.some(one => one.note === note);
        if (on && !has) step.notes = [...step.notes, ...newStep(note).notes]; else if (!on && has) step.notes = step.notes.filter(one => one.note !== note);
    },
};

/* The kick is at the bottom, as on the pads */
const gridRows = () => range(PADS_IN_KIT).reverse();
const columnOfStep = i => `grid-column:${i + 2 + Math.floor(i / 4)}`;
const drumGridHtml = () => `<header><h2>All drums</h2><div class="sheets" role="group" aria-label="Page of steps"></div><button class="shut" data-do="allDrums" aria-label="Close">${ICONS.close}</button></header>
    <div class="hits">${gridRows().map(pad => `<div class="hitrow"><button class="hitname" data-hitname="${pad}" aria-label="Play ${DRUMS[pad]}"><svg viewBox="0 0 24 24" aria-hidden="true">${DRUM_ICONS[pad]}</svg><span>${DRUMS[pad]}</span></button>${range(STEPS).map(i => `<button class="tick" tabindex="-1" data-hit="${pad}:${i}" style="${columnOfStep(i)}"><i></i></button>`).join('')}</div>`).join('')}
    <div class="hitrow numbers" aria-hidden="true">${range(STEPS).map(i => `<span style="${columnOfStep(i)}"></span>`).join('')}</div></div>`;

/** How much of step n is filled by longer hits of this drum from the steps before it */
function hitHeld(steps, n, note) {
    for (let back = 1; back < steps.length; back++) {
        const from = steps[modulo(n - back, steps.length)].notes.find(one => one.note === note);
        if (from) return clamp(from.length - back);
    }
    return 0;
}
function paintDrumGrid() {
    if (!gridShown()) return;
    const steps = gridSteps(), first = gridSheet() * STEPS, chosen = +state.tracks[gridTrack()].variant.drum.split('-')[1];
    $('.drumgrid .sheets').innerHTML = range(Math.ceil(steps.length / STEPS)).map(i => `<button data-sheet="${i}" aria-current="${i === gridSheet()}">${i + 1}</button>`).join('');
    $$('.tick').forEach(el => {
        const [pad, i] = el.dataset.hit.split(':').map(Number), step = steps[first + i], note = step?.notes.find(one => one.note === DRUM_BASE + pad);
        el.classList.toggle('on', !!note); el.classList.toggle('past', !step); el.classList.toggle('maybe', !!note && (step.chance < 100 || step.condition !== 'Always'));
        el.style.setProperty('--loud', note ? r1(35 + note.velocity * 65) : 0); el.style.setProperty('--held', note || !step ? 0 : hitHeld(steps, first + i, DRUM_BASE + pad));
        el.setAttribute('aria-pressed', !!note); el.setAttribute('aria-label', `${DRUMS[pad]}, step ${first + i + 1}`);
    });
    $$('.hitname').forEach(el => el.classList.toggle('on', +el.dataset.hitname === chosen));
    $$('.numbers span').forEach((el, i) => { el.textContent = first + i + 1; });
    paintGridStep();
}
/* The column that is playing now */
function paintGridStep() {
    if (!gridShown()) return;
    const now = live.position < 0 ? -1 : stepAt(live.position, gridSteps().length) - gridSheet() * STEPS;
    $$('.tick').forEach(el => el.classList.toggle('now', +el.dataset.hit.split(':')[1] === now));
}

/* ---------- Drawing. The first cell decides whether you add hits or take them away ---------- */

function pressHit(el, event) {
    const [pad, i] = el.dataset.hit.split(':').map(Number), n = gridSheet() * STEPS + i, step = gridSteps()[n];
    if (!step) { toast('This step is past the end of the pattern'); return null; }
    const on = !step.notes.some(one => one.note === DRUM_BASE + pad);
    remember(); run('hit', n, pad, on);
    return { kind: 'hit', on, sheet: gridSheet(), x: event.clientX, y: event.clientY };
}
/* A quick hand jumps over cells, so look every few pixels along the way */
function dragHit(held, event) {
    const { x, y } = held, far = Math.ceil(Math.hypot(event.clientX - x, event.clientY - y) / 6);
    for (let i = 1; i <= far; i++) {
        const el = document.elementFromPoint(mix(x, event.clientX, i / far), mix(y, event.clientY, i / far))?.closest('.tick'); if (!el || held.sheet !== gridSheet()) continue;
        const [pad, column] = el.dataset.hit.split(':').map(Number), n = held.sheet * STEPS + column, step = gridSteps()[n];
        if (step && step.notes.some(one => one.note === DRUM_BASE + pad) !== held.on) run('hit', n, pad, held.on);
    }
    held.x = event.clientX; held.y = event.clientY;
}
