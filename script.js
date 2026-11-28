// UI layer. All validation and data logic lives in lib.js; this file only
// wires the DOM to that pure logic and handles rendering.
import {
  addBook,
  loadLibrary,
  saveLibrary,
  updateBook,
  removeBook,
  filterBooks,
  sortBooks,
} from './lib.js';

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

function parseSortValue(value) {
  if (!value || value === 'insertion') {
    return { key: 'insertion', direction: 'asc' };
  }
  const [key, direction = 'asc'] = value.split(':');
  return { key, direction };
}

function renderError(message) {
  errorList.textContent = message || '';
  errorList.hidden = !message;
}

function persist() {
  const result = saveLibrary(window.localStorage, myLibrary);
  storageOk = result.saved;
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

// Live-filter the shelf as the user types. The query is applied on every
// keystroke (including the native clear button on type="search").
searchInput.addEventListener('input', () => renderLibrary());

// Sort only the visible view; myLibrary keeps its stored insertion order.
sortSelect.addEventListener('change', () => {
  currentSort = parseSortValue(sortSelect.value);
  renderLibrary();
});

renderLibrary();
