'use strict';
/* The large layout, for windows with room to spare. Sound, filter, drive, envelopes and LFOs are all
   on one page, and zooming out makes room for more.

   A panel shows the knobs of one page of the small layout. The first press on a panel goes to that page,
   so locks, undo, typing and the computer keys work the same in both layouts. Steps, tape, mixer and
   keyboard are the same elements in both; here they only get another place. */

const PANELS = {
    sound: { page: 'sound', pill: true, screen: 'sound' }, filter: { page: 'filter', pill: true, screen: 'filter' }, drive: { page: 'drive', pill: true, screen: 'drive' },
    voices: { name: 'Voices', screen: 'voices' },
    amp: { page: 'envelope', variant: 'env-amp', name: 'Volume envelope', screen: 'envelope' }, fenv: { page: 'envelope', variant: 'env-filter', name: 'Filter envelope', screen: 'envelope' },
    lfo1: { page: 'motion', variant: 'lfo-1', name: 'LFO 1', screen: 'lfo' }, lfo2: { page: 'motion', variant: 'lfo-2', name: 'LFO 2', screen: 'lfo' },
    fx1: { page: 'fx1', pill: true, screen: 'fx' }, fx2: { page: 'fx2', pill: true, screen: 'fx' },
    tape: { mode: 'tape', page: 'sound', name: 'Tape' }, mixer: { mode: 'mixer', page: 'sound', name: 'Track' }, sends: { page: 'sends', name: 'Sends' },
    grid: { page: 'motion', hidden: true },
};
const DIAL_PANELS = Object.keys(PANELS).filter(id => !PANELS[id].hidden);

/* ---------- Where everything goes. A row is its height, then how many of the 60 columns each part gets ---------- */

const DESK_COLUMNS = 60;
/* The parts that both layouts share */
const SHARED_PARTS = { seq: '.seq', lanes: '#lanes', strips: '.strips', sendpage: '.sendpage', matrix: '.matrixbox', drums: '.drumgrid', octaves: '#octaves', keys: '.keys', inputs: '#inputs', pages: '.pages', notes: '#notes' };
const ENVELOPES = { amp: 15, fenv: 15, lfo1: 15, lfo2: 15 };
const DESKS = {
    big: { above: 0, rows: [[22.5, { sound: 20, filter: 20, drive: 20 }], [21.5, ENVELOPES], [14.5, 'view']] },
    middle: { above: .6, rows: [[22, { sound: 16, filter: 16, drive: 16, voices: 12 }], [21, ENVELOPES], [21, { matrix: 18, fx1: 10, fx2: 10, mixer: 7, strips: 15 }], [15, 'view']] },
    small: { above: 0, rows: [[21, { sound: 11, filter: 11, drive: 11, voices: 9, fx1: 9, fx2: 9 }], [20, { amp: 11, fenv: 11, lfo1: 11, lfo2: 11, matrix: 16 }], [31, 'view', { drums: 28 }], [19, { tape: 7, lanes: 25, mixer: 6, strips: 22 }]] },
};
const KEY_ROW = { octaves: 5, keys: 38, inputs: 5, pages: 4, notes: 8 };
/* Lanes of tape and faders need more height than steps do. Then the small screens above give some */
const TALL_VIEWS = { tape: 20, mixer: 20 };
/* What can stand in the place of the steps */
const VIEWS = { steps: { seq: 60 }, tape: { tape: 14, lanes: 46 }, mixer: { mixer: 12, strips: 48 }, fx: { fx1: 30, fx2: 30 }, sends: { sends: 14, sendpage: 46 } };
/* One em at full size fits this many across and down */
const DESK_SIZE = [134, 76], SMALLEST_LETTERS = 11.2, TINIEST_LETTERS = 6.5, LARGE_WINDOW = [1400, 740];

