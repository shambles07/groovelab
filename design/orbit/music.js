'use strict';
/* Notes, chords, clocks and step rules. Pure functions with no screen code,
   written for humdrum from general music theory. Notes are MIDI numbers, C4 = 60. */

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const modulo = (n, size) => ((n % size) + size) % size;
const pitchName = midi => NOTE_NAMES[modulo(midi, 12)];
const midiName = midi => pitchName(midi) + (Math.floor(midi / 12) - 1);
/* Sharps and flats are drawn small and raised */
const raised = text => text.replace(/[♯♭]/g, sign => `<sup>${sign}</sup>`);

/* ---------- Chord detector ---------- */
/* Common chords first: the order breaks ties between two names for the same notes */
const CHORD_SHAPES = [
    ['', [0, 4, 7]], ['m', [0, 3, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]],
    ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['m7♭5', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]],
    ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]], ['add9', [0, 2, 4, 7]], ['m add9', [0, 2, 3, 7]], ['add11', [0, 4, 5, 7]],
    ['7sus4', [0, 5, 7, 10]], ['m(maj7)', [0, 3, 7, 11]], ['aug7', [0, 4, 8, 10]], ['maj7♯5', [0, 4, 8, 11]],
    ['9', [0, 2, 4, 7, 10]], ['maj9', [0, 2, 4, 7, 11]], ['m9', [0, 2, 3, 7, 10]], ['6/9', [0, 2, 4, 7, 9]], ['9sus4', [0, 2, 5, 7, 10]],
    ['7♭9', [0, 1, 4, 7, 10]], ['7♯9', [0, 3, 4, 7, 10]], ['7♯11', [0, 4, 6, 7, 10]], ['maj7♯11', [0, 4, 6, 7, 11]],
    ['11', [0, 2, 4, 5, 7, 10]], ['m11', [0, 2, 3, 5, 7, 10]], ['13', [0, 2, 4, 7, 9, 10]], ['maj13', [0, 2, 4, 7, 9, 11]], ['m13', [0, 2, 3, 7, 9, 10]],
];
const INTERVALS = ['Unison', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th', 'Tritone', 'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th'];
const DEGREES = [[1, ''], [2, '♭'], [2, ''], [3, '♭'], [3, ''], [4, ''], [5, '♭'], [5, ''], [6, '♭'], [6, ''], [7, '♭'], [7, '']];

/* Degrees keep the octave: a third one octave up is a 10, not a 3 */
const degree = semitones => { const [number, sign] = DEGREES[modulo(semitones, 12)]; return sign + (number + 7 * Math.floor(semitones / 12)); };
function intervalName(semitones) {
    const octaves = Math.floor(semitones / 12), name = INTERVALS[semitones % 12];
    if (semitones && semitones % 12 === 0) return octaves === 1 ? 'Octave' : `${octaves} octaves`;
    if (!octaves) return name;
    return name === 'Tritone' ? `Tritone + ${octaves} oct` : name.replace(/\d+\w+/, n => `${parseInt(n, 10) + 7 * octaves}th`).replace(/(2[2])th/, '$1nd').replace(/(2[3])th/, '$1rd');
}

/* Every way to name exactly these notes, best first. A missing fifth is allowed on bigger chords */
function chordReadings(notes) {
    const bass = notes[0], classes = [...new Set(notes.map(n => modulo(n, 12)))], found = [];
    for (const root of classes) {
        const have = classes.map(c => modulo(c - root, 12)).sort((a, b) => a - b).join();
        CHORD_SHAPES.forEach(([suffix, shape], order) => {
            const full = shape.join() === have, noFifth = !full && shape.length > 3 && shape.includes(7) && shape.filter(i => i !== 7).join() === have;
            if (!full && !noFifth) return;
            found.push({ root, suffix, shape, cost: order * .05 + (noFifth ? 1.5 : 0) + (root === modulo(bass, 12) ? 0 : 1.5) });
        });
    }
    return found.sort((a, b) => a.cost - b.cost);
}
function nameReading({ root, suffix, shape }, notes) {
    const bass = modulo(notes[0], 12), lowRoot = notes.find(n => modulo(n, 12) === root);
    /* The same added note is a 2 or 4 inside the octave, and a 9 or 11 above it */
    const near = semitones => notes.some(n => n - lowRoot === semitones);
    const text = suffix === 'add9' && near(2) ? 'add2' : suffix === 'm add9' && near(2) ? 'm add2' : suffix === 'add11' && near(5) ? 'add4' : suffix;
    const inversion = shape.length < 5 ? shape.indexOf(modulo(bass - root, 12)) : 0;
    return { name: NOTE_NAMES[root] + text + (bass === root ? '' : `/${NOTE_NAMES[bass]}`), inversion: bass === root ? '' : ['', '1st inversion', '2nd inversion', '3rd inversion'][inversion] || '', root };
}
/* { name, detail, also, notes: [{ midi, name, degree }] } for whatever is sounding */
function detectChord(played) {
    const notes = [...new Set(played)].sort((a, b) => a - b);
    if (!notes.length) return null;
    const result = (name, detail, root, also = '') => {
        const base = notes[0] - modulo(notes[0] - root, 12);          /* the root at or below the lowest note */
        return { name, detail, also, notes: notes.map(midi => ({ midi, name: midiName(midi), degree: degree(midi - base) })) };
    };
    const lowest = modulo(notes[0], 12);
    if (new Set(notes.map(n => modulo(n, 12))).size === 1) return result(notes.length === 1 ? midiName(notes[0]) : pitchName(notes[0]), notes.length === 1 ? 'Single note' : intervalName(notes.at(-1) - notes[0]), lowest);
    if (notes.length === 2) return result(`${midiName(notes[0])} ${midiName(notes[1])}`, intervalName(notes[1] - notes[0]), lowest);
    const readings = chordReadings(notes);
    if (readings.length) {
        const best = nameReading(readings[0], notes), second = readings.find(r => r.root !== readings[0].root);
        return result(best.name, best.inversion || 'Root position', best.root, second ? nameReading(second, notes).name : '');
    }
    /* No exact name: find the chord that is left after taking one note away */
    const spare = [...notes].reverse().map(extra => ({ extra, rest: notes.filter(n => modulo(n, 12) !== modulo(extra, 12)) })).filter(o => o.rest.length > 1)
        .map(o => ({ ...o, reading: chordReadings(o.rest)[0] })).filter(o => o.reading).sort((a, b) => a.reading.cost - b.reading.cost)[0];
    if (spare) { const base = nameReading(spare.reading, spare.rest); return result(`${base.name} +${pitchName(spare.extra)}`, 'With an added note', base.root); }
    return result(notes.map(pitchName).join(' '), 'No common name', lowest);
}

/* ---------- Chord mode: one key plays a whole chord ---------- */
const FIXED_CHORDS = { Major: [0, 4, 7], Minor: [0, 3, 7], Sus2: [0, 2, 7], Sus4: [0, 5, 7], '7th': [0, 4, 7, 10], 'Major 7': [0, 4, 7, 11], 'Minor 7': [0, 3, 7, 10], Dim: [0, 3, 6], Aug: [0, 4, 8], '6th': [0, 4, 7, 9], 'Add 9': [0, 4, 7, 14], Fifth: [0, 7], Octave: [0, 12] };
const KEY_CHORDS = { Triad: [0, 2, 4], '7th': [0, 2, 4, 6], '9th': [0, 2, 4, 6, 8], Sus2: [0, 1, 4], Sus4: [0, 3, 4], 'Add 9': [0, 2, 4, 8] };
const SCALES = { Major: [0, 2, 4, 5, 7, 9, 11], Minor: [0, 2, 3, 5, 7, 8, 10], Dorian: [0, 2, 3, 5, 7, 9, 10], Mixolydian: [0, 2, 4, 5, 7, 9, 10] };
const VOICINGS = ['Close', '1st inv', '2nd inv', '3rd inv', 'Drop 2', 'Spread'];
const STRUMS = ['Off', '1/64', '1/32', '1/16', '1/8'];

function voice(notes, voicing) {
    const turn = VOICINGS.indexOf(voicing), out = [...notes];
    if (turn >= 1 && turn <= 3) for (let i = 0; i < Math.min(turn, notes.length - 1); i++) out[i] += 12;
    if (voicing === 'Drop 2' && out.length > 2) out[out.length - 2] -= 12;
    if (voicing === 'Spread') out.forEach((n, i) => { if (i % 2) out[i] = n + 12; });
    return out.sort((a, b) => a - b);
}
function buildChord(midi, { type, key = 0, scale = 'Major', inKey = false, voicing = 'Close', bass = false }) {
    let root = midi, notes;
    if (inKey) {
        const steps = SCALES[scale];
        while (!steps.includes(modulo(root - key, 12))) root--;          /* keys outside the scale fall to the one below */
        const place = steps.indexOf(modulo(root - key, 12)), low = root - steps[place];
        notes = KEY_CHORDS[type].map(up => low + steps[(place + up) % 7] + 12 * Math.floor((place + up) / 7));
    } else notes = FIXED_CHORDS[type].map(up => midi + up);
    notes = voice(notes, voicing);
    if (bass) notes.unshift((notes[0] > root ? root : root - 12));
    return [...new Set(notes)].sort((a, b) => a - b).filter(n => n >= 0 && n < 128);
}

/* ---------- Clocks. Every digit always has its own place ---------- */
function clockText(seconds) {
    const ms = Math.max(0, Math.round(seconds * 1000)), two = n => String(Math.floor(n)).padStart(2, '0');
    return `${two(ms / 3600000)}:${two(ms / 60000 % 60)}:${two(ms / 1000 % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}
/* Bar, beat and sixteenth, counting from 1. Quarters in, because tempo counts quarter notes */
function barText(quarters, [count, unit]) {
    const beatLength = 4 / unit, beats = Math.max(0, quarters) / beatLength + 1e-9, bar = Math.floor(beats / count), beat = Math.floor(beats % count);
    const part = Math.floor((beats % 1) * beatLength * 4);
    return `${String(bar + 1).padStart(3, '0')}.${String(beat + 1).padStart(count > 9 ? 2 : 1, '0')}.${part + 1}`;
}

/* ---------- When a step plays ---------- */
const CONDITIONS = ['Always', '1:2', '2:2', '1:3', '2:3', '3:3', '1:4', '2:4', '3:4', '4:4', 'First', 'Not first'];
/* pass counts how often the pattern has gone round, from 0 */
function conditionMet(condition, pass) {
    if (condition === 'Always') return true;
    if (condition === 'First') return pass === 0;
    if (condition === 'Not first') return pass > 0;
    const [turn, of] = condition.split(':').map(Number);
    return pass % of === turn - 1;
}
if (typeof module !== 'undefined') module.exports = { detectChord, buildChord, clockText, barText, conditionMet, intervalName, midiName };
