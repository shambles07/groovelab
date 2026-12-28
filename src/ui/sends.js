'use strict';
/* How much of everything goes to the two shared effects. One page with two views: the six
   tracks, or the sixteen drums of a drum track. The same four knobs work in both: the first
   two for what is chosen, the last two for all of them.

   Every drum has two sends of its own. A drum track also keeps the sends every track has.
   Moving those moves all its drums along, and they are what its tape goes by, because a
   recording has all drums mixed together. */

const PADS_IN_KIT = 16, FX_SLOTS = [0, 1];
const padSend = (fx, pad) => fx * PADS_IN_KIT + pad;
const padChosen = t => +t.variant.drum.split('-')[1];

/* ---------- Moving them ---------- */

/** Moves one track. The drums of a drum track move by as much, so they stay apart. Zero is zero for all */
function moveTrackSend(t, fx, to) {
    const by = clamp(to) - t.values.track[2 + fx]; t.values.track[2 + fx] = clamp(to);
    if (t.source === 'drum') for (const pad of range(PADS_IN_KIT)) { const at = padSend(fx, pad); t.values.pads[at] = to <= 0 ? 0 : clamp(t.values.pads[at] + by); }
}
const drumBars = () => state.sendsView === 'drums' && track().source === 'drum';
/** All the levels you see, for one effect */
const sendLevels = fx => drumBars() ? track().values.pads.slice(padSend(fx, 0), padSend(fx, PADS_IN_KIT)) : state.tracks.map(t => t.values.track[2 + fx]);
function setSendAt(fx, i, to) { if (drumBars()) track().values.pads[padSend(fx, i)] = clamp(to); else moveTrackSend(state.tracks[i], fx, to); }

/* Turning "all" keeps what lies between them, also after some have hit the end and come back */
let together = { shown: '', raw: [] };
function moveAllSends(fx, by) {
    const levels = sendLevels(fx), key = shown => `${fx} ${drumBars()} ${state.lead} ${shown.map(v => v.toFixed(4))}`;
    if (together.shown !== key(levels)) together.raw = levels;
    together.raw = together.raw.map(v => clamp(v + by, -1, 2));
    if (Math.max(...together.raw) < 0 || Math.min(...together.raw) > 1) together.raw = together.raw.map(v => v - by);
    together.raw.forEach((v, i) => setSendAt(fx, i, clamp(v)));
    together.shown = key(sendLevels(fx));
}
const average = levels => levels.reduce((a, b) => a + b, 0) / levels.length;

const sendCommands = {
    sends(view = state.sendsView) {
        if (view === 'drums' && track().source !== 'drum') {
            const found = [state.lastOf.drum, ...range(TRACKS)].find(i => state.tracks[i].source === 'drum');
            if (found === undefined) { toast('No drum track yet. Shift and Drum makes one'); view = 'tracks'; } else commands.track(found);
        }
        state.sendsView = view; commands.page('sends');
    },
    /* A press on a bar chooses what it belongs to, and moves it there */
    sendTo(fx, i, to) { if (drumBars()) track().variant.drum = `drum-${i}`; else if (state.lead !== i) commands.track(i); state.knob = fx; setSendAt(fx, i, to); },
};

/* ---------- The bars ---------- */

const sendsHtml = '<div class="sendkey" id="sendkey"></div><div class="sendbars" id="sendbars"></div>';
let sendsBuilt = '';
function paintSends() {
    if (pageId() !== 'sends') return;
    const drums = drumBars(), names = drums ? DRUMS_SHORT : range(TRACKS).map(i => `${i + 1}`), key = `${drums}`;
    if (key !== sendsBuilt) {
        sendsBuilt = key; $('#sendbars').className = `sendbars ${drums ? 'drums' : ''}`;
        $('#sendbars').innerHTML = names.map((name, i) => `<div class="sendcell" data-cell="${i}">${FX_SLOTS.map(fx => `<div class="sendbar" role="slider" tabindex="-1" data-send="${fx}:${i}" aria-valuemin="0" aria-valuemax="100" style="--c:${C(fx)}"><i></i></div>`).join('')}<b>${name}</b></div>`).join('');
    }
    $('#sendkey').innerHTML = FX_SLOTS.map(fx => { const page = `fx${fx + 1}`; return `<button class="plain" data-do="page:${page}" style="--c:${C(fx)}" data-title="${PAGES[page].name}" data-about="Opens this effect"><i></i><span>${PAGES[page].name}<small>${PAGES[page].variants[loaded(page)].name}</small></span></button>`; }).join('');
    const levels = FX_SLOTS.map(sendLevels);
    $$('.sendcell').forEach((el, i) => {
        el.classList.toggle('on', drums ? padChosen(track()) === i : state.selected.has(i));
        $$('.sendbar', el).forEach((bar, fx) => {
            const v = levels[fx][i]; bar.style.setProperty('--v', v.toFixed(3)); bar.setAttribute('aria-valuenow', Math.round(v * 100));
            bar.setAttribute('aria-label', `${drums ? DRUMS[i] : `Track ${i + 1}`} to FX ${fx + 1}`); bar.dataset.title = `${drums ? DRUMS[i] : `Track ${i + 1}`} to FX ${fx + 1}`; bar.dataset.about = `${Math.round(v * 100)}%. Drag up or down`;
        });
    });
}
