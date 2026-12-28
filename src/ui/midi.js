'use strict';
/* MIDI keyboards. They play the chosen track through the same commands as the screen.
   Safari, and so every browser on an iPad or iPhone, has no Web MIDI. */

const midi = { access: null, refused: false, pedal: false, touched: -1, sustained: new Set() };
const midiInputs = () => midi.access ? [...midi.access.inputs.values()].filter(input => input.state === 'connected') : [];
function midiStatus() {
    if (!navigator.requestMIDIAccess) return 'Not in this browser. Chrome has it, Safari and iPad do not';
    if (midi.refused) return 'Blocked. Allow MIDI in the browser\'s site settings';
    if (!midi.access) return 'Off';
    return midiInputs().map(input => input.name).join(', ') || 'On. Plug in a keyboard';
}
async function connectMidi() {
    try { midi.access = await navigator.requestMIDIAccess(); midi.refused = false; } catch { midi.refused = true; }
    if (midi.access) { midi.access.onstatechange = listenToMidi; listenToMidi(); }
    refresh();
}
/* Runs again whenever something is plugged in or out */
function listenToMidi() {
    midiInputs().forEach(input => { input.onmidimessage = hearMidi; });
    if (!midiInputs().length) releaseAll();
    refresh();
}
/* Pressure on a track you have left since must not stay there */
function pressAll(value) {
    if (midi.touched >= 0 && midi.touched !== state.lead) sound.touch(midi.touched, -1, 0);
    midi.touched = state.lead; sound.touch(state.lead, -1, value);
}
const midiKey = note => `midi ${note}`;
function hearMidi({ data: [status, one, two = 0] }) {
    const kind = status & 0xf0; via = 'midi';
    if (kind === 0x90 && two > 0) { midi.sustained.delete(one); noteOff(midiKey(one)); noteOn(midiKey(one), two / 127, one); }
    else if (kind === 0x80 || kind === 0x90) { if (midi.pedal) midi.sustained.add(one); else noteOff(midiKey(one)); }
    else if (kind === 0xd0) pressAll(one / 127);          /* pressure on all keys together */
    else if (kind === 0xa0) (live.held.get(midiKey(one)) || []).forEach(note => sound.touch(state.lead, note, two / 127));          /* and on one key */
    else if (kind === 0xb0 && one === 1) sound.wheel(state.lead, two / 127);
    else if (kind === 0xb0 && one === 64) {          /* the sustain pedal */
        midi.pedal = two >= 64;
        if (!midi.pedal) { midi.sustained.forEach(note => noteOff(midiKey(note))); midi.sustained.clear(); }
    } else if (kind === 0xb0 && one === 123) { midi.sustained.clear(); releaseAll(); }          /* all notes off */
}
/* Chrome asks once. After a yes, the keyboard works right away on every visit */
function reconnectMidi() { navigator.permissions?.query({ name: 'midi' }).then(answer => { if (answer.state === 'granted') connectMidi(); }).catch(() => { /* this browser has no such question */ }); }
