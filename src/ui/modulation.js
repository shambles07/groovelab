'use strict';
/* Motion: two LFOs, the scope that shows them, and the grid that says what moves what.
   Seven sources go down the side, eight targets across. Every crossing holds an amount. */

const SOURCE_ROWS = [
    { name: 'LFO 1', colour: 0, about: 'Show this LFO on the knobs and the scope' }, { name: 'LFO 2', colour: 0, about: 'Show this LFO on the knobs and the scope' },
    { name: 'Amp env', colour: 1, about: 'The envelope of the volume' }, { name: 'Filter env', colour: 1, about: 'The envelope of the filter' },
    { name: 'Keys', colour: 2, about: 'Low keys push one way, high keys the other. Middle C is zero' }, { name: 'Mod wheel', colour: 3, about: 'The wheel of a MIDI keyboard' },
    { name: 'Velo + Touch', colour: 3, about: 'How hard you hit a key, and how hard you press on after that. Click to use only one of them' },
];
const TOUCH_MODES = ['Both', 'Velocity', 'Aftertouch'];

/* What a column can move: the page and the knob. Saved work holds the place in this list, so only ever add at the
   end. "sound" is the engine, or the drum that plays */
const TARGETS = [
    null, 'pitch', ['sound', 0], ['sound', 1], ['sound', 2], ['sound', 3], ['filter', 0], ['filter', 1], ['filter', 3], ['drive', 0], ['drive', 1], ['drive', 2], ['drive', 3],
    ['track', 0], ['track', 1], ['track', 2], ['track', 3], ['env-amp', 0], ['env-amp', 1], ['env-amp', 2], ['env-amp', 3], ['env-filter', 0], ['env-filter', 1], ['env-filter', 2], ['env-filter', 3], ['lfo-1', 1], ['lfo-2', 1],
    ['fx1', 0], ['fx1', 1], ['fx1', 2], ['fx2', 0], ['fx2', 1], ['fx2', 2],
];
/* For a drum, the first knob is its pitch already */
const FIRST_COLUMNS = { synth: [1, 6, 2, 14, 3, 9, 0, 0], drum: [1, 6, 3, 14, 4, 9, 0, 0] }, GRID_COLUMNS = 8;
const newMatrix = source => ({ values: { matrix: Array(SOURCE_ROWS.length * GRID_COLUMNS).fill(.5), columns: [...FIRST_COLUMNS[source]] }, alts: { matrix: [0] } });

/** The page variant and knob behind a target of this sound, or null for pitch and nothing */
function targetPlace(sound, n) {
    if (!Array.isArray(TARGETS[n])) return null;
    const [page, knob] = TARGETS[n];
    return { id: page === 'sound' ? sound.source === 'drum' ? 'drum-0' : sound.variant.synth : sound.variant[page] ?? state.shared.variant[page] ?? page, knob };
}
function targetName(sound, n) {
    if (!TARGETS[n]) return '';
    if (TARGETS[n] === 'pitch') return 'Pitch';
    const [page, knob] = TARGETS[n], { id } = targetPlace(sound, n), { name } = Object.values(PAGES).find(p => p.variants[id]).variants[id].params[knob];
    if (page === 'filter') return ['Cutoff', 'Resonance', '', 'Filter env'][knob];
    if (page.startsWith('fx')) return `FX ${page[2]} ${name.toLowerCase()}`;
    if (page === 'drive' && knob) return `Drive ${name.toLowerCase()}`;
    if (page === 'track') return ['Volume', 'Pan', 'FX 1 send', 'FX 2 send'][knob];
    if (page.startsWith('env-')) return `${page === 'env-amp' ? 'Amp' : 'Filter'} ${name.toLowerCase()}`;
    return page.startsWith('lfo-') ? `LFO ${page.at(-1)} rate` : name;
}

/* ---------- The knobs of the page ---------- */

