'use strict';
/* The small screens of the large layout. Each draws what its knobs do, in the pixels it has:
   v holds the four knobs from 0 to 1, a their second settings, w and h the size. */

/** Colour n belongs to knob n, as everywhere */
const pen = (d, n, width = 4) => stroke(d, C(n), width);
const below = (d, n, from, to, floor) => `<path d="${d}L${r1(to)} ${r1(floor)}L${r1(from)} ${r1(floor)}Z" fill="${C(n)}" opacity=".32"/>`;
/** A picture of the browser, drawn round 0,0, in the middle of a screen */
const centred = (picture, w, h, reach) => `<g transform="translate(${r1(w / 2)} ${r1(h / 2)}) scale(${(h / 2 / reach).toFixed(3)})">${picture}</g>`;
/** Two eyes and a mouth that opens with the sound */
const smile = energy => `<g>${[-19, 19].map(x => `<ellipse cx="${x}" cy="-12" rx="12" ry="${r1(16 - energy * 3)}" fill="#fff"/>${circle(x * .82, -8, 6.5, '#221a2e')}`).join('')}<path d="M-21 15q21 ${r1(14 + energy * 34)} 42 0z" fill="#221a2e"/></g>`;

const FACES = new Set(['analog', 'string', 'drum']);

const DESK_SCREENS = {
    sound(v, a, w, h, { energy, phase }) {
        const now = variant(), kind = now.kind || variantId();
        const extra = { variant: now, sounding: sounding().length ? sounding() : (live.chord?.notes || []).map(n => n.midi) };
        return centred(ART[kind](v, a, energy, phase, extra) + (FACES.has(kind) ? smile(energy) : ''), w, h, 126);
    },
    filter([cutoff, peak, slope, env], a, w, h) {
        const steep = 10 + Math.round(slope * 3) * 10, { name } = variant();
        const low = k => 1 / Math.sqrt(1 + Math.exp((k - cutoff) * steep)), high = k => low(2 * cutoff - k);
        const body = { 'Low-pass': low, 'High-pass': high, 'Band-pass': k => Math.min(1, 1.5 * low(k - .08) * high(k + .08)) }[name];
        const at = k => [k * w, h * .94 - clamp((body(k) + peak * .6 * Math.exp(-(((k - cutoff) * 18) ** 2))) / 1.65) * h * .9], curve = line(160, at), [x, y] = at(cutoff);
        const reach = clamp(cutoff + (a[3] ? -1 : 1) * env * .35) * w;
        return below(curve, 0, 0, w, h) + pen(curve, 0) + (env > .01 ? pen(`M${r1(x)} ${r1(h * .1)}H${r1(reach)}`, 3, 3) + circle(reach, h * .1, 4, C(3)) : '') + circle(x, y, 3.5 + peak * 4, C(1));
    },
    /* Left: what goes in across, what comes out upwards. Right: a wave before and after */
    drive([amount, tone, blend, level], a, w, h) {
        const { shape } = variant(), gain = 10 ** (amount * DRIVE_REACH / 20), out = x => mix(x, gain > 1 ? shape(x, gain) : x, blend);
        const wide = Math.min(w * .34, h * 1.5), left = w * .04, mid = h / 2, tall = h * .4, from = left + wide + w * .06, room = w * .96 - from, loud = tall * (.55 + level * .45);
        let soft = 0;
        const driven = range(161).map(i => { soft += (out(Math.sin(i / 160 * TAU * 2) * .8) - soft) * (.12 + tone * .88); return soft; });
        return `<path d="M${r1(left)} ${r1(mid + tall)}L${r1(left + wide)} ${r1(mid - tall)}" stroke="currentColor" opacity=".35" stroke-dasharray="4 5"/>` + pen(line(60, k => [left + k * wide, mid - out(k * 2 - 1) * tall]), 0)
            + stroke(line(120, k => [from + k * room, mid - Math.sin(k * TAU * 2) * .8 * loud]), C(2), 1.5, `opacity="${r1(.9 - blend * .4)}"`) + pen(line(160, k => [from + k * room, mid - driven[Math.round(k * 160)] * loud]), 1);
    },
    envelope([attack, decay, sustain, release], a, w, h) {
        const x = w * .03, wide = w * .94, floor = h * .92, tall = h * .8, times = [.04 + attack * .25, .05 + decay * .28, .13, .05 + release * .28];
        const levels = [k => bend(k, a[0]), k => 1 - (1 - sustain) * fall(k, a[1]), () => sustain, k => sustain * (1 - fall(k, a[3]))];
        let from = x;
        return times.map((time, i) => { const start = from, curve = line(30, k => [start + k * time * wide, floor - levels[i](k) * tall]); from += time * wide; return below(curve, i, start, from, floor) + pen(curve, i); }).join('');
    },
    /* Notes that start the wave again draw it standing still, otherwise it rolls past */
    lfo(v, a, w, h, { now, which }) {
        if (which && state.scope === 'xy') return centred(figureScope(now), w, h, SCOPE.height * 1.25);
        const lfo = now.lfos[which], stands = lfo.mode === 1 || lfo.mode > 2, fast = lfo.speed > 4, shown = fast && !stands ? { ...lfo, turns: lfo.turns / lfo.speed * 1.5 } : lfo;
        const wide = 2.5 / lfo.speed, { marks, age } = now, y = value => h / 2 - value * h * .4, since = t => stands ? t : fast || lfo.mode === 2 ? null : sinceMark(marks, t), time = k => (stands ? k : k - 1) * wide;
        const height = k => lfoHeight(shown, which, stands ? 0 : time(k), since(time(k)));
        const ticks = stands || fast ? '' : marks.filter(mark => mark > -wide).map(mark => rect((1 + mark / wide) * w - 1.5, h * .84, 3, h * .16, C(3))).join('');
        const dot = stands && age !== null && age < wide ? circle(age / wide * w, y(height(age / wide)), 5, 'currentColor') : '';
        return `<path d="M0 ${r1(h / 2)}H${w}" stroke="currentColor" opacity=".22"/>${pen(line(220, k => [k * w, y(height(k * .9999))]), which ? 2 : 0)}${ticks}${dot}`;
    },
    delay([time, repeats, tone], a, w, h) {
        const gap = w * (.05 + time * .2);
        return range(20).map(i => ({ x: w * .05 + i * gap, tall: h * .8 * (.12 + repeats * .86) ** i })).filter(({ x, tall }) => x < w * .97 && tall > 1).map(({ x, tall }, i) => rect(x, (h - tall) / 2, 8, tall, C(i ? 1 : 0), `rx="4" opacity="${r1(i ? .35 + tone * .65 : 1)}"`)).join('');
    },
    reverb([size, decay, tone], a, w, h) {
        const gap = 6 + size * 7;
        return range(Math.floor(w * .9 / gap)).map(i => { const tall = h * .82 * Math.exp(-i * gap / w * (9 - decay * 7.5)); return rect(w * .05 + i * gap, (h - tall) / 2, 4, Math.max(1.5, tall), C(i % 2 ? 1 : 0), `rx="2" opacity="${r1(.35 + tone * .65)}"`); }).join('');
    },
    /* A dot for each voice: a row for each note, spread as wide as you hear it */
    voices(v, a, w, h) {
        const { voices, detune, spread, unison } = track().stack, copies = stackedOn({ voices, unison }), notes = Math.floor(voices / copies);
        if (onDrums()) return `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central" fill="currentColor" font-size="${Math.min(16, w / 14)}">2 for each drum</text>`;
        const columns = copies > 1 ? 1 : Math.min(notes, 8), rows = Math.ceil(notes / columns), size = Math.min(6, h / rows / 2.8);
        return range(notes).map(note => range(copies).map(copy => {
            const side = copies > 1 ? 2 * copy / (copies - 1) - 1 : columns > 1 ? (note % columns) / (columns - 1) * 1.4 - .7 : 0, row = copies > 1 ? note : Math.floor(note / columns);
            return circle(w / 2 + side * w * .42 * (copies > 1 ? .12 + spread / 114 : 1), h * (row + .5) / rows + (copies > 1 ? side * detune / 100 * h / rows * .3 : 0), size, C(note % 4));
        }).join('')).join('');
    },
};
