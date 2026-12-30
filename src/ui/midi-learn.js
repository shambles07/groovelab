'use strict';
/* Learn: choose a control on the page, move one on a MIDI device, and from then on they belong together.
   A link names its control the way the page does ("dial:filter:0" is the first knob of the filter), so a knob
   works on whichever track you are on. Links are kept for each device, in midi.js. */

/** How far off a hardware knob may be and still take over, a little more than one of its 128 steps */
const CLOSE = 1.6 / 127;
/** One click of a knob that turns without end */
const CLICK = .01;
const HAND_SHOWN = 1200;
const LINKABLE_BUTTONS = '[data-do^="play:"], [data-do^="stop:"], [data-do^="record:"], [data-do^="octave:"], [data-do=link], [data-do=tap], [data-do=undo], [data-trackalt], [data-track]';
const LINKABLE = `.dial:not(.blank), .enc:not(.blank), [data-fader], .crossing:not(.free), .bpm, ${LINKABLE_BUTTONS}`;

const learn = { on: false, chosen: '' };
/** Where each hardware knob is, and whether it has hold of its control. Not saved: nobody knows where the knobs will be next time */
const hands = new Map();

/* ---------- Which control an element is ---------- */

const PANEL_OF_PAGE = { synth: 'sound', drum: 'sound', chord: 'sound' }, PANEL_OF_VARIANT = { 'env-amp': 'amp', 'env-filter': 'fenv', 'lfo-1': 'lfo1', 'lfo-2': 'lfo2' };
const panelHere = () => PANEL_OF_VARIANT[variantId()] || PANEL_OF_PAGE[pageId()] || pageId();
function controlOf(el) {
    const { dial, enc, fader, cross } = el.dataset;
    if (dial) return `dial:${dial}`;
    if (enc) return `dial:${panelHere()}:${enc}`;
    if (fader) return `fader:${fader}`;
    if (cross) return `cross:${cross}`;
    if (el.matches('.bpm')) return 'tempo:';
    const kind = ['do', 'trackalt', 'track'].find(name => el.dataset[name]);
    return `press:${kind}=${el.dataset[kind]}`;
}

/* ---------- Reading and moving a control, wherever it is and without going there ---------- */

function dialControl(id, i) {
    if (id === 'voices') return onDrums() ? null : { name: `Voices: ${VOICE_KNOBS[i].name}`, p: VOICE_KNOBS[i], value: voiceValue(i), move: v => commands.stack(VOICE_SLIDERS[i].id, toReal(VOICE_KNOBS[i], v)) };
    const dial = readDial(id, i); if (!dial) return null;
    const { p, title } = dial, panel = { sound: PAGES[track().source].name, mixer: 'Track' }[id] || PANELS[id].name || PAGES[PANELS[id].page].name;
    /* While the pattern plays, a knob may show the lock of a step. The hardware moves the setting itself, or the lock of an open step */
    const value = asPanel(id, () => p.clock ? clamp(onLanes(headSeconds())) : (editing() ? lockOf(editing(), i)?.v : null) ?? values()[i]);
    const move = v => { const { knob } = state; asPanel(id, () => { if (p.speed) state.shared.values.tape[1] = snapSpeed(v); else commands.turn(i, v - value); }); state.knob = knob; };
    return { name: `${panel}: ${title}`, p, value, move };
}
function crossControl(source, column) {
    const at = crossing(source, column), target = asPanel('grid', () => targetName(store(), store().values.columns[column])), read = () => asPanel('grid', () => editing()?.locks.matrix?.[at]?.v ?? store().values.matrix[at]);
    if (!target) return null;
    const move = v => asPanel('grid', () => { if (editing()) (editing().locks.matrix ??= [null, null, null, null])[at] = { v, glide: state.glide }; else store().values.matrix[at] = v; });
    return { name: `${SOURCE_ROWS[source].name} to ${target}`, p: AMOUNT, value: read(), move };
}
/** { name, p, value, move } of a knob or fader, or null if there is nothing to move now */
function controlNow(to) {
    const [kind, one, two] = to.split(':');
    if (kind === 'dial') return PANELS[one] ? dialControl(one, +two) : null;
    if (kind === 'cross') return crossControl(+one, +two);
    if (kind === 'fader') return { name: `Fader ${+one + 1}`, p: PAGES.mixer.variants[state.mixerView].params[0], value: state.tracks[one].values.track[0], move: v => commands.fader(+one, v) };
    if (kind === 'tempo') return { name: 'Tempo', p: TEMPO, value: toUnit(TEMPO, state.bpm), move: v => commands.tempo(toReal(TEMPO, v)) };
    return null;
}
const isPress = to => to.startsWith('press:');
/** The button on the page behind a link. Its name comes from there too */
function buttonOf(to) { const [kind, value] = to.slice(6).split(/=(.*)/s); return $(`[data-${kind}="${CSS.escape(value)}"]`); }
function pressName(to) {
    const [kind, value] = to.slice(6).split(/=(.*)/s), [what, deck] = value.split(':');
    if (kind === 'track') return `Track ${+value + 1}`;
    if (kind === 'trackalt') return `${+deck ? 'Solo' : 'Mute'} ${+what + 1}`;
    if (what === 'octave') return `Octave ${+deck > 0 ? 'up' : 'down'}`;
    return `${what[0].toUpperCase()}${what.slice(1)}${deck ? ` ${deck}` : ''}`;
}
const controlName = to => isPress(to) ? pressName(to) : controlNow(to)?.name ?? 'Not on this track';

