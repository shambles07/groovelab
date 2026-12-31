'use strict';
/* The step sequencer. The top row switches steps on and off. Below it are lanes: each lane
   shows one property of all 16 steps, and dragging in a cell changes it. A few lanes fit at
   a time; the rest scroll, and dragging a lane's name puts the lanes in another order. */

const VELOCITY = { name: 'Velocity', lo: 1, hi: 100, step: 1, unit: '%', start: .8 };
/* In 16ths, as many as the longest pattern has */
const NOTE_LENGTH = { name: 'Length in 16ths', lo: .05, hi: 128, unit: '', log: true, quick: [1, 2, 4, 8, 16, 32, 64, 128] };
NOTE_LENGTH.start = toUnit(NOTE_LENGTH, .8);
const REPEATS = { name: 'Repeat', options: range(8).map(i => `${i + 1}`), lo: 0, hi: 7, step: 1, unit: '', start: 0 };
const CHANCE = { name: 'Chance', lo: 0, hi: 100, step: 1, unit: '%', start: 1, quick: [25, 50, 75, 100] };
const NOTE = { name: 'Lowest note, as a MIDI number', lo: 24, hi: 108, step: 1, unit: '', start: 36 / 84 };
const PAD = { name: 'Drum', options: DRUMS, lo: 0, hi: DRUMS.length - 1, step: 1, unit: '', start: 0 };
const PLAYS = { name: 'Plays', options: CONDITIONS, lo: 0, hi: CONDITIONS.length - 1, step: 1, unit: '', start: 0 };

const onDrums = () => track().source === 'drum';
const lowest = step => Math.min(...step.notes.map(n => n.note));
const tidyLength = length => clamp(Math.round(length * 100) / 100, NOTE_LENGTH.lo, NOTE_LENGTH.hi);
/* Whole 16ths, or parts of one for short notes */
const roundLength = length => length >= .975 ? Math.round(length) : Math.round(length * 20) / 20;
const longest = step => Math.max(0, ...step.notes.map(n => n.length));
/* All notes by the same amount, so a chord keeps its differences */
const lengthened = (lengths, to) => { const by = to - Math.max(...lengths); return lengths.map(length => tidyLength(length + by)); };
const wholeNumber = unit => Math.round(unit * 100) + '';

/* Each lane: the parameter it edits ("param"), its value in a step in the parameter's own
   unit ("read" and "write"), what is printed ("text") and what is drawn ("draw").
   "always" lanes also work on steps that are switched off. */
