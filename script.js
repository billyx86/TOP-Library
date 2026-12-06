// UI layer. All validation and data logic lives in lib.js; this file only
// wires the DOM to that pure logic and handles rendering.
import {
  addBook,
  loadLibrary,
  saveLibrary,
  serializeLibrary,
  parseImportedPayload,
  loadViewState,
  saveViewState,
  updateBook,
  removeBook,
  filterBooks,
  sortBooks,
} from './lib.js';

export const SAVE_WARNING_TIMEOUT_MS = 6000;

/**
 * Create a persistence helper bound to a storage object and a warning banner.
 * Dependency-injected so unit tests can exercise failure and dismissal with
 * plain mocks without a DOM.
 *
 * @param {{
 *   storage: {getItem: Function, setItem: Function},
 *   warningEl: {hidden: boolean} | null,
 *   warningTextEl: {textContent: string} | null,
 *   timeoutMs?: number,
 *   setTimer?: Function,
 *   clearTimer?: Function,
 * }} options
 */
export function createPersister({
  storage,
  warningEl,
  warningTextEl,
  timeoutMs = SAVE_WARNING_TIMEOUT_MS,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
}) {
  let warningTimer = null;

  function dismissWarning() {
    if (warningTimer !== null) {
      clearTimer(warningTimer);
      warningTimer = null;
    }
    if (warningEl) warningEl.hidden = true;
    if (warningTextEl) warningTextEl.textContent = '';
  }

  function showWarning(error) {
    if (warningTimer !== null) {
      clearTimer(warningTimer);
      warningTimer = null;
    }
    if (warningTextEl) {
      warningTextEl.textContent = `Changes could not be saved: ${error || 'Storage unavailable.'}`;
    }
    if (warningEl) {
      warningEl.hidden = false;
    }
    if (timeoutMs > 0 && setTimer) {
      warningTimer = setTimer(() => {
        warningTimer = null;
        dismissWarning();
      }, timeoutMs);
    }
  }

  function persist(books) {
    const result = saveLibrary(storage, books);
    if (result.saved) {
      dismissWarning();
    } else {
      showWarning(result.error);
    }
    return result;
  }

  return { persist, dismissWarning, showWarning };
}

function parseSortValue(value) {
  if (!value || value === 'insertion') {
    return { key: 'insertion', direction: 'asc' };
  }
  const [key, direction = 'asc'] = value.split(':');
  return { key, direction };
}

