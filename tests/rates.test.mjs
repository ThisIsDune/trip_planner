import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roughUsd } from '../rates.js';

test('converts minor units to rough US dollars using each currency’s digits', () => {
  assert.equal(roughUsd(10000, 'USD'), 100);
  assert.ok(Math.abs(roughUsd(9437, 'EUR') - 100) < 0.01); // €94.37 ≈ $100
  assert.ok(Math.abs(roughUsd(16253, 'JPY') - 100) < 0.01); // JPY has no minor units
});

test('returns null for a currency without a rate', () => {
  assert.equal(roughUsd(1000, 'KWD'), null);
});