const desk = { size: 'big', zoom: 1, base: 12, view: 'steps', shown: {}, screens: {}, arranged: '', painted: {} };
const large = () => body.classList.contains('large');
const wantsLarge = () => state.layout === 'large' ? innerWidth >= 900 : state.layout === 'auto' && innerWidth >= LARGE_WINDOW[0] && innerHeight >= LARGE_WINDOW[1];
/** Until you choose a zoom, as much fits on the page as leaves the letters easy to read */
const deskZoom = base => state.deskZoom ?? ([.5, .75].find(zoom => base * zoom >= SMALLEST_LETTERS) ?? 1);
const sizeAt = zoom => zoom > .85 ? 'big' : zoom > .65 ? 'middle' : 'small';
const inRows = id => DESKS[desk.size].rows.some(row => row.some(part => part[id]));
function fitDesk(w, h) {
    desk.base = Math.min(w / DESK_SIZE[0], h / DESK_SIZE[1]); desk.zoom = deskZoom(desk.base); desk.size = sizeAt(desk.zoom);
    device.style.fontSize = `${desk.base * desk.zoom}px`; body.dataset.desk = desk.size; device.style.setProperty('--em', device.style.fontSize);
}
/** Smaller parts leave room for more of them. Letters stay large enough to read */
function zoomDesk(by) {
    const next = clamp(Math.round((desk.zoom + by) * 10) / 10, .4, 1);
    if (by < 0 && desk.base * next < TINIEST_LETTERS) { toast('Smaller than this is hard to read in this window'); return; }
    state.deskZoom = next; toast(`Zoom ${Math.round(next * 100)}%`);
}
/** Which part stands in the place of the steps. Only a button for it changes that; turning a knob elsewhere does not */
function followView(name, [id], before) {
    if (name === 'mode') desk.view = /^(tape|mixer)$/.test(id) ? id : 'steps';
    const page = name === 'sends' && !id ? 'sends' : name === 'page' ? id : '', view = page === 'sends' ? page : /^fx/.test(page) ? 'fx' : '';
    /* A second press on the chord screen brings the sound back, and on an effect the steps */
    if (large() && page === 'chord' && before.endsWith(' chord')) state.page = 'sound';
    if (view) desk.view = before === `${view} ${page}` ? 'steps' : view;
}
/** The mode, or the effects or sends, unless they have a place of their own already */
function deskView() {
    const part = { tape: 'lanes', mixer: 'strips', fx: 'fx1' }[desk.view];
    return part && inRows(part) ? 'steps' : desk.view;
}
/** Whether a part of the page can be seen. Each layout knows it in its own way */
const inView = mode => large() ? !!$(`.device > .${mode === 'sends' ? 'sendpage' : mode}.placed, .bay > .${{ tape: 'lanes', mixer: 'strips', sends: 'sendpage' }[mode]}.placed`) : pageId() === mode;
/** Whether a drawer has its own place on the page now */
const inPlace = id => large() && !!$(`[data-drawer="${id}"]`)?.classList.contains('placed');

function placePart(el, row, from, wide) { el.classList.add('placed'); el.style.gridArea = `${row} / ${from} / span 1 / span ${wide}`; }
/** Gives every part its place, or takes the places away for the small layout */
function arrangeDesk() {
    const key = large() ? `${desk.size} ${deskView()} ${state.mini} ${device.style.width} ${device.style.height} ${device.style.fontSize}` : '';
    if (key === desk.arranged) return;
    desk.arranged = key; desk.painted = {};
    const parts = { ...SHARED_PARTS, ...Object.fromEntries(DIAL_PANELS.map(id => [id, `[data-panel="${id}"]`])) };
    for (const selector of Object.values(parts)) { const el = $(selector); el.classList.remove('placed', 'flat'); el.style.gridArea = ''; }
    if (!key) { device.style.gridTemplateRows = ''; return; }
    const { rows } = DESKS[desk.size];
    const put = (list, row, from = 1, room = DESK_COLUMNS) => {
        const total = Object.values(list).reduce((a, b) => a + b);
        for (const [id, weight] of Object.entries(list)) { const wide = Math.round(weight / total * room); placePart($(parts[id]), row, from, wide); from += wide; }
    };
    rows.forEach(([, list, beside], i) => {
        if (list !== 'view') { put(list, i + 2); return; }
        const taken = beside ? Object.values(beside)[0] : 0;
        if (beside) put(beside, i + 2, 1, taken);
        put(VIEWS[deskView()], i + 2, taken + 1, DESK_COLUMNS - taken);
        for (const id of Object.keys(VIEWS[deskView()])) if (id in PANELS) $(parts[id]).classList.add('flat');
    });
    put(KEY_ROW, rows.length + 2);
    device.style.gridTemplateRows = `8.4em ${rows.map(([high, list]) => `minmax(0, ${list === 'view' && TALL_VIEWS[deskView()] || high}fr)`).join(' ')} ${state.mini ? '4.6em' : 'minmax(0, 10fr)'}`;
    /* The browser says when a screen gets another size, so that painting never has to measure */
    if (!desk.sizes) { desk.sizes = new ResizeObserver(list => { for (const { target, contentRect: { width, height } } of list) desk.screens[target.closest('.panel').dataset.panel] = [width, height]; wake(); }); $$('.panel .screen').forEach(el => desk.sizes.observe(el)); }
}

