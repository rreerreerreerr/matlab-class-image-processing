import assert from 'node:assert/strict';
import { courseSync, missingInputs } from '../src/app/courseSync.js';

const rows = new Map();
const current = new Map();
const calls = [];
const sync = courseSync({
  async courseIndex() { return [...rows.values()]; },
  async courseFile(name) { calls.push(name); return rows.get(name); }
}, current, (name, row) => row ? current.set(name, row) : current.delete(name));
await sync();
for (const name of ['sample.mat', 'photo.png']) rows.set(name, { name, updated_at: '1' });
await Promise.all([sync(missingInputs("load('sample')", {})), sync(missingInputs('load sample.mat', {}))]);
assert.deepEqual(calls, ['sample.mat']);
assert.equal(missingInputs('load("sample")', { 'sample.mat': 1 }).size, 0);
await sync(missingInputs("x = imread('photo.png');", {}));
await sync();
assert.deepEqual(calls, ['sample.mat', 'photo.png']);
rows.delete('photo.png');
rows.set('sample.mat', { name: 'sample.mat', updated_at: '2' });
await sync();
assert.equal(current.size, 1);
assert.equal(current.get('sample.mat').updated_at, '2');
console.log('ok   course file sync, late uploads and concurrent requests');
