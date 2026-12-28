'use strict';
/* The keyboard helper: a small picture of your keyboard that shows which keys are down, and a
   list of what each key does at this moment. It stands beside the panel, so both stay in view. */

const pressed = new Set();
let lastPress = '';

/* Width in quarters of a key. No code means an empty space */
const KEYBOARD = [
    [['Backquote', 4], ...range(9).map(i => [`Digit${i + 1}`, 4]), ['Digit0', 4], ['Minus', 4], ['Equal', 4], ['Backspace', 8]],
    [['', 6], ...[...'QWERTYUIOP'].map(c => [`Key${c}`, 4]), ['BracketLeft', 4], ['BracketRight', 4], ['Backslash', 6]],
    [['', 7], ...[...'ASDFGHJKL'].map(c => [`Key${c}`, 4]), ['Semicolon', 4], ['Quote', 4], ['Enter', 9]],
    [['Shift', 9], ...[...'ZXCVBNM'].map(c => [`Key${c}`, 4]), ['Comma', 4], ['Period', 4], ['Slash', 4], ['', 3], ['ArrowUp', 4], ['', 4]],
    [['Escape', 7], ['', 6], ['Space', 24], ['', 7], ['', 4], ['ArrowLeft', 4], ['ArrowDown', 4], ['ArrowRight', 4]],
];

/** What the chosen knob would say after one press of an arrow */
function afterArrow(by, fine) {
    const p = paramAt(state.knob), now = shownValue(state.knob);
    if (p.speed) return printReal(p, stepSpeed(by) * 100);
    if (p.snap) return print(p, snapped(p, now, by));
    const step = arrowStep(p, fine) * (p.clock ? shownBars() * barSeconds() / TAPE_SECONDS : 1), next = clamp(now + by * step);
    return p.clock ? tapePlace(next) : print(p, next);
}

/* Each row: the keys, what they do now, and, for a knob, its colour */
function helperRows() {
    const params = range(4).map(paramAt), p = params[state.knob], name = i => knobTitle(params[i], i, `Track ${state.lead + 1}`);
    const alt = p?.alt?.states[(alts()[state.knob] + 1) % p.alt.states.length];
    const pageKeys = [['Digit5', 'Filter'], ['Digit6', 'Drive'], ['Digit7', 'FX 1'], ['Digit8', 'FX 2'], ['Digit9', 'Envelope'], ['Digit0', 'Motion']];
    return [
        ['Knobs', [
            ...KNOB_KEYS.map((code, i) => params[i] && [[code], `${i === state.knob ? 'Chosen' : 'Choose'}: ${name(i)}`, i]),
            p && [['ArrowUp'], `${p.name} up to ${afterArrow(1)}`], p && [['ArrowDown'], `${p.name} down to ${afterArrow(-1)}`],
            p && !p.step && !p.speed && !p.snap && [['Shift+ArrowUp', 'Shift+ArrowDown'], 'The same in smaller steps'],
            p && [['Quote'], p.options ? 'Pick from a list' : 'Type a value'], alt && [[`Shift+${KNOB_KEYS[state.knob]}`], `Its button: ${alt}`],
        ]],
        ['Play', [
            [['Space'], `${state.pattern.playing ? 'Stop' : 'Play'} ${state.link ? 'pattern and tape' : 'the pattern'}`], [['Enter'], `${state.pattern.recording ? 'Stop recording' : 'Record'} notes`],
            [['Shift+Space', 'Shift+Enter'], 'Play, record the tape'], [['Escape'], drawer.id || state.edit !== null ? 'Close what is open' : 'Stop everything'], [['Backspace'], 'Undo'],
            [['KeyM', 'Shift+KeyM'], `Tap tempo, click ${state.click ? 'off' : 'on'}`],
        ]],
        ['Go to', [
            [MODES.map((_, i) => `Digit${i + 1}`), 'Synth, Drum, Tape, Mixer'], [pageKeys.map(([code]) => code), pageKeys.map(([, page]) => page).join(', ')], [['Alt+Digit1', 'Alt+Digit2'], 'Make this track a synth, drums'], [['Alt+Digit3', 'Alt+Digit4'], 'Track settings, all drums'], [['Alt+Digit5'], 'MIDI'],
            track().source === 'drum' ? [['Shift+Digit7'], 'Sends'] : [['Shift+Digit7', 'Backslash'], 'Sends, chord mode'], matrixDrawer() && [['Comma', 'Period'], 'Grid: up, down'], [['ArrowLeft', 'ArrowRight'], matrixDrawer() ? 'Grid: left, right' : state.mode === 'tape' ? 'Slower, faster' : `Other ${(PAGES[pageId()].about || 'sound').toLowerCase()}`], [['Shift+Digit1', 'Shift+Digit6'], 'Track 1 to 6'],
        ]],
        ['Notes and steps', [
            [['Backquote'], `Letters ${state.input === 'steps' ? 'play notes' : 'work the steps'}`], [['KeyZ', 'KeyX'], 'Octave down, up'],
            [['BracketLeft', 'BracketRight'], 'Page of steps'], [['Shift+BracketLeft', 'Shift+BracketRight'], 'Pattern'],
            matrixDrawer() ? null : state.mode === 'tape' ? [['Comma', 'Period'], `Skim ${state.jump}`] : [['Comma', 'Period', 'Slash'], 'Move along the steps, switch one'],
            state.mode === 'tape' && [['Shift+Comma', 'Shift+Period'], 'Loop in, loop out'], [['Shift+Backslash'], `${state.lanesOpen ? 'Hide' : 'Show'} the lanes`], state.lanesOpen && [['PageUp', 'PageDown'], 'Scroll the lanes'],
        ]],
        ['Screen', [
            [['Minus', 'Equal'], large() ? 'Smaller or larger parts' : 'Zoom'], [['Alt+Enter'], 'Full screen'], [['Shift+Backquote'], `${state.mini ? 'Large' : 'Small'} keyboard`], [['Shift+Digit0'], 'Settings'], [['Shift+Slash', 'Shift+Quote'], 'Key hints, this helper'],
        ]],
    ].map(([title, rows]) => [title, rows.filter(Boolean).map(([codes, text, knob]) => ({ codes, text, knob }))]);
}
const isPressed = code => { const parts = code.split('+'); return pressed.has(parts.at(-1)) && ['Shift', 'Alt'].every(held => parts.includes(held) === pressed.has(held)); };