/* ---------- Reading and turning the knobs of a panel ---------- */

let panelNow = null;
/** Does some work as if the page of this panel were open */
function asPanel(id, work) {
    const { page, variant: fixed, mode } = PANELS[id], { mode: wasMode, page: wasPage } = state, wasPanel = panelNow, t = track(), kept = t.variant[page];
    panelNow = id; state.mode = mode ?? t.source; state.page = id === 'sound' && wasPage === 'chord' ? 'chord' : page;
    if (fixed) t.variant[page] = fixed;
    try { return work(); } finally { panelNow = wasPanel; state.mode = wasMode; state.page = wasPage; if (fixed) t.variant[page] = kept; }
}
/** Goes to the page of a panel. What stands in the place of the steps stays there */
function focusPanel(id) {
    const { page, variant: fixed, mode } = PANELS[id]; if (!page) return;
    state.mode = mode ?? track().source; if (id !== 'sound' || state.page !== 'chord') state.page = page;
    if (fixed) track().variant[page] = fixed;
}
const inFocus = id => { const { page, variant: fixed, mode } = PANELS[id]; return !!page && (mode ? state.mode === mode : state.mode === track().source && (state.page === page || id === 'sound' && state.page === 'chord') && (!fixed || track().variant[page] === fixed)); };

/* The voices have no page of their own. These make their settings look like knobs */
const VOICE_KNOBS = VOICE_SLIDERS.map(({ id, name, lo, hi }) => stepped(name, lo, hi, 1, { detune: 'cents', spread: '%' }[id] || '', (newStack()[id] - lo) / (hi - lo)));
const voiceValue = i => { const { id } = VOICE_SLIDERS[i]; return toUnit(VOICE_KNOBS[i], id === 'unison' ? stackedOn(track().stack) : track().stack[id]); };
const voiceRaw = { key: '', at: 0 };
const voiceDials = {
    knob() {},
    turn(i, by) {
        const { id } = VOICE_SLIDERS[i], key = `${state.lead} ${id}`, now = voiceValue(i);
        /* Whole numbers only, so that slow turning adds up */
        if (voiceRaw.key !== key || Math.abs(voiceRaw.at - now) > .6 / (VOICE_KNOBS[i].hi - VOICE_KNOBS[i].lo)) Object.assign(voiceRaw, { key, at: now });
        voiceRaw.at = clamp(voiceRaw.at + by); commands.stack(id, toReal(VOICE_KNOBS[i], voiceRaw.at));
    },
    set(i, value) { if (value === null) return; remember(); commands.stack(VOICE_SLIDERS[i].id, toReal(VOICE_KNOBS[i], value)); },
    reset(i) { voiceDials.set(i, VOICE_KNOBS[i].start); },
};
/* ---------- The picture of the filter is a pad ---------- */

const FILTER_PAD = 'Drag across for the cutoff, up and down for the resonance';
/** The picture under this element if it is that of the filter, and how to get from the window into it */
function filterScreen(target) {
    if (large()) { const el = target.closest('[data-panel=filter] .screen'), box = el?.getBoundingClientRect(); return el && { place: event => [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height] }; }
    if (pageId() !== 'filter' || !target.closest('#picture')) return null;
    const matrix = $('#art').firstElementChild.getScreenCTM().inverse(), [x, y, w, h] = BOX;
    return { place(event) { const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix); return [(at.x - x) / w, (at.y - y) / h]; } };
}
function dragFilter(held, event) { const [across, down] = held.place(event); run('filterPad', clamp(across), resonanceFrom(down)); }