/* ---------- Hardware that is linked ---------- */

const hardwareName = key => { const [kind, channel, number] = key.split(' '); return `${kind === 'cc' ? 'Control' : 'Note'} ${number}${channel === '0' ? '' : `, channel ${+channel + 1}`}`; };
const linkFor = (device, key) => midiSetup.devices[device]?.links.find(link => link.key === key) ?? launchLink(device, key);

/** Returns whether the message belongs to a link, and so is not for playing */
function hearLinked(device, kind, channel, number, value) {
    const isNote = kind === 0x90 || kind === 0x80; if (!isNote && (kind !== 0xb0 || number >= 120)) return false;
    const key = `${isNote ? 'note' : 'cc'} ${channel} ${number}`; if (kind === 0x80) value = 0;
    if (learn.on && learn.chosen && (value || !isNote) && (!isNote || isPress(learn.chosen))) teach(device, key);
    const link = linkFor(device, key); if (!link) return false;
    const id = `${device} ${key}`, hand = hands.get(id) || { at: null, holds: false, wrote: null, value: null, repeats: 0 }; hands.set(id, hand);
    if (isPress(link.to)) {
        /* Some buttons send only the press, each time with the same value */
        const pressed = value >= 64 && (hand.value === null || hand.value < 64 || hand.value === value); hand.value = value;
        if (pressed && !learn.on) { via = 'midi'; buttonOf(link.to)?.click(); }
        return true;
    }
    guessKind(link, hand, value);
    const waits = waiting.get(id) || { device, link, hand, by: 0, at: null }; waiting.set(id, waits);
    if (link.kind === 'plain') waits.at = value / 127; else waits.by += clicksOf(link.kind, value);
    moveSoon();
    return true;
}

/* Knobs without end do not send where they are, but how far they were turned, in one of three ways. An ordinary knob
   never sends the same value again and again, so three in a row give one away. That is only looked at in a new link */