/* The grid is a drawer, or has its own place in the large layout. There, its amount never takes over the last knob of an LFO */
const matrixDrawer = () => drawer.id === 'matrix';
const matrixShown = () => matrixDrawer() || inPlace('matrix');
const matrixOpen = () => large() ? panelNow === 'grid' : matrixDrawer();
/** Any command of the grid. In the large layout another page can be open */
const runGrid = (what, ...args) => large() ? run('dial', 'grid', what, ...args) : run(what, ...args);
const onGrid = work => large() ? asPanel('grid', work) : work();
const crossing = (source, column) => source * GRID_COLUMNS + column;
const amountOf = v => Math.round(v * 200 - 100);
const AMOUNT = { ...signed('Amount', '%', 100), about: 'How far the chosen source moves the chosen target' };
/** While the grid is open, the last knob sets the chosen crossing. The random wave has no start, but can be smoothed */
function motionParam(i) {
    const p = variant().params[i];
    if (i === 3 && matrixOpen()) return AMOUNT;
    if (i === 2 && isRandom(shownValue(0))) return { ...p, name: 'Smooth', about: 'From steps to a flowing line' };
    return i === 1 && alts()[1] ? { ...p.synced, alt: p.alt } : p;
}
const paramAt = i => pageId() === 'motion' ? motionParam(i) : variant().params[i];
const isRandom = v => Math.round(v * (LFO_WAVES.length - 1)) === LFO_WAVES.length - 1;

/** One turn at this place of the Rate knob, in quarter notes */
function lfoBeats(position) {
    const [, beats, bars] = LFO_LENGTHS[Math.round(position * (LFO_LENGTHS.length - 1))], [count, unit] = state.signature;
    return beats || bars * count * 4 / unit;
}
/** Free and Sync read the same knob in their own way. Going from one to the other keeps the speed as close as it can */
function keepRate() {
    const list = store().values[variantId()], hz = variant().params[1], perBeat = 60 / state.bpm;
    if (!alts()[1]) { list[1] = toUnit(hz, 1 / (lfoBeats(list[1]) * perBeat)); return; }
    const wanted = 1 / toReal(hz, list[1]) / perBeat, last = LFO_LENGTHS.length - 1, off = i => Math.abs(Math.log(lfoBeats(i / last) / wanted));
    list[1] = range(last + 1).reduce((best, i) => off(i) < off(best) ? i : best) / last;
}

const matrixCommands = {
    /** Chooses a crossing. The last knob then sets it */
    cross(source, column) { state.crossing = { source, column }; state.knob = 3; if (source < 2) commands.variantTo(`lfo-${source + 1}`); },
    crossBy(rows, columns) { const { source, column } = state.crossing; commands.cross(modulo(source + rows, SOURCE_ROWS.length), modulo(column + columns, GRID_COLUMNS)); },
    column(column, target) { if (store() === guestShown()) return toast(`Part of ${guestName(editing().sound)}, the sound of this step`); remember(); store().values.columns[column] = target; commands.cross(state.crossing.source, column); },
    touchMode(n) { if (store() === guestShown()) return toast(`Part of ${guestName(editing().sound)}, the sound of this step`); remember(); store().alts.matrix[0] = n; },
    scope(kind) { state.scope = kind; },
    matrix() { if (inPlace('matrix')) return; if (pageId() !== 'motion') commands.page('motion'); commands.drawer('matrix', true); },
};
/** Every target that makes sense for this sound: a drum's own Pitch knob is the same as Pitch */
const targetChoices = () => range(TARGETS.length).filter(n => !(n === 2 && track().source === 'drum'));
function pickTarget(el) {
    const column = +el.dataset.column, sound = onGrid(store), choices = targetChoices(), names = choices.map(n => targetName(sound, n) || 'Nothing');
    openMenu(el, names, targetName(sound, sound.values.columns[column]) || 'Nothing', (_, i) => runGrid('column', column, choices[i]));
}
const pickTouch = el => openMenu(el, TOUCH_MODES, TOUCH_MODES[onGrid(store).alts.matrix[0]], (_, i) => runGrid('touchMode', i));

/* ---------- The grid ---------- */

