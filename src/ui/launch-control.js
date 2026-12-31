'use strict';
/* A ready-made layout for the Launch Control XL MK3. It works as soon as the device is plugged in:

       24 knobs     sound and filter, drive and voices, both envelopes, as on the page
       8 faders     six track levels, then how much of the chosen track goes to FX 1 and FX 2
       16 buttons   the steps. Hold one and turn a knob to change only that step
       the rest     track, play, record, and Shift with Page for the next 16 steps

   Its knobs and faders are links like those of Learn, so a link of your own takes their place.
   The messages are from Novation's programmer's reference guide, version 1.0. */

const LAUNCH_NAME = /lcxl ?3|launch control xl ?(mk ?)?3/i;
/** The device has several ports. The one for programs is called DAW on a Mac, and is the second one on Windows */
const isLaunchPort = ({ name }) => LAUNCH_NAME.test(name) && /\bdaw\b|^midi(in|out)2\b/i.test(name);
/** The MIDI drawer has one line for it, not one for each port, unless you linked something yourself */
const isHiddenPort = name => isLaunchPort({ name }) && !midiSetup.devices[name]?.links.length;

/* Channels count from 0 here: knobs and faders are on 15, buttons on 0, and what the device can do on 6 */
const LAUNCH = { surface: 15, buttons: 0, features: 6, touch: 14 };
const LAUNCH_AT = { fader: 5, knob: 13, turned: 77, step: 37, shift: 63, mode: 30, trackBack: 103, trackOn: 102, pageUp: 106, pageDown: 107, play: 116, record: 118 };
/** Three rows of eight knobs, as two panels of four each */
const LAUNCH_KNOBS = [['sound', 'filter'], ['drive', 'voices'], ['amp', 'fenv']].flat().flatMap(panel => range(4).map(i => `dial:${panel}:${i}`));
const LAUNCH_FADERS = [...range(TRACKS).map(i => `fader:${i}`), 'dial:mixer:2', 'dial:mixer:3'];
const launchLinks = new Map([
    ...LAUNCH_KNOBS.map((to, i) => [`cc ${LAUNCH.surface} ${LAUNCH_AT.turned + i}`, { to, kind: 'offset', fixed: true }]),
    ...LAUNCH_FADERS.map((to, i) => [`cc ${LAUNCH.surface} ${LAUNCH_AT.fader + i}`, { to, kind: 'plain', fixed: true }]),
]);

/** "step" is the button that is held, or -1. "sent" is what each light shows, "words" what the screen shows */
const launch = { input: '', output: null, shift: false, step: -1, sent: new Map(), words: '' };
const launchWanted = () => midiSetup.launch !== false;
/** The job a knob or fader of it has, unless you gave it another */
const launchLink = (device, key) => device && device === launch.input ? launchLinks.get(key) : undefined;

/* ---------- Taking over the device, and giving it back ---------- */

const launchSend = (...message) => { try { launch.output?.send(message); } catch { /* unplugged just now */ } };
const launchFeature = (number, value) => launchSend(0xb0 | LAUNCH.features, number, value);
const launchProgram = on => launchSend(0x9f, 12, on ? 127 : 0);
/** Runs whenever something is plugged in or out, or the layout is switched */
function setUpLaunch() {
    const input = midiInputs().find(isLaunchPort), output = midiOutputs().find(isLaunchPort), wanted = launchWanted() && input && output;
    if (wanted && launch.output === output) return;
    leaveLaunch(); if (!wanted) return;
    Object.assign(launch, { input: input.name, output });
    launchProgram(true);
    [69, 72, 73].forEach(row => launchFeature(row, 127));          /* its three rows of knobs say how far they turn, not where they are */
    launchFeature(70, 0);          /* humdrum already waits for a fader to reach the value */
    launchFeature(LAUNCH_AT.mode, 2);
    /* Its own pop-ups would show numbers in place of names */
    if (hasLaunchScreen()) range(32).forEach(i => launchWrite(4, LAUNCH_AT.fader + i, 4));
    paintLaunch();
}
function leaveLaunch() {
    if (launch.step >= 0) releaseStep();
    if (launch.output) launchProgram(false);
    Object.assign(launch, { input: '', output: null, shift: false, step: -1, words: '' }); launch.sent.clear();
}
addEventListener('pagehide', leaveLaunch);
addEventListener('pageshow', () => { if (midi.access) setUpLaunch(); });

/* ---------- Listening ---------- */

/** Returns whether the message is dealt with. Knobs and faders go on to the links in midi-learn.js */
function hearLaunch(device, kind, channel, number, value) {
    if (device !== launch.input || learn.on || midiSetup.devices[device]?.links.some(link => link.key === `cc ${channel} ${number}`)) return false;
    if (kind !== 0xb0 || channel === LAUNCH.touch) return true;
    if (channel === LAUNCH.surface) {
        if (number >= LAUNCH_AT.turned) openHeldStep();
        return !launchLinks.has(`cc ${channel} ${number}`);
    }
    if (channel === LAUNCH.features) {
        if (number === LAUNCH_AT.shift) launch.shift = value > 0;
        /* Back from one of its own modes, which had other lights */
        if (number === LAUNCH_AT.mode) { launch.sent.clear(); launch.words = ''; paintLaunch(); }
        return true;
    }
    const step = number - LAUNCH_AT.step;
    if (step >= 0 && step < STEPS) pressLaunchStep(step, value > 0); else if (value > 0) pressLaunch(number);
    return true;
}
function pressLaunchStep(i, isDown) {
    if (!isDown && launch.step !== i) return;
    /* A second button while one is still down: the first one has done its job */
    if (launch.step >= 0) { moveControls(); releaseStep(); }
    launch.step = isDown ? i : -1; if (isDown) pressStep(i);
    paintLaunch();
}
/** Turning a knob with a step held always means that step, however short you held it and whichever step was open */
function openHeldStep() {
    const { press } = live, n = state.sheet * STEPS + launch.step; if (launch.step < 0 || !press || state.edit === n || !track().steps[n]) return;
    clearTimeout(press.timer); press.done = true; run('editStep', n);
}
function pressLaunch(number) {
    const by = { [LAUNCH_AT.trackBack]: -1, [LAUNCH_AT.trackOn]: 1, [LAUNCH_AT.pageUp]: -1, [LAUNCH_AT.pageDown]: 1 }[number];
    if (number === LAUNCH_AT.play) run(state.pattern.playing ? 'stop' : 'play', 'pattern');
    else if (number === LAUNCH_AT.record) run('record', 'pattern');
    else if (number === LAUNCH_AT.trackBack || number === LAUNCH_AT.trackOn) run('track', modulo(state.lead + by, TRACKS));
    else if (by && launch.shift) run('nextSheet', by);
    else if (by) toast('Shift and Page: the next 16 steps. More pages for the knobs come later');
}