const STEP_LANES = {
    velocity: {
        name: 'Velocity', about: 'How hard each step is played', param: () => VELOCITY,
        read: step => step.notes[0].velocity * 100, write: (step, v) => { step.notes.forEach(n => { n.velocity = v / 100; }); },
        text: step => wholeNumber(step.notes[0].velocity),
        draw: (step, text) => level(step.notes[0].velocity, text),
    },
    repeat: {
        name: 'Repeat', about: 'Plays the step several times, evenly split', param: () => REPEATS,
        read: step => step.ratchet - 1, write: (step, v) => { step.ratchet = v + 1; },
        text: step => `${step.ratchet}`,
        draw: (step, text) => filled(text, slices(step.ratchet)),
    },
    chance: {
        name: 'Chance', about: 'How often the step plays. At 50% it plays about every other time round', param: () => CHANCE,
        read: step => step.chance, write: (step, v) => { step.chance = v; },
        text: step => `${step.chance}`,
        draw: (step, text) => { const edge = r1(50 * (1 - Math.sqrt(step.chance / 100))); return layers(`${edge}% ${edge}% ${edge}% ${edge}%`, text, step.chance < 100 ? `<b class="chip">${text}</b>` : ''); },
    },
    length: {
        name: 'Length', about: 'How long the notes are held, in 16ths', param: () => NOTE_LENGTH, travel: () => 420, round: roundLength,
        read: longest, write: (step, v) => { lengthened(step.notes.map(n => n.length), v).forEach((length, i) => { step.notes[i].length = length; }); },
        text: step => `${tidyLength(longest(step))}`,
        draw(step, text) { const end = r1(Math.min(1, longest(step)) * 100); return layers(`0 ${r1(100 - end)}% 0 0`, text, end < 100 ? `<s class="end" style="left:${end}%"></s>` : ''); },
        pick: (n, el) => openLength(n, el),
    },
    note: {
        name: 'Note', about: 'Which note or drum. A chord moves as a whole', param: () => onDrums() ? PAD : NOTE, travel: () => onDrums() ? 200 : 420,
        read: step => lowest(step) - (onDrums() ? DRUM_BASE : 0),
        write: (step, v) => { const by = v + (onDrums() ? DRUM_BASE : 0) - lowest(step), top = Math.max(...step.notes.map(n => n.note)) + by; if (top <= (onDrums() ? DRUM_BASE + DRUMS.length - 1 : 127)) step.notes.forEach(n => { n.note += by; }); },
        text: step => stepName(step),
        /* One bar for each note, as high as the note is within this page */
        draw(step, text) {
            const { low, span } = pageRange();
            return `<b>${text}</b>${step.notes.map(n => `<s class="at" style="bottom:${r1(48 + (n.note - low) / span * 38)}%"></s>`).join('')}`;
        },
    },
    plays: {
        name: 'Plays', about: '2:4 means the second time out of every four', param: () => PLAYS, travel: () => 200,
        read: step => CONDITIONS.indexOf(step.condition), write: (step, v) => { step.condition = CONDITIONS[v]; },
        text: step => step.condition,
        /* As many parts as there are times round; the ones that play are lit */
        draw(step, text) {
            if (step.condition === 'Always') return filled(text);
            const [on, of] = /:/.test(step.condition) ? step.condition.split(':').map(Number) : [1, 4], but = step.condition === 'Not first';
            return `<b>${text}</b><span class="times">${range(of).map(i => `<s class="${(i + 1 === on) !== but ? 'on' : ''}"></s>`).join('')}</span>`;
        },
    },
    /* Which sound a step plays with: its track's own, or one of your presets */
    sound: {
        name: 'Sound', about: 'A preset that this step plays instead of the sound of its track', travel: () => 200,
        param: () => { const choices = soundChoices(); return { name: 'Sound', options: choices.map(id => id ? guestName(id) : 'Own'), lo: 0, hi: choices.length - 1, step: 1, unit: '', start: 0 }; },
        get problem() { return soundChoices().length > 1 ? '' : `Save a ${track().source} preset first: press the name of the sound, then Presets`; },
        read: step => Math.max(0, soundChoices().indexOf(step.sound)), write: (step, v) => setSound(step, soundChoices()[v]),
        text: step => guestOf(step) ? safeText(guestName(step.sound)) : 'Own',
        draw: (step, text) => guestOf(step) ? filled(text) : `<b>${text}</b>`,
        pick: n => run('chooseSound', n),
    },
    /* The knob you last touched, as a value for every step: the same locks you get by holding a step */
    lock: {
        always: true, about: 'The knob you touched last, set for one step at a time', param: () => paramAt(state.knob),
        get name() { return paramAt(state.knob)?.name || 'Knob'; },
        get problem() { return slot(state.knob).lock && paramAt(state.knob) ? '' : 'This knob is the same for every step'; },
        read: step => toReal(paramAt(state.knob), lockOf(step, state.knob)?.v ?? values()[state.knob]), write: (step, v) => setLock(state.knob, toUnit(paramAt(state.knob), v), step),
        clear: step => { const [id, at] = slot(state.knob).lock; if (step.locks[id]) step.locks[id][at] = null; },
        text(step) { const lock = lockOf(step, state.knob); return lock ? raised(print(paramAt(state.knob), lock.v)).replace(/%$/, '') : ''; },
        draw(step, text) { const lock = lockOf(step, state.knob); return lock ? level(lock.v, text) : `<s class="top" style="bottom:${r1(values()[state.knob] * 100)}%"></s>`; },
    },
};

/* Two copies of the same number: a dark one on the bright part of the cell, and a light one
   on the rest. "clip" cuts away the bright part from top, right, bottom and left */
const layers = (clip, text, extra = '') => `<b>${text}</b><i style="clip-path:inset(${clip})"><b>${text}</b></i>${extra}`;
const filled = (text, extra) => layers('0', text, extra);
const level = (unit, text) => layers(`${r1(100 - unit * 100)}% 0 0 0`, text, `<s class="top" style="bottom:${r1(unit * 100)}%"></s>`);
/* Thin lines that cut a cell into equal parts. One part shows where the first cut would be */
const slices = n => n === 1 ? '<s class="cut faint" style="left:50%"></s>' : range(n - 1).map(i => `<s class="cut" style="left:${r1((i + 1) * 100 / n)}%"></s>`).join('');

function pageRange() {
    const notes = track().steps.slice(state.sheet * STEPS, (state.sheet + 1) * STEPS).flatMap(step => step.notes.map(n => n.note)), low = Math.min(...notes);
    return { low, span: Math.max(12, Math.max(...notes) - low) };
}

/* ---------- Which lanes you see ---------- */

/* Folded away until you open them. Then the steps make room, and nothing else on the panel moves */
const lanesShown = () => !state.lanesOpen ? 0 : body.classList.contains('narrow') ? (state.mini ? 2 : 1) : state.mini ? 5 : 3;
const lanesInView = () => state.lanes.slice(laneTop(), laneTop() + lanesShown());
const laneTop = () => clamp(state.laneTop, 0, state.lanes.length - lanesShown());
/* A saved order may come from an older or newer version */
const cleanLanes = saved => { const known = Object.keys(STEP_LANES), kept = Array.isArray(saved) ? saved.filter((id, i) => known.includes(id) && saved.indexOf(id) === i) : []; return [...kept, ...known.filter(id => !kept.includes(id))]; };

