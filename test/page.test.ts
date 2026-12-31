import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

/* The page's scripts share one set of names. Two that use the same one stop the page from starting */
test('the scripts of the page do not take the same name twice', () => {
    const read = (name: string): string => readFileSync(new URL(`../src/ui/${name}`, import.meta.url), 'utf8');
    const names = [...read('index.html').matchAll(/<script src="([^"]+)">/g)].map(([, name]) => name).filter(name => !['sound.js'].includes(name));
    assert.ok(names.length > 10);
    assert.doesNotThrow(() => new Script(names.map(read).join('\n')));
});