/* ---------- Its lights. The numbers are places in its own table of colours ---------- */

const LIGHT = { off: 0, dim: 1, white: 3, synth: 5, drum: 13, open: 45, redDim: 7, red: 5, greenDim: 23, green: 21 }, KNOB_LIGHTS = [5, 13, 29, 45];
function setLight(number, colour) {
    if (launch.sent.get(number) === colour) return;
    launch.sent.set(number, colour); launchSend(0xb0 | LAUNCH.buttons, number, colour);
}
function stepLight(i, now) {
    const n = state.sheet * STEPS + i, step = track().steps[n]; if (!step) return LIGHT.off;
    if (state.edit === n) return LIGHT.open;
    if (now === n) return LIGHT.white;
    return step.notes.length ? LIGHT[track().source] : LIGHT.dim;
}
function paintLaunch() {
    if (!launch.output) return;
    const now = live.position < 0 ? -1 : stepAt(live.position, track().steps.length);
    range(STEPS).forEach(i => setLight(LAUNCH_AT.step + i, stepLight(i, now)));
    LAUNCH_KNOBS.forEach((to, i) => setLight(LAUNCH_AT.knob + i, controlNow(to) ? KNOB_LIGHTS[i % 4] : LIGHT.off));
    setLight(LAUNCH_AT.play, state.pattern.playing ? LIGHT.green : LIGHT.greenDim); setLight(LAUNCH_AT.record, state.pattern.recording ? LIGHT.red : LIGHT.redDim);
    [LAUNCH_AT.trackBack, LAUNCH_AT.trackOn, LAUNCH_AT.pageUp, LAUNCH_AT.pageDown].forEach(number => setLight(number, LIGHT.dim));
    paintLaunchScreen();
}

/* ---------- Its screen, which browsers want an extra permission for ---------- */

const LAUNCH_SCREEN = { always: 53, briefly: 54, threeLines: 2, show: 127 };
const hasLaunchScreen = () => !!midi.access?.sysexEnabled;
const launchWrite = (...message) => launchSend(0xf0, 0x00, 0x20, 0x29, 0x02, 0x15, ...message, 0xf7);
/** It knows plain letters only */
const plainLetters = text => [...text.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/[−–]/g, '-').replace(/×/g, 'x')].map(letter => letter.charCodeAt(0)).filter(code => code >= 32 && code < 127);
function writeLines(target, lines) {
    launchWrite(4, target, LAUNCH_SCREEN.threeLines);
    lines.forEach((text, i) => launchWrite(6, target, i, ...plainLetters(text)));
    launchWrite(4, target, LAUNCH_SCREEN.show);
}
function paintLaunchScreen() {
    if (!hasLaunchScreen()) return;
    const { source, variant: kinds } = track(), lines = [`Track ${state.lead + 1}`, source === 'drum' ? 'Drums' : PAGES.synth.variants[kinds.synth].name, state.edit === null ? `Steps ${state.sheet * STEPS + 1} to ${(state.sheet + 1) * STEPS}` : `Step ${state.edit + 1}`], words = lines.join();
    if (words !== launch.words) { launch.words = words; writeLines(LAUNCH_SCREEN.always, lines); }
}
/** Shows a control that moved, for a moment. "name" is as in Learn: "Filter: Cutoff" */
function showOnLaunch(device, name, value) {
    if (device !== launch.input || !hasLaunchScreen()) return;
    const [title, rest] = name.split(': '); writeLines(LAUNCH_SCREEN.briefly, rest ? [title, rest, value] : ['', title, value]);
}

/* ---------- Its line in the MIDI drawer ---------- */

const launchCommands = {
    launchLayout() { midiSetup.launch = !launchWanted(); saveMidi(); setUpLaunch(); },
    launchScreen() { if (!hasLaunchScreen()) connectMidi(true); },
};
function launchLine() {
    if (!midiInputs().some(isLaunchPort)) return '';
    const chip = (what, word, on, about) => `<button class="chip ${on ? 'lit' : ''}" style="--c:${C(2)}" aria-pressed="${on}" data-do="${what}" data-title="${word}" data-about="${about}">${word}</button>`;
    return `<div class="line"><span>Launch Control XL</span><span class="chips">${chip('launchLayout', 'Ready-made layout', launchWanted(), 'Its knobs, faders and buttons work humdrum. Off gives the device back to other programs')}${launchWanted() ? chip('launchScreen', 'Names on its screen', hasLaunchScreen(), 'Needs one more permission. The browser asks for it') : ''}</span></div>`;
}
