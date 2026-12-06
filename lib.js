// Pure, framework-free library logic. No DOM access — fully unit-testable.
// The browser UI (script.js) imports these; tests import them directly.

/**
 * Generate a unique id. Uses crypto.randomUUID() where available (all modern
 * browsers and Node >= 19) and falls back to a timestamp+random string so the
 * module also works in non-secure contexts.
 */
export function newId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class Book {
  constructor({ title, author, pages, id }) {
    this.id = id ?? newId();
    this.title = title;
    this.author = author;
    this.pages = pages;
  }

  toString() {
    return `${this.title} — ${this.author} (${this.pages} pages)`;
  }
}

/**
 * Parse raw form input (all values are strings from the DOM) into a validated
 * book record. Returns { valid, errors, book }. Never throws.
 *
 * @param {{title?: string, author?: string, pages?: string}} raw
 * @returns {{valid: boolean, errors: string[], book: {title: string, author: string, pages: number}}}
 */
export function parseBookInput(raw) {
  const source = raw ?? {};
  const title = String(source.title ?? '').trim();
  const author = String(source.author ?? '').trim();
  const pagesRaw = String(source.pages ?? '').trim();

  const errors = [];
  let pages;

  if (!title) errors.push('Title is required.');
  if (!author) errors.push('Author is required.');

  if (!pagesRaw) {
    errors.push('Pages is required.');
  } else {
    const n = Number(pagesRaw);
    if (!Number.isInteger(n) || n <= 0) {
      errors.push('Pages must be a positive whole number.');
    } else {
      pages = n;
    }
  }

  return { valid: errors.length === 0, errors, book: { title, author, pages } };
}

/**
 * Append a book to an array of books after validation. Pure: returns a new
 * array, never mutates the input.
 *
 * @param {Book[]} books
 * @param {{title?: string, author?: string, pages?: string}} input
 * @returns {{ok: boolean, errors: string[], books: Book[]}}
 */
export function addBook(books, input) {
  const current = Array.isArray(books) ? books : [];
  const result = parseBookInput(input);
  if (!result.valid) {
    return { ok: false, errors: result.errors, books: current };
  }
  return { ok: true, errors: [], books: [...current, new Book(result.book)] };
}

export const STORAGE_VERSION = 1;
export const VIEW_STATE_KEY = 'top-library.view';

const VALID_SORT_VALUES = new Set([
  'insertion',
  'title:asc',
  'title:desc',
  'author:asc',
  'author:desc',
  'pages:asc',
  'pages:desc',
]);

const DEFAULT_VIEW_STATE = Object.freeze({ query: '', sort: 'insertion' });

function validateBookEntry(entry) {
  const titleInput = typeof entry.title === 'string' ? entry.title : '';
  const authorInput = typeof entry.author === 'string' ? entry.author : '';
  const pagesInput =
    typeof entry.pages === 'number' || typeof entry.pages === 'string'
      ? entry.pages
      : entry.pages == null
        ? ''
        : 'NaN';
  return parseBookInput({ title: titleInput, author: authorInput, pages: pagesInput });
}

function coerceBookEntry(entry) {
  if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const checked = validateBookEntry(entry);
  if (!checked.valid) return null;
  const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : undefined;
  return new Book({ id, ...checked.book });
}

function serializeEnvelope(books) {
  const list = Array.isArray(books) ? books : [];
  return {
    version: STORAGE_VERSION,
    books: list.map((b) => ({ id: b.id, title: b.title, author: b.author, pages: b.pages })),
  };
}

/**
 * Migrate a parsed JSON library payload to the current versioned envelope
 * `{ version: 1, books: Book[] }`.
 *
 * Accepts:
 * - Legacy bare arrays (v0): `[book, ...]`
 * - Legacy wrapper objects (v0): `{ books: [book, ...] }`
 * - Current v1 envelopes: `{ version: 1, books: [book, ...] }`
 *
 * Invalid individual entries are dropped leniently (same contract as
 * `loadLibrary`). Returns `null` for anything unrecognisable (primitives,
 * null, objects missing a `books` array, or unknown `version`).
 *
 * @param {unknown} payload
 * @returns {{version: number, books: Book[]} | null}
 */
export function migrate(payload) {
  if (payload == null || typeof payload !== 'object') return null;

  let rawBooks;
  if (Array.isArray(payload)) {
    rawBooks = payload;
  } else {
    if ('version' in payload && payload.version !== undefined) {
      if (payload.version !== STORAGE_VERSION) return null;
    }
    if (!Array.isArray(payload.books)) return null;
    rawBooks = payload.books;
  }

  const books = [];
  for (const entry of rawBooks) {
    const book = coerceBookEntry(entry);
    if (book) books.push(book);
  }
  return { version: STORAGE_VERSION, books };
}