/* What a step can show in the top row. Settings switch each one on or off */
const STEP_DETAILS = [['number', 'Number'], ['note', 'Note'], ['repeats', 'Repeats'], ['chance', 'Chance'], ['locks', 'Locks']];

/* ---------- Lane sizes. The top row gives up what the lanes take, so the whole keeps its height ---------- */

const TOP_ROW = 1.45, SMALLEST_TOP = .9, SMALLEST_LANE = .5, USUAL_LANE = .65, FINGER_LANE = .8;
const laneSize = id => state.laneSizes[id] ?? (body.classList.contains('touch') ? FINGER_LANE : USUAL_LANE);
function paintLaneSizes() {
    const sizes = lanesInView().map(laneSize), top = Math.max(SMALLEST_TOP, TOP_ROW + sizes.length - sizes.reduce((a, b) => a + b, 0));
    const rows = [top, ...sizes].map(size => `minmax(0, ${size}fr)`).join(' ');
    /* A phone shows two halves, one above the other */
    $('.seq').style.setProperty('--rows', body.classList.contains('narrow') ? `${rows} ${rows}` : rows);
}
function pressEdge(el, event) {
    const rows = [$('.step'), ...range(lanesShown()).map(row => $(`.cell[data-place="${row}"]`))], sizes = Object.fromEntries(lanesInView().map(id => [id, laneSize(id)]));
    return { kind: 'edge', row: +el.dataset.edge, y: event.clientY, sizes, unit: rows.reduce((sum, row) => sum + row.offsetHeight, 0) / (TOP_ROW + lanesShown()) };
}
/* The edge stays under the cursor. With Shift, every lane grows by the same amount */
function dragEdge(held, event) {
    const ids = Object.keys(held.sizes), all = shifted(event), by = (held.y - event.clientY) / held.unit, room = TOP_ROW + ids.length - SMALLEST_TOP;
    const wanted = ids.map((id, row) => Math.max(SMALLEST_LANE, held.sizes[id] + (all ? by / (ids.length - held.row) : row === held.row ? by : 0))), over = wanted.reduce((a, b) => a + b, 0) - room;
    if (over > 0) { if (all) wanted.forEach((size, row) => { wanted[row] = size * room / (room + over); }); else wanted[held.row] = Math.max(SMALLEST_LANE, wanted[held.row] - over); }
    body.dataset.sizing = all ? 'all' : 'one';
    run('laneResize', Object.fromEntries(ids.map((id, row) => [id, +wanted[row].toFixed(3)])));
}

const stepCommands = {
    lanes(open = !state.lanesOpen) { state.lanesOpen = open; },
    laneResize(sizes) { Object.assign(state.laneSizes, sizes); },
    stepDetail(id) { state.stepHides = state.stepHides.includes(id) ? state.stepHides.filter(other => other !== id) : [...state.stepHides, id]; },
    laneScroll(by) { if (!state.lanesOpen) return; state.laneTop = clamp(laneTop() + by, 0, state.lanes.length - lanesShown()); },
    /* Drag a name: the lane moves there and the others make room */
    laneMove(from, to) { const [id] = state.lanes.splice(from, 1); state.lanes.splice(to, 0, id); },
    /* Pick a lane from the list: it swaps places with the one that was here */
    lanePick(place, id) { const at = state.lanes.indexOf(id); state.lanes[at] = state.lanes[place]; state.lanes[place] = id; },
    laneSet(n, id, value) { STEP_LANES[id].write(track().steps[n], value); },
    /* One length for each note of the step */
    noteLength(n, ...lengths) { track().steps[n].notes.forEach((note, i) => { note.length = tidyLength(lengths[i]); }); },
    /** Puts what you play, or played last, in a step. Its other settings stay */
    enterNotes(n) { track().steps[n].notes = newStep(...notesInHand()).notes; state.cursor = n % STEPS; },
    /** In semitones. A chord moves as a whole */
    transpose(n, by) {
        remember(); const { notes } = track().steps[n]; notes.forEach(note => { note.note += by; });
        toast(`Step ${n + 1}: ${wordsFor(notes.map(({ note }) => note))}`);
    },
    laneClear(n, id) { remember(); STEP_LANES[id].clear(track().steps[n]); },
};

/* ---------- Building and painting ---------- */

