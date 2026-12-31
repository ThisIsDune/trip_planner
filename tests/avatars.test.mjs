import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AVATARS, avatarName, avatarSvg, defaultAvatar, isAvatarKey, resolveAvatar } from '../avatars.js';

test('the set has 22 faces with unique keys the database accepts', () => {
  assert.equal(AVATARS.length, 22);
  assert.equal(new Set(AVATARS.map(a => a.key)).size, AVATARS.length);
  for (const a of AVATARS) {
    assert.match(a.key, /^[a-z][a-z0-9-]{0,31}$/, a.key);
    assert.match(a.svg, /^<svg viewBox="0 0 40 40"[^>]*>.*<\/svg>$/s, a.key);
    assert.ok(a.name[0] && a.name[1], a.key);
  }
});

test('the default face is stable for a user and spread across the set', () => {
  const id = '6f1c2b0e-0c4a-4f7a-9d8e-2a1b3c4d5e6f';
  assert.equal(defaultAvatar(id), defaultAvatar(id));
  assert.ok(isAvatarKey(defaultAvatar(id)));
  const seen = new Set(Array.from({ length: 200 }, (_, i) => defaultAvatar(`user-${i}`)));
  assert.ok(seen.size >= 18, `only ${seen.size} faces used`);
  assert.equal(defaultAvatar(null), null);
  assert.equal(defaultAvatar(''), null);
});

test('a chosen face wins; unknown or missing keys fall back to the default, then to none', () => {
  assert.equal(resolveAvatar('sun-hat', 'u1'), 'sun-hat');
  assert.equal(resolveAvatar('from-a-newer-app', 'u1'), defaultAvatar('u1'));
  assert.equal(resolveAvatar(null, 'u1'), defaultAvatar('u1'));
  assert.equal(resolveAvatar('sun-hat', undefined), 'sun-hat');
  assert.equal(resolveAvatar(undefined, undefined), null);
  assert.equal(avatarSvg('nope'), '');
  assert.equal(avatarName('hijab', 'zh-Hans'), '头巾');
  assert.equal(avatarName('hijab', 'en'), 'Hijab');
});

test('the service worker caches the avatar module and the dev server serves it', () => {
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /'\/avatars\.js'/);
  assert.match(readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'), /'avatars\.js'/);
});
