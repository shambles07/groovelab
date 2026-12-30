'use strict';
/* MIDI devices: keys, wheels, pedals and clocks. They play the chosen track through the same commands as the
   screen. What a knob or button of a device controls is in midi-learn.js.
   Safari, and so every browser on an iPad or iPhone, has no Web MIDI. */

const midi = { access: null, refused: false, pedal: false, touched: -1, bent: -1, sustained: new Set() };

/* ---------- What is remembered for each device, by its name. It belongs to this computer, not to the song ---------- */

const BENDS = [2, 7, 12], MIDI_STORE = 'humdrum-midi';
const midiSetup = { bend: BENDS[0], devices: {} };
try { Object.assign(midiSetup, JSON.parse(localStorage.getItem(MIDI_STORE))); } catch { /* nothing saved yet, or a private window */ }
const saveMidi = () => { try { localStorage.setItem(MIDI_STORE, JSON.stringify(midiSetup)); } catch { /* not saved in private windows */ } };
const deviceSetup = name => midiSetup.devices[name] ??= { follow: false, send: false, links: [] };
/** How many ms after its clock a device sounds, compared with humdrum. Below 0 it sounds early */
const LATEST = 100, lateOf = name => clamp(deviceSetup(name).late || 0, -LATEST, LATEST);
const lateWords = ms => ms ? `${Math.abs(ms)} ms ${ms > 0 ? 'late' : 'early'}` : 'On time';

const connectedPorts = kind => midi.access ? [...midi.access[kind].values()].filter(port => port.state === 'connected') : [];
const midiInputs = () => connectedPorts('inputs'), midiOutputs = () => connectedPorts('outputs');
const midiDevices = () => [...new Set([...midiInputs(), ...midiOutputs()].map(port => port.name))];

/* ---------- Connecting ---------- */

function midiStatus() {
    if (!navigator.requestMIDIAccess) return 'Not in this browser. Chrome has it, Safari and iPad do not';
    if (midi.refused) return 'Blocked. Allow MIDI in the browser\'s site settings';
    if (!midi.access) return 'Off';
    return midiDevices().join(', ') || 'On. Plug something in';
}
/** "wantsScreen" also asks to write on the screen of a device. Browsers call that sysex, and it is one more permission */
async function connectMidi(wantsScreen = false) {
    if (!navigator.requestMIDIAccess || midi.access && !wantsScreen) return;
    try {
        const access = await navigator.requestMIDIAccess(wantsScreen ? { sysex: true } : {});
        if (midi.access) { leaveLaunch(); midi.access.onstatechange = null; midiInputs().forEach(input => { input.onmidimessage = null; }); }
        midi.access = access; midi.refused = false; midiSetup.screen = wantsScreen; saveMidi();
    } catch { if (midi.access) toast('The browser did not allow it. Everything else still works'); else midi.refused = true; }
    if (midi.access) { midi.access.onstatechange = listenToMidi; listenToMidi(); }
    refresh();
}
/* Runs again whenever something is plugged in or out */
function listenToMidi() {
    midiInputs().forEach(input => { input.onmidimessage = event => hearMidi(input.name, event); });
    if (!midiInputs().length) { releaseAll(); bendPitch(0); }
    setClocks(); setUpLaunch(); refresh();
}
/* Chrome asks once. After a yes, everything works right away on every visit */
async function reconnectMidi() {
    for (const sysex of midiSetup.screen ? [true, false] : [false]) {
        const answer = await navigator.permissions?.query({ name: 'midi', sysex }).catch(() => null);          /* some browsers have no such question */
        if (answer?.state === 'granted') return connectMidi(sysex);
    }
}

/* ---------- Playing ---------- */

