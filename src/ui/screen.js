'use strict';
/* The chord screen: a small OLED, drawn pixel by pixel. From left to right: the lowest note
   you play, the keys on a little piano, and the name of the chord. "Fine" is about 256
   pixels wide and "Pixels" about 128, like the screens on small hardware. */

const SCREENS = [['fine', 'Fine'], ['pixels', 'Pixels']];
/* Size of one pixel, compared to the font size of the device */
const PIXEL = { fine: .119, pixels: .237 };
/* An OLED like this shows a few shades only. 0 is black, 4 is full brightness */
const SHADES = [0, .2, .48, .76, 1], GLOW = [228, 240, 255];
const shade = level => `rgb(${GLOW.map(c => Math.round(c * SHADES[level])).join(' ')})`;
const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11], BLACK_KEYS = [1, 3, 6, 8, 10];

/* Letters of five by seven dots for small text on large pixels. Two characters are one
   column of dots, as a hexadecimal number whose lowest bit is the top dot */
const DOTS = {
    ' ': '00', '(': '1C2241', ')': '41221C', '+': '08083E0808', ',': '5030', '-': '080808', '.': '6060', '/': '2010080402', '0': '3E5149453E',
    '1': '427F40', '2': '4261514946', '3': '2141454B31', '4': '1814127F10', '5': '2745454539', '6': '3C4A494930', '7': '0171090503', '8': '3649494936',
    '9': '064949291E', A: '7E1111117E', B: '7F49494936', C: '3E41414122', D: '7F4141221C', E: '7F49494941', F: '7F09090901', G: '3E4149497A',
    H: '7F0808087F', I: '417F41', J: '2040413F01', K: '7F08142241', L: '7F40404040', M: '7F020C027F', N: '7F0408107F', O: '3E4141413E', P: '7F09090906',
    Q: '3E4151215E', R: '7F09192946', S: '4649494931', T: '01017F0101', U: '3F4040403F', V: '1F2040201F', W: '3F4038403F', X: '6314081463',
    Y: '0708700807', Z: '6151494543', a: '2054545478', b: '7F48444438', c: '3844444420', d: '384444487F', e: '3854545418', f: '087E090102',
    g: '0C5252523E', h: '7F08040478', i: '447D40', j: '2040443D', k: '7F102844', l: '417F40', m: '7C04180478', n: '7C08040478', o: '3844444438',
    p: '7C14141408', q: '081414187C', r: '7C08040408', s: '4854545420', t: '043F444020', u: '3C4040207C', v: '1C2040201C', w: '3C4030403C',
    x: '4428102844', y: '0C5050503C', z: '4464544C44', '♯': '147F147F14', '♭': '7F4830',
};
const dotColumns = letter => (DOTS[letter] || '').match(/../g)?.map(pair => parseInt(pair, 16)) || [0];
function writeDots(ctx, text, x, y, level, { room = Infinity, align = 'left' }) {
    const width = word => [...word].reduce((sum, letter) => sum + dotColumns(letter).length + 1, -1);
    while (text.length > 1 && width(text) > room) text = text.slice(0, -1);
    let at = Math.round(x - (align === 'right' ? width(text) : align === 'centre' ? width(text) / 2 : 0));
    ctx.fillStyle = shade(level);
    for (const letter of text) for (const column of [...dotColumns(letter), 0]) { for (let dot = 0; dot < 8; dot++) if (column >> dot & 1) ctx.fillRect(at, Math.round(y) - 7 + dot, 1, 1); at++; }
    return width(text);
}

/* Writes text that fits "room", and returns how wide it came out. Sharps and flats sit small and high */
function write(ctx, text, x, y, size, level, { room = Infinity, align = 'left' } = {}) {
    if (state.screen === 'pixels' && size < 15) return writeDots(ctx, text, x, y, level, { room, align });
    const font = px => `600 ${px}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`, parts = text.split(/([♯♭])/).filter(Boolean);
    const measure = px => parts.map(part => { ctx.font = font(/[♯♭]/.test(part) ? px * .72 : px); return ctx.measureText(part).width; });
    let widths = measure(size), total = widths.reduce((a, b) => a + b, 0);
    if (total > room) { size *= room / total; widths = measure(size); total = widths.reduce((a, b) => a + b, 0); }
    let at = Math.round(x - (align === 'right' ? total : align === 'centre' ? total / 2 : 0));
    ctx.fillStyle = shade(level); ctx.textBaseline = 'alphabetic';
    parts.forEach((part, i) => {
        const sign = /[♯♭]/.test(part); ctx.font = font(sign ? size * .72 : size);
        ctx.fillText(part, at, Math.round(y - (sign ? size * .22 : 0))); at += widths[i];
    });
    return total;
}

