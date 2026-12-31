'use strict';
/* Presets: how a track sounds, under a name. A synth preset is one sound, a drum preset holds
   all 16. The steps are never part of it.

   A step can also bring a preset along and play that instead of its track's sound. The song then
   keeps its own copy in state.sounds, so changing or deleting the preset leaves the song alone.
   Those copies are only ever added, never changed, and the ones no step uses are not saved. */

const PRESETS_AS = 'humdrum-presets', LONGEST_NAME = 24;
const SOUND_PAGES = { synth: ['synth', 'filter', 'drive', 'envelope', 'motion', 'chord'], drum: ['drum', 'filter', 'drive', 'envelope', 'motion'] };

/* ---------- Names to begin with. Any first word goes with any second one ---------- */

const NAME_WORDS = {
    synth: [
        ['Velvet', 'Paper', 'Amber', 'Slow', 'Hollow', 'Distant', 'Copper', 'Midnight', 'Salted', 'Quiet', 'Liquid', 'Crooked', 'Frozen', 'Electric', 'Dusty', 'Golden', 'Sleepy', 'Neon', 'Tidal', 'Silver', 'Wandering', 'Soft', 'Feral', 'Lunar'],
        ['Lantern', 'Orchid', 'Signal', 'Harbour', 'Comet', 'Meadow', 'Engine', 'Mirage', 'Prism', 'Whale', 'Corridor', 'Ember', 'Glacier', 'Moth', 'Satellite', 'Choir', 'Canyon', 'Ribbon', 'Static', 'Garden', 'Beacon', 'Feather', 'Voltage', 'Drift'],
    ],
    drum: [
        ['Rusty', 'Concrete', 'Tin', 'Heavy', 'Loose', 'Gravel', 'Rubber', 'Basement', 'Wooden', 'Broken', 'Dry', 'Lazy', 'Granite', 'Pocket', 'Greasy', 'Tight', 'Smoky', 'Stubborn', 'Hot', 'Crispy', 'Wobbly', 'Brass', 'Knock-kneed', 'Sunday'],
        ['Kitchen', 'Boots', 'Toolbox', 'Stampede', 'Hammer', 'Garage', 'Parade', 'Thunder', 'Knuckles', 'Drawer', 'Freight', 'Gallop', 'Workshop', 'Popcorn', 'Marble', 'Shuffle', 'Quarry', 'Clatter', 'Socket', 'Bricks', 'Ladder', 'Pinball', 'Anvil', 'Dominoes'],
    ],
};
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function freshName(kind) {
    const [first, second] = NAME_WORDS[kind], any = list => list[Math.floor(Math.random() * list.length)], taken = name => presetsFor(kind).some(p => sameName(p.name, name));
    let name = ''; for (let tries = 0; tries < 40 && (!name || taken(name)); tries++) name = `${any(first)} ${any(second)}`;
    for (let n = 2, plain = name; taken(name); n++) name = `${plain} ${n}`;
    return name;
}
/* A name may hold anything, also characters that mean something in HTML */
const safeText = text => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/* ---------- To and from a track ---------- */

const soundIds = kind => ['track', 'matrix', 'columns', ...(kind === 'drum' ? ['pads', 'padLevels'] : []), ...SOUND_PAGES[kind].flatMap(page => Object.keys(PAGES[page].variants))];
/** A track's sound, or a step's, short enough to save. Mute and solo stay behind */
function keepSound({ source, variant, values, alts }) {
    const ids = soundIds(source), pick = (from, change) => Object.fromEntries(ids.filter(id => from[id]).map(id => [id, change(from[id])]));
    const { track, ...switches } = pick(alts, list => [...list]);
    return { variant: Object.fromEntries(SOUND_PAGES[source].map(page => [page, variant[page]])), values: pick(values, list => list.map(tidy)), alts: switches, bothWays: true };
}
/** The whole sound again. What an older version did not know yet gets its usual value. "bothWays" marks sounds whose
    envelope amount goes both ways already, see save.js */