/* Pressure or a bend on a track you have left since must not stay there */
function pressAll(value) {
    if (midi.touched >= 0 && midi.touched !== state.lead) sound.touch(midi.touched, -1, 0);
    midi.touched = state.lead; sound.touch(state.lead, -1, value);
}
function bendPitch(value) {
    if (midi.bent >= 0 && midi.bent !== state.lead) sound.bend(midi.bent, 0);
    midi.bent = state.lead; sound.bend(state.lead, value * midiSetup.bend);
}
const midiKey = note => `midi ${note}`;
function hearMidi(device, { data: [status, one = 0, two = 0], timeStamp }) {
    if (status >= 0xf0) { if (device === clock.device) hearClock(status, one + two * 128, timeStamp); return; }
    const kind = status & 0xf0; via = 'midi';
    if (hearLaunch(device, kind, status & 0x0f, one, two)) return;
    if (hearLinked(device, kind, status & 0x0f, one, two)) return;
    if (kind === 0x90 && two > 0) { midi.sustained.delete(one); noteOff(midiKey(one)); noteOn(midiKey(one), two / 127, one); }
    else if (kind === 0x80 || kind === 0x90) { if (midi.pedal) midi.sustained.add(one); else noteOff(midiKey(one)); }
    else if (kind === 0xe0) bendPitch(clamp((one + two * 128 - 8192) / 8191, -1, 1));
    else if (kind === 0xd0) pressAll(one / 127);          /* pressure on all keys together */
    else if (kind === 0xa0) (live.held.get(midiKey(one)) || []).forEach(note => sound.touch(state.lead, note, two / 127));          /* and on one key */
    else if (kind === 0xb0 && one === 1) sound.wheel(state.lead, two / 127);
    else if (kind === 0xb0 && one === 64) {          /* the sustain pedal */
        midi.pedal = two >= 64;
        if (!midi.pedal) { midi.sustained.forEach(note => noteOff(midiKey(note))); midi.sustained.clear(); }
    } else if (kind === 0xb0 && one === 123) { midi.sustained.clear(); releaseAll(); }          /* all notes off */
}

/* ---------- Clock ---------- */

const CLOCK = { position: 0xf2, tick: 0xf8, start: 0xfa, more: 0xfb, stop: 0xfc }, TICKS = 24, CLOCK_GONE = 1000;
/* "beat" is where the other device is, or -1 while that is unknown. "waiting" is the beat on which its next tick starts the music */
const clock = { device: '', beat: -1, waiting: -1, stoppedAt: 0, starts: -1, heardAt: -Infinity, ticks: 0 };
const clockRuns = () => !!clock.device && performance.now() - clock.heardAt < CLOCK_GONE;

/** Follows the one device you chose, and sends to all the others you chose */
function setClocks() {
    const chosen = midiInputs().find(({ name }) => deviceSetup(name).follow)?.name ?? '';
    if (chosen !== clock.device) { Object.assign(clock, { device: chosen, beat: -1, waiting: -1, stoppedAt: 0, heardAt: -Infinity }); sound.stopFollowing(); }
    const outputs = midiOutputs().filter(({ name }) => deviceSetup(name).send && name !== chosen), key = outputs.map(({ id }) => id).join();
    if (key === clock.outputs) return;
    clock.outputs = key;
    sound.clockTo(outputs.map(output => ({ send: (message, time) => { if (output.state === 'connected') output.send(message, time); }, late: () => lateOf(output.name) })));
}
function hearClock(status, value, time) {
    if (status === CLOCK.tick) hearTick(time);
    else if (status === CLOCK.position) clock.stoppedAt = value / 4;          /* told in sixteenths */
    else if (status === CLOCK.start) clock.waiting = 0;
    else if (status === CLOCK.more) clock.waiting = clock.stoppedAt;
    else if (status === CLOCK.stop) { clock.stoppedAt = Math.max(0, clock.beat); clock.waiting = clock.beat = -1; if (running()) clockRun('stop'); }
}
function hearTick(time) {
    const quiet = !clockRuns(); clock.heardAt = performance.now(); if (quiet) refresh();
    clearTimeout(clock.timer); clock.timer = setTimeout(refresh, CLOCK_GONE + 50);          /* the page stops saying MIDI when the ticks stop */
    if (clock.waiting >= 0) {
        if (state.pattern.playing) clockRun('stop');
        clock.beat = clock.waiting; clock.waiting = -1;
        clockRun('play'); clock.starts = sound.starts;
    } else if (!ticking()) clock.beat = -1;
    /* You started the music yourself. It falls in with the ticks, wherever the other device is in its song */
    else if (clock.beat < 0 || clock.starts !== sound.starts) { clock.beat = Math.round(((sound.beat() ?? 0) + lateOf(clock.device) / 60000 * state.bpm) * TICKS) / TICKS; clock.starts = sound.starts; }
    else clock.beat += 1 / TICKS;
    sound.followTick(time, clock.beat, lateOf(clock.device));
    if (++clock.ticks % (TICKS / 2) === 0) showClockTempo();
}
function clockRun(what) { via = 'midi clock'; run(what, 'pattern'); }
/** The tempo on the page is a whole number when the clock is close to one, and does not flicker */
function showClockTempo() {
    const heard = sound.clockBpm, whole = Math.round(heard); if (!heard) return;
    const bpm = Math.abs(heard - whole) < .15 ? whole : Math.round(heard * 10) / 10;
    if (Math.abs(heard - state.bpm) < .12 || bpm < TEMPO.lo || bpm > TEMPO.hi) return;
    state.bpm = bpm; saveSoon(); refresh();
}
/* Others must not wait for us for ever */
addEventListener('pagehide', () => sound.clockTo([]));