let builtLanes = '';
/* The cells stay the same elements while a finger drags on them; only what is inside changes */
function layoutLanes() {
    const count = lanesShown(), narrow = body.classList.contains('narrow'), key = `${count} ${narrow} ${onDrums()}`, first = !builtLanes;
    if (key === builtLanes) return;
    builtLanes = key;
    const edges = narrow ? '' : range(count).map(row => `<i class="edge" data-edge="${row}" style="grid-row:${row + 2}" data-title="Lane size" data-about="Drag to resize this lane. Hold Shift to resize every lane"></i>`).join('');
    const place = (col, row) => `style="--col:${col};--row:${row}"`;
    $('.steps').innerHTML = range(STEPS).map(i => `<div class="step" data-step="${i}" role="button" ${place(i, 0)}></div>`).join('')
        + range(count).flatMap(row => range(STEPS).map(i => `<div class="cell" data-place="${row}" data-col="${i}" role="slider" ${place(i, row + 1)}></div>`)).join('') + edges;
    const names = range(count).map(row => `<button class="lanename" data-place="${row}" ${narrow ? '' : `style="grid-area:${row + 2} / 1"`}></button>`).join('');
    /* A phone shows steps 1 to 8 above 9 to 16, so the names come twice */
    const fold = `<button class="fold" data-do="lanes" aria-expanded="${state.lanesOpen}" ${state.lanesOpen ? tipFor('Hide the lanes', 'The steps take all the room', 'Shift+Backslash') : tipFor('Show the lanes', 'Velocity, repeat, chance and more for every step', 'Shift+Backslash')}>${state.lanesOpen ? ICONS.shrink : ICONS.grow}${state.lanesOpen ? '' : '<span>Lanes</span>'}</button>`;
    const all = onDrums() ? `<button class="opens" data-do="allDrums" ${tipFor('All drums', 'Every drum in its own row, for these 16 steps', 'Alt+Digit4')}>${ICONS.grid}${count ? '' : '<span>All drums</span>'}</button>` : '';
    $('.lanenames').innerHTML = !count ? `<div class="lanescroll closed">${fold}${all}</div>${narrow ? '<span class="half"></span>' : ''}` : `<div class="lanescroll ${all ? 'four' : ''}">${narrow ? '' : fold + all}<button data-do="laneScroll:-1" ${tipFor('Lanes above', 'You can also scroll over the steps', 'PageUp')}>${ICONS.up}</button><button data-do="laneScroll:1" ${tipFor('Lanes below', 'You can also scroll over the steps', 'PageDown')}>${ICONS.down}</button></div>${names}${narrow ? `<div class="lanescroll closed">${fold}${all}</div>${names}` : edges}`;
    $('.seq').style.setProperty('--lanes', count);
    if (!first) $$('.step, .cell, .lanename').forEach(el => animate(el, UNFOLD));
}

const sheetCount = () => Math.ceil(track().steps.length / STEPS);
/* One word for what a step plays: a drum, a note, or the name of a chord */
function stepName({ notes }) {
    if (onDrums()) return DRUMS_SHORT[modulo(notes[0].note - DRUM_BASE, DRUMS_SHORT.length)] + (notes.length > 1 ? ` +${notes.length - 1}` : '');
    const single = midiName(notes[0].note), chord = notes.length > 1 ? detectChord(notes.map(n => n.note).sort((a, b) => a - b)).name : single;
    return raised(chord.length > 6 ? `${single} +${notes.length - 1}` : chord);
}
/* A second line of words for screen readers: everything the lanes would show */
const describeStep = (n, step) => [`Step ${n + 1}`, step.notes.length ? step.notes.map(note => midiName(note.note)).join(' ') : 'off', step.notes.length && longest(step) > 1 && `${tidyLength(longest(step))} steps long`, step.ratchet > 1 && `${step.ratchet} repeats`, step.chance < 100 && `${step.chance}% chance`, step.condition !== 'Always' && step.condition, guestOf(step) && `sound ${guestName(step.sound)}`, allLocks(step).length && `${allLocks(step).length} locked`].filter(Boolean).join(', ');

/* A step that you, or a recording, switch on or off pops. Another page, pattern or track runs in from the left */
let stepsBefore = { key: '', on: [] };
function moveSteps(steps, first) {
    const key = [state.lead, track().source, state.sheet, state.patternAt].join(), on = range(STEPS).map(i => !!steps[first + i]?.notes.length), before = stepsBefore;
    stepsBefore = { key, on };
    if (!before.key) return;
    if (key === before.key) $$('.step').forEach((el, i) => { if (on[i] !== before.on[i]) animate(el, on[i] ? POP : SHRINK); });
    else if (!state.pattern.playing) $$('.step').forEach((el, i) => animate(el, RUN_IN, i * 10));
}

