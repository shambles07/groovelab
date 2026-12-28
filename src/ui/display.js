'use strict';
/* The red displays of the four knobs. Each has five digits of seven segments that never
   move, and the unit in ordinary letters beside them. Digits after a decimal point are smaller. */

const DISPLAYS = {
    red: { name: 'Red', on: '#ff3b2a' }, amber: { name: 'Amber', on: '#ffb000' },
    green: { name: 'Green', on: '#3fe08a' }, white: { name: 'White', on: '#f1f1ef' },
};
const DIGITS = 5, DIGIT_PITCH = 35, BASELINE = 40, SMALL = .7;
/* How far the display can lean, in degrees, and the thinnest and thickest segment */
const SLANT = { lo: 0, hi: 14 }, THICKNESS = [2, 7.4], UNIT_WEIGHTS = [400, 500, 600, 700];

/* Which segments each character lights. They run clockwise from the top (a to f); g is the middle.
   Seven segments cannot draw an M, so it gets a roof and two legs */
const LIT = {
    0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcfgd', '-': 'g', ' ': '',
    A: 'abcefg', B: 'cdefg', C: 'adef', D: 'bcdeg', E: 'adefg', F: 'aefg', G: 'acdef', I: 'ef', J: 'bcde', L: 'def', M: 'ace', N: 'ceg', O: 'abcdef', P: 'abefg', R: 'eg', S: 'acdfg', T: 'defg', U: 'bcdef',
};
/* Each segment: where it starts and ends */
const SEGMENTS = { a: [5, 4, 23, 4], b: [23, 4, 23, 22], c: [23, 22, 23, 40], d: [5, 40, 23, 40], e: [5, 22, 5, 40], f: [5, 4, 5, 22], g: [5, 22, 23, 22] };
/* Words that need more than five letters, or letters that read better another way */
const CODES = { Major: 'MAJ', Minor: 'MIN', 'Major 7': 'MAJ7', 'Minor 7': 'MIN7', 'Add 9': 'ADD9', Fifth: '5TH', Octave: 'OCT', 'Drop 2': 'DROP2', Spread: 'SPRD' };

/** Splits what a knob says into characters for the digits and a unit. "small" is how many of them follow a decimal point */
function displayParts(text) {
    const fraction = SPEEDS.find(([, name]) => `${name}x` === text); if (fraction) text = `x${+fraction[0].toFixed(3)}`;
    const note = text.match(/^([A-G])(♯?)$/); if (note) return { shown: note[1], unit: note[2], small: 0 };
    const number = text.match(/^(x|Bar )?\+?(-?[\d.]+)(\/\d+)?\s*(.*)$/);
    if (!number) return { shown: CODES[text] || text.toUpperCase().replace(/[^A-Z\d]/g, ''), unit: '', small: 0 };
    const [, before, shown, share, after] = number;
    const unit = before === 'x' ? 'x' : before ? 'bar' : share || after.replace(/^(bar|beat)s$/, '$1').replace(/^(st|nd|rd) inv$/, 'inv');
    return { shown, unit, small: before === 'Bar ' || shown.split('.').length !== 2 ? 0 : shown.split('.')[1].length };
}

