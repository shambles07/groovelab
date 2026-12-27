'use strict';
/* The mixer: six strips between two VU meters.

   A strip has a ladder of square lights on each side, one for the left channel and one for
   the right. They show peaks, after the fader and pan. The needles show how loud the whole
   mix feels: slow, like the real thing, so a short click hardly moves them. */

/* ---------- Lights ---------- */

/** The level in dB at which each light comes on, from the bottom up. The last is full scale */
const LADDER = [-42, -36, -31, -27, -23, -19, -16, -13, -10, -7, -4, 0];
const inDecibels = level => 20 * Math.log10(Math.max(level, 1e-6));
/** How fast the lights fall, in dB a second. They rise at once */
const LADDER_FALL = 40;

/* ---------- Needles ---------- */

const VU = {
    marks: [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3], most: 3, swing: 46,
    /* The usual match between needles and digital sound: 0 VU is a steady tone 18 dB below full scale */
    zero: -18,
    /* An average reads lower than a sine wave's true strength by this much */
    sine: Math.PI / 2 / Math.SQRT2,
    /* A needle on a spring: there in 0.3 s, and a hair past it */
    spring: 13.5, damping: .81,
    /* The light stays on this long, in seconds, so that you can see it */
    hold: .6,
};
const PIVOT = [80, 130], ARC = 88;
/** Where a level sits on the scale, 0 to 1. The needle follows voltage, which crowds the quiet end */
const vuPlace = decibels => 10 ** ((decibels - VU.most) / 20);
const vuPoint = (place, radius) => { const angle = (place * 2 - 1) * VU.swing * Math.PI / 180; return [PIVOT[0] + radius * Math.sin(angle), PIVOT[1] - radius * Math.cos(angle)].map(r1); };
const vuArc = (from, to, radius) => `M${vuPoint(from, radius).join(' ')}A${radius} ${radius} 0 0 1 ${vuPoint(to, radius).join(' ')}`;

function vuHtml(side, name) {
    const zero = vuPlace(0), loud = mark => mark > 0 ? 'class="over"' : '';
    const marks = VU.marks.map(mark => { const at = vuPlace(mark), [x, y] = vuPoint(at, ARC + 14); return `<path d="M${vuPoint(at, ARC).join(' ')}L${vuPoint(at, ARC + (mark % 10 && mark !== 3 ? 6 : 9)).join(' ')}" ${loud(mark)}/><text x="${x}" y="${y}" ${loud(mark)}>${Math.abs(mark)}</text>`; }).join('');
    return `<div class="vu" data-title="VU, ${name.toLowerCase()}" data-about="How loud the finished mix is on this side. Around 0 is a healthy level. The light says the limiter is holding the mix down">
        <svg viewBox="0 14 160 108" preserveAspectRatio="xMidYMax meet" role="img" aria-label="VU meter, ${name.toLowerCase()} channel">
            <path d="${vuArc(0, zero, ARC)}"/><path d="${vuArc(zero, 1, ARC - 2)}" class="over zone"/>${marks}
            <text x="10" y="42" class="sign">−</text><text x="150" y="42" class="sign over">+</text><text x="80" y="82" class="unit">VU</text>
            <path class="needle" d="M${PIVOT.join(' ')}V34"/>
        </svg>
        <div class="hood"><b>${side}</b><i class="overload"></i></div></div>`;
}
const stripHtml = i => `<div class="strip6" data-strip="${i}"><i class="ladder"></i><b></b><div class="fader" data-fader="${i}" role="slider" aria-label="Track ${i + 1} level"><i></i></div>
    <button data-trackalt="${i}:0"><span>Mute</span></button><button data-trackalt="${i}:1"><span>Solo</span></button><span class="sends" data-title="Sends" data-about="To FX 1 and FX 2. Set them with the last two knobs"><i></i><i></i></span><i class="ladder"></i></div>`;
const mixerHtml = () => vuHtml('L', 'Left') + range(TRACKS).map(stripHtml).join('') + vuHtml('R', 'Right');

/* ---------- Painting ---------- */

const meters = { ladders: Array(TRACKS * 2).fill(-Infinity), needles: [0, 0].map(() => ({ at: 0, speed: 0 })), overload: 0 };

/* What the knobs and buttons say */
function paintStrips() {
    if (state.mode !== 'mixer') return;
    $$('.strip6').forEach((el, i) => {
        const t = state.tracks[i], name = `${i + 1} ${t.source === 'drum' ? 'Drums' : PAGES.synth.variants[t.variant.synth].name}`;
        el.classList.toggle('on', state.selected.has(i)); el.style.setProperty('--led', `var(--c${HUES[t.source]})`);
        $('b', el).textContent = name;
        $('.fader i', el).style.height = `${t.values.track[0] * 100}%`;
        $$('.sends i', el).forEach((bar, n) => bar.style.setProperty('--send', t.values.track[2 + n].toFixed(3)));
        $$('button', el).forEach((b, n) => { b.classList.toggle('on', !!t.alts.track[n]); b.setAttribute('aria-pressed', !!t.alts.track[n]); });
    });
}

/** Moves lights and needles on by dt seconds. Returns whether anything is still moving */
function runMeters(dt) {
    let moving = false;
    meters.ladders = meters.ladders.map((was, n) => {
        const now = Math.max(inDecibels(sound.running ? sound.sides[n] : live.levels[n >> 1]), was - LADDER_FALL * dt);
        if (now < LADDER[0]) return -Infinity;
        moving = true;
        return now;
    });
    meters.needles.forEach((needle, side) => {
        const loudness = sound.running ? sound.loudness[side] * VU.sine : 0, target = Math.min(1.06, loudness / 10 ** ((VU.zero + VU.most) / 20));
        /* Small steps keep the spring steady when the screen is slow */
        for (let left = dt; left > 0; left -= .008) {
            const step = Math.min(left, .008);
            needle.speed += (VU.spring ** 2 * (target - needle.at) - 2 * VU.damping * VU.spring * needle.speed) * step;
            needle.at = Math.max(0, needle.at + needle.speed * step);
        }
        if (Math.abs(target - needle.at) > .002 || Math.abs(needle.speed) > .01) moving = true;
    });
    meters.overload = sound.running && sound.limiter < .98 ? VU.hold : Math.max(0, meters.overload - dt);
    return moving || meters.overload > 0;
}
function paintMeters() {
    if (state.mode !== 'mixer') return;
    $$('.ladder').forEach((el, n) => el.style.setProperty('--lit', LADDER.filter(limit => meters.ladders[n] >= limit).length));
    $$('.needle').forEach((el, side) => el.setAttribute('transform', `rotate(${r1((meters.needles[side].at * 2 - 1) * VU.swing)} ${PIVOT.join(' ')})`));
    $$('.overload').forEach(el => el.classList.toggle('on', meters.overload > 0));
}
