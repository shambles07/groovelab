'use strict';
/* Track settings: how many notes a synth track plays at once, and unison, which stacks several
   voices on each note. They belong to the track, so they stay when you load another sound. */

const VOICE_SLIDERS = [
    { id: 'voices', name: 'Voices', lo: 1, hi: 16, print: n => `${n}` },
    { id: 'unison', name: 'Unison', lo: 1, hi: 16, print: n => n === 1 ? 'Off' : `${n} for each note` },
    { id: 'detune', name: 'Detune', lo: 0, hi: 100, print: n => `${n} cents` },
    { id: 'spread', name: 'Spread', lo: 0, hi: 100, print: n => `${n}%` },
];
const newStack = () => ({ voices: 8, unison: 1, detune: 15, spread: 60 });
/** Takes over what makes sense from a saved song */
const savedStack = from => Object.fromEntries(Object.entries(newStack()).map(([id, usual]) => { const { lo, hi } = VOICE_SLIDERS.find(slider => slider.id === id); return [id, Number.isFinite(from?.[id]) ? clamp(Math.round(from[id]), lo, hi) : usual]; }));
/** A note cannot have more voices than there are */
const stackedOn = ({ voices, unison }) => Math.min(voices, unison);

const voiceCommands = {
    stack(id, value) { track().stack[id] = value; },
    trackSettings() { commands.drawer('voices', true); },
    /* The grid needs a drum track, so go to one if this is not */
    allDrums() { if (inPlace('drumgrid')) return; if (!onDrums()) commands.mode('drum'); if (onDrums()) commands.drawer('drumgrid', true); },
};

const voicesHtml = () => `<h2></h2><div class="stack">${VOICE_SLIDERS.map(({ id, name, lo, hi }) => `<div class="line"><div class="swing"><label for="stack-${id}">${name}</label><b></b><input type="range" id="stack-${id}" data-stack="${id}" min="${lo}" max="${hi}" step="1"></div></div>`).join('')}</div><p class="dim"></p>`;
function paintVoices() {
    const box = $('.drawer.voices'), { stack } = track(), copies = stackedOn(stack), notes = Math.floor(stack.voices / copies);
    $('h2', box).textContent = `Track ${state.lead + 1}`; $('.stack', box).hidden = onDrums();
    VOICE_SLIDERS.forEach(({ id, print: say }) => {
        const input = $(`#stack-${id}`), value = id === 'unison' ? copies : stack[id]; input.value = value;
        input.previousElementSibling.textContent = say(value); input.disabled = copies === 1 && /detune|spread/.test(id);
    });
    $('p', box).textContent = onDrums() ? 'Each drum has two voices, so a hit rings on under the next one. The hats cut each other off.' : `Plays ${notes === 1 ? 'one note' : `up to ${notes} notes`} at once. After that, the oldest makes room.`;
}