/* ---------- Windows that open can be dragged out of the way ---------- */

/** True from the moment a press has moved a window until the next press, so that letting go of a button presses nothing */
let movedWindow = false;
/** Every press starts here. Sliders, text and lists that scroll keep their own drag */
const windowAt = target => { movedWindow = false; return target.closest('input, .linklist, .hits, .crossing, .placed') ? null : target.closest('.drawer.open, #menu.open, #pad.open'); };
function pressWindow(el, event) {
    const [x = 0, y = 0] = el.style.translate.split(' ').map(parseFloat).map(v => v || 0), box = el.getBoundingClientRect(), home = device.getBoundingClientRect();
    const room = { left: Math.min(0, home.left - box.left), right: Math.max(0, home.right - box.right), top: Math.min(0, home.top - box.top), bottom: Math.max(0, home.bottom - box.bottom) };
    return { kind: 'window', el, x, y, fromX: event.clientX, fromY: event.clientY, room };
}
function dragWindow({ el, x, y, fromX, fromY, room }, event) {
    const across = event.clientX - fromX, down = event.clientY - fromY;
    if (!movedWindow && Math.hypot(across, down) < 6) return;
    movedWindow = true; clearTimeout(holdTimer); hideTip();
    el.style.translate = `${x + clamp(across, room.left, room.right)}px ${y + clamp(down, room.top, room.bottom)}px`;
}
addEventListener('resize', () => $$('.drawer, #menu, #pad').forEach(el => { el.style.translate = ''; }));

/** Everything a dial shows, and what typing in it needs */
function readDial(id, i) {
    if (id === 'voices') return onDrums() ? null : { p: VOICE_KNOBS[i], value: voiceValue(i), text: print(VOICE_KNOBS[i], voiceValue(i)).trim(), title: VOICE_KNOBS[i].name };
    return asPanel(id, () => {
        const p = paramAt(i); if (!p) return null;
        const value = shownValue(i), text = p.clock ? tapePlace(tapeKnobs()[0]) : loopWords(i) || (p.speed && speedName()) || print(p, value);
        const title = id === 'mixer' && i >= 2 ? `FX ${i - 1}` : id === 'sends' ? ['FX 1', 'FX 2', 'All 1', 'All 2'][i] : p.send ? 'Send' : p.name;
        return { p, value, text, title, alt: p.alt ? alts()[i] : 0, locked: !!editing() && !!lockOf(editing(), i) };
    });
}
const deskCommands = {
    /** Any command that takes a knob, for a knob of this panel */
    dial(id, what, ...args) {
        if (id === 'voices') { voiceDials[what]?.(...args); return; }
        if (id !== 'grid') focusPanel(id);
        const { knob } = state; asPanel(id, () => commands[what](...args)); if (id === 'grid') state.knob = knob;
    },
    /** Both knobs of the filter at once, from 0 to 1. With a step open, for that step */
    filterPad(cutoff, resonance) {
        focusPanel('filter');
        asPanel('filter', () => [cutoff, resonance].forEach((v, i) => commands.turn(i, v - ((editing() && lockOf(editing(), i)?.v) ?? values()[i]))));
    },
    pill(id) { if (drawer.id === 'browse' && !inFocus(id)) drawer = { id: '' }; focusPanel(id); commands.drawer('browse', true); },
    layout(kind) { state.layout = kind; },
    fullscreen() {
        const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
        request?.catch(() => toast('This browser does not allow full screen here'));
    },
};

/* ---------- Building ---------- */