/* Which notes of earlier steps still sound on this one, and for how much of it. The pattern goes round, so a step near the end can reach the first ones */
function heldOver(steps, n) {
    const rows = [];
    for (let back = 1; back < steps.length; back++) {
        const from = steps[modulo(n - back, steps.length)];
        const reach = from.notes.map(note => ({ note: note.note, part: clamp(note.length - back) })).filter(({ part }) => part > 0).sort((a, b) => b.note - a.note);
        if (reach.length) rows.push(...(reach.length === from.notes.length && reach.every(({ part }) => part === reach[0].part) ? [{ part: reach[0].part }] : reach));
    }
    return rows;
}
const heldHtml = rows => rows.length ? `<span class="held">${rows.map(({ part }) => `<i style="width:${r1(part * 100)}%"></i>`).join('')}</span>` : '';
/* Where to take hold of the end of a note: in the step where it ends, if that is on this page */
function gripsOn(steps, first) {
    const grips = {};
    steps.slice(first, first + STEPS).forEach((step, i) => {
        if (!step.notes.length) return;
        const length = Math.max(1, longest(step)), at = i + Math.ceil(length - 1e-6) - 1;
        if (at < Math.min(STEPS, steps.length - first)) (grips[at] ??= []).push({ n: first + i, left: (length - (at - i)) * 100 });
    });
    return grips;
}
const gripHtml = ({ n, left }) => `<u class="grip ${state.edit === n ? 'open' : ''}" data-grip="${n}" style="left:${r1(left)}%" data-title="Note length" data-about="Drag the end of the note. Hold Shift for in-between lengths. Double-click the step to type a number"></u>`;
/* Repeats of a long note are spread over all of it, so they are cut into the steps they fall on */
function cutsOf(step, back) {
    const part = longest(step) / step.ratchet;
    return range(step.ratchet).map(k => k * part - back).filter(at => at > 0 && at < 1).map(at => `<s class="cut" style="left:${r1(at * 100)}%"></s>`).join('');
}
const spread = step => step.ratchet > 1 && longest(step) > 1;

function buildSteps() {
    layoutLanes(); paintLaneSizes(); paintStepTools(); paintLaneNames();
    const grips = gripsOn(track().steps, state.sheet * STEPS), over = range(STEPS).map(i => state.sheet * STEPS + i < track().steps.length ? heldOver(track().steps, state.sheet * STEPS + i) : []);
    const steps = track().steps, first = state.sheet * STEPS, shown = lanesInView();
    $$('.step').forEach((el, i) => {
        const n = first + i, step = steps[n], on = !!step?.notes.length;
        el.classList.toggle('lit', on); el.classList.toggle('cur', i === state.cursor); el.classList.toggle('edit', state.edit === n); el.classList.toggle('past', !step);
        el.classList.toggle('maybe', on && (step.chance < 100 || step.condition !== 'Always'));
        el.setAttribute('aria-pressed', on); el.setAttribute('aria-label', step ? describeStep(n, step) : `Step ${n + 1}, past the end`);
        const locks = step ? allLocks(step) : [], repeats = !step || spread(step) ? 1 : step.ratchet, back = step ? range(steps.length).find(d => steps[modulo(n - d, steps.length)].notes.length) ?? 0 : 0, source = step && steps[modulo(n - back, steps.length)];
        el.innerHTML = `<span class="parts">${'<i></i>'.repeat(repeats)}</span>${heldHtml(over[i])}${source && spread(source) && longest(source) > back ? cutsOf(source, back) : ''}<em>${n + 1}</em><span class="locks">${guestOf(step) ? '<i class="guest"></i>' : ''}${locks.some(l => !l.glide) ? '<i></i>' : ''}${locks.some(l => l.glide) ? '<i class="glide"></i>' : ''}</span><b class="name">${on ? stepName(step) : ''}</b><b class="letter">${keyLabel(PADS[i])}</b>${(grips[i] || []).map(gripHtml).join('')}`;
    });
    $$('.cell').forEach(el => {
        const lane = STEP_LANES[shown[el.dataset.place]], n = first + +el.dataset.col, step = steps[n], on = !!step && (step.notes.length > 0 || (lane.always && !lane.problem));
        const text = on ? lane.text(step) : '';
        el.className = `cell ${on ? '' : 'off'} ${on && lane.always && !lockOf(step, state.knob) ? 'unlocked' : ''} ${step ? '' : 'past'}`;
        el.dataset.lane = shown[el.dataset.place];
        el.style.setProperty('--hue', lane.always ? C(state.knob) : ''); if (!lane.always) el.style.removeProperty('--hue');
        el.innerHTML = on ? lane.draw(step, text) : lane === STEP_LANES.length ? heldHtml(over[+el.dataset.col]) : '';
        el.setAttribute('aria-label', `${lane.name}, step ${n + 1}`); el.setAttribute('aria-valuetext', text.replace(/<[^>]*>/g, '') || 'off');
    });
    paintSteps(); moveSteps(steps, first);
}
function paintLaneNames() {
    const shown = lanesInView(), top = laneTop();
    $$('.lanename').forEach(el => {
        const lane = STEP_LANES[shown[el.dataset.place]];
        el.innerHTML = `<span>${lane.name}</span>`; el.style.setProperty('--hue', lane.always ? C(state.knob) : 'var(--ink)'); el.classList.toggle('tinted', !!lane.always);
        el.setAttribute('aria-label', `${lane.name} lane. Click to show another`); el.dataset.title = lane.name; el.dataset.about = `${lane.about}. Click to show another lane here, drag to reorder`;
    });
    const [up, down] = $$('[data-do^=laneScroll]'); if (up) up.disabled = top === 0; if (down) down.disabled = top + shown.length >= state.lanes.length;
    if ($('.half')) $('.half').textContent = `${state.sheet * STEPS + 9} to ${state.sheet * STEPS + 16}`;
}
/* Right of the steps: length and pages, or the tools for the step you are holding open */
function paintStepTools() {
    const steps = track().steps, edit = editing(), pages = sheetCount(), lock = edit && lockOf(edit, state.knob), glide = lock ? lock.glide : state.glide;
    const choice = (value, title, about, mark) => `<button role="radio" class="${glide === value ? 'on' : ''}" aria-checked="${glide === value}" data-glide="${+value}" data-title="${title}" data-about="${about}">${ICONS[mark]}</button>`;
    $('#seqtools').className = `seqtools ${edit ? 'editing' : ''}`;
    $('#seqtools').innerHTML = edit
        ? `<div class="title"><b>Step ${state.edit + 1}</b><span class="count">${allLocks(edit).length} locked</span></div>
            <div class="toggle" role="radiogroup" aria-label="How locks move">${choice(false, 'Jump', 'The locked setting changes at once', 'jump')}${choice(true, 'Glide', 'Slides there from the step before, or from the sound&#39;s own setting', 'glide')}</div>
            <button class="field chooser" data-do="chooseSound" ${tipFor('Sound of this step', 'Choose a preset to play instead of the sound of the track', '')}>${guestOf(edit) ? `<b>${safeText(guestName(edit.sound))}</b>` : '<small>Sound</small><b>Own</b>'}</button>
            <div class="pair"><button class="plain" data-do="clearLocks" ${tipFor('Clear locks', 'Takes every locked knob off this step', '')}><span>Clear</span></button><button class="plain" data-do="editStep:none"><span>Done</span></button></div>`
        : `${patternButton()}<button class="field turn" data-do="nextSheet" ${tipFor('Page', 'Next page of 16 steps', 'BracketRight')}><small>Page</small><b>${state.sheet + 1}:${pages}</b></button>
            <div class="lamps ${pages > 4 ? 'two' : ''}">${range(pages).map(i => `<button class="sheet" data-sheet="${i}" aria-current="${i === state.sheet}" aria-label="Page ${i + 1} of ${pages}" data-title="Page ${i + 1} of ${pages}" data-about="Steps ${i * STEPS + 1} to ${Math.min(steps.length, (i + 1) * STEPS)}">${led()}</button>`).join('')}</div>
            <div class="lengths"><button class="field" data-entry="length" ${tipFor('Length', 'How many steps this track has, up to 128', '')}><small>Length</small><b>${steps.length}</b></button>${live.onTape ? `<button class="plain on" data-do="mode:tape" data-title="The tape plays this track" data-about="Its steps rest meanwhile. Erase the tape to hear them again">${ICONS.tape}</button>` : ''}</div>`;
}
/* The column that is playing now */
function paintSteps() {
    const now = live.position < 0 ? -1 : stepAt(live.position, track().steps.length) - state.sheet * STEPS;
    $$('.step').forEach((el, i) => el.classList.toggle('now', now === i));
    $$('.cell').forEach(el => el.classList.toggle('now', now === +el.dataset.col));
    paintGridStep(); paintLaunch();
}