const ENDLESS = { twos: v => v < 64 ? v : v - 128, offset: v => v - 64, sign: v => v < 64 ? v : 64 - v };
const clicksOf = (kind, value) => ENDLESS[kind](value), NEW_FOR = 24;
function guessKind(link, hand, value) {
    if (link.fixed) return;
    hand.repeats = hand.value === value ? hand.repeats + 1 : 0; hand.value = value;
    if (link.kind === 'twos' && value > 64 && value < 80 || link.kind === 'offset' && value < 16) { link.kind = 'sign'; saveMidi(); }
    if (link.kind !== 'plain' || !(link.fresh > 0)) return;
    link.fresh--;
    if (hand.repeats < 2) return;
    if (value && value < 8 || value > 120) link.kind = 'twos'; else if (value > 56 && value < 72 && value !== 64) link.kind = 'offset'; else return;
    saveMidi(); refresh();
}

/* A knob can send hundreds of messages a second. What they add up to is done once for each picture, or at once on a hidden page, which draws none */
const waiting = new Map(); let movingSoon = 0;
function moveSoon() { if (document.hidden) moveControls(); else movingSoon ||= requestAnimationFrame(moveControls); }
function moveControls() {
    cancelAnimationFrame(movingSoon); movingSoon = 0;
    const list = [...waiting.values()]; waiting.clear(); if (learn.on) return;
    via = 'midi';
    for (const { device, link, hand, by, at } of list) {
        const control = controlNow(link.to); if (!control) continue;
        const wanted = at === null ? clamp(control.value + by * (control.p.step ? Math.min(CLICK, control.p.step / (control.p.hi - control.p.lo)) : CLICK)) : at;
        if (at !== null && !takesOver(hand, at, control.value)) { showHand(link.to, at, control); showOnLaunch(device, control.name, `Move ${at < control.value ? 'up' : 'down'} to ${print(control.p, control.value)}`); continue; }
        rememberScroll(); control.move(wanted); hand.wrote = controlNow(link.to)?.value ?? null; log('control', [control.name, wanted]);
        const now = controlNow(link.to); if (!now) continue;
        showOnLaunch(device, now.name, print(now.p, now.value)); if (!isVisible(link.to)) toast(`${now.name} ${print(now.p, now.value)}`);
    }
    saveSoon(); refresh();
}
/** Nothing jumps: a knob that stands somewhere else than its control first has to reach it. "at" is where the hardware is, "value" the control */
function takesOver(hand, at, value) {
    const before = hand.at; hand.at = at;
    if (hand.holds && hand.wrote !== null && Math.abs(hand.wrote - value) < 1e-6) return true;
    hand.holds = Math.abs(at - value) <= CLOSE || before !== null && (before - value) * (at - value) <= 0;
    return hand.holds;
}

const elementOf = to => $$(LINKABLE).find(el => el.offsetWidth && controlOf(el) === to);
const isVisible = to => !!elementOf(to);
/** A dot on the ring shows where the hardware is, until it has reached the control */
function showHand(to, at, { name, p, value }) {
    toast(`${name}: turn ${at < value ? 'up' : 'down'} to ${print(p, value)} to take over`);
    const el = elementOf(to); if (!el?.matches('.dial, .enc')) return;
    el.style.setProperty('--hand', `${Math.round(at * 270 - 135)}deg`); el.classList.add('offhand');
    clearTimeout(el.handTimer); el.handTimer = setTimeout(() => el.classList.remove('offhand'), HAND_SHOWN);
}

/* ---------- Learning ---------- */

/** One hardware control has one job, and one control on the page has one knob on each device */
function teach(device, key) {
    /* No need to guess about hardware we know */
    const endlessOnLaunch = (...at) => { const link = launchLink(...at); return link && { kind: link.kind, fixed: true }; };
    const setup = deviceSetup(device), to = learn.chosen, known = linkFor(device, key); if (known?.to === to) return;
    setup.links = [...setup.links.filter(link => link.key !== key && link.to !== to), { key, to, ...endlessOnLaunch(device, key) ?? { kind: 'plain', fresh: NEW_FOR } }];
    hands.delete(`${device} ${key}`); saveMidi(); log('learn', [to, key]); refresh();
}
const linksTo = to => midiDevices().flatMap(device => (midiSetup.devices[device]?.links || []).filter(link => link.to === to).map(link => ({ device, ...link })));