/**
 * Serialise a library to a pretty-printed versioned JSON string
 * `{ version: 1, books: [...] }` using the same envelope invariants as
 * `saveLibrary()`. Pure: never throws.
 *
 * @param {Book[]} books
 * @returns {string}
 */
export function serializeLibrary(books) {
  return JSON.stringify(serializeEnvelope(books), null, 2);
}

/**
 * Parse and strictly validate an imported JSON library string. Accepts a v1
 * envelope (`{ version: 1, books }`), a legacy v0 `{ books }` object, or a
 * legacy bare array via `migrate()`.
 *
 * All-or-nothing: any JSON syntax error, unrecognisable structure, unknown
 * version, or invalid book entry yields `{ ok: false, errors, books: [] }`
 * with no partial import. On success, returns `Book` instances preserving
 * valid ids and generating ids when absent.
 *
 * @param {string} text
 * @returns {{ok: boolean, errors: string[], books: Book[]}}
 */
export function parseImportedPayload(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, errors: ['Invalid JSON: input is empty.'], books: [] };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`Invalid JSON: ${err?.message ?? err}`], books: [] };
  }

  const migrated = migrate(parsed);
  if (migrated === null) {
    if (parsed == null || typeof parsed !== 'object') {
      return {
        ok: false,
        errors: ['Invalid library format: expected a JSON array or { version, books } object.'],
        books: [],
      };
    }
    if ('version' in parsed && parsed.version !== undefined && parsed.version !== STORAGE_VERSION) {
      return {
        ok: false,
        errors: [`Unsupported library version: ${JSON.stringify(parsed.version)}.`],
        books: [],
      };
    }
    return {
      ok: false,
      errors: ['Invalid library format: missing a "books" array.'],
      books: [],
    };
  }

  const rawEntries = Array.isArray(parsed) ? parsed : parsed.books;
  const errors = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const entry = rawEntries[i];
    if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`books[${i}]: Expected a book object.`);
      continue;
    }
    const checked = validateBookEntry(entry);
    if (!checked.valid) {
      for (const message of checked.errors) {
        errors.push(`books[${i}]: ${message}`);
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, books: [] };
  }

  return { ok: true, errors: [], books: migrated.books };
}

/**
 * Serialise a library to a versioned JSON envelope for storage. Pure: takes a
 * storage object that implements { getItem, setItem } (localStorage in the
 * browser, a plain mock in tests). Never throws — storage failures (quota,
 * disabled) yield { saved: false, error: '...' } so the caller can degrade
 * gracefully.
 *
 * @param {{getItem: Function, setItem: Function}} storage
 * @param {Book[]} books
 * @param {string} [key]
 * @returns {{saved: boolean, error?: string}}
 */
export function saveLibrary(storage, books, key = 'top-library.books') {
  const payload = serializeLibrary(books);
  try {
    storage.setItem(key, payload);
    return { saved: true };
  } catch (err) {
    return { saved: false, error: String(err?.message ?? err) };
  }
}

/**
 * Load and validate a library from storage. Pure and defensive:
 * - missing storage / missing key → empty list
 * - corrupt JSON → empty list (never throws)
 * - unrecognisable payload (non-object, missing `books`, unknown `version`) → empty list
 * - legacy bare arrays and `{ books }` objects → migrated to v1
 * - entries missing required fields or with bad pages → dropped
 *
 * @param {{getItem: Function, setItem: Function}} storage
 * @param {string} [key]
 * @returns {Book[]}
 */
export function loadLibrary(storage, key = 'top-library.books') {
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return [];
  }
  if (raw == null || raw === '') return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const envelope = migrate(parsed);
  return envelope ? envelope.books : [];
}

/**
 * Save the user's shelf view state (search query + sort selection) to storage.
 * Pure: never throws — storage failures yield `{ saved: false, error }`.
 *
 * @param {{getItem: Function, setItem: Function}} storage
 * @param {{query?: string, sort?: string}} [state]
 * @param {string} [key]
 * @returns {{saved: boolean, error?: string}}
 */
export function saveViewState(storage, state, key = VIEW_STATE_KEY) {
  const source = state && typeof state === 'object' ? state : {};
  const query = typeof source.query === 'string' ? source.query : DEFAULT_VIEW_STATE.query;
  const sort =
    typeof source.sort === 'string' && VALID_SORT_VALUES.has(source.sort)
      ? source.sort
      : DEFAULT_VIEW_STATE.sort;
  const payload = JSON.stringify({ query, sort });
  try {
    storage.setItem(key, payload);
    return { saved: true };
  } catch (err) {
    return { saved: false, error: String(err?.message ?? err) };
  }
}