/* ---------- The drawer ---------- */

const midiCommands = {
    midi() { commands.drawer('midi', true); connectMidi(); },
    bendRange(semitones) { midiSetup.bend = +semitones; saveMidi(); },
    /** Only one device can lead. One that leads gets no clock back, or both would chase each other */
    followClock(name) {
        const on = !deviceSetup(name).follow; for (const setup of Object.values(midiSetup.devices)) setup.follow = false;
        Object.assign(deviceSetup(name), { follow: on }, on && { send: false }); saveMidi(); setClocks();
    },
    sendClock(name) { const setup = deviceSetup(name); setup.send = !setup.send; if (setup.send) setup.follow = false; saveMidi(); setClocks(); },
    deviceLate(name, ms) { deviceSetup(name).late = ms; saveMidi(); },
};

const midiHtml = () => `<header><h2>MIDI</h2><button class="shut" data-do="drawer:midi" aria-label="Close">${ICONS.close}</button></header>
    <p class="dim" id="midiwords"></p><div id="mididevices"></div>
    <div class="line"><span>Pitch wheel</span><div class="toggle" role="group" aria-label="Pitch wheel">${BENDS.map(n => `<button data-do="bendRange:${n}" data-title="${n} semitones" data-about="How far the wheel bends a synth, up and down"><span>${n}</span></button>`).join('')}</div></div>
    <div class="line"><span>Knobs and buttons</span><button class="alt" data-do="learn" ${tipFor('Learn', 'Choose a control here, then move one on your device', '')}><span>Learn</span></button></div><div class="linklist" id="linklist"></div>`;
function paintMidi() {
    $('#midistatus').textContent = midiStatus(); body.classList.toggle('clocked', clockRuns());
    $('#bpm').textContent = Math.round(state.bpm); $('.bpm small').textContent = clockRuns() ? 'MIDI' : 'BPM';
    if (drawer.id !== 'midi') return;
    const devices = midiDevices(), inputs = midiInputs().map(({ name }) => name), outputs = midiOutputs().map(({ name }) => name);
    $('#midiwords').textContent = devices.length ? '' : midiStatus();
    const button = (name, what, word, has, on, about) => has.includes(name) ? `<button class="chip ${on ? 'lit' : ''}" style="--c:${C(2)}" aria-pressed="${on}" data-hardware="${what}" data-device="${safeText(name)}" data-title="${word}" data-about="${about}">${word}</button>` : '';
    const slider = (name, i) => `<div class="line"><div class="swing" data-title="Timing" data-about="If this device sounds late, move this to late until both are together. Double-click for 0"><label for="late-${i}">This device sounds</label><b></b><input type="range" id="late-${i}" data-late="${safeText(name)}" min="${-LATEST}" max="${LATEST}" step="1"></div></div>`;
    const html = launchLine() + devices.filter(name => !isHiddenPort(name)).map((name, i) => { const { follow, send } = deviceSetup(name); return `<div class="line"><span>${safeText(name)}</span><span class="chips">${button(name, 'followClock', 'Follow clock', inputs, follow, 'This device sets the tempo, and starts and stops the music')}${button(name, 'sendClock', 'Send clock', outputs, send, 'This device gets our tempo, start and stop')}</span></div>${follow || send ? slider(name, i) : ''}`; }).join('');
    /* Written only when it changed, or a slider would be replaced under your finger */
    if (html !== midi.html) $('#mididevices').innerHTML = midi.html = html;
    $$('[data-late]').forEach(input => { const ms = lateOf(input.dataset.late), words = lateWords(ms); input.value = ms; input.previousElementSibling.textContent = words; input.setAttribute('aria-valuetext', words); });
    $$('[data-do^=bendRange]').forEach(el => { const on = +el.dataset.do.slice(10) === midiSetup.bend; el.classList.toggle('on', on); el.setAttribute('aria-pressed', on); });
    $('[data-do=learn]').disabled = !devices.length;
    paintLinks();
}