const learnCommands = {
    learn() { learn.on = !learn.on; learn.chosen = ''; if (learn.on) { drawer = { id: '' }; connectMidi(); } },
    forget(device, key) { const setup = deviceSetup(device); setup.links = setup.links.filter(link => link.key !== key); saveMidi(); },
    forgetChosen() { linksTo(learn.chosen).forEach(({ device, key }) => commands.forget(device, key)); },
    /** For when the guess was wrong: from a knob with a position to one without end, in its three ways */
    knobKind(device, key) { const link = linkFor(device, key), kinds = ['plain', ...Object.keys(ENDLESS)]; link.kind = kinds[(kinds.indexOf(link.kind) + 1) % kinds.length]; link.fresh = 0; saveMidi(); },
};
/* While learning, a press on a control chooses it and does nothing else */
for (const type of ['pointerdown', 'click', 'dblclick']) addEventListener(type, event => {
    const el = learn.on && event.target.closest?.(LINKABLE); if (!el) return;
    event.stopImmediatePropagation(); event.preventDefault();
    if (type === 'pointerdown' || event.detail === 0) { learn.chosen = controlOf(el); refresh(); }
}, true);

const learnHtml = () => '<span id="learnwords" role="status"></span><button class="alt" data-do="forgetChosen"><span>Unlink</span></button><button class="alt" data-do="learn"><span>Done</span></button>';
function paintLearn() {
    body.classList.toggle('learning', learn.on);
    $$('.linkable').forEach(el => { el.classList.remove('linkable', 'linked', 'chosenlink'); delete el.dataset.linked; });
    if (!learn.on) return;
    const linked = new Map(midiDevices().flatMap(device => (midiSetup.devices[device]?.links || []).map(({ to, key }) => [to, key.split(' ')[2]])));
    $$(LINKABLE).forEach(el => {
        const to = controlOf(el); el.classList.add('linkable'); el.classList.toggle('chosenlink', to === learn.chosen);
        if (linked.has(to)) { el.classList.add('linked'); el.dataset.linked = linked.get(to); }
    });
    const links = learn.chosen ? linksTo(learn.chosen) : [];
    $('#learnwords').textContent = !midiDevices().length ? 'No MIDI device yet. Plug one in' : !learn.chosen ? 'Click a knob, fader or button here'
        : links.length ? `${controlName(learn.chosen)} is linked to ${links.map(({ key, device }) => `${hardwareName(key)} on ${device}`).join(' and ')}. Click the next one`
        : `${controlName(learn.chosen)}: now ${isPress(learn.chosen) ? 'press a button' : 'turn a knob'} on your device`;
    $('[data-do=forgetChosen]').hidden = !links.length;
}
const KIND_NAMES = { plain: 'Knob', twos: 'Endless 1', offset: 'Endless 2', sign: 'Endless 3' };
function paintLinks() {
    $('#linklist').innerHTML = midiDevices().flatMap(device => (midiSetup.devices[device]?.links || []).map(({ key, to, kind }) => {
        const own = `data-device="${safeText(device)}" data-key="${key}"`;
        return `<div class="line"><span>${controlName(to)}</span><span class="dim">${hardwareName(key)}</span>${isPress(to) ? '' : `<button class="chip" data-hardware="knobKind" ${own} data-title="${KIND_NAMES[kind]}" data-about="Change this if the control jumps or runs the wrong way. Endless is for knobs that turn round and round">${KIND_NAMES[kind]}</button>`}<button class="chip" data-hardware="forget" ${own} aria-label="Unlink ${controlName(to)}">${ICONS.close}</button></div>`;
    })).join('');
}
/** The buttons of the MIDI drawer that belong to one device */
function clickMidi({ dataset: { hardware: what, device, key } }) { if (!device) return false; run(what, device, ...(key ? [key] : [])); return true; }
