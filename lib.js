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

/**
 * Serialise a library to JSON for storage. Pure: takes a storage object that
 * implements { getItem, setItem } (localStorage in the browser, a plain mock
 * in tests). Never throws — storage failures (quota, disabled) yield
 * { saved: false, error: '...' } so the caller can degrade gracefully.
 *
 * @param {{getItem: Function, setItem: Function}} storage
 * @param {Book[]} books
 * @param {string} [key]
 * @returns {{saved: boolean, error?: string}}
 */
export function saveLibrary(storage, books, key = 'top-library.books') {
  const list = Array.isArray(books) ? books : [];
  const payload = JSON.stringify(
    list.map((b) => ({ id: b.id, title: b.title, author: b.author, pages: b.pages })),
  );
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
 * - non-array payload → empty list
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
  if (!Array.isArray(parsed)) return [];

  const books = [];
  for (const entry of parsed) {
    if (entry == null || typeof entry !== 'object') continue;
    const title = String(entry.title ?? '').trim();
    const author = String(entry.author ?? '').trim();
    const pages = Number(entry.pages);
    if (!title || !author) continue;
    if (!Number.isInteger(pages) || pages <= 0) continue;
    books.push(new Book({ id: String(entry.id ?? ''), title, author, pages }));
  }
  return books;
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
