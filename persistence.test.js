import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Book, addBook, saveLibrary, loadLibrary, migrate, newId } from './lib.js';
import { createPersister } from './script.js';

/** In-memory stand-in for localStorage. */
function mockStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

/** A storage object whose setItem always throws (quota exceeded / disabled). */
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

test('newId: returns a unique, non-empty string', () => {
  const a = newId();
  const b = newId();
  assert.equal(typeof a, 'string');
  assert.ok(a.length > 0);
  assert.notEqual(a, b);
});

test('Book: uses a generated id by default, honours an explicit id', () => {
  const auto = new Book({ title: 'T', author: 'A', pages: 1 });
  assert.equal(typeof auto.id, 'string');
  assert.ok(auto.id.length > 0);
  const given = new Book({ title: 'T', author: 'A', pages: 1, id: 'xyz' });
  assert.equal(given.id, 'xyz');
});

test('saveLibrary: round-trips a library through a storage object', () => {
  const storage = mockStorage();
  const books = [
    new Book({ id: '1', title: 'Dune', author: 'Herbert', pages: 412 }),
    new Book({ id: '2', title: 'Neuromancer', author: 'Gibson', pages: 271 }),
  ];
  const result = saveLibrary(storage, books);
  assert.equal(result.saved, true);

  const loaded = loadLibrary(storage);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].id, '1');
  assert.equal(loaded[0].title, 'Dune');
  assert.equal(loaded[0].author, 'Herbert');
  assert.equal(loaded[0].pages, 412);
  assert.equal(loaded[1].title, 'Neuromancer');
});

test('saveLibrary: tolerates a non-array library (saves an empty list)', () => {
  const storage = mockStorage();
  const result = saveLibrary(storage, undefined);
  assert.equal(result.saved, true);
  assert.deepEqual(loadLibrary(storage), []);
});

test('saveLibrary: storage failure is reported, not thrown', () => {
  const result = saveLibrary(failingStorage(), [
    new Book({ title: 'T', author: 'A', pages: 1 }),
  ]);
  assert.equal(result.saved, false);
  assert.match(result.error, /QuotaExceededError/);
});

test('loadLibrary: empty storage → empty list', () => {
  assert.deepEqual(loadLibrary(mockStorage()), []);
});

test('loadLibrary: corrupt JSON → empty list (no throw)', () => {
  const storage = mockStorage();
  storage.setItem('top-library.books', '{not json!!');
  assert.deepEqual(loadLibrary(storage), []);
});

test('loadLibrary: unrecognisable object payload (missing books) → empty list', () => {
  const storage = mockStorage();
  // An object without a `books` array is unrecognisable and returns [].
  storage.setItem('top-library.books', JSON.stringify({ title: 'not an array' }));
  assert.deepEqual(loadLibrary(storage), []);
});

test('loadLibrary: drops invalid entries, keeps valid ones', () => {
  const storage = mockStorage();
  storage.setItem(
    'top-library.books',
    JSON.stringify([
      { id: '1', title: 'Good', author: 'A', pages: 100 },
      { id: '2', title: '', author: 'A', pages: 100 }, // no title
      { id: '3', title: 'B', author: 'B', pages: -5 }, // bad pages
      { id: '4', title: 'C', author: 'C', pages: '1.5' }, // fractional
      'garbage', // non-object
      null,
    ]),
  );
  const loaded = loadLibrary(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, '1');
});

test('loadLibrary: a storage that throws on read → empty list', () => {
  assert.deepEqual(loadLibrary(failingStorage()), []);
});

test('save → load preserves ids so edit/remove can target books', () => {
  const storage = mockStorage();
  const books = [new Book({ title: 'T', author: 'A', pages: 1 })];
  saveLibrary(storage, books);
  const loaded = loadLibrary(storage);
  assert.equal(loaded[0].id, books[0].id);
});

// --- versioned storage envelope & migrate() (issue #20) ---------------------

test('saveLibrary: writes a versioned { version: 1, books } envelope', () => {
  const storage = mockStorage();
  const books = [new Book({ id: 'b1', title: 'Dune', author: 'Herbert', pages: 412 })];
  const result = saveLibrary(storage, books);
  assert.equal(result.saved, true);

  const raw = storage.getItem('top-library.books');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, 1);
  assert.ok(Array.isArray(parsed.books));
  assert.deepEqual(parsed.books, [{ id: 'b1', title: 'Dune', author: 'Herbert', pages: 412 }]);
});

test('migrate: converts legacy bare arrays to v1 envelopes of Book instances', () => {
  const migrated = migrate([
    { id: 'old-1', title: 'Dune', author: 'Herbert', pages: 412 },
    { title: 'The Hobbit', author: 'Tolkien', pages: 310 },
  ]);
  assert.ok(migrated);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.books.length, 2);
  assert.ok(migrated.books[0] instanceof Book);
  assert.equal(migrated.books[0].id, 'old-1');
  assert.ok(migrated.books[1] instanceof Book);
  assert.ok(typeof migrated.books[1].id === 'string' && migrated.books[1].id.length > 0);
});

test('migrate: converts legacy { books } objects (v0) to v1 envelopes', () => {
  const migrated = migrate({
    books: [{ id: 'v0-1', title: 'Neuromancer', author: 'Gibson', pages: 271 }],
  });
  assert.ok(migrated);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.books.length, 1);
  assert.ok(migrated.books[0] instanceof Book);
  assert.equal(migrated.books[0].id, 'v0-1');
  assert.equal(migrated.books[0].title, 'Neuromancer');
});