/* ---------- Pressing a step ---------- */

/* A quick press switches a step. Holding it opens it for locks; if you turned a knob
   while holding, letting go closes it again. Letter keys behave the same way. */
function pressStep(i) {
    const n = state.sheet * STEPS + i; if (!track().steps[n]) return;
    if (state.edit !== null) { live.press = { done: true, used: false }; run('editStep', state.edit === n ? null : n); return; }
    const press = live.press = { n, used: false, done: false };
    press.timer = setTimeout(() => { press.done = true; run('editStep', n); }, 260);
}
function releaseStep() {
    const press = live.press; live.press = null; if (!press) return;
    clearTimeout(press.timer);
    if (!press.done) tapStep(press.n); else if (press.used) run('editStep', null);
}

/* ---------- Playing something, then putting it in a step ---------- */

const holdsNotes = () => live.held.size > 0 && !onDrums();
/** The notes you hold, or else the last ones you played together. On a drum track, the drum you chose */
const notesInHand = () => onDrums() ? [DRUM_BASE + padChosen(track())] : holdsNotes() ? [...new Set([...live.held.values()].flat())] : state.lastNotes;
/** The name of a chord or a note */
const wordsFor = notes => notes.length > 1 ? detectChord([...notes].sort((a, b) => a - b)).name : midiName(notes[0]);
const sayEntered = n => { const notes = notesInHand(); if (notes.length > 1) toast(`${wordsFor(notes)} in step ${n + 1}`); };
/* Drag from an empty step over the ones after it: one long note or chord. A step that is on only gives way while you hold keys */
function drawStep(held, event) {
    const press = live.press; if (press?.n === undefined || held.sheet !== state.sheet) return;
    const { steps } = track(), { n } = press, place = Math.min(placeUnder(event), steps.length) - n;
    if (!press.drawn) {
        if (place <= 1 || steps[n].notes.length && !holdsNotes()) return;
        clearTimeout(press.timer); Object.assign(press, { done: true, drawn: true });
        if (state.edit === n) state.edit = null;
        remember(); run('enterNotes', n);
    }
    const length = Math.max(1, Math.ceil(place - 1e-6)); if (longest(steps[n]) === length) return;
    run('noteLength', n, ...steps[n].notes.map(() => length)); toast(`${onDrums() ? '' : `${wordsFor(steps[n].notes.map(({ note }) => note))}, `}length ${length}`);
}