const matrixHtml = () => `<header><h2>Modulation</h2><output id="crossingname"></output><button class="shut" data-do="drawer:matrix" aria-label="Close">${ICONS.close}</button></header>
    <div class="matrix"><i></i>${range(GRID_COLUMNS).map(c => `<button class="columnhead chooser" data-column="${c}" ${tipFor('Target', 'Click to point this column at something else', '')}></button>`).join('')}
    ${SOURCE_ROWS.map(({ name, colour, about }, s) => `<button class="rowhead chooser" data-source="${s}" data-title="${name}" data-about="${about}"><b>${name}</b><small></small></button>${range(GRID_COLUMNS).map(c => `<button class="crossing" data-cross="${s}:${c}" style="--c:${C(colour)}"><i></i><b></b></button>`).join('')}`).join('')}</div>`;

function paintMatrix() { if (matrixShown()) onGrid(drawMatrix); }
function drawMatrix() {
    const sound = store(), { source, column } = state.crossing, names = sound.values.columns.map(n => targetName(sound, n)), chosen = amountOf(shownValue(3)), size = `${chosen > 0 ? '+' : ''}${chosen}`;
    const effect = names[column] === 'Pitch' && chosen ? ` (${+(chosen * .12).toFixed(1)} semitones)` : '';
    $('#crossingname').innerHTML = names[column] ? `${SOURCE_ROWS[source].name} to ${names[column]} <b>${size}</b>${effect}` : 'Choose a target for this column first';
    $$('.columnhead').forEach((el, c) => { el.textContent = names[c] || '+'; el.classList.toggle('on', c === column); el.classList.toggle('free', !names[c]); el.setAttribute('aria-label', `Column ${c + 1}: ${names[c] || 'nothing'}`); });
    const waveName = id => LFO_WAVES[Math.round(sound.values[id][0] * (LFO_WAVES.length - 1))], notes = [waveName('lfo-1'), waveName('lfo-2'), '', '', 'Low to high', '', `${TOUCH_MODES[sound.alts.matrix[0]]} ▾`];
    $$('.rowhead').forEach((el, s) => { $('small', el).textContent = notes[s]; el.classList.toggle('on', s === source); });
    $$('.crossing').forEach((el, i) => {
        const here = i === crossing(source, column), amount = here ? chosen : amountOf(sound.values.matrix[i]), [s, c] = [Math.floor(i / names.length), i % names.length];
        el.classList.toggle('on', here); el.classList.toggle('free', !names[c]); el.setAttribute('aria-label', `${SOURCE_ROWS[s].name} to ${names[c] || 'nothing'}: ${amount}`); el.setAttribute('aria-pressed', here);
        $('b', el).textContent = amount ? `${amount > 0 ? '+' : ''}${amount}` : '';
        const bar = $('i', el); bar.style.left = `${50 + Math.min(0, amount) / 2}%`; bar.style.width = `${Math.abs(amount) / 2}%`;
    });
}

/* ---------- The scope ---------- */

/* When the last notes began on the track you see, in seconds on the audio clock */
const heardNotes = { lead: -1, last: -1, at: [] }, MOST_MARKS = 12;
const SCOPE = { x: 205, y: 138, height: 100, points: 300, turns: 2.5 };