test('migrate: passes through v1 envelopes and leniently drops invalid entries', () => {
  const migrated = migrate({
    version: 1,
    books: [
      { id: '1', title: 'Good', author: 'Author', pages: 120 },
      { id: '2', title: '', author: 'Author', pages: 120 },
      { id: '3', title: 'Bad pages', author: 'Author', pages: 0 },
      ['not', 'a', 'book'],
      null,
    ],
  });
  assert.ok(migrated);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.books.length, 1);
  assert.equal(migrated.books[0].id, '1');
});

test('migrate: returns null for unrecognisable payloads and unknown versions', () => {
  for (const bad of [
    null,
    undefined,
    'string',
    42,
    true,
    {},
    { title: 'not an envelope' },
    { books: 'not an array' },
    { version: 1 },
    { version: 1, books: null },
    { version: 2, books: [] },
    { version: '1', books: [] },
    { version: 0, books: [] },
  ]) {
    assert.equal(migrate(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('loadLibrary: loads legacy { books } objects and rejects unknown version envelopes', () => {
  const storage = mockStorage();
  storage.setItem(
    'top-library.books',
    JSON.stringify({ books: [{ id: '1', title: 'Dune', author: 'Herbert', pages: 412 }] }),
  );
  const loaded = loadLibrary(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].title, 'Dune');

  storage.setItem(
    'top-library.books',
    JSON.stringify({ version: 99, books: [{ id: '1', title: 'Future', author: 'X', pages: 10 }] }),
  );
  assert.deepEqual(loadLibrary(storage), []);
});

// --- persist() warning banner (issue #16) ----------------------------------

function mockWarningBanner() {
  return {
    warningEl: { hidden: true },
    warningTextEl: { textContent: '' },
  };
}

function mockTimers() {
  let nextId = 1;
  const pending = new Map();
  return {
    pending,
    setTimer: (fn) => {
      const id = nextId++;
      pending.set(id, fn);
      return id;
    },
    clearTimer: (id) => {
      pending.delete(id);
    },
    fireAll: () => {
      for (const [id, fn] of [...pending.entries()]) {
        pending.delete(id);
        fn();
      }
    },
  };
}

test('persist() with failing storage surfaces a visible save-warning and keeps library state', () => {
  const { warningEl, warningTextEl } = mockWarningBanner();
  const timers = mockTimers();
  const { persist } = createPersister({
    storage: failingStorage(),
    warningEl,
    warningTextEl,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  let library = [new Book({ id: '1', title: 'Dune', author: 'Herbert', pages: 412 })];
  const added = addBook(library, { title: 'Neuromancer', author: 'Gibson', pages: '271' });
  library = added.books;

  const result = persist(library);
  assert.equal(result.saved, false);
  assert.equal(warningEl.hidden, false, 'save warning must become visible');
  assert.match(warningTextEl.textContent, /Changes could not be saved:.*QuotaExceededError/);
  assert.equal(library.length, 2, 'in-session library state is preserved');
  assert.equal(library[1].title, 'Neuromancer');
});

test('persist() surfaces a save-warning when loadLibrary succeeded but a subsequent save fails', () => {
  const backing = mockStorage();
  saveLibrary(backing, [new Book({ id: '1', title: 'Dune', author: 'Herbert', pages: 412 })]);

  // Storage that reads fine (load path succeeds) but fails on subsequent writes.
  const readOnlyStorage = {
    getItem: (k) => backing.getItem(k),
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };

  let library = loadLibrary(readOnlyStorage);
  assert.equal(library.length, 1);

  const { warningEl, warningTextEl } = mockWarningBanner();
  const timers = mockTimers();
  const { persist } = createPersister({
    storage: readOnlyStorage,
    warningEl,
    warningTextEl,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  library = addBook(library, { title: 'The Hobbit', author: 'Tolkien', pages: '310' }).books;
  const result = persist(library);
  assert.equal(result.saved, false);
  assert.equal(warningEl.hidden, false);
  assert.match(warningTextEl.textContent, /Changes could not be saved:.*QuotaExceededError/);
  assert.equal(library.length, 2);
});

test('persist() warning supports manual dismiss, auto-dismiss, and clears on successful save', () => {
  const { warningEl, warningTextEl } = mockWarningBanner();
  const timers = mockTimers();
  let shouldFail = true;
  const flakyStorage = {
    getItem: () => null,
    setItem: () => {
      if (shouldFail) throw new Error('QuotaExceededError');
    },
  };

  const { persist, dismissWarning } = createPersister({
    storage: flakyStorage,
    warningEl,
    warningTextEl,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const books = [new Book({ id: '1', title: 'Dune', author: 'Herbert', pages: 412 })];

  // Manual dismiss hides banner and cancels auto-dismiss timer.
  persist(books);
  assert.equal(warningEl.hidden, false);
  assert.equal(timers.pending.size, 1);
  dismissWarning();
  assert.equal(warningEl.hidden, true);
  assert.equal(warningTextEl.textContent, '');
  assert.equal(timers.pending.size, 0);

  // Auto-dismiss hides banner when timer fires.
  persist(books);
  assert.equal(warningEl.hidden, false);
  timers.fireAll();
  assert.equal(warningEl.hidden, true);

  // Subsequent successful save clears an active warning.
  persist(books);
  assert.equal(warningEl.hidden, false);
  shouldFail = false;
  const ok = persist(books);
  assert.equal(ok.saved, true);
  assert.equal(warningEl.hidden, true);
});
