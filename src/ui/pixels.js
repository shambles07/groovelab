'use strict';
/* The track screen: a small display of 128 by 32 dots. Each dot is a square of 3 by 3 pixels of your
   own screen with a gap of 1 around it, or 2 by 2 where there is less room.

   Its shimmer dims every other row by a little, and swaps the rows with each picture your screen shows.
   The whole stays equally bright, so it is calm to look at, also on a slow screen. */

const PANEL = { wide: 128, high: 32, unlit: [17, 18, 21], ink: [244, 245, 246] }, LAMP_SIZE = 11;
const DOT_FONT = {
    1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'], 2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'], 3: ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'],
    4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'], 6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
};
const panel = { pitch: 0, colours: {}, shown: new Int32Array(PANEL.wide * PANEL.high), next: new Int32Array(PANEL.wide * PANEL.high), rate: 60 };
const packColour = ([r, g, b]) => r << 16 | g << 8 | b;
/** Reads any colour the page can write as red, green and blue */
function readColour(css) {
    if (!panel.colours[css]) {
        const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'); probe.fillStyle = css; probe.fillRect(0, 0, 1, 1);
        panel.colours[css] = [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }
    return panel.colours[css];
}

/** Gives every dot a whole number of screen pixels, and puts the display in the middle of its box */
function fitPanel() {
    const canvas = $('#trackscreen'), { left, top, width, height } = canvas.parentElement.getBoundingClientRect(), box = { left, top, height, width: width - $('.trackmore').offsetWidth }, scale = devicePixelRatio, pitch = clamp(Math.floor(Math.min(box.width * scale / PANEL.wide, box.height * scale / PANEL.high)), 1, 4);
    if (pitch !== panel.pitch) { panel.pitch = pitch; canvas.width = PANEL.wide * pitch; canvas.height = PANEL.high * pitch; panel.shown.fill(-1); }
    const sharp = (from, room, size) => (Math.round(from * scale + (room * scale - size) / 2) - from * scale) / scale;
    const place = { left: sharp(box.left, box.width, canvas.width), top: sharp(box.top, box.height, canvas.height), width: canvas.width / scale, height: canvas.height / scale };
    for (const [name, value] of Object.entries(place)) canvas.parentElement.style.setProperty(`--dots-${name}`, `${value}px`);
    canvas.parentElement.style.setProperty('--dot', `${pitch / scale}px`);
}
function paintPanel() {
    const { next, shown, pitch } = panel, { wide, high, unlit, ink } = PANEL, dark = packColour(unlit), ctx = $('#trackscreen').getContext('2d'), style = getComputedStyle(body);
    next.fill(dark);
    const put = (x, y, colour) => { next[y * wide + x] = colour; }, square = (x, y, colour) => { for (let i = 0; i < LAMP_SIZE * LAMP_SIZE; i++) put(x + i % LAMP_SIZE, y + Math.floor(i / LAMP_SIZE), colour(i % LAMP_SIZE, Math.floor(i / LAMP_SIZE))); };
    state.tracks.forEach((t, i) => {
        const left = 6 + i * 21, on = state.selected.has(i), number = trackColour(t.source).match(/--c(\d)/)[1], full = readColour(style.getPropertyValue(`--c${number}`).trim()), level = Math.round((.14 + .86 * live.lamps[i]) * 24) / 24;
        const edge = packColour(full), fill = packColour(full.map((c, n) => Math.round(mix(unlit[n], c, level))));
        square(left, 3, (x, y) => !x || !y || x === LAMP_SIZE - 1 || y === LAMP_SIZE - 1 ? edge : fill);
        if (on) square(left, 18, () => packColour(ink));
        DOT_FONT[i + 1].forEach((row, y) => [...row].forEach((dot, x) => { if (dot === '#') put(left + 3 + x, 20 + y, on ? 0 : packColour(ink)); }));
    });
    /* Only the dots that changed */
    const size = Math.max(1, pitch - 1);
    for (let i = 0; i < next.length; i++) if (next[i] !== shown[i]) {
        shown[i] = next[i]; ctx.fillStyle = `#${next[i].toString(16).padStart(6, '0')}`; ctx.fillRect(i % wide * pitch, Math.floor(i / wide) * pitch, size, size);
    }
}

/** Browsers do not say how fast a screen is, so time a few pictures and take the middle one */
function measureScreen() {
    const gaps = []; let before = 0;
    const next = now => {
        if (before) gaps.push(now - before); before = now;
        if (gaps.length < 24) { requestAnimationFrame(next); return; }
        const frame = gaps.sort((a, b) => a - b)[12]; panel.rate = Math.round(1000 / Math.max(2, frame));
        body.style.setProperty('--frame', `${frame.toFixed(3)}ms`); body.style.setProperty('--shimmer', panel.rate > 90 ? .22 : .12);
    };
    requestAnimationFrame(next);
}
/* The window may have moved to another screen */
addEventListener('focus', measureScreen);
