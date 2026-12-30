import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { CATEGORIES, categoryIcon, categoryOf } from '../categories.js';
import { labels } from '../strings.js';

test('the category list matches the database check', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20270102120000_expense_category.sql', import.meta.url), 'utf8');
  const check = sql.match(/constraint expense_category check \(category in \(([^)]*)\)\)/)[1];
  assert.deepEqual(check.split(',').map(item => item.trim().replace(/'/g, '')), CATEGORIES);
});

test('expenses without a known category read as Other', () => {
  assert.equal(categoryOf({ category: 'food' }), 'food');
  assert.equal(categoryOf({}), 'other');
  assert.equal(categoryOf({ category: 'flights' }), 'other');
  assert.equal(categoryOf(undefined), 'other');
});

test('every category has an icon and names in both languages', () => {
  for (const key of CATEGORIES) {
    assert.match(categoryIcon(key), /^<svg [^>]*aria-hidden="true"[^>]*>.*<\/svg>$/);
    for (const name of ['cat_' + key, 'catShort_' + key]) {
      assert.equal(labels[name]?.length, 2, name);
      assert.ok(labels[name].every(Boolean), name);
    }
  }
});
