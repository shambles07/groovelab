/* The music helpers of the interface: chord names, chord building, clocks. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

interface Chord {
    name: string;
    detail: string;
    also?: string;
    notes: { midi: number; degree: string }[];
}
interface ChordOptions {
    type: string;
    voicing?: string;
    inKey?: boolean;
    bass?: boolean;
    key?: number;
    scale?: string;
}
interface Music {
    detectChord(notes: number[]): Chord | null;
    buildChord(root: number, options: ChordOptions): number[];
    clockText(seconds: number): string;
    barText(beats: number, signature: [number, number]): string;
    conditionMet(condition: string, pass: number): boolean;
}

/* The page loads music.js as a plain script, so there is nothing to import */
const source = readFileSync(new URL('../src/ui/music.js', import.meta.url), 'utf8');
const music = new Function(`${source}; return { detectChord, buildChord, clockText, barText, conditionMet };`)() as Music;

const detect = (...notes: number[]): Chord => {
    const chord = music.detectChord(notes);
    assert.ok(chord);
    return chord;
};

test('names chords, whatever the order or doubling', () => {
    const names: [string, number[]][] = [
        ['C', [60, 64, 67]], ['C', [72, 60, 64, 67, 60]], ['C/E', [64, 67, 72]], ['Am7', [57, 60, 64, 67]], ['C6', [60, 64, 67, 69]], ['Cadd2', [60, 62, 64, 67]], ['Cadd9', [60, 64, 67, 74]],
        ['F♯m', [66, 69, 73]], ['Bdim7', [59, 62, 65, 68]], ['G7', [55, 59, 62, 65]], ['G7', [55, 59, 65]], ['Csus4', [60, 65, 67]], ['Am9', [57, 60, 64, 67, 71]], ['C13', [48, 58, 64, 69, 74]], ['C +F♯', [60, 64, 67, 66]], ['C♯4', [61]],
    ];
    for (const [name, notes] of names) assert.equal(detect(...notes).name, name);
    assert.equal(music.detectChord([]), null);
    assert.equal(typeof detect(60, 61, 62, 63).name, 'string', 'a cluster still gets a name');
});

test('describes inversions, intervals and degrees', () => {
    assert.equal(detect(64, 67, 72).detail, '1st inversion');
    assert.equal(detect(55, 60, 64).detail, '2nd inversion');
    assert.equal(detect(60, 67).detail, 'Perfect 5th');
    assert.equal(detect(60, 76).detail, 'Major 10th');
    assert.equal(detect(60, 72).detail, 'Octave');
    assert.equal(detect(57, 60, 64, 67).also, 'C6/A');
    assert.deepEqual(detect(48, 55, 64).notes.map(note => note.degree), ['1', '5', '10']);
    assert.deepEqual(detect(64, 67, 72).notes.map(note => note.degree), ['3', '5', '8']);
});

test('builds chords and voicings', () => {
    const chords: [number, ChordOptions, number[]][] = [
        [60, { type: 'Major' }, [60, 64, 67]], [62, { type: 'Triad', inKey: true }, [62, 65, 69]], [61, { type: 'Triad', inKey: true }, [60, 64, 67]], [71, { type: 'Triad', inKey: true }, [71, 74, 77]],
        [57, { type: '7th', inKey: true, key: 9, scale: 'Minor' }, [57, 60, 64, 67]], [60, { type: 'Major', voicing: '1st inv' }, [64, 67, 72]], [60, { type: 'Major 7', voicing: 'Drop 2' }, [55, 60, 64, 71]],
        [60, { type: 'Major', bass: true }, [48, 60, 64, 67]], [60, { type: 'Major', voicing: 'Spread' }, [60, 67, 76]],
    ];
    for (const [root, options, notes] of chords) assert.deepEqual(music.buildChord(root, options), notes);
});

test('chords locked to C major never leave it', () => {
    for (const type of ['Triad', '7th', '9th', 'Sus2', 'Sus4', 'Add 9']) for (const voicing of ['Close', '2nd inv', 'Drop 2', 'Spread']) for (let root = 36; root < 96; root++) {
        const notes = music.buildChord(root, { type, voicing, inKey: true, bass: true });
        assert.ok(notes.every(note => [0, 2, 4, 5, 7, 9, 11].includes(note % 12)), `${type} ${voicing} on ${root}: ${notes}`);
    }
});

test('clocks and step conditions', () => {
    assert.equal(music.clockText(13.2), '00:00:13.200');
    assert.equal(music.clockText(3725.0456), '01:02:05.046');
    assert.equal(music.clockText(59.9996), '00:01:00.000');
    assert.equal(music.barText(0, [4, 4]), '001.1.1');
    assert.equal(music.barText(5.25, [4, 4]), '002.2.2');
    assert.equal(music.barText(3.5, [7, 8]), '002.1.1');
    assert.equal(music.barText(.75, [7, 8]), '001.2.2');
    assert.equal(music.barText(0, [12, 8]), '001.01.1');
    assert.deepEqual([0, 1, 2, 3].map(pass => music.conditionMet('2:3', pass)), [false, true, false, false]);
    assert.deepEqual([0, 1].map(pass => music.conditionMet('First', pass)), [true, false]);
});