/** One segment as a six-sided bar with pointed ends */
function segmentPath(id, thick, place) {
    const [x1, y1, x2, y2] = SEGMENTS[id], flat = y1 === y2, half = thick / 2, gap = .7;
    const points = flat
        ? [[x1 + gap, y1], [x1 + gap + half, y1 - half], [x2 - gap - half, y1 - half], [x2 - gap, y1], [x2 - gap - half, y1 + half], [x1 + gap + half, y1 + half]]
        : [[x1, y1 + gap], [x1 + half, y1 + gap + half], [x1 + half, y2 - gap - half], [x1, y2 - gap], [x1 - half, y2 - gap - half], [x1 - half, y1 + gap + half]];
    return `M${points.map(point => place(point).map(r1).join(' ')).join('L')}Z`;
}
/** The digits as a picture. A point belongs to the digit before it, as on a real display */
function digitsSvg({ shown, small }, slant, weight) {
    const cells = [];
    for (const char of shown) if (char === '.' && cells.length) cells.at(-1).point = true; else cells.push({ char, point: false });
    while (cells.length < DIGITS) cells.unshift({ char: ' ', point: false });
    const paths = { on: '', off: '' }, thick = mix(...THICKNESS, weight), dot = 1.4 + thick * .3;
    cells.slice(-DIGITS).forEach(({ char, point }, i) => {
        /* Small digits move up to the point. The large ones always keep their places */
        const after = i - (DIGITS - small), size = after >= 0 ? SMALL : 1, left = after >= 0 ? (DIGITS - small + after * SMALL) * DIGIT_PITCH : i * DIGIT_PITCH;
        const place = ([x, y]) => [left + x * size, BASELINE - (BASELINE - y) * size], [x, y] = place([30.5, BASELINE - .4]);
        for (const id of Object.keys(SEGMENTS)) paths[(LIT[char] || '').includes(id) ? 'on' : 'off'] += segmentPath(id, thick, place);
        paths[point ? 'on' : 'off'] += `M${r1(x - dot)} ${r1(y)}a${r1(dot)} ${r1(dot)} 0 1 0 ${r1(dot * 2)} 0a${r1(dot)} ${r1(dot)} 0 1 0 ${r1(-dot * 2)} 0Z`;
    });
    return `<svg viewBox="-4 -2 184 48" aria-hidden="true"><g transform="translate(${r1(22 * Math.tan(slant * Math.PI / 180))} 0) skewX(${-slant})"><path class="off" d="${paths.off}"/><path class="on" d="${paths.on}"/></g></svg>`;
}

/** Shows a value on the display of a knob, unless you are typing in it */
function paintDisplay(el, text) {
    if ($('input', el)) return;
    const key = `${text} ${state.slant} ${state.weight}`; if (el.dataset.key === key && $('svg', el)) return;
    const parts = displayParts(text);
    el.dataset.key = key; el.innerHTML = `${digitsSvg(parts, state.slant, state.weight)}<u>${parts.unit}</u>`;
}
/** The look of all displays, and of the units on them */
function paintDisplayLook() {
    const { on } = DISPLAYS[state.display] || DISPLAYS.red;
    body.style.setProperty('--seg', on); body.style.setProperty('--unit-slant', `${-state.slant}deg`);
    body.style.setProperty('--unit-weight', UNIT_WEIGHTS[Math.min(3, Math.floor(state.weight * 4))]);
    for (const [id, value, words] of [['slant', state.slant, `${state.slant}°`], ['weight', state.weight * 100, `${Math.round(state.weight * 100)}%`]]) { $(`#look-${id}`).value = value; $(`#look-${id}`).previousElementSibling.textContent = words; }
}
const displayCommands = {
    display(id) { state.display = id; },
    slant(degrees) { state.slant = clamp(Math.round(degrees), SLANT.lo, SLANT.hi); },
    weight(percent) { state.weight = clamp(percent / 100); },
};
const lookSlider = (id, name, hi) => `<div class="line"><div class="swing"><label for="look-${id}">${name}</label><b></b><input type="range" id="look-${id}" data-look="${id}" min="0" max="${hi}" step="1"></div></div>`;
const displaySettings = () => `<h3>Displays</h3><div class="swatches four" role="radiogroup" aria-label="Display colour">${Object.entries(DISPLAYS).map(([id, { name, on }]) => `<button role="radio" data-set="display:${id}"><svg viewBox="0 0 72 18" aria-hidden="true">${rect(0, 0, 72, 18, '#120706')}${rect(8, 7, 56, 4, on)}</svg><span>${name}</span></button>`).join('')}</div>${lookSlider('slant', 'Slant', SLANT.hi)}${lookSlider('weight', 'Boldness', 100)}`;