if (typeof document !== 'undefined') {
  // Library restored from localStorage (books survive a page reload).
  let myLibrary = loadLibrary(window.localStorage);
  let storageOk = true;
  let editingId = null;
  let currentSort = { key: 'insertion', direction: 'asc' };

  const form = document.getElementById('add-book-form');
  const formHeading = document.getElementById('add-heading');
  const titleInput = document.getElementById('book-title');
  const authorInput = document.getElementById('book-author');
  const pagesInput = document.getElementById('book-pages');
  const errorList = document.getElementById('form-errors');
  const submitButton = document.getElementById('add-book-submit');
  const cancelButton = document.getElementById('cancel-edit');
  const libraryList = document.getElementById('library');
  const emptyState = document.getElementById('empty-state');
  const noMatchState = document.getElementById('no-match');
  const countBadge = document.getElementById('book-count');
  const searchInput = document.getElementById('library-search');
  const sortSelect = document.getElementById('library-sort');
  const exportButton = document.getElementById('export-library');
  const importButton = document.getElementById('import-library');
  const importFileInput = document.getElementById('import-file');
  const ioStatus = document.getElementById('library-io-status');
  const saveWarning = document.getElementById('save-warning');
  const saveWarningText = document.getElementById('save-warning-text');
  const saveWarningDismiss = document.getElementById('save-warning-dismiss');

  const persister = createPersister({
    storage: window.localStorage,
    warningEl: saveWarning,
    warningTextEl: saveWarningText,
  });

  function renderError(message) {
    errorList.textContent = message || '';
    errorList.hidden = !message;
  }

  function renderIoStatus(message, { isError = false } = {}) {
    if (!ioStatus) return;
    ioStatus.textContent = message || '';
    ioStatus.classList.toggle('library-io-status--error', Boolean(message && isError));
    ioStatus.hidden = !message;
  }

  function downloadLibraryBackup(books) {
    if (
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }
    const json = serializeLibrary(books);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `top-library-backup-${dateStamp}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }

  function persist() {
    const result = persister.persist(myLibrary);
    storageOk = result.saved;
    return result;
  }

  function enterEditMode(book) {
    editingId = book.id;
    titleInput.value = book.title;
    authorInput.value = book.author;
    pagesInput.value = String(book.pages);
    formHeading.textContent = 'Edit book';
    submitButton.textContent = 'Save changes';
    cancelButton.hidden = false;
    renderError('');
    titleInput.focus();
  }

  function exitEditMode() {
    editingId = null;
    formHeading.textContent = 'Add a book';
    submitButton.textContent = 'Add to library';
    cancelButton.hidden = true;
    form.reset();
  }

  function createButton(label, className, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  function renderLibrary() {
    libraryList.innerHTML = '';

    // The count badge always shows the TOTAL library size — the search box
    // filters the view, not the library itself.
    const total = myLibrary.length;
    countBadge.textContent = total === 1 ? '1 book' : `${total} books`;

    const query = searchInput.value;
    const filtered = filterBooks(myLibrary, query);
    const visible = sortBooks(filtered, currentSort.key, currentSort.direction);

    // Two distinct empty states: no books at all vs. a search that matched
    // nothing.
    emptyState.hidden = total > 0;
    noMatchState.hidden = !(total > 0 && visible.length === 0);

    for (const book of visible) {
      const li = document.createElement('li');
      li.className = 'book-card';
      li.dataset.bookId = book.id;

      const h3 = document.createElement('h3');
      h3.className = 'book-title';
      h3.textContent = book.title;

      const p = document.createElement('p');
      p.className = 'book-meta';
      p.textContent = `by ${book.author}`;

      const span = document.createElement('span');
      span.className = 'book-pages';
      span.textContent = `${book.pages} pages`;

      const actions = document.createElement('div');
      actions.className = 'book-actions';

      const editButton = createButton('Edit', 'book-action book-action--edit', () =>
        enterEditMode(book),
      );
      const removeButton = createButton('Remove', 'book-action book-action--remove', () => {
        const result = removeBook(myLibrary, book.id);
        if (!result.ok) return;
        myLibrary = result.books;
        if (editingId === book.id) exitEditMode();
        renderLibrary();
        persist();
      });

      actions.append(editButton, removeButton);
      li.append(h3, p, span, actions);
      libraryList.append(li);
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();

    const input = {
      title: titleInput.value,
      author: authorInput.value,
      pages: pagesInput.value,
    };

    if (editingId !== null) {
      const result = updateBook(myLibrary, editingId, input);
      if (!result.ok) {
        renderError(result.errors.join(' '));
        return;
      }
      myLibrary = result.books;
      exitEditMode();
      renderLibrary();
      renderError('');
      persist();
      titleInput.focus();
      return;
    }

    const result = addBook(myLibrary, input);
    if (!result.ok) {
      myLibrary = result.books;
      renderLibrary();
      renderError(result.errors.join(' '));
      return;
    }

    myLibrary = result.books;
    renderLibrary();
    renderError('');
    persist();
    form.reset();
    titleInput.focus();
  });

  cancelButton.addEventListener('click', () => {
    exitEditMode();
    renderError('');
    titleInput.focus();
  });

  if (saveWarningDismiss) {
    saveWarningDismiss.addEventListener('click', () => persister.dismissWarning());
  }

  // Live-filter the shelf as the user types. The query is applied on every
  // keystroke (including the native clear button on type="search").
  searchInput.addEventListener('input', () => {
    saveViewState(window.localStorage, {
      query: searchInput.value,
      sort: sortSelect.value,
    });
    renderLibrary();
  });

  // Sort only the visible view; myLibrary keeps its stored insertion order.
  sortSelect.addEventListener('change', () => {
    currentSort = parseSortValue(sortSelect.value);
    saveViewState(window.localStorage, {
      query: searchInput.value,
      sort: sortSelect.value,
    });
    renderLibrary();
  });

  if (exportButton) {
    exportButton.addEventListener('click', () => {
      renderIoStatus('');
      downloadLibraryBackup(myLibrary);
    });
  }

  if (importButton && importFileInput) {
    importButton.addEventListener('click', () => {
      importFileInput.click();
    });

    importFileInput.addEventListener('change', async () => {
      const file = importFileInput.files?.[0];
      importFileInput.value = '';
      if (!file) return;

      const proceed =
        typeof confirm === 'function'
          ? confirm('Importing will replace your current library. Continue?')
          : true;
      if (!proceed) return;

      let text;
      try {
        text = await file.text();
      } catch (err) {
        renderIoStatus(`Could not read file: ${err?.message ?? err}`, { isError: true });
        return;
      }

      const result = parseImportedPayload(text);
      if (!result.ok) {
        renderIoStatus(`Import failed: ${result.errors.join(' ')}`, { isError: true });
        return;
      }

      myLibrary = result.books;
      if (editingId !== null) exitEditMode();
      renderLibrary();
      persist();
      const count = myLibrary.length;
      renderIoStatus(`Imported ${count} ${count === 1 ? 'book' : 'books'}.`);
    });
  }

  // Restore persisted search query and sort selection before initial render.
  const view = loadViewState(window.localStorage);
  searchInput.value = view.query;
  sortSelect.value = view.sort;
  currentSort = parseSortValue(view.sort);

  renderLibrary();
}