/** A knob with nine soft corners. Its arc says how far it is turned */
const flower = loop(108, k => 34 + 2.4 * Math.cos(k * TAU * 9));
const flowerKnob = () => `<svg viewBox="0 0 120 120" fill="none" stroke-linecap="round"><path class="track" d="${sweep(50, 135, 405)}"/><path class="fill"/><path class="shade" d="${flower}" transform="translate(60 65) scale(1.08)"/><g class="turn"><path class="disc" d="${flower}" transform="translate(60 60) scale(1.08)"/><path class="mark" d="M60 32V44"/></g></svg>`;
const dialHtml = (id, i) => `<div class="dial" data-dial="${id}:${i}" style="--c:${C(i)}"><div class="knob" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100">${flowerKnob()}${hint(KNOB_KEYS[i])}</div><button class="alt" hidden></button><div class="value"><button data-snap="-1" aria-label="Down" hidden>${ICONS.left}</button><button class="val"></button><button data-snap="1" aria-label="Up" hidden>${ICONS.right}</button></div><span class="name"></span></div>`;
const panelHtml = id => { const { name = '', pill, screen } = PANELS[id]; return `<section class="panel tint-${id} ${screen ? '' : 'square'}" data-panel="${id}"><header><h2>${name}</h2><span class="chips"></span>${pill ? `<button class="pill what" data-pill="${id}"><span></span>${ICONS.down}</button>` : ''}</header><div class="inside">${screen ? `<div class="screen" ${id === 'filter' ? `data-title="Cutoff and resonance" data-about="${FILTER_PAD}"` : ''}><svg aria-hidden="true"></svg></div>` : ''}<div class="dials">${range(4).map(i => dialHtml(id, i)).join('')}</div></div></section>`; };
const deskHtml = () => DIAL_PANELS.map(panelHtml).join('');

/* ---------- Painting ---------- */