/** The state of both LFOs now, and a way to ask for the height of a wave at any time around it, in seconds */
function scopeNow() {
    const heard = calm.matches ? null : sound.motion(state.lead), now = heard?.now ?? 0, sounds = store();
    if (heardNotes.lead !== state.lead) Object.assign(heardNotes, { lead: state.lead, last: -1, at: [] });
    if (heard && heard.serial !== heardNotes.last && heard.age >= 0) {
        heardNotes.last = heard.serial; const began = now - heard.age;
        if (began > (heardNotes.at.at(-1) ?? -1) + .02) heardNotes.at = [...heardNotes.at, began].slice(-MOST_MARKS);
    }
    const marks = heardNotes.at.map(time => time - now), idle = calm.matches ? 0 : performance.now() / 1000;
    const lfos = [1, 2].map(n => {
        const id = `lfo-${n}`, list = sounds.values[id], [, synced, mode] = sounds.alts[id], own = i => id === variantId() && !(i === 3 && matrixOpen()) ? shownValue(i) : list[i];          /* with the grid open, that knob is the amount */
        const wave = Math.round(own(0) * (LFO_WAVES.length - 1)), speed = synced ? state.bpm / 60 / lfoBeats(own(1)) : toReal(LFO_RATE, own(1)), random = isRandom(own(0));
        return { wave, speed, mode, fade: toReal(LFO_FADE, own(3)), start: random ? 0 : own(2), smooth: random ? own(2) : 0, turns: heard ? heard.turns[n - 1] : idle * speed };
    });
    return { lfos, marks, age: heard && heard.age >= 0 ? heard.age : null };
}
/** "since" is how long the note has sounded, or null when there is none */
function lfoHeight({ wave, speed, mode, fade, start, smooth, turns }, which, time, since) {
    const { waveAt, fadeAt, lengthOf, restOf } = sound.lfo, free = mode === 0 || mode === 2, along = free || since === null ? turns + time * speed : since * speed, end = lengthOf(mode, start);
    const height = !free && since !== null && along >= end ? restOf(wave, mode, start + end, smooth, which) : waveAt(wave, along + start, smooth, which);
    return height * (since === null ? 1 : fadeAt(fade, since));
}
const sinceMark = (marks, time) => { const mark = marks.findLast(m => m <= time + 1e-6); return mark === undefined ? null : time - mark; };

const beam = d => stroke(d, '#7dffb0', 13, 'opacity=".22"') + stroke(d, '#a6ffca', 4);
const markLine = x => `${stroke(`M${r1(x)} ${-SCOPE.y + 16}V${SCOPE.y - 8}`, '#ff8a66', 2.5, 'stroke-dasharray="7 7"')}<path d="M${r1(x - 9)} ${-SCOPE.y + 3}h18l-9 14z" fill="#ff8a66"/>`;

/** A wave that a note started again goes on for as long as the note sounds. When the dot has crossed the picture it goes
    back whole turns, to the same place in the wave. "passed" is how many seconds it went back: the picture shows the wave
    from there on, so the fade and the random steps stay true. One and Half come to rest, so there the dot waits at the end */
function roundAgain({ speed, mode }, age, wide) {
    if (age === null || age < wide) return { age, passed: 0 };
    const back = mode === 1 ? Math.max(1, Math.floor(wide * speed + 1e-6)) / speed : 0, passed = back ? Math.floor((age - wide) / back + 1) * back : 0;
    return { age: back ? age - passed : wide, passed };
}