/* Two octaves of piano from the C below the lowest note. Notes beyond it fold back into it */
function drawPiano(ctx, x, y, w, h, notes) {
    const wide = Math.floor(w / 14), left = Math.round(x + (w - wide * 14) / 2), start = notes.length ? Math.floor(notes[0] / 12) * 12 : 60;
    const held = new Set(notes.map(n => n - start < 24 ? n - start : 12 + (n - start) % 12));
    for (let i = 0; i < 14; i++) {
        const on = held.has(12 * Math.floor(i / 7) + WHITE_KEYS[i % 7]), at = left + i * wide, fade = ctx.createLinearGradient(0, y, 0, y + h);
        fade.addColorStop(0, shade(1)); fade.addColorStop(1, shade(on ? 4 : 2)); fade.addColorStop(on ? .45 : .9, shade(on ? 4 : 2));
        ctx.fillStyle = fade; ctx.fillRect(at, y, wide - 1, h);
    }
    const slim = Math.max(3, Math.round(wide * .62)), tall = Math.round(h * .58);
    for (let octave = 0; octave < 2; octave++) for (const n of BLACK_KEYS) {
        const on = held.has(octave * 12 + n), at = left + (octave * 7 + WHITE_KEYS.indexOf(n - 1) + 1) * wide - Math.ceil(slim / 2) - 1 + (slim % 2);
        ctx.fillStyle = shade(0); ctx.fillRect(at - 1, y, slim + 2, tall + 1);
        ctx.fillStyle = shade(on ? 4 : 1); ctx.fillRect(at, y, slim, tall);
    }
}
/* The 16 pads, in the two rows you see on the keyboard */
function drawPads(ctx, x, y, w, h, notes) {
    const size = Math.floor(Math.min(w / 8, h / 2)), left = Math.round(x + (w - size * 8) / 2), top = Math.round(y + (h - size * 2) / 2), held = new Set(notes.map(n => modulo(n - DRUM_BASE, 16)));
    for (let i = 0; i < 16; i++) { ctx.fillStyle = shade(held.has(i) ? 4 : 1); ctx.fillRect(left + i % 8 * size, top + (i < 8 ? 1 : 0) * size, size - Math.max(1, size >> 3), size - Math.max(1, size >> 3)); }
}

/* "C♯maj7/E" is drawn as a big C♯ and a small maj7/E */
function splitName(chord) {
    if (chord.drums) return [state.screen === 'fine' ? chord.name : chord.notes.map(n => DRUMS_SHORT[modulo(n.midi - DRUM_BASE, DRUMS_SHORT.length)]).join('+'), ''];
    if (chord.notes.length < 3) return [chord.notes.length === 1 ? '' : chord.detail, ''];
    const [, root, rest] = chord.name.match(/^([A-G][♯♭]?)(\S*)$/) || [null, chord.name, ''];
    return [root, rest === '' ? 'maj' : rest.startsWith('/') ? `maj${rest}` : rest];
}