function paintHelper() {
    body.classList.toggle('helping', state.helper); if (!state.helper) return;
    const keyLook = code => { const knob = KNOB_KEYS.indexOf(code), letter = letterAction(code); return knob >= 0 ? `knobkey${knob === state.knob ? ' chosen' : ''}" style="--c:${C(knob)}` : letter ? 'plays' : ''; };
    const keyFace = code => ({ Shift: '⇧', Backspace: '⌫', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Space: 'Space' }[code] || keyLabel(code));
    $('#helper').innerHTML = `<div class="keyboard" aria-hidden="true">${KEYBOARD.flat().map(([code, wide]) => code ? `<i data-wide style="--w:${wide}"><b class="${pressed.has(code) ? 'pressed ' : ''}${keyLook(code)}">${keyFace(code)}</b></i>` : `<i style="--w:${wide}"></i>`).join('')}</div>
        <p class="did">${lastPress || 'Press any key to see what it does'}</p>
        ${helperRows().map(([title, rows]) => `<section><h3>${title}</h3>${rows.map(({ codes, text, knob }) => `<div class="does ${codes.some(isPressed) ? 'pressed' : ''}" ${knob === undefined ? '' : `style="--c:${C(knob)}"`}><span>${shortKeys(codes).map(label => `<kbd class="hint">${label}</kbd>`).join('')}</span><em class="${knob === undefined ? '' : 'tinted'}">${text}</em></div>`).join('')}</section>`).join('')}`;
}
/* A long row of keys is shown as its first and last: 5 to 0 */
const shortKeys = codes => codes.length > 4 ? [keyText(codes[0]), '…', keyText(codes.at(-1))] : codes.map(keyText);

/* Runs before the key does its work, so the list still says what is about to happen */
function helperKey(event, down) {
    const code = /^(Shift|Alt)$/.test(event.key) ? event.key : event.code;
    if (down) pressed.add(code); else pressed.delete(code);
    if (!state.helper) return;
    if (down && code !== 'Shift') {
        const row = helperRows().flatMap(([, rows]) => rows).find(({ codes }) => codes.some(isPressed)), letter = letterAction(code);
        const text = row?.text || (letter ? letter.step === undefined ? face() === 'drums' ? DRUMS[letter.note] : `Note ${raised(midiName(60 + letter.note + 12 * state.octave))}` : `Step ${state.sheet * STEPS + letter.step + 1}` : 'Does nothing here');
        lastPress = `<kbd class="hint">${keyText(`${pressed.has('Shift') ? 'Shift+' : ''}${code}`)}</kbd> ${text}`;
    }
    paintHelper();
}
/* How much room it takes beside the panel, in pixels. It uses what the panel leaves free, but never
   less than 300, or more than it can fill at this height */
const helperWidth = (free, high) => Math.min(high * .55, Math.max(300, free));