/** Trig, One and Half: every note draws the same line again, so it can stand still */
function standingScope(lfo, which, { marks, age: sinceNote }) {
    /* A note that sounds longer than the last pause widens the picture, until it shows the wave alone */
    const gap = marks.length > 1 ? Math.max(marks.at(-1) - marks.at(-2), sinceNote ?? 0) : Infinity, wide = Math.min(SCOPE.turns / lfo.speed, gap * 2.2), left = -SCOPE.x + 26, across = SCOPE.x - left, x = t => left + t / wide * across, y = v => -v * SCOPE.height, { age, passed } = roundAgain(lfo, sinceNote, wide);
    const at = t => lfoHeight(lfo, which, 0, gap < wide ? t % gap : t + passed);
    const dot = age !== null ? circle(x(age), y(at(age)), 8, '#fff') : '';
    return beam(line(SCOPE.points, k => [left + k * across, y(at(k * wide * .9999))])) + range(gap < wide ? Math.floor(wide / gap) + 1 : passed ? 0 : 1).map(i => markLine(x(i * gap || 0))).join('') + dot;
}
/** Free and Hold run on: the line rolls past, and notes leave a tick below. What Hold keeps is drawn as steps */
function rollingScope(lfo, which, { marks }) {
    const wide = SCOPE.turns / lfo.speed, y = v => -v * SCOPE.height, time = k => (k - 1) * wide, holds = lfo.mode === 2;
    /* Too fast to follow with the eye: slow the picture down, but not the sound */
    const fast = lfo.speed > 4, shown = fast ? { ...lfo, turns: lfo.turns / lfo.speed * 1.5 } : lfo, since = t => fast ? null : sinceMark(marks, t);
    const wave = line(SCOPE.points, k => [(k * 2 - 1) * SCOPE.x, y(lfoHeight(shown, which, time(k), holds ? null : since(time(k))))]);
    const held = holds && !fast && line(SCOPE.points, k => { const s = since(time(k)); return [(k * 2 - 1) * SCOPE.x, s === null ? 0 : y(lfoHeight(lfo, which, time(k) - s, s))]; });
    return (holds ? stroke(wave, '#7dffb0', 3, 'opacity=".4" stroke-dasharray="3 9"') + (held ? beam(held) : '') : beam(wave))
        + (fast ? '' : marks.filter(m => m > -wide).map(m => rect((1 + m / wide) * 2 * SCOPE.x - SCOPE.x - 2.5, SCOPE.y - 20, 5, 20, '#ff8a66')).join('')) + stroke(`M${SCOPE.x - 40} ${-SCOPE.y + 14}l9 9-9 9M${SCOPE.x - 26} ${-SCOPE.y + 14}l9 9-9 9`, '#a6ffca', 3);
}
/** LFO 1 goes across, LFO 2 up and down. Rates that fit together close into a figure */
function figureScope({ lfos, marks, age }) {
    const [slow, fast] = lfos.map(l => l.speed).sort((a, b) => a - b), long = Math.min(6 / slow, 40 / fast), since = t => sinceMark(marks, t), size = SCOPE.height * 1.15;
    const at = t => [lfoHeight(lfos[0], 0, t, since(t)) * size, -lfoHeight(lfos[1], 1, t, since(t)) * size], still = age === null && calm.matches;
    return beam(line(900, k => at((k - 1) * long))) + (fast < 5 && !still ? circle(...at(0), 8, '#fff') : '');
}
ART.motion = () => {
    const now = scopeNow(), which = variantId() === 'lfo-2' ? 1 : 0, lfo = now.lfos[which], { x, y } = SCOPE;
    const lines = range(7).map(i => `M${r1((i - 3) * x / 3.5)} ${-y}V${y}`).join('') + [-.5, 0, .5].map(k => `M${-x} ${k * y * 1.45}H${x}`).join('');
    return `<rect x="${-x - 7}" y="${-y - 7}" width="${x * 2 + 14}" height="${y * 2 + 14}" rx="30" fill="#07130d" stroke="#3a3d42" stroke-width="7"/><svg x="${-x}" y="${-y}" width="${x * 2}" height="${y * 2}" viewBox="${-x} ${-y} ${x * 2} ${y * 2}">${stroke(lines, '#1d3a2b', 2)}${state.scope === 'xy' ? figureScope(now) : lfo.mode === 0 || lfo.mode === 2 ? rollingScope(lfo, which, now) : standingScope(lfo, which, now)}</svg>`;
};
/** The four buttons beside the scope */
const motionSlot = () => `<div class="toggle four" role="group" aria-label="Motion">${[
    ['data-do="variantTo:lfo-1"', 'LFO 1', '', variantId() === 'lfo-1' && state.scope !== 'xy'], ['data-do="variantTo:lfo-2"', 'LFO 2', '', variantId() === 'lfo-2' && state.scope !== 'xy'],
    ['data-do="drawer:matrix"', 'Grid', 'What moves what', matrixOpen()], [`data-do="scope:${state.scope === 'xy' ? 'wave' : 'xy'}"`, 'X/Y', 'LFO 1 draws across, LFO 2 up and down', state.scope === 'xy'],
].map(([action, name, about, on]) => `<button class="${on ? 'on' : ''}${name === 'Grid' ? ' chooser' : ''}" aria-pressed="${on}" ${action} data-title="${name}" data-about="${about}"><span>${name}</span></button>`).join('')}</div>`;