function drawScreen(canvas, chord, mode, asleep) {
    const fine = state.screen === 'fine', box = canvas.parentElement, em = parseFloat(getComputedStyle(device).fontSize), pixel = Math.max(1, Math.round(em * PIXEL[state.screen] * devicePixelRatio)) / devicePixelRatio;
    const W = Math.floor(box.clientWidth / pixel), H = Math.floor(box.clientHeight / pixel); if (W < 20 || H < 10) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    canvas.style.width = `${W * pixel}px`; canvas.style.height = `${H * pixel}px`; box.style.setProperty('--pixel', `${pixel}px`); box.style.setProperty('--gap', `${1 / devicePixelRatio}px`); box.classList.toggle('dotted', !fine && pixel * devicePixelRatio >= 3);
    const ctx = canvas.getContext('2d', { willReadFrequently: true }), narrow = W < H * 2.2, gap = Math.max(2, Math.round(H * .05));
    ctx.fillStyle = shade(0); ctx.fillRect(0, 0, W, H);

    /* Phones have a nearly square screen: name above piano. Otherwise: note, piano, name, and a line of notes below */
    const line = narrow ? 0 : Math.round(H * (fine ? .2 : .24)), tall = H - line - gap * (line ? 3 : 2), side = narrow ? 0 : Math.round(H * .62), keys = narrow ? W - gap * 2 : Math.round(W * .39), notes = chord?.notes.map(n => n.midi) || [];
    const piano = narrow ? { x: gap, y: Math.round(H * .58), h: H - Math.round(H * .58) - gap } : { x: gap * 2 + side, y: gap, h: tall }, name = narrow ? { x: gap, w: W - gap * 2, h: Math.round(H * .56) } : { x: piano.x + keys + gap * 2, w: W - piano.x - keys - gap * 3, h: tall + gap };
    (chord?.drums || (!chord && onDrums()) ? drawPads : drawPiano)(ctx, piano.x, piano.y, keys, piano.h, notes);
    if (chord) {
        const [big, small] = splitName(chord), low = chord.notes[0];
        if (!narrow) {
            const letter = chord.drums ? `${modulo(low.midi - DRUM_BASE, 16) + 1}` : pitchName(low.midi), size = tall * .95, wide = write(ctx, letter, gap, gap + tall * .68, size, 4, { room: side * .8 });
            if (!chord.drums) write(ctx, `${Math.floor(low.midi / 12) - 1}`, gap + wide + gap * .4, gap + tall * .68, size * .42, 2);
            write(ctx, chord.drums ? 'Pad' : fine ? `MIDI ${low.midi}` : `${low.midi}`, gap, gap + tall * .98, Math.max(9, tall * .26), 2, { room: side });
        }
        const base = narrow ? name.h * .56 : gap + tall * .56, size = narrow ? name.h * .62 : tall * .78, words = !small, wide = write(ctx, big, name.x, words ? base * .86 : base, words ? size * .55 : size, 4, { room: small ? name.w * .5 : name.w });
        if (small) write(ctx, small, name.x + wide + gap * .6, base, size * .5, 4, { room: name.w - wide - gap });
        const second = narrow || chord.drums ? '' : chord.also ? `or ${chord.also}` : chord.notes.length > 2 && chord.detail !== 'Root position' ? chord.detail : '';
        if (second) write(ctx, second, name.x, gap + tall * .98, Math.max(9, tall * .3), 2, { room: name.w });
    } else write(ctx, 'Play a note', narrow ? W / 2 : name.x, narrow ? name.h * .5 : gap + tall * .6, Math.max(9, tall * .34), 2, { room: name.w, align: narrow ? 'centre' : 'left' });
    if (line) {
        const y = H - gap * 1.2, size = Math.max(9, line * .92); ctx.fillStyle = shade(1); ctx.fillRect(gap, H - line - gap * 1.4, W - gap * 2, 1);
        /* Large pixels leave no room for the key, so they show the kind of chord only */
        const right = mode ? write(ctx, fine ? mode : mode.split(',')[0], W - gap, y, size, 3, { align: 'right', room: W * .4 }) + gap * 2 : 0;
        let x = gap;
        for (const n of chord?.drums ? [] : chord?.notes || []) {
            if (x + size * 1.6 > W - right) break;
            x += write(ctx, n.name, x, y, size, 3) + size * .16; if (fine) x += write(ctx, `${n.midi}`, x, y, size * .86, 2) + size * .1; x += size * .42;
        }
    }

    /* Every dot of the panel has one of the five shades. Empty areas get a fine chequered glow */
    const picture = ctx.getImageData(0, 0, W, H), { data } = picture, dim = asleep ? .6 : 1;
    for (let i = 0; i < data.length; i += 4) {
        const want = data[i + 2] / 255, nearest = SHADES.reduce((best, s) => Math.abs(s - want) < Math.abs(best - want) ? s : best), x = i / 4 % W, y = Math.floor(i / 4 / W);
        const lit = nearest || ((x + y) % 2 ? 0 : .07);
        for (let c = 0; c < 3; c++) data[i + c] = GLOW[c] * lit * (nearest ? dim : 1);
    }
    ctx.putImageData(picture, 0, 0);
}

function paintNotes(force) {
    const notes = sounding(), key = notes.join();
    if (!force && key === live.chordKey) return;
    live.chordKey = key;
    const drums = onDrums(), chord = chordSetup();
    if (notes.length) live.chord = drums ? { drums, name: notes.map(n => DRUMS[modulo(n - DRUM_BASE, DRUMS.length)]).join(' + '), detail: 'Drum pad', also: '', notes: notes.map(midi => ({ midi, name: midiName(midi) })) } : { drums, ...detectChord(notes) };
    if (live.chord?.drums !== drums) live.chord = null;
    const now = live.chord, mode = chord ? `${chord.type}${chord.inKey ? `, ${NOTE_NAMES[chord.key]} ${chord.scale.toLowerCase()}` : ''}` : '';
    $('#notes').setAttribute('aria-label', now ? [`${now.name}, ${now.detail}`, now.also && `or ${now.also}`, now.notes.map(n => `${n.name} ${n.midi}`).join(' '), mode].filter(Boolean).join('. ') : 'Chord. Play a note');
    drawScreen($('#chordscreen'), now, mode, !notes.length);
}
