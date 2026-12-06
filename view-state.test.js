import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEW_STATE_KEY, saveViewState, loadViewState } from './lib.js';

function mockStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

function failingStorage() {
  return {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
}

test('VIEW_STATE_KEY is exported as top-library.view', () => {
  assert.equal(VIEW_STATE_KEY, 'top-library.view');
});

test('saveViewState → loadViewState round-trips query and all valid sort options', () => {
  const validSorts = [
    'insertion',
    'title:asc',
    'title:desc',
    'author:asc',
    'author:desc',
    'pages:asc',
    'pages:desc',
  ];

  for (const sort of validSorts) {
    const storage = mockStorage();
    const res = saveViewState(storage, { query: 'Dune', sort });
    assert.equal(res.saved, true);
    assert.ok(storage.map.has(VIEW_STATE_KEY));
    assert.deepEqual(loadViewState(storage), { query: 'Dune', sort });
  }
});

test('loadViewState: missing key → defaults', () => {
  assert.deepEqual(loadViewState(mockStorage()), { query: '', sort: 'insertion' });
});

test('loadViewState: corrupt JSON → defaults (no throw)', () => {
  const storage = mockStorage();
  storage.setItem(VIEW_STATE_KEY, '{not valid json!!');
  assert.deepEqual(loadViewState(storage), { query: '', sort: 'insertion' });
});

test('loadViewState: unknown sort value falls back to insertion while preserving valid query', () => {
  for (const badSort of ['rating:asc', 'title', 'asc', '', 42, null]) {
    const storage = mockStorage();
    storage.setItem(VIEW_STATE_KEY, JSON.stringify({ query: 'Tolkien', sort: badSort }));
    assert.deepEqual(loadViewState(storage), { query: 'Tolkien', sort: 'insertion' });
  }
});

test('loadViewState: saved query is preserved as-is', () => {
  const storage = mockStorage();
  saveViewState(storage, { query: '  Frank Herbert  ', sort: 'author:desc' });
  assert.deepEqual(loadViewState(storage), {
    query: '  Frank Herbert  ',
    sort: 'author:desc',
  });
});

test('loadViewState: non-string or garbage payloads fall back to defaults', () => {
  for (const garbage of ['"just a string"', '42', 'true', 'null', '[]', '[1,2,3]']) {
    const storage = mockStorage();
    storage.setItem(VIEW_STATE_KEY, garbage);
    assert.deepEqual(loadViewState(storage), { query: '', sort: 'insertion' });
  }

  const storage = mockStorage();
  storage.setItem(VIEW_STATE_KEY, JSON.stringify({ query: 12345, sort: 'pages:asc' }));
  assert.deepEqual(loadViewState(storage), { query: '', sort: 'pages:asc' });
});

test('saveViewState and loadViewState never throw when storage fails', () => {
  const saveResult = saveViewState(failingStorage(), { query: 'Dune', sort: 'title:asc' });
  assert.equal(saveResult.saved, false);
  assert.match(saveResult.error, /QuotaExceededError/);

  assert.deepEqual(loadViewState(failingStorage()), { query: '', sort: 'insertion' });
});
