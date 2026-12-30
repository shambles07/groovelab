'use strict';
/* The shimmer of the chord screen. It dims every other row of pixels by a little, and swaps the rows with
   each picture your own screen shows. The whole stays equally bright, so it is calm to look at, also on a
   slow screen. */

/** How many pictures a second your screen shows */
let screenRate = 60;

/** Browsers do not say how fast a screen is, so time a few pictures and take the middle one */
function measureScreen() {
    const gaps = []; let before = 0;
    const next = now => {
        if (before) gaps.push(now - before); before = now;
        if (gaps.length < 24) { requestAnimationFrame(next); return; }
        const frame = gaps.sort((a, b) => a - b)[12]; screenRate = Math.round(1000 / Math.max(2, frame));
        body.style.setProperty('--frame', `${frame.toFixed(3)}ms`); body.style.setProperty('--shimmer', screenRate > 90 ? .22 : .12);
    };
    requestAnimationFrame(next);
}
/* The window may have moved to another screen */
addEventListener('focus', measureScreen);
