'use strict';
/* Drawings and icons, all original. Placeholder pictures: the layout is what is being judged.
   Every picture is drawn round 0,0 and stays inside a radius of 140. Colour n belongs to knob n. */
const TAU = Math.PI * 2;
const range = n => [...Array(n).keys()];
const r1 = x => Math.round(x * 10) / 10;
const C = i => `var(--c${i})`;
/* In greyscale the first two shades are too alike to tell synth from drum, so drums take the darkest */
const trackColour = source => C(source === 'drum' && state.colours === 'mono' ? 3 : HUES[source]);

const line = (n, point) => range(n + 1).map(i => { const [x, y] = point(i / n); return `${i ? 'L' : 'M'}${r1(x)} ${r1(y)}`; }).join('');
const circle = (x, y, r, fill, more = '') => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(Math.max(0, r))}" fill="${fill}" ${more}/>`;
const rect = (x, y, w, h, fill, more = '') => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(Math.max(0, w))}" height="${r1(Math.max(0, h))}" fill="${fill}" ${more}/>`;
const stroke = (d, colour, width, more = '') => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${more}/>`;
const polar = (r, turn) => [r * Math.cos(turn * TAU - TAU / 4), r * Math.sin(turn * TAU - TAU / 4)];
const arc = (r, from, to, n = 32) => line(n, k => polar(r, mix(from, to, k)));
const loop = (n, radius) => `${line(n, k => polar(radius(k), k))}Z`;
const wedge = (inner, outer, from, to, n = 12) => `${arc(outer, from, to, n)}${arc(inner, to, from, n).replace('M', 'L')}Z`;

const wave = (x, shape) => {
    const f = x - Math.floor(x), sine = Math.sin(TAU * f), saw = 1 - 2 * f, square = Math.tanh(7 * sine);
    return shape < .5 ? mix(sine, saw, shape * 2) : mix(saw, square, shape * 2 - 1);
};
/* Envelope stage: how far along (0..1) after k of its time. 0 linear, 1 exponential, 2 logarithmic */
const bend = (k, kind) => kind === 1 ? k ** 3 : kind === 2 ? 1 - (1 - k) ** 3 : k;
/* Falling stages use the usual meaning: exponential drops fast and then settles */
const fall = (k, kind) => bend(k, kind === 1 ? 2 : kind === 2 ? 1 : 0);

const ear = (at, width, e) => stroke(arc(140 + e * 4, at - .01 - width * .12, at + .01 + width * .12), C(3), 6);
const ears = (width, e) => ear(.25, width, e) + ear(.75, width, e);
const BOX = [-122, -80, 244, 150];

/* ---------- The filter, drawn from the sums the engine works with ---------- */

/** The picture goes from the lowest to the highest cutoff, and over these loudnesses in dB */
const LOUDEST_DB = 24, SOFTEST_DB = -36, PAD_EDGE = .1;
/** Where the dot of the resonance stands, from the top (0) to the bottom (1), and back */
const resonanceAt = peak => 1 - PAD_EDGE - peak * (1 - 2 * PAD_EDGE), resonanceFrom = place => clamp((1 - PAD_EDGE - place) / (1 - 2 * PAD_EDGE));
/** Fills a box with what the filter lets through. The dot is the cutoff across and the resonance upwards; the thin
    line is the furthest the envelope takes it. Without a dot it is a small sign in the list of filters */
function filterPicture([cutoff, peak, slope, env], id, [x, y, w, h], thumb) {
    const { params } = PAGES.filter.variants[id], [pitch] = params, floor = y + h, push = env * 2 - 1;
    const height = db => y + clamp((LOUDEST_DB - db) / (LOUDEST_DB - SOFTEST_DB), 0, 1.02) * h, across = hz => x + toUnit(pitch, hz) * w;
    const curveAt = place => { const loudness = sound.filter.curveOf(id, toReal(params[2], slope), toReal(pitch, place), peak); return line(thumb ? 60 : 160, k => [x + k * w, height(loudness(toReal(pitch, k)))]); };
    const curve = curveAt(cutoff), body = colour => `<path d="${curve}L${r1(x + w)} ${r1(floor)}L${r1(x)} ${r1(floor)}Z" fill="${C(0)}" ${colour}/>`;
    if (thumb) return body('opacity=".45"') + stroke(curve, C(0), 9);
    const words = clamp(h * .13, 11, 16), marks = [[100, '100'], [1000, '1k'], [10000, '10k']].map(([hz, name]) => `<path d="M${r1(across(hz))} ${r1(y)}V${r1(floor)}" stroke="currentColor" opacity=".16"/><text x="${r1(across(hz) + 4)}" y="${r1(floor - 4)}" font-size="${r1(words)}" fill="currentColor" opacity=".55">${name}</text>`).join('');
    const dotX = x + cutoff * w, dotY = y + resonanceAt(peak) * h, furthest = clamp(cutoff + push * sound.filter.reach / Math.log2(pitch.hi / pitch.lo));
    const moved = Math.abs(push) < .01 ? '' : stroke(curveAt(furthest), C(3), 1.5, 'opacity=".75"') + stroke(`M${r1(dotX)} ${r1(dotY)}H${r1(x + furthest * w)}`, C(3), 3) + circle(x + furthest * w, dotY, 4, C(3));
    return `${marks}<path d="M${r1(x)} ${r1(height(0))}H${r1(x + w)}" stroke="currentColor" opacity=".16"/>${body('opacity=".38"')}${moved}${stroke(curve, C(0), 4)}<path d="M${r1(dotX)} ${r1(y)}V${r1(floor)}" stroke="${C(1)}" stroke-dasharray="3 5" opacity=".8"/>${circle(dotX, dotY, clamp(h * .07, 5, 9), C(1), 'stroke="var(--screen)" stroke-width="2"')}`;
}

/* v: four values 0..1, alt: states of the small buttons, e: note energy, t: phase, x: extra state */
const ART = {
    analog([shape, detune, sub, width], alt, e, t) {
        const ring = (offset, r, depth) => loop(240, k => r + depth * wave(k * 6 + offset + t * .05, shape));
        return `<path d="${ring(.06 + detune * .5, 96, 20)}" fill="${C(1)}"/><path d="${ring(0, 86, 18 + e * 10)}" fill="${C(0)}"/>${circle(0, 0, 12 + sub * 48 + e * 5, C(2))}${ears(width, e)}`;
    },
    /* The sound itself, worked out as the engine does it: the wave that bends (thin) and the note it bends (thick) */
    fm([ratio, depth, feedback, width], alt, e, t, { thumb }) {
        if (thumb) [ratio, depth, feedback, width] = [toUnit(RATIO, 2), .4, 0, .5];
        const shown = 2, far = thumb ? 128 : 200, points = 260, amount = depth * depth * 9 * (.7 + .3 * e), turn = toReal(RATIO, ratio) * shown * TAU / points;
        /* The bending wave also bends itself, by its own last two values. Small steps keep that steady */
        const fine = 6, bends = []; let last = 0, lastButOne = 0;
        for (let i = 0; i <= points * fine; i++) {
            const value = Math.sin(turn * i / fine + feedback * 1.2 * (last + lastButOne) / 2);
            lastButOne = last; last = value; if (i % fine === 0) bends.push(value);
        }
        const x = k => (k * 2 - 1) * far, drawn = (y, high, shape) => line(points, k => [x(k), y + high * shape(Math.round(k * points), k)]);
        return `${stroke(drawn(-62, -(8 + depth * 22), i => bends[i]), C(0), 5)}${stroke(drawn(22, -(52 + e * 6), (i, k) => Math.sin(k * shown * TAU + amount * bends[i])), C(1), thumb ? 12 : 7)}${thumb ? '' : `<g transform="translate(${-far + 118} 0)">${ear(.75, width, e)}</g><g transform="translate(${far - 118} 0)">${ear(.25, width, e)}</g>`}`;
    },
    string([pluck, bright, decay, width], alt, e, t) {
        const dent = k => { const d = Math.abs(((k - pluck + 1.5) % 1) - .5) * TAU; return Math.exp(-d * d * 5); };
        return range(1 + Math.round(decay * 7)).map(i => stroke(loop(90, k => 86 - i * 10 + dent(k) * (18 - i * 2)), C(2), 2.5, `opacity="${r1(1 - i * .1)}"`)).join('')
            + stroke(loop(260, k => 98 + dent(k) * 20 + (2 + bright * 5 + e * 5) * Math.sin(k * TAU * (3 + Math.round(bright * 30)))), C(1), 3)
            + circle(...polar(121 + e * 8 * Math.cos(t * 30), pluck), 8 + e * 3, C(0)) + ears(width, e);
    },
    shaper([fold, shape, bias, width], alt, e, t) {
        const folded = k => Math.sin((wave(k * 5, shape * .5) + bias * .6) * (1 + fold * 6) + e);
        return `<path d="${loop(300, k => 88 + 24 * folded(k))}" fill="${C(0)}"/>${stroke(loop(200, k => 62 + 12 * wave(k * 5, shape)), C(1), 5)}${circle(bias * 26, 0, 24 + e * 6, C(2))}${ears(width, e)}`;
    },
    wavetable([position, warp, detune, width], alt, e, t) {
        return range(7).map(i => { const near = 1 - Math.min(1, Math.abs(i / 6 - position) * 3); return stroke(line(60, k => [-92 + k * 184, -58 + i * 20 - (8 + near * 16 + e * 5) * wave((k + warp * k * k) * 3 + i * detune * .2, i / 6)]), near > .3 ? C(0) : C(i % 2 + 1), 3 + near * 5, `opacity="${r1(.5 + near / 2)}"`); }).join('') + ears(width, e);
    },
    chord([notes, spread, shape, width], alt, e) {
        const count = 2 + Math.round(notes * 4);
        return range(count).map(i => { const [x, y] = polar(20 + spread * 56, i / count); return `<path d="${loop(80, k => 34 + e * 5 + 7 * wave(k * 5, shape))}" transform="translate(${r1(x)} ${r1(y)})" fill="${C(i % 3)}" opacity=".88"/>`; }).join('') + ears(width, e);
    },
    modal([material, bright, decay, width], alt, e, t) {
        const sides = 3 + Math.round(material * 7), plate = r => loop(sides * 12, k => { const a = ((k * sides) % 1 - .5) * TAU / sides; return r * Math.cos(Math.PI / sides) / Math.cos(a); });
        return range(2 + Math.round(decay * 5)).map(i => stroke(plate(110 - i * 10 + e * 5 * Math.cos(t * 30)), C(2), 3, `opacity="${r1(1 - i * .12)}"`)).join('') + `<path d="${plate(56)}" fill="${C(0)}"/>${range(2 + Math.round(bright * 8)).map((i, _, all) => circle(...polar(34, i / all.length), 5, C(1))).join('')}${ears(width, e)}`;
    },
    speech([vowel, throat, breath, width], alt, e) {
        const w = 104 - vowel * 50, h = 18 + vowel * 62 + e * 14;
        return `<ellipse rx="${r1(w)}" ry="${r1(h + 14)}" fill="${C(0)}"/><ellipse rx="${r1(w - 18)}" ry="${r1(h)}" fill="var(--screen)"/><ellipse cy="${r1(h * .45)}" rx="${r1((w - 18) * (.3 + throat * .45))}" ry="${r1(h * .42)}" fill="${C(1)}"/>${range(Math.round(breath * 9)).map(i => circle(-70 + i * 17, -h - 28 - i % 2 * 8, 4, C(2))).join('')}${ears(width, e)}`;
    },
    noise([density, colour, resonance, width], alt, e, t) {
        return range(20 + Math.round(density * 130)).map(i => { const r = 112 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1) ** (.3 + colour * .5), size = 2.5 + resonance * 5 * ((i * 7) % 5) / 4 + e * 2; return circle(...polar(r, i * .381 + t * .02), size, C(i % 3)); }).join('') + ears(width, e);
    },
    /* Everything in view, round the clock: the first effect outside, the second inside */
    sends(v, alt, e, t, { thumb }) {
        return FX_SLOTS.map(fx => sendLevels(fx).map((level, i, all) => { const from = (i + .1) / all.length, to = (i + .9) / all.length, inner = fx ? 22 : 82; return `<path d="${wedge(inner, inner + 54, from, to)}" fill="${C(fx)}" opacity=".16"/><path d="${wedge(inner, inner + 54 * level, from, to)}" fill="${C(fx)}"/>`; }).join('')).join('');
    },
    /* The outline and the marking say which drum it is. The knobs change its size, corners, rings and centre */
    drum([pitch, decay, tone, punch], alt, e, t, { variant, thumb }) {
        const [sides, marking] = DRUM_LOOKS[variant.index], body = 54 + (1 - pitch) * 48, metal = marking === 'metal';
        const skin = r => loop(sides * 20, k => { const a = ((k * sides) % 1 - .5) * TAU / sides, flat = Math.cos(Math.PI / sides) / Math.cos(a); return r * (metal ? 1 - (.1 + tone * .16) * Math.abs(a) * sides / Math.PI : mix(flat, 1, (1 - tone) * .6)); });
        const inside = {
            skin: () => `<path d="${skin(body * .66)}" fill="${C(2)}"/>`,
            wires: () => range(5).map(i => { const y = (i - 2) * body * .26, half = Math.sqrt(1 - (y / body) ** 2) * body * .72; return stroke(`M${r1(-half)} ${r1(y)}H${r1(half)}`, C(2), 6); }).join(''),
            metal: () => [.78, .58, .38].map(r => circle(0, 0, body * r, 'none', `stroke="${C(2)}" stroke-width="4"`)).join(''),
            block: () => `<g transform="rotate(${180 / sides})"><path d="${skin(body * .6)}" fill="${C(2)}"/></g>`,
        }[marking]();
        const rings = range(1 + Math.round(decay * 6)).map(i => stroke(skin(body + 9 + i * 8 + e * 10), C(1), thumb ? 4 : 2, `opacity="${r1(1 - i * .13)}"`)).slice(0, thumb ? 3 : 7).join('');
        return `<g transform="scale(${thumb ? 1.3 : 1})">${rings}<path d="${skin(body)}" fill="${C(0)}"/>${inside}${circle(0, 0, 6 + punch * 20 + e * 14, C(3))}</g>`;
    },
    filter: (v, alt, e, t, { variant, thumb }) => filterPicture(v, `filter-${variant.name}`, BOX, thumb),
    envelope([attack, decay, sustain, release], alt, e) {
        const [x, y, w, h] = BOX, base = y + h, a = .05 + attack * .26, d = .05 + decay * .26, hold = .14, r = .05 + release * .28;
        const stage = (i, from, len, level) => `<path d="${line(36, k => [x + (from + len * k) * w, base - h * level(k)])}L${r1(x + (from + len) * w)} ${base}L${r1(x + from * w)} ${base}Z" fill="${C(i)}"/>`;
        return stage(0, 0, a, k => bend(k, alt[0])) + stage(1, a, d, k => 1 - (1 - sustain) * fall(k, alt[1])) + stage(2, a + d, hold, () => sustain) + stage(3, a + d + hold, r, k => sustain * (1 - fall(k, alt[3]))) + circle(x + a * w, y, 3 + e * 6, 'var(--screen-ink)');
    },
    delay([time, repeats, tone, wet], alt, e) {
        const [x, y, w, h] = BOX, gap = w * (.09 + time * .2), floor = y + h * .82, r = h * .19;
        return rect(x, floor + 4, w, 2 + wet * 20, C(3)) + range(12).filter(i => i * gap < w - r).map(i => {
            const size = r * (.32 + repeats * .68) ** i, lift = i % 2 ? h * .34 : 0;
            return i ? circle(x + r + i * gap, floor - size - lift, size, C(1)) + circle(x + r + i * gap, floor - size - lift, size * (.15 + tone * .6), C(2)) : circle(x + r, floor - r - e * h * .2, r, C(0));
        }).join('');
    },
    reverb([size, decay, tone, wet], alt, e) {
        const [, , w, h] = BOX, walls = 2 + Math.round(decay * 7), s = .4 + size * .6;
        const room = (k, fill, more) => rect(-w * k / 2, -5 - h * k / 2, w * k, h * k, fill, more);
        return room(s, C(0)) + range(walls).map(i => room(s * (1 - (i + 1) / (walls + 1.6)), 'none', `stroke="var(--screen)" stroke-width="${r1(1.5 + e * 3)}"`)).join('') + circle(0, -5, h * (.05 + tone * .12) + e * 4, C(2)) + rect(-w * s / 2, -5 + h * s / 2, w * s, 3 + wet * 20, C(3));
    },
    chorus([rate, depth, spread, wet], alt, e, t) {
        const [x, y, w, h] = BOX;
        return range(4).map(i => stroke(line(90, k => [x + k * w, y + h / 2 + (i - 1.5) * spread * 44 + (6 + depth * 30 + e * 6) * Math.sin(k * TAU * (1 + rate * 5) + i * .9 + t)]), C(i), 3 + (i === 3 ? wet * 5 : 0))).join('');
    },
    /* One wave through the drive: the clean one behind, what comes out in front, the level as two rails */
    drive([amount, tone, blend, level], alt, e, t, { variant, thumb }) {
        /* A thumbnail shows one large wave at a fixed drive, so the types are easy to compare */
        if (thumb) [amount, tone, blend, level] = [.27, 1, 1, .5];
        const [x, y, w, h] = BOX, mid = y + h / 2, gain = 10 ** (amount * DRIVE_REACH / 20), tall = h * (thumb ? .56 : .26 + level * .22), clean = k => Math.sin(k * TAU * (thumb ? 1 : 2)) * .8;
        let soft = 0;
        const driven = range(161).map(i => { const now = clean(i / 160), out = gain > 1 ? variant.shape(now, gain) : now; soft += (mix(now, out, blend) - soft) * (.12 + tone * .88); return soft; });
        const before = stroke(line(80, k => [x + k * w, mid - clean(k) * tall]), C(2), thumb ? 5 : 2 + (1 - blend) * 4), after = stroke(line(160, k => [x + k * w, mid - driven[Math.round(k * 160)] * tall]), C(0), thumb ? 12 : 6 + e * 3);
        if (thumb) return before + after;
        return stroke(`M${x} ${mid - tall - 9}H${x + w}M${x} ${mid + tall + 9}H${x + w}`, C(3), 3) + before + after + circle(x + w * tone, mid + tall + 9, 7, C(1));
    },
    /* Twelve notes in a ring. The ones sounding are joined into a shape */
    harmony(values, alt, e, t, { sounding }) {
        const on = [...new Set(sounding.map(n => n % 12))].sort((a, b) => a - b), at = n => polar(104, n / 12);
        return range(12).map(n => circle(...at(n), on.includes(n) ? 17 + e * 4 : 8, on.includes(n) ? C(0) : '#4b4f55')).join('') + (on.length > 1 ? `<path d="M${on.map(n => at(n).map(r1).join(' ')).join('L')}Z" fill="${C(1)}" fill-opacity=".35" stroke="${C(1)}" stroke-width="6" stroke-linejoin="round"/>` : '');
    },
    /* Tape: six rings, one lap is what the lanes show. The playhead is a clock hand. */
    tape([, speed], alt, e, t, { levels, selected, tape: { head, loop, lanes, turned } }) {
        const [start, end] = loop || [];
        return (!loop ? '' : `<path d="${wedge(34, 144, start, end, 60)}" fill="${C(3)}" opacity=".2"/>${stroke(line(1, k => polar(mix(34, 144, k), start)), C(2), 3)}${stroke(line(1, k => polar(mix(34, 144, k), end)), C(3), 3)}`)
            + lanes.map((lane, i) => stroke(arc(44 + i * 18, 0, 1, 60), '#4b4f55', 1.5) + lane.map(({ a, b }) => stroke(arc(44 + i * 18, a, b, 50), 'var(--screen-ink)', selected.has(i) ? 11 : 6, `opacity="${r1((selected.has(i) ? .75 : .35) + levels[i] * .25)}" style="stroke-linecap:butt"`)).join('')).join('')
            + stroke(line(1, k => polar(mix(24, 148, k), head)), C(0), 3) + circle(0, 0, 14 + speed * 10, C(1)) + stroke(range(3).map(i => line(1, k => polar(mix(5, 11 + speed * 10, k), i / 3 + turned))).join(''), 'var(--screen)', 4);
    },
    /* Mixer: six wedges, length is level, tilt is pan. */
    mixer(v, alt, e, t, { levels, selected, lead, trackValues }) {
        return range(6).map(i => {
            const [level, pan, one, two] = trackValues(i), at = i / 6, half = .062, reach = 40 + level * 92;
            return `<path d="${wedge(34, 134, at - half, at + half)}" fill="#4b4f55" opacity=".5"/><path d="${wedge(34, reach, at - half, at + half)}" fill="${i === lead ? C(0) : 'var(--screen-ink)'}" opacity="${selected.has(i) ? 1 : .4}"/><path d="${wedge(34, 34 + (reach - 34) * levels[i], at - half * .3, at + half * .3)}" fill="var(--screen)"/>`
                + circle(...polar(141, at + (pan - .5) * half * 2), 4, i === lead ? C(1) : 'var(--screen-ink)') + circle(...polar(155, at - half * .45), one * 7, C(2)) + circle(...polar(155, at + half * .45), two * 7, C(3)) + `<text x="${r1(polar(21, at)[0])}" y="${r1(polar(21, at)[1] + 4)}" text-anchor="middle" font-size="12" fill="var(--screen-ink)">${i + 1}</text>`;
        }).join('');
    },
    master([tone, drive, squeeze, ceiling], alt, e, t, { levels }) {
        const loud = levels.reduce((a, b) => a + b, 0) / 6, limit = 70 + ceiling * 70;
        return stroke(arc(limit, 0, 1, 60), C(3), 3) + `<path d="${loop(120, k => (40 + loud * 60 * (1 - squeeze * .5)) * (1 + (tone - .5) * .7 * Math.cos(k * TAU)) + drive * 9 * Math.sin(k * TAU * 18))}" fill="${C(1)}"/>` + circle(0, 0, 34 - squeeze * 18, C(2)) + circle(...polar(56, tone - .5), 7, C(0));
    },
};

/* ---------- Icons, 24 x 24 ---------- */
const icon = (body, box = '0 0 24 24') => `<svg viewBox="${box}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
/* "FX" with a small raised number, with room to spare on all sides */
const effectIcon = n => icon(`<path d="M4 18V8h6M4 13h5M12.500 8l7 10M19.500 8l-7 10"/><path d="${n === 1 ? 'M24 8.200l2-1.400v7' : 'M23.300 8.500c.4-2.200 4.300-2.200 4.300.2 0 1.700-2.800 2.700-4.400 5h4.600'}" stroke-width="1.300"/>`, '0 4 32 17').replace('1.6', '1.3');
const curveIcon = (kind, rising) => icon(`<path d="${line(14, k => [3 + k * 18, rising ? 20 - 16 * bend(k, kind) : 4 + 16 * fall(k, kind)])}"/>`);
const ICONS = {
    grid: icon('<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h6v6h-6z" fill="currentColor"/>'),
    synth: icon('<path d="M2 12c2.500-9 5-9 7.500 0s5 9 7.500 0 3-5 5-5"/>'),
    drum: icon('<ellipse cx="12" cy="8" rx="9" ry="4"/><path d="M3 8v8c0 2.200 4 4 9 4s9-1.800 9-4V8M7.500 11.500v8M16.500 11.500v8"/>'),
    /* A compact cassette, drawn from scratch and tilted like a pick-up */
    tape: icon('<g transform="rotate(-9 12 12)"><rect x="1.500" y="4.500" width="21" height="15" rx="1.500"/><path d="M5 8h14v6.500H5zM6.500 19.500l1.300-3h8.400l1.300 3"/><path class="hub" d="M8.700 9.300a1.900 1.900 0 1 0 .01 0v1.900"/><path class="hub" d="M15.300 9.300a1.900 1.900 0 1 0 .01 0v1.900"/></g>'),
    mixer: icon('<path d="M5 3v18M12 3v18M19 3v18"/><path d="M3 8h4M10 15h4M17 10h4" stroke-width="3.500" stroke-linecap="butt"/>'),
    day: icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'), night: icon('<path d="M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z"/>'),
    drive: icon('<path d="M2 12h2l2.500-6h4l3 12h4l2.500-6h2"/>'), shift: icon('<path d="M12 3.500l8.500 8.500H16v8H8v-8H3.500z"/>'),
    settings: icon('<path d="M3 5h18M3 12h18M3 19h18"/><path d="M8 3v4M15 10v4M10 17v4" stroke-width="3.500" stroke-linecap="butt"/>'),
    filter: icon('<path d="M2 9h8c3 0 3-4 5-4s2 14 7 14"/>'), envelope: icon('<path d="M2 20L8 4l4 8h5l5 8"/>'), motion: icon('<path d="M2 12h3l3-7 5 14 4-10 2 3h3"/>'),
    piano: icon('<path d="M3 5h18v14H3zM9 5v14M15 5v14"/><path d="M7.500 5h3v7h-3zM13.500 5h3v7h-3z" fill="currentColor"/>'),
    fullscreen: icon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'), leavescreen: icon('<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>'), shrink: icon('<path d="M4 12h16M8 4l4 4 4-4M8 20l4-4 4 4"/>'), grow: icon('<path d="M4 12h16M8 8l4-4 4 4M8 16l4 4 4-4"/>'),
    jump: icon('<path d="M4 17h8V7h8"/>'), glide: icon('<path d="M4 17c8 0 8-10 16-10"/>'),
    back: icon('<path d="M12 5l-7 7 7 7M20 5l-7 7 7 7"/>'), ahead: icon('<path d="M4 5l7 7-7 7M12 5l7 7-7 7"/>'),
    loopIn: icon('<path d="M12 4H7v16h5M12 12h8"/>'), loopOut: icon('<path d="M12 4h5v16h-5M4 12h8"/>'), turned: icon('<path d="M10 5l-7 7 7 7M3 12h18"/>'),
    lift: icon('<circle cx="6" cy="6" r="2.800"/><circle cx="6" cy="18" r="2.800"/><path d="M8.200 7.800L20 17M8.200 16.200L20 7"/>'), copy: icon('<path d="M9 9h11v11H9zM5 15H4V4h11v1"/>'), drop: icon('<path d="M8 5H5v16h14V5h-3M9 3h6v4H9zM12 10.500v7M9 14.500l3 3 3-3"/>'),
    erase: icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>'), download: icon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
    undo: icon('<path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10H8"/>'), close: icon('<path d="M6 6l12 12M18 6L6 18"/>'), down: icon('<path d="M6 9l6 6 6-6"/>'), up: icon('<path d="M6 15l6-6 6 6"/>'),
    steps: icon('<path d="M3 14h3v5H3zM8.500 8h3v11h-3zM14 11h3v8h-3zM19.500 5h2v14h-2z"/>'),
    link: icon('<path d="M9.500 14.500l5-5M8 11l-2.500 2.500a3.500 3.500 0 0 0 5 5L13 16M16 13l2.500-2.500a3.500 3.500 0 0 0-5-5L11 8"/>'),
    list: icon('<path d="M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10"/>'), grid: icon('<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>'),
    play: icon('<path d="M7 4l13 8-13 8z" fill="currentColor"/>'), stop: icon('<rect x="5" y="5" width="14" height="14" fill="currentColor"/>'), rec: icon('<circle cx="12" cy="12" r="7" fill="currentColor"/>'),
    left: icon('<path d="M15 5l-7 7 7 7"/>'), right: icon('<path d="M9 5l7 7-7 7"/>'), minus: icon('<path d="M5 12h14"/>'), plus: icon('<path d="M5 12h14M12 5v14"/>'),
};