const isCurve = p => p?.alt?.states[0] === CURVES[0];
const CHIP_WORDS = { Fixed: 'Cutoff fixed', Follow: 'Follows keys' };
/** "Free" alone does not say what is free, so the LFOs and effects name the knob too */
const chipText = (id, { p, alt, title }) => { const word = p.alt.states[alt]; return /^(lfo|fx)/.test(id) || title === 'Strum' ? `${title} ${word.toLowerCase()}` : id === 'filter' && CHIP_WORDS[word] || word; };
/** What stands beside the picture in the small layout: choices that belong to a whole page */
function deskSwitches(id) {
    const choices = (list, chosen, action) => `<span class="toggle" role="group">${list.map(([value, name]) => `<button class="${value === chosen ? 'on' : ''}" aria-pressed="${value === chosen}" ${action(value)}><span>${name}</span></button>`).join('')}</span>`;
    if (id === 'sound' && state.page === 'chord' && !onDrums()) return choices(Object.entries(PAGES.chord.variants).map(([value, { name }]) => [value, name]), track().variant.chord, value => `data-chord="${value}"`);
    if (id === 'tape') return choices([['percent', '%'], ['fraction', '½']], state.tapeStep, value => `data-tapestep="${value}" data-title="Speed steps" data-about="${value === 'percent' ? 'Speed moves 1% at a time' : 'Speed snaps to fractions that stay in step with the pattern'}"`);
    if (id === 'sends' && onDrums()) return choices([['tracks', 'Tracks'], ['drums', 'Drums']], state.sendsView, value => `data-do="sends:${value}"`);
    if (id === 'lfo2') return `<button class="chip ${state.scope === 'xy' ? 'lit' : ''}" style="--c:${C(2)}" data-do="scope:${state.scope === 'xy' ? 'wave' : 'xy'}" data-title="X/Y" data-about="LFO 1 draws across, LFO 2 up and down">X/Y</button>`;
    return id === 'lfo1' && !inRows('matrix') ? `<button class="chip chooser ${matrixDrawer() ? 'lit' : ''}" style="--c:${C(0)}" data-do="matrix" data-title="Grid" data-about="What moves what">Grid</button>` : '';
}
function paintPanelNames(id, el) {
    const { pill } = PANELS[id]; el.classList.toggle('focus', inFocus(id));
    if (pill) asPanel(id, () => {
        const page = PAGES[pageId()], now = variant(), ready = Object.values(page.variants).filter(v => !v.later);
        $('h2', el).textContent = pageId() === 'chord' ? 'Chord' : page.name; const button = $('.pill', el); button.hidden = pageId() === 'chord'; button.disabled = ready.length < 2;
        button.dataset.title = now.name; button.dataset.about = now.about || ''; setText($('span', button), guestShown() && id === 'sound' && pageId() !== 'chord' ? guestName(editing().sound) : now.name);
    });
    if (id === 'mixer') $('h2', el).textContent = `Track ${state.lead + 1}`;
    let chips = id === 'voices' ? '' : range(4).map(i => readDial(id, i)).map((dial, i) => dial?.p.alt && !isCurve(dial.p) ? `<button class="chip ${dial.alt ? 'lit' : ''}" data-chip="${id}:${i}" style="--c:${C(i)}" data-title="${dial.title}: ${dial.p.alt.states[dial.alt]}" data-about="${dial.p.alt.about}">${chipText(id, dial)}</button>` : '').join('');
    chips += deskSwitches(id); const box = $('.chips', el); if (box.dataset.chips !== chips) { box.dataset.chips = chips; box.innerHTML = chips; }
}
function paintDialWords(el, dial, i) {
    const knob = $('.knob', el), alt = $('.alt', el), curve = isCurve(dial?.p);
    el.classList.toggle('blank', !dial); el.classList.toggle('locked', !!dial?.locked); el.classList.toggle('curved', curve); el.classList.toggle('sel', i === state.knob);
    setText($('.name', el), dial?.title || ''); $$('[data-snap]', el).forEach(b => { b.hidden = !dial?.p.snap; });
    knob.setAttribute('aria-label', dial?.title || 'Not used'); knob.dataset.title = dial?.p.name || ''; knob.dataset.about = dial ? dial.p.about || 'Drag, scroll or use the up and down arrows. Double-click to reset' : '';
    $('.val', el).dataset.title = dial ? dial.p.options ? dial.text : 'Type a value' : ''; $('.val', el).dataset.about = dial ? `From ${printReal(dial.p, dial.p.lo)} to ${printReal(dial.p, dial.p.hi)}` : '';
    alt.hidden = !curve; if (curve && alt.dataset.curve !== `${dial.alt}`) { alt.dataset.curve = dial.alt; alt.innerHTML = curveIcon(dial.alt, i === 0); alt.dataset.title = CURVES[dial.alt]; alt.dataset.about = dial.p.alt.about; alt.setAttribute('aria-label', `${dial.title}: ${CURVES[dial.alt]}`); }
}
/** After every command */
function paintDesk() {
    if (!large()) return;
    for (const id of DIAL_PANELS) {
        const el = $(`[data-panel="${id}"]`); if (!el.classList.contains('placed')) continue;
        paintPanelNames(id, el); $$('.dial', el).forEach((dial, i) => paintDialWords(dial, readDial(id, i), i));
    }
    $$('.modes [data-do]').forEach(b => { const id = b.dataset.do.slice(5), on = /^(tape|mixer)$/.test(deskView()) ? id === deskView() : id === track().source; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    runDesk(0);
}
/** With every picture of the screen. Returns whether anything still moves */
function runDesk(dt) {
    if (!large()) return false;
    let moving = false;
    const heard = live.held.size > 0 || live.levels.some(level => level > .01), ease = calm.matches || !dt ? 1 : 1 - Math.exp(-dt * 24);
    for (const id of DIAL_PANELS) {
        const el = $(`[data-panel="${id}"]`); if (!el.classList.contains('placed')) continue;
        const key = `${id} ${state.lead}`, was = desk.shown[key], dials = range(4).map(i => readDial(id, i));
        const next = dials.map((dial, i) => { const to = !dial ? 0 : dial.p.clock ? clamp(onLanes(headSeconds())) : dial.value, gap = to - (was?.[i] ?? to); if (Math.abs(gap) < .0005 || !dt) return dt || !was ? to : was[i]; moving = true; return was[i] + gap * ease; });
        desk.shown[key] = next;
        $$('.dial', el).forEach((dial, i) => {
            const look = `${next[i].toFixed(4)} ${dials[i]?.text}`; if (desk.painted[`${key} ${i}`] === look && dial.dataset.of === key && $('.val', dial).childNodes.length) return;
            desk.painted[`${key} ${i}`] = look; dial.dataset.of = key;
            $('.fill', dial).setAttribute('d', arcOf(dials[i]?.p, Math.max(.002, next[i]))); $('.turn', dial).setAttribute('transform', `rotate(${r1(-135 + next[i] * 270)} 60 60)`);
            const val = $('.val', dial); if (!$('input', val)) setText(val, dials[i]?.text ?? ''); $('.knob', dial).setAttribute('aria-valuenow', Math.round(next[i] * 100)); $('.knob', dial).setAttribute('aria-valuetext', dials[i]?.text ?? '');
        });
        const { screen } = PANELS[id]; if (screen) drawDesk(id, el, next);
    }
    /* The waves roll while there is something to hear, and rest when it is quiet */
    return moving || !calm.matches && (heard || ticking());
}
function drawDesk(id, el, values) {
    const [w, h] = desk.screens[id] || [0, 0]; if (w < 1 || h < 1) return;
    const draw = () => {
        const list = id === 'voices' ? [] : alts(), kind = PANELS[id].screen === 'fx' ? variant().kind : PANELS[id].screen;
        return DESK_SCREENS[kind](values, list, w, h, { energy: live.energy, phase: live.phase, now: kind === 'lfo' && scopeNow(), which: id === 'lfo2' ? 1 : 0 });
    };
    const picture = id === 'voices' ? draw() : asPanel(id, draw), svg = $('.screen svg', el);
    if (svg.picture !== picture) { svg.picture = picture; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.innerHTML = picture; }
}
/** A drawer opens beside the button that opened it */
function placeDrawers() {
    if (!large()) { $$('.drawer').forEach(el => { if (el.dataset.moved) { el.style.left = el.style.top = el.style.right = el.style.bottom = ''; delete el.dataset.moved; } }); return; }
    const el = drawer.id && $(`[data-drawer="${drawer.id}"]`); if (!el || el.classList.contains('placed')) return;
    const anchor = { browse: `[data-pill="${DIAL_PANELS.find(id => PANELS[id].pill && inFocus(id)) || 'sound'}"]`, presets: '[data-pill="sound"]', voices: '.trackmore', matrix: '[data-panel="lfo1"]', settings: '[data-do="settings"]', midi: '[data-do="settings"]', drumgrid: '[data-panel="amp"]' }[drawer.id] || `[data-do="drawer:${drawer.id}"]`;
    const at = $(anchor); if (!at || !at.offsetWidth) return;
    el.dataset.moved = 'true'; el.style.right = el.style.bottom = 'auto'; placeBy(el, at);
}
/** The wheel, a double click or the keyboard on a dial */
const dialOf = target => { const el = target.closest?.('.dial'); if (!el || el.classList.contains('blank')) return null; const [id, i] = el.dataset.dial.split(':'); return { id, i: +i }; };
/** The value of the chosen knob, for typing in it */
function chosenValue() {
    if (!large()) return $('.val', $$('.enc')[state.knob]);
    const id = DIAL_PANELS.find(panelId => inFocus(panelId) && $(`[data-panel="${panelId}"]`).classList.contains('placed'));
    return $('.val', $(`[data-dial="${id || 'sound'}:${state.knob}"]`));
}
function clickDesk(t) {
    const { pill, chip, chord } = t.dataset, dial = dialOf(t);
    if (chord) { run('dial', 'sound', 'variantTo', chord); return true; }
    if (pill) { run('pill', pill); return true; }
    if (chip) { const [id, i] = chip.split(':'); run('dial', id, 'alt', +i); return true; }
    if (!dial) return false;
    if (t.dataset.snap) run('dial', dial.id, 'snap', dial.i, +t.dataset.snap); else if (t.matches('.alt')) run('dial', dial.id, 'alt', dial.i); else if (t.matches('.val') && !$('input', t)) editValue(t); else return false;
    return true;
}
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement, button = $('[data-do=fullscreen]'); button.innerHTML = `${on ? ICONS.leavescreen : ICONS.fullscreen}<small>${on ? 'Leave' : 'Full'}</small>`; button.dataset.title = on ? 'Leave full screen' : 'Full screen'; button.setAttribute('aria-label', button.dataset.title); refresh(); });
if (document.fullscreenEnabled) document.documentElement.classList.add('screens');
