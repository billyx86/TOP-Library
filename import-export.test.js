import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Book, serializeLibrary, parseImportedPayload } from './lib.js';

test('serializeLibrary → parseImportedPayload round-trip preserves books and version envelope', () => {
  const original = [
    new Book({ id: 'b-1', title: 'Dune', author: 'Frank Herbert', pages: 412 }),
    new Book({ id: 'b-2', title: 'Neuromancer', author: 'William Gibson', pages: 271 }),
  ];

  const json = serializeLibrary(original);
  assert.equal(typeof json, 'string');
  assert.ok(json.includes('\n'), 'serializeLibrary should produce pretty-printed JSON');

  const rawEnvelope = JSON.parse(json);
  assert.equal(rawEnvelope.version, 1);
  assert.equal(rawEnvelope.books.length, 2);

  const imported = parseImportedPayload(json);
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.errors, []);
  assert.equal(imported.books.length, 2);
  assert.ok(imported.books[0] instanceof Book);
  assert.ok(imported.books[1] instanceof Book);
  assert.deepEqual(
    imported.books.map((b) => ({ id: b.id, title: b.title, author: b.author, pages: b.pages })),
    original.map((b) => ({ id: b.id, title: b.title, author: b.author, pages: b.pages })),
  );
});

test('serializeLibrary: tolerates non-array input by exporting an empty v1 envelope', () => {
  const parsed = JSON.parse(serializeLibrary(null));
  assert.deepEqual(parsed, { version: 1, books: [] });
});

test('parseImportedPayload: accepts a legacy bare array and fills missing ids', () => {
  const legacy = JSON.stringify([
    { id: 'keep-me', title: 'Dune', author: 'Herbert', pages: 412 },
    { title: 'The Hobbit', author: 'Tolkien', pages: 310 },
  ]);

  const result = parseImportedPayload(legacy);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.books.length, 2);
  assert.ok(result.books[0] instanceof Book);
  assert.equal(result.books[0].id, 'keep-me');
  assert.ok(result.books[1] instanceof Book);
  assert.equal(typeof result.books[1].id, 'string');
  assert.ok(result.books[1].id.length > 0);
  assert.equal(result.books[1].title, 'The Hobbit');
});

test('parseImportedPayload: accepts legacy { books: [] } with empty books', () => {
  const result = parseImportedPayload(JSON.stringify({ books: [] }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.books, []);
});

test('parseImportedPayload: rejects garbage / invalid JSON text', () => {
  for (const input of ['', '   ', '{not json!!', null, undefined]) {
    const result = parseImportedPayload(input);
    assert.equal(result.ok, false);
    assert.deepEqual(result.books, []);
    assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
    assert.match(result.errors[0], /Invalid JSON/i);
  }
});

test('parseImportedPayload: rejects an envelope with an unknown version', () => {
  for (const version of [2, 99, '1', 0]) {
    const result = parseImportedPayload(JSON.stringify({ version, books: [] }));
    assert.equal(result.ok, false);
    assert.deepEqual(result.books, []);
    assert.ok(Array.isArray(result.errors) && result.errors.length === 1);
    assert.match(result.errors[0], /version/i);
  }
});

test('parseImportedPayload: rejects objects missing a books array or non-object payloads', () => {
  for (const bad of [{ title: 'not a library' }, { version: 1 }, { books: 'nope' }, 42, 'hi']) {
    const result = parseImportedPayload(JSON.stringify(bad));
    assert.equal(result.ok, false);
    assert.deepEqual(result.books, []);
    assert.ok(Array.isArray(result.errors) && result.errors.length === 1);
    assert.equal(typeof result.errors[0], 'string');
    assert.ok(result.errors[0].length > 0);
  }
});

test('parseImportedPayload: rejects envelope with any invalid entry (all-or-nothing) and names the entry', () => {
  const payload = JSON.stringify({
    version: 1,
    books: [
      { id: '1', title: 'Good Book', author: 'Author', pages: 120 },
      { id: '2', title: '', author: 'Author', pages: 120 },
      { id: '3', title: 'Bad Pages', author: 'Author', pages: -10 },
      'not-an-object',
    ],
  });

  const result = parseImportedPayload(payload);
  assert.equal(result.ok, false);
  assert.deepEqual(result.books, [], 'must not partially import valid siblings');
  assert.ok(result.errors.some((e) => e.includes('books[1]') && /Title is required\./.test(e)));
  assert.ok(
    result.errors.some((e) => e.includes('books[2]') && /positive whole number/.test(e)),
  );
  assert.ok(result.errors.some((e) => e.includes('books[3]')));
});

test('parseImportedPayload: error messages are always an array of non-empty strings', () => {
  const bad = parseImportedPayload(
    JSON.stringify({ version: 1, books: [{ title: '', author: '', pages: '1.5' }] }),
  );
  assert.equal(bad.ok, false);
  assert.ok(Array.isArray(bad.errors));
  assert.equal(bad.errors.length, 3);
  for (const msg of bad.errors) {
    assert.equal(typeof msg, 'string');
    assert.ok(msg.startsWith('books[0]: '));
  }
});
