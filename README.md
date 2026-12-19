# TOP-Library

A simple personal library built with vanilla JavaScript modules. Add books
via the form, edit or remove them, and watch the shelf — it persists
across reloads. No framework, no build step: it's a static site you can
open straight from the file system.

## Run it

Open `index.html` in a browser, or serve the folder:

```bash
npx serve .        # or: python3 -m http.server
```

## Features

- **Add books** — title, author and page count, validated on submit.
- **Edit & remove** — each card has Edit (reuses the form, fully validated
  on save) and Remove controls, plus a Cancel button for edits.
- **Persistence** — the library is saved to `localStorage` as a versioned
  `{ version: 1, books }` envelope after every change and restored on load,
  with `migrate()` upgrading legacy bare arrays and `{ books }` payloads
  automatically so books survive a page reload.
- **Search** — a search box over the shelf filters by title or author,
  case-insensitively, on every keystroke. The book count always shows the
  total, and a dedicated message appears when a search matches nothing.
- **Sort** — a sort selector orders the visible shelf by insertion order,
  title (A→Z / Z→A), author (A→Z / Z→A), or pages (low→high / high→low)
  without reordering the underlying stored library.
- **View-state persistence** — the active search query and sort selection
  are saved to `localStorage` (`top-library.view`) and restored on reload,
  falling back safely to `{ query: '', sort: 'insertion' }` on missing or
  corrupt data.
- **JSON import & export** — export the shelf as a pretty-printed versioned
  JSON backup (`top-library-backup-YYYY-MM-DD.json`) and import it back with
  confirmation and all-or-nothing schema validation (accepting v1 envelopes,
  legacy `{ books }` objects, and legacy bare arrays) with an inline
  `role="status"` feedback line.
- **On the shelf** — every book renders as a card; an empty state shows
  until the first book is added.
- **Validation** — empty fields, non-numeric, zero, negative and fractional
  page counts are all rejected with an inline error message — on both add
  and edit.
- **Resilient storage** — corrupt or partial saved data is dropped
  silently; quota and security failures are reported and surfaced as a
  transient, dismissible `role="alert"` warning banner while preserving
  in-session state.
- **Responsive layout** — a 640px mobile breakpoint stacks form fields,
  expands search and sort controls to full width, and collapses book cards
  to a single column without horizontal overflow.
- **Accessibility** — labelled inputs, `role="alert"` errors and save
  warnings, live count.

## Structure

| File | Purpose |
|------|---------|
| `index.html` | Markup: the add-book form (doubles as edit form), save-warning banner, shelf search/sort/import/export controls, status line, and the library list. |
| `lib.js` | Pure, framework-free logic: the `Book` model (with stable ids), `parseBookInput()`, `addBook()`, `updateBook()`, `removeBook()`, `filterBooks()`, `sortBooks()`, versioned storage via `migrate()`, `saveLibrary()`, and `loadLibrary()`, JSON backup helpers `serializeLibrary()` and `parseImportedPayload()`, and view-state persistence via `saveViewState()`/`loadViewState()`. No DOM access, so it's fully unit-testable. |
| `script.js` | Thin UI layer — wires the form, search box, sort selector (with persisted view state), JSON export/import controls, and `createPersister()` warning banner to `lib.js`, renders the shelf, and handles edit/remove mode and persistence. |
| `styles.css` | The stylesheet (linked directly by the page), including the 640px mobile breakpoint. |
| `lib.test.js` | Unit tests for the core logic (Node's built-in test runner). |
| `persistence.test.js` | Unit tests for the versioned envelope, `migrate()`, save/load round-trip, and save-warning banner, including corrupt data and quota failures. |
| `edit-remove.test.js` | Unit tests for `updateBook()` / `removeBook()`. |
| `import-export.test.js` | Unit tests for `serializeLibrary()` and `parseImportedPayload()`, including legacy payloads and all-or-nothing validation errors. |
| `view-state.test.js` | Unit tests for `saveViewState()` and `loadViewState()`, including defaults, unknown sort values, and storage failures. |
| `tests/smoke.spec.js` | Playwright browser smoke tests: render, add, validate, edit, remove, search, and reload-persistence. |
| `tests/shelf-polish.smoke.spec.js` | Playwright browser smoke tests for shelf sorting, storage-failure warnings, and mobile viewport layout. |

## Tests

Two layers:

```bash
npm test                     # full *.test.js unit suite (node --test)
npx playwright test          # 14 browser smoke tests (Playwright)
```

`npm test` runs the entire `*.test.js` unit suite via `node --test`,
covering `lib.js` end to end using plain in-memory storage mocks. The
smoke suite drives the real page in headless Chromium — for a local run
without downloading browsers, point it at an existing Chromium/Chrome:

```bash
PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium npx playwright test
```

CI runs both on every push and pull request
(`.github/workflows/ci.yml`): a unit job (`npm test`) alongside the
Playwright smoke job (which installs Chromium via
`npx playwright install --with-deps`).
