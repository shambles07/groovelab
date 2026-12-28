'use strict';
/* Two short names for finding things on the page, and whether this device asks for less motion */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
/** Changes the words in an element only when they differ. Typing in one empties it, so look for that too */
const setText = (el, text) => { if (el.dataset.text !== text || !el.childNodes.length) { el.dataset.text = text; el.innerHTML = raised(text); } };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