/**
 * Load the user's shelf view state (search query + sort selection) from
 * storage. Best-effort and defensive: missing keys, storage failures, corrupt
 * JSON, non-object payloads, or unknown sort values fall back to
 * `{ query: '', sort: 'insertion' }`. Never throws.
 *
 * @param {{getItem: Function, setItem: Function}} storage
 * @param {string} [key]
 * @returns {{query: string, sort: string}}
 */
export function loadViewState(storage, key = VIEW_STATE_KEY) {
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return { ...DEFAULT_VIEW_STATE };
  }
  if (raw == null || raw === '') return { ...DEFAULT_VIEW_STATE };

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_VIEW_STATE };
  }

  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...DEFAULT_VIEW_STATE };
  }

  const query = typeof parsed.query === 'string' ? parsed.query : DEFAULT_VIEW_STATE.query;
  const sort =
    typeof parsed.sort === 'string' && VALID_SORT_VALUES.has(parsed.sort)
      ? parsed.sort
      : DEFAULT_VIEW_STATE.sort;
  return { query, sort };
}

/**
 * Filter a library by a free-text query over title and author. Pure:
 * returns a new array, never mutates the input. Matching is
 * case-insensitive substring, so "dune" finds "Dune" and "hob" finds
 * "The Hobbit". An empty or whitespace-only query (or null/undefined)
 * returns the whole library in its original order.
 *
 * @param {Book[]} books
 * @param {string} [query]
 * @returns {Book[]}
 */
export function filterBooks(books, query) {
  const current = Array.isArray(books) ? books : [];
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return [...current];
  return current.filter(
    (b) =>
      String(b?.title ?? '').toLowerCase().includes(needle) ||
      String(b?.author ?? '').toLowerCase().includes(needle),
  );
}

/**
 * Sort a library by a given key and direction. Pure and stable: returns a new
 * array, never mutates the input, and preserves insertion order for equal keys.
 *
 * Supported keys:
 * - `'title'` / `'author'` — case-insensitive trimmed string comparison
 * - `'pages'` — numeric comparison
 *
 * When `key` is falsy, `'insertion'`, or any unknown key, a shallow copy of the
 * input is returned in insertion order.
 *
 * @param {Book[]} books
 * @param {'insertion'|'title'|'author'|'pages'|string} [key]
 * @param {'asc'|'desc'} [direction='asc']
 * @returns {Book[]}
 */
export function sortBooks(books, key, direction = 'asc') {
  const current = Array.isArray(books) ? books : [];
  if (!key || key === 'insertion') return [...current];
  if (key !== 'title' && key !== 'author' && key !== 'pages') {
    return [...current];
  }

  const factor = direction === 'desc' ? -1 : 1;
  return [...current].sort((a, b) => {
    let cmp = 0;
    if (key === 'pages') {
      cmp = Number(a?.pages ?? 0) - Number(b?.pages ?? 0);
    } else {
      const aVal = String(a?.[key] ?? '').trim().toLowerCase();
      const bVal = String(b?.[key] ?? '').trim().toLowerCase();
      if (aVal < bVal) cmp = -1;
      else if (aVal > bVal) cmp = 1;
    }
    return cmp === 0 ? 0 : cmp * factor;
  });
}

/**
 * Update a book in place (by id) with a fully-validated patch. Pure: returns
 * a new array, never mutates the input. The patch must contain ALL fields
 * (title, author, pages) — it is validated with the same rules as a new
 * book, so editing can never produce a half-empty record.
 *
 * @param {Book[]} books
 * @param {string} id
 * @param {{title?: string, author?: string, pages?: string}} patch
 * @returns {{ok: boolean, errors: string[], books: Book[]}}
 */
export function updateBook(books, id, patch) {
  const current = Array.isArray(books) ? books : [];
  const result = parseBookInput(patch);
  if (!result.valid) {
    return { ok: false, errors: result.errors, books: current };
  }
  const index = current.findIndex((b) => b.id === id);
  if (index === -1) {
    return { ok: false, errors: ['Book not found.'], books: current };
  }
  const next = [...current];
  next[index] = new Book({ id, ...result.book });
  return { ok: true, errors: [], books: next };
}

/**
 * Remove a book (by id). Pure: returns a new array, never mutates the input.
 *
 * @param {Book[]} books
 * @param {string} id
 * @returns {{ok: boolean, books: Book[]}}
 */
export function removeBook(books, id) {
  const current = Array.isArray(books) ? books : [];
  const index = current.findIndex((b) => b.id === id);
  if (index === -1) {
    return { ok: false, books: current };
  }
  const next = [...current.slice(0, index), ...current.slice(index + 1)];
  return { ok: true, books: next };
}