/* ---------- Transposing a step: the right mouse button ---------- */

const TRANSPOSE_BY = [['Semitone', 1], ['Whole tone', 2], ['Minor third', 3], ['Major third', 4], ['Fourth', 5], ['Fifth', 7], ['Octave', 12], ['2 octaves', 24]];
/** On a Mac, Ctrl and a click is the same */
const isRightPress = ({ button, ctrlKey }) => button === 2 || button === 0 && ctrlKey;
function openTranspose(n, el) {
    const notes = track().steps[n]?.notes.map(({ note }) => note);
    if (!notes?.length) return toast(notes ? 'This step is off, so there is nothing to transpose' : 'This step is past the end of the pattern');
    if (onDrums()) return toast('Drums have no intervals. The Note lane picks another drum');
    const choices = TRANSPOSE_BY.flatMap(([name, by]) => [[`− ${name}`, -by], [`+ ${name}`, by]]);
    openMenu(el, choices.map(([name]) => name), '', (_, i) => run('transpose', n, choices[i][1]));
    const menu = $('#menu'); menu.classList.remove('many'); menu.classList.add('intervals');
    $$('button', menu).forEach((button, i) => { const by = choices[i][1]; button.disabled = Math.min(...notes) + by < NOTE.lo || Math.max(...notes) + by > 127; });
    placeBy(menu, el);
}

/* The second of two quick taps opens the length. The first one has switched the step, so that is put back */
const DOUBLE = 350;
let lastTap = { n: -1, at: 0 };
function tapStep(n) {
    const step = track().steps[n], now = performance.now(), { notes } = lastTap;
    if (holdsNotes()) { remember(); run('enterNotes', n); sayEntered(n); return; }
    if (lastTap.step === step && now - lastTap.at < DOUBLE) {
        lastTap = { n: -1, at: 0 };
        if (notes.length) { undoStack.pop(); step.notes = notes; refresh(); }
        return openLength(n, $$('.step')[n % STEPS]);
    }
    lastTap = { step, at: now, notes: step.notes };
    run('step', n); if (step.notes.length) sayEntered(n);
}

/* ---------- The length of a note ---------- */

/* The pad has a button for each note of a chord, to change only that one */
function openLength(n, el) {
    const { notes } = track().steps[n], names = notes.map(({ note }) => onDrums() ? DRUMS_SHORT[modulo(note - DRUM_BASE, DRUMS_SHORT.length)] : midiName(note)), chosen = () => padEntry.part ? [notes[padEntry.part - 1]] : notes;
    openPad({
        p: NOTE_LENGTH, part: 0, parts: notes.length > 1 ? ['All', ...names] : null,
        get: () => toUnit(NOTE_LENGTH, Math.max(...chosen().map(note => note.length))),
        set(v, part) { remember(); run('noteLength', n, ...notes.map((note, i) => !part || part === i + 1 ? toReal(NOTE_LENGTH, v) : note.length)); },
    }, el);
}
function pressGrip(el, event) {
    const n = +el.dataset.grip;
    el.closest('.step').setPointerCapture?.(event.pointerId);
    return { kind: 'grip', n, sheet: state.sheet, x: event.clientX, y: event.clientY, moved: false, from: track().steps[n].notes.map(note => note.length) };
}
/* The end of the note follows the cursor, in whole 16ths unless you hold Shift */
function dragGrip(held, event) {
    const notes = track().steps[held.n]?.notes; if (held.sheet !== state.sheet || notes?.length !== held.from.length) return;
    if (!held.moved && Math.abs(event.clientX - held.x) < NUDGE) return;
    if (!held.moved) { remember(); held.moved = true; }
    const place = Math.min(placeUnder(event), track().steps.length) - held.n, length = shifted(event) ? tidyLength(Math.round(place * 20) / 20) : Math.max(1, Math.round(place)), lengths = lengthened(held.from, length);
    if (lengths.every((one, i) => one === notes[i].length)) return;
    run('noteLength', held.n, ...lengths); toast(`Length ${length}`);
}
/* Which step is under the cursor, and how far into it. On a phone the steps are in two rows */
function placeUnder(event) {
    const boxes = $$('.step').map((el, i) => ({ i, box: el.getBoundingClientRect() })), away = ({ box }) => Math.abs((box.top + box.bottom) / 2 - event.clientY), near = Math.min(...boxes.map(away));
    const row = boxes.filter(one => away(one) < near + 2), { i, box } = row.findLast(one => event.clientX >= one.box.left) ?? row[0];
    return state.sheet * STEPS + i + clamp((event.clientX - box.left) / box.width);
}

/* ---------- Dragging in a cell: up and down changes it, sideways copies it along ---------- */