/* ---------- One icon per drum pad, in the order of DRUMS, drawn in the same line as the rest ---------- */
const DRUM_ICONS = [
    /* Kick: a bass drum from the front, on its feet, with the beater mark */
    '<circle cx="12" cy="11.500" r="8.500"/><circle cx="12" cy="11.500" r="2" fill="currentColor"/><path d="M6 18l-2.500 3.500M18 18l2.500 3.500"/>',
    /* Snare: a shallow drum with its wires, and two sticks */
    '<ellipse cx="12" cy="11.500" rx="9" ry="3"/><path d="M3 11.500v6c0 1.700 4 3 9 3s9-1.300 9-3v-6M7 14.500l2.500 5.500 2.500-5.500 2.500 5.500 2.500-5.500M4 3l7 7M20 3l-7 7"/>',
    /* Clap: two hands meeting */
    '<path d="M11 20.500c-4.500 0-6.500-3-6.500-6V8.500a1.500 1.500 0 0 1 3 0V5.500a1.500 1.500 0 0 1 3 0V20.500M13.500 20.500c4.500 0 6.500-3 6.500-6V8.500a1.500 1.500 0 0 0-3 0V5.500a1.500 1.500 0 0 0-3 0V20.500M12 .8v1.700M7.500 1.500l.8 1.500M16.500 1.500l-.8 1.500"/>',
    /* Closed hat: two cymbals pressed together */
    '<path d="M2.500 10c4 0 6-2.500 9.500-2.500s5.500 2.500 9.500 2.500zM2.500 10c4 0 6 2.500 9.500 2.500s5.500-2.500 9.500-2.500M12 3v4.500M12 12.500V21M8 21.500l4-3.500 4 3.500"/>',
    /* Open hat: the same two, apart */
    '<path d="M2.500 7.500c4 0 6-2.500 9.500-2.500s5.500 2.500 9.500 2.500zM2.500 12.500c4 0 6 2.500 9.500 2.500s5.500-2.500 9.500-2.500zM12 1.500V5M12 15v6M8 21.500l4-3.500 4 3.500"/>',
    /* Low tom: deep, standing on legs */
    '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v10c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 13l-1.500 9M20 13l1.500 9"/>',
    /* High tom: small and shallow, tilted on its arm */
    '<g transform="rotate(-14 12 10)"><ellipse cx="12" cy="7" rx="7" ry="2.700"/><path d="M5 7v5.500c0 1.500 3 2.700 7 2.700s7-1.200 7-2.700V7"/></g><path d="M13 15v6.500M9.500 21.500h7"/>',
    /* Cymbal: tilted on a stand, ringing */
    '<g transform="rotate(-18 12 8)"><path d="M2 9c5 0 7-3 10-3s5 3 10 3z"/></g><path d="M12.300 8.500V21M8 21.500l4.300-3.500 4.200 3.500M3 4.500l1.500 1M7 1.800l.7 1.700"/>',
    /* Deep kick: the bass drum with rings spreading from it */
    '<circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.500" fill="currentColor"/><path d="M5.300 7a8.400 8.400 0 0 0 0 10M18.700 7a8.400 8.400 0 0 1 0 10M2.500 5a12 12 0 0 0 0 14M21.500 5a12 12 0 0 1 0 14"/>',
    /* Rim: a stick laid across the edge */
    '<ellipse cx="12" cy="12" rx="9" ry="3.500"/><path d="M3 12v5c0 1.900 4 3.500 9 3.500s9-1.600 9-3.500v-5M8 13.500L22 4"/>',
    /* Snap: thumb and finger, and the spark between them */
    '<path d="M7 21.500v-4.500L4 13V9.500a1.400 1.400 0 0 1 2.800 0V11.500l7-6a1.500 1.500 0 0 1 2 2.200L12 11.500l3.500-1a1.500 1.500 0 0 1 1 2.900L15 14v4l-1.500 3.500M18 2l-.5 2M22 5.500l-2 .8M21.500 10.500l-2-.7"/>',
    /* Shaker: a maraca */
    '<ellipse cx="15.500" cy="8" rx="5.300" ry="6" transform="rotate(42 15.500 8)"/><path d="M11 12.500L3.500 20.500M4.500 10l-2-1M8 5L6.500 3.500M14 7h.01M17 9h.01M17 5.500h.01"/>',
    /* Ride: wide and flat, with its bell, and a stick on it */
    '<path d="M1.500 11.500h21c-2-1.800-5-2.300-8-2.500 0-1.500-1-2.500-2.500-2.500S9.500 7.500 9.500 9c-3 .2-6 .7-8 2.500zM12 11.500V21M8 21.500l4-3.500 4 3.500M21 2l-4.500 6"/>',
    /* Conga: tall and barrel-shaped */
    '<ellipse cx="12" cy="4.500" rx="5.500" ry="2.200"/><path d="M6.500 4.500C4.800 9 5.500 15 8.500 21.500h7c3-6.500 3.700-12.500 2-17M5.700 10.500c3 1.700 9.600 1.700 12.600 0"/>',
    /* Cowbell */
    '<path d="M8.500 7h7L20 19.500H4zM10 7V3.500h4V7M4 19.500c0 1.300 16 1.300 16 0"/>',
    /* Block: a hollow block and its beater */
    '<path d="M2.500 12h16v8h-16zM2.500 12L5 9h16l-2.500 3M21 9v8l-2.500 3M5.500 16h10M10 5.500l8-3"/><circle cx="9" cy="5.700" r="1.700" fill="currentColor"/>',
].map(body => icon(body));