const openSound = (source, saved, kept = saved.bothWays ? saved : pushSound(saved, saved.variant?.filter)) => ({ source, variant: known(FIRST_PROJECT.tracks[0].variant, kept.variant), ...fillSound(newSound(source), { values: kept.values || {}, alts: kept.alts || {} }) });

const presetsFor = kind => state.presets.filter(p => p.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
const presetById = id => state.presets.find(p => p.id === id);

/* ---------- Sounds that steps bring along ---------- */

/** One version of one preset. Saving over a preset makes a new version */
const versionOf = preset => `${preset.id}.${preset.version}`;
const guestOf = step => step?.sound ? state.sounds[step.sound] : undefined;
const guestName = id => state.presets.find(p => versionOf(p) === id)?.name ?? state.sounds[id]?.name ?? '';
/** What a step of this track can play: null is the track's own sound. Copies whose preset has changed or gone come last */
function soundChoices() {
    const kind = track().source, now = presetsFor(kind).map(versionOf);
    return [null, ...now, ...Object.keys(state.sounds).filter(id => state.sounds[id].source === kind && !now.includes(id) && track().steps.some(step => step.sound === id))];
}
function setSound(step, id) {
    if (id && !state.sounds[id]) { const preset = state.presets.find(p => versionOf(p) === id); state.sounds = { ...state.sounds, [id]: { name: preset.name, ...openSound(preset.kind, preset.sound) } }; }
    step.sound = id;
}
/* Patterns at rest never change, so each is searched only once */
const guestsIn = new WeakMap();
function guestsOf(pattern) {
    if (!guestsIn.has(pattern)) guestsIn.set(pattern, new Set(pattern.flatMap(t => Object.values(t).flat()).map(step => step.sound).filter(Boolean)));
    return guestsIn.get(pattern);
}
const packedGuests = new WeakMap();
function packSounds() {
    const used = new Set([takeOut(), ...state.patterns.filter(Boolean)].flatMap(pattern => [...guestsOf(pattern)]));
    return Object.fromEntries([...used].filter(id => state.sounds[id]).map(id => {
        const sound = state.sounds[id]; if (!packedGuests.has(sound)) packedGuests.set(sound, { name: sound.name, source: sound.source, ...keepSound(sound) });
        return [id, packedGuests.get(sound)];
    }));
}
const unpackSounds = saved => Object.fromEntries(Object.entries(saved || {}).map(([id, kept]) => [id, { name: String(kept.name), ...openSound(kept.source === 'drum' ? 'drum' : 'synth', kept) }]));

/* ---------- Keeping them in this browser ---------- */

function readPresets() {
    try { return JSON.parse(localStorage.getItem(PRESETS_AS) || '[]').filter(p => p.id && p.name && p.sound && p.kind in SOUND_PAGES); } catch { return []; }
}
function writePresets(presets) {
    try { localStorage.setItem(PRESETS_AS, JSON.stringify(presets)); } catch { toast('No room in this browser for more presets'); return false; }
    state.presets = presets; return true;
}
/* Another tab with humdrum saved one */
addEventListener('storage', event => { if (event.key === PRESETS_AS) { state.presets = readPresets(); refresh(); } });

/* "naming" is the preset whose name is being typed, or 'new'. "arranging" makes a press open that box instead of the sound */
const shelfView = { page: 0, naming: null, arranging: false };
/** Undo brings back what a change threw away, and leaves alone what was saved since */
function changePreset(old, next) {
    remember(); undoStack.at(-1).lostPreset = old;
    if (writePresets([...state.presets.filter(p => p.id !== old.id), ...(next ? [next] : [])])) return true;
    undoStack.pop(); return false;
}
const bringBack = lost => writePresets([...state.presets.filter(p => p.id !== lost.id), lost]);

const presetCommands = {
    /* From the engines to the presets and back, in the same place */
    tab(id) { drawer = { id, pinned: true }; },
    nameBox(id) { shelfView.naming = id; $('.drawer.presets').classList.add('naming'); const box = $('#namer input'); box.value = id === 'new' ? '' : presetById(id).name; box.placeholder = id === 'new' ? freshName(track().source) : box.value; box.focus(); },
    closeNameBox() { shelfView.naming = null; $('#namer input').blur(); },
    arrangePresets() { shelfView.arranging = !shelfView.arranging; if (shelfView.arranging) toast('Choose the preset to rename or delete'); },
    presetPage(by) { shelfView.page += +by; },
    savePreset(name) {
        const kind = track().source, sound = keepSound(track()), old = presetsFor(kind).find(p => sameName(p.name, name));
        const next = { id: old?.id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, version: (old?.version ?? 0) + 1, kind, name, sound };
        if (!(old ? changePreset(old, next) : writePresets([...state.presets, next]))) return;
        toast(old ? `${name} replaced. Undo brings the old one back` : `${name} saved`); shelfView.naming = null;
        shelfView.page = Math.floor(presetsFor(kind).findIndex(p => p.id === next.id) / shelfSize());
    },
    renamePreset(id, name) {
        const old = presetById(id);
        if (presetsFor(old.kind).some(p => p.id !== id && sameName(p.name, name))) { toast(`There is already a ${name}`); return; }
        if (writePresets(state.presets.map(p => p.id === id ? { ...p, name } : p))) shelfView.naming = null;
    },
    deletePreset() { const old = presetById(shelfView.naming); if (old && changePreset(old)) { shelfView.naming = null; toast(`${old.name} deleted. Undo brings it back`); } },
    /* The window stays open, so that you can try one after the other */
    loadPreset(id) {
        const { kind, name, sound } = presetById(id), t = track(), now = openSound(kind, sound); remember();
        for (const page of SOUND_PAGES[kind]) if (page !== 'drum') t.variant[page] = now.variant[page];
        for (const id of soundIds(kind)) { t.values[id] = now.values[id]; if (id !== 'track') t.alts[id] = now.alts[id]; }
        live.energy = 1; toast(`${name}, on track ${state.lead + 1}`);
    },
    chooseSound(n = state.edit) { drawer = { id: 'presets', pinned: true, step: n, lead: state.lead }; shelfView.page = 0; },
    lockSound(n, id) { remember(); setSound(track().steps[n], id); drawer = { id: '' }; },
};

/* ---------- The window ---------- */

const shelfSize = () => body.classList.contains('narrow') ? 14 : 24;
const soundTabs = here => `<div class="toggle tabs" role="tablist"><button role="tab" data-do="tab:browse" aria-selected="${here === 'browse'}" class="${here === 'browse' ? 'on' : ''}"><span></span></button><button role="tab" data-do="tab:presets" aria-selected="${here === 'presets'}" class="${here === 'presets' ? 'on' : ''}"><span>Presets</span></button></div>`;
const presetsHtml = () => `<header>${soundTabs('presets')}<h2 id="presetsname"></h2><button class="shut" data-do="drawer:presets" aria-label="Close">${ICONS.close}</button></header>
    <div class="shelf" id="shelf"></div>
    <footer class="shelftools"><button class="plain" data-do="nameBox:new" ${tipFor('Save as preset', 'Everything about how this track sounds, without its steps', '')}><span>Save this sound</span></button><button class="plain" data-do="arrangePresets" ${tipFor('Edit', 'Then choose a preset to rename or delete', '')}><span>Edit</span></button>
        <div class="pager"><button class="plain" data-do="presetPage:-1" aria-label="Previous presets">${ICONS.up}</button><span></span><button class="plain" data-do="presetPage:1" aria-label="More presets">${ICONS.down}</button></div></footer>
    <form id="namer" autocomplete="off"><input type="text" maxlength="${LONGEST_NAME}" aria-label="Name of the preset" spellcheck="false" enterkeyhint="done"><button class="plain enter"><span></span></button><button type="button" class="plain" data-do="deletePreset"><span>Delete</span></button><button type="button" class="plain" data-do="closeNameBox"><span>Cancel</span></button></form>`;

const locksSound = () => drawer.step !== undefined;
/** The window belongs to the Sound page, or to one step of one track */
const presetsBelong = () => locksSound() ? drawer.lead === state.lead && !!track().steps[drawer.step] : pageId() === track().source;
function paintPresets() {
    const kind = track().source;
    $$('.tabs').forEach(tabs => { tabs.hidden = drawer.id === 'presets' ? locksSound() : pageId() !== kind; $('span', tabs).textContent = kind === 'drum' ? 'Drums' : 'Engines'; });
    $('#browsename').hidden = pageId() === kind;
    if (drawer.id !== 'presets') { Object.assign(shelfView, { naming: null, arranging: false }); return; }
    const box = $('.drawer.presets'), locking = locksSound(), all = locking ? soundChoices() : presetsFor(kind).map(p => p.id), size = shelfSize(), pages = Math.max(1, Math.ceil(all.length / size));
    shelfView.page = clamp(shelfView.page, 0, pages - 1);
    box.classList.toggle('naming', shelfView.naming !== null); box.classList.toggle('locksound', locking); box.classList.toggle('arranging', shelfView.arranging);
    $('#presetsname').textContent = locking ? `Sound for step ${drawer.step + 1}` : '';
    const here = locking ? track().steps[drawer.step].sound ?? null : undefined, name = id => id === null ? `Track ${state.lead + 1}, as it is` : locking ? guestName(id) : presetById(id).name;
    const html = all.slice(shelfView.page * size, (shelfView.page + 1) * size).map(id => `<button class="plain ${id === here ? 'on' : ''} ${id === null ? 'usual' : ''}" ${locking ? `data-sound="${safeText(id ?? '')}" aria-pressed="${id === here}"` : `data-preset="${safeText(id)}"`}><span>${safeText(name(id))}</span></button>`).join('')
        + (all.length > (locking ? 1 : 0) ? '' : `<p class="dim">${locking ? `No ${kind} presets yet. Press the name of the sound above, then Presets, to save one.` : `No ${kind} presets yet. Save this sound to start your collection.`}</p>`);
    /* Only when something changed, or a press could lose its button halfway */
    const shelf = $('#shelf'); if (shelf.dataset.html !== html) { shelf.dataset.html = html; shelf.innerHTML = html; }
    $('.pager', box).hidden = pages === 1; $('.pager span', box).textContent = `${shelfView.page + 1} of ${pages}`;
    $('[data-do="presetPage:-1"]').disabled = shelfView.page === 0; $('[data-do="presetPage:1"]').disabled = shelfView.page === pages - 1;
    $('[data-do=arrangePresets]').classList.toggle('on', shelfView.arranging); $('[data-do=arrangePresets]').disabled = !all.length;
    paintNamer();
}
const typedName = () => { const box = $('#namer input'); return box.value.trim() || box.placeholder; };
function paintNamer() {
    const { naming } = shelfView; if (naming === null) return;
    $('#namer [data-do=deletePreset]').hidden = naming === 'new';
    $('#namer .enter span').textContent = naming !== 'new' ? 'Rename' : presetsFor(track().source).some(p => sameName(p.name, typedName())) ? 'Replace' : 'Save';
}
document.addEventListener('input', event => { if (event.target.closest('#namer')) paintNamer(); });
document.addEventListener('submit', event => {
    event.preventDefault(); const { naming } = shelfView; if (naming === null) return;
    if (naming === 'new') run('savePreset', typedName()); else run('renamePreset', naming, typedName());
    if (shelfView.naming === null) $('#namer input').blur();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && event.target.closest?.('#namer')) { event.stopPropagation(); run('closeNameBox'); } });