const NUDGE = 4;          /* pixels before a press counts as a drag */
const cellStep = el => state.sheet * STEPS + +el.dataset.col;
function whyNot(lane, step) {
    if (!step) return 'This step is past the end of the pattern';
    return lane.problem || (step.notes.length || lane.always ? '' : 'This step is off. Press it in the top row first');
}
function pressCell(el, event) {
    const id = el.dataset.lane, lane = STEP_LANES[id], n = cellStep(el), step = track().steps[n], problem = whyNot(lane, step);
    if (problem) { toast(problem); return null; }
    state.cursor = +el.dataset.col;
    const p = lane.param();
    return { kind: 'cell', id, n, el, p, from: toUnit(p, lane.read(step)), x: event.clientX, y: event.clientY, moved: false, last: n };
}
function dragCell(held, event) {
    const lane = STEP_LANES[held.id], dy = held.y - event.clientY;
    if (!held.moved && Math.max(Math.abs(dy), Math.abs(event.clientX - held.x)) < NUDGE) return;
    if (!held.moved) { remember(); held.moved = true; }
    const wanted = toReal(held.p, clamp(held.from + dy / (lane.travel?.() || 150))), value = lane.round?.(wanted) ?? wanted;
    /* A quick sweep can jump over steps, so every step on the way gets the value too */
    const to = stepUnder(held, event), way = Math.sign(to - held.last);
    for (let n = held.last; ; n += way) {
        const step = track().steps[n];
        if (!whyNot(lane, step) && lane.read(step) !== value) run('laneSet', n, held.id, value);
        if (n === to) break;
    }
    held.last = to;
}
/* Only sideways counts: the finger may be anywhere above or below its lane */
function stepUnder(held, event) {
    const row = [...held.el.parentElement.querySelectorAll(`.cell[data-lane="${held.id}"]`)].map(el => ({ el, box: el.getBoundingClientRect() })).filter(c => event.clientX >= c.box.left && event.clientX <= c.box.right);
    if (!row.length) return held.last;
    const away = c => Math.abs((c.box.top + c.box.bottom) / 2 - event.clientY);
    return cellStep(row.reduce((best, c) => away(c) < away(best) ? c : best).el);
}
/* A press without a drag: pick from a list, or type */
function typeCell({ id, n, el }) {
    if (STEP_LANES[id].pick) return STEP_LANES[id].pick(n, el);
    const lane = STEP_LANES[id], p = lane.param(), step = () => track().steps[n], set = real => { remember(); run('laneSet', n, id, real); };
    if (p.options) openMenu(el, p.options, p.options[Math.round(lane.read(step()))], (word, i) => set(i));
    else openPad({ p, get: () => toUnit(p, lane.read(step())), set: v => set(toReal(p, v)), clear: lane.clear && lockOf(step(), state.knob) && (() => run('laneClear', n, id)) }, el);
}

/* ---------- Lane names ---------- */

function pressLane(el, event) { return { kind: 'lane', at: laneTop() + +el.dataset.place, el, y: event.clientY, moved: false }; }
function dragLane(held, event) {
    if (!held.moved && Math.abs(event.clientY - held.y) < NUDGE) return;
    held.moved = true;
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest('.lanename'); if (!over) return;
    const to = laneTop() + +over.dataset.place; if (to !== held.at) { run('laneMove', held.at, to); held.at = to; }
}
function pickLane(el) {
    const place = laneTop() + +el.dataset.place, names = state.lanes.map(id => STEP_LANES[id].name);
    openMenu(el, names, names[place], (name, i) => run('lanePick', place, state.lanes[i]));
}
/* The wheel moves one lane for every short turn */
let wheeled = 0;
function wheelLanes(event) {
    wheeled = Math.sign(wheeled) === -Math.sign(event.deltaY) ? event.deltaY : wheeled + event.deltaY;
    if (Math.abs(wheeled) < 60) return;
    run('laneScroll', Math.sign(wheeled)); wheeled = 0;
}
/* Over a step in the Repeat lane the wheel sets the number: up for more. One undo takes back a whole turn of the wheel */
const wheelTurn = { sum: 0, at: -Infinity, step: null };
function wheelRepeats(el, event) {
    const lane = STEP_LANES.repeat, n = cellStep(el), step = track().steps[n], pause = event.timeStamp - wheelTurn.at, problem = whyNot(lane, step);
    if (pause > 400) Object.assign(wheelTurn, { sum: 0, step: null });
    wheelTurn.at = event.timeStamp; wheelTurn.sum -= event.deltaY;
    if (problem) { if (pause > 400) toast(problem); return; }
    if (Math.abs(wheelTurn.sum) < 40) return;
    const now = lane.read(step), next = clamp(now + Math.sign(wheelTurn.sum), REPEATS.lo, REPEATS.hi); wheelTurn.sum = 0;
    if (next === now) return;
    if (wheelTurn.step !== n) remember();
    wheelTurn.step = n; run('laneSet', n, 'repeat', next);
}
