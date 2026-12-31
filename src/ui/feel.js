'use strict';
/* How the panel answers you: a light that follows the cursor, buttons that sink, and a
   background that glows with the music. None of it carries information, so nothing is lost
   on a touch screen, or for someone whose device asks for less motion. */

const PRESSABLE = 'button:not(:disabled), .step, .cell:not(.off), .knob, .sendbar, .lanename, #keys [data-note]';

/* ---------- Small movements that show a change. The browser runs them, so they cost the page nothing while they play ---------- */

const move = (ms, ...frames) => ({ frames, ms });
const POP = move(230, { scale: .7 }, { scale: 1.08, offset: .55 }, { scale: 1 }), SHRINK = move(170, { scale: 1.06 }, { scale: .86, offset: .5 }, { scale: 1 });
const HIT = move(170, { scale: 1.07 }, { scale: 1 }), SPRING = move(280, { scale: .7 }, { scale: 1.18, offset: .5 }, { scale: 1 });
const RUN_IN = move(150, { opacity: .25, translate: '-.5em 0' }, { opacity: 1, translate: '0 0' }), UNFOLD = move(170, { opacity: .2, translate: '0 -.6em' }, { opacity: 1, translate: '0 0' });
const ARRIVE = move(190, { opacity: 0, scale: .9 }, { opacity: 1, scale: 1 });
const slideIn = side => move(200, { opacity: 0, translate: `${side * 3}em 0` }, { opacity: 1, translate: '0 0' });
function animate(el, { frames, ms }, delay = 0) { if (el && !calm.matches) el.animate(frames, { duration: ms, delay, easing: 'ease-out', fill: 'backwards' }); }

/* ---------- The light under the cursor. One element, laid over whatever you point at ---------- */

const shine = { el: $('#shine'), on: null };
/** 0 is black, 1 is white. See-through things count as dark, because the panels under them are */
function brightness(colour) {
    const [r, g, b, a = 1] = colour.match(/[\d.]+/g).map(Number), top = colour.startsWith('rgb') ? 255 : 1;
    return a === 0 ? 0 : (.2126 * r + .7152 * g + .0722 * b) / top;
}
function shineOn(el, event) {
    if (el !== shine.on) {
        shine.on = el; shine.el.classList.toggle('show', !!el); if (!el) return;
        const look = getComputedStyle(el);
        shine.el.style.borderRadius = look.borderRadius; shine.el.classList.toggle('tint', brightness(look.backgroundColor) > .55);
    }
    if (!el) return;
    const box = el.getBoundingClientRect();
    Object.assign(shine.el.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    shine.el.style.setProperty('--x', `${event.clientX - box.left}px`); shine.el.style.setProperty('--y', `${event.clientY - box.top}px`);
}
addEventListener('pointermove', event => shineOn(event.pointerType === 'mouse' ? event.target.closest?.(PRESSABLE) ?? null : null, event));
document.addEventListener('pointerleave', () => shineOn(null));

/* ---------- Sinking. Kept down for a moment, or a quick tap would not show ---------- */

const SUNK_FOR = 90, sunk = new Map();
addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse') shineOn(null);
    const el = event.target.closest(PRESSABLE); if (!el || el.matches('.knob, .sendbar')) return;
    el.dataset.down = ''; sunk.set(event.pointerId, { el, since: event.timeStamp });
}, true);
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, event => {
    const press = sunk.get(event.pointerId); if (!press) return;
    sunk.delete(event.pointerId);
    setTimeout(() => { delete press.el.dataset.down; }, Math.max(0, SUNK_FOR - (event.timeStamp - press.since)));
}, true);

/* ---------- The glow behind the panel: drifts while there is sound, and swells with it ---------- */

const aura = { el: $('#aura'), level: 0 };
/** Returns whether it is still changing */
function runAura(dt) {
    const wanted = state.background === 'still' || calm.matches ? 0 : 1, loud = Math.max(...sound.loudness, live.held.size ? .08 : 0);
    const level = wanted * Math.min(1, Math.sqrt(loud) * 2.2), next = aura.level + (level - aura.level) * (1 - Math.exp(-dt * (level > aura.level ? 9 : 2)));
    aura.level = Math.abs(level - next) < .004 ? level : next;
    aura.el.hidden = !wanted; aura.el.classList.toggle('drifts', aura.level > .02);
    aura.el.style.opacity = (.3 + .7 * aura.level).toFixed(3);
    return aura.level !== level;
}
