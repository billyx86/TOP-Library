// Browser smoke tests for shelf sorting (#17), persistence failure warnings (#16),
// and responsive mobile layout (#15). Uses raw node:assert/strict (no extra matchers)
// and an ephemeral localhost port so it never collides with tests/smoke.spec.js.
import { test } from '@playwright/test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

let server;
let baseUrl;

test.beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const file = req.url === '/' ? '/index.html' : req.url.split('?')[0];
    const filePath = path.join(ROOT, file);
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    try {
      const data = await readFile(filePath);
      res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] ?? 'text/plain' });
      res.end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function addBookViaForm(page, title, author, pages) {
  await page.fill('#book-title', title);
  await page.fill('#book-author', author);
  await page.fill('#book-pages', pages);
  await page.click('#add-book-submit');
}

// --- shelf sorting (issue #17) ----------------------------------------------

test('sort selector reorders the rendered shelf by Title A→Z and Pages low→high', async ({
  page,
}) => {
  await page.goto(baseUrl);
  await addBookViaForm(page, 'The Hobbit', 'J.R.R. Tolkien', '310');
  await addBookViaForm(page, 'Dune', 'Frank Herbert', '412');
  await addBookViaForm(page, 'Neuromancer', 'William Gibson', '271');

  const titles = () => page.locator('#library .book-card h3').allTextContents();

  assert.deepEqual(await titles(), ['The Hobbit', 'Dune', 'Neuromancer']);

  await page.selectOption('#library-sort', { label: 'Title A→Z' });
  assert.deepEqual(await titles(), ['Dune', 'Neuromancer', 'The Hobbit']);

  await page.selectOption('#library-sort', { label: 'Pages low→high' });
  assert.deepEqual(await titles(), ['Neuromancer', 'The Hobbit', 'Dune']);

  // Switching back to insertion order confirms stored order was never mutated.
  await page.selectOption('#library-sort', { label: 'Insertion order' });
  assert.deepEqual(await titles(), ['The Hobbit', 'Dune', 'Neuromancer']);
});

// --- persistence failure warning (issue #16) --------------------------------

test('storage failure surfaces a dismissible save-warning while keeping in-session state', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
  });

  await page.goto(baseUrl);
  await addBookViaForm(page, 'Dune', 'Frank Herbert', '412');

  // Book still renders in-session even though localStorage threw.
  const cards = page.locator('#library .book-card');
  assert.equal(await cards.count(), 1);
  assert.equal(await page.locator('#book-count').textContent(), '1 book');

  // Dedicated role="alert" banner appears with the failure message.
  const warning = page.locator('.save-warning[role="alert"]');
  await warning.waitFor({ state: 'visible' });
  assert.equal(await warning.isVisible(), true);
  const warningText = await warning.textContent();
  assert.match(warningText, /Changes could not be saved:/);
  assert.match(warningText, /Quota exceeded/);

  // Dismiss button hides the warning immediately.
  await page.click('.save-warning-dismiss[aria-label="Dismiss save warning"]');
  await warning.waitFor({ state: 'hidden' });
  assert.equal(await warning.isVisible(), false);
});

// --- responsive narrow viewport layout (issue #15) --------------------------

test('mobile viewport (375x667) stacks form fields, full-width search, and book cards without overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(baseUrl);
  await addBookViaForm(page, 'Dune', 'Frank Herbert', '412');

  // Search input spans full width of the controls container.
  const controlsBox = await page.locator('.library-controls').boundingBox();
  const searchBox = await page.locator('#library-search').boundingBox();
  assert.ok(controlsBox && searchBox, 'controls and search must be rendered');
  assert.ok(
    Math.abs(searchBox.width - controlsBox.width) <= 2,
    `expected full-width search (${searchBox.width}px) to match container (${controlsBox.width}px)`,
  );

  // Add-book form fields stack vertically in order.
  const titleInputBox = await page.locator('#book-title').boundingBox();
  const authorInputBox = await page.locator('#book-author').boundingBox();
  const pagesInputBox = await page.locator('#book-pages').boundingBox();
  assert.ok(titleInputBox && authorInputBox && pagesInputBox);
  assert.ok(titleInputBox.y + titleInputBox.height <= authorInputBox.y);
  assert.ok(authorInputBox.y + authorInputBox.height <= pagesInputBox.y);

  // Book card collapses to a single column with all parts visible and stacked.
  const card = page.locator('#library .book-card').first();
  const cardTitle = card.locator('.book-title');
  const cardMeta = card.locator('.book-meta');
  const cardPages = card.locator('.book-pages');
  const cardActions = card.locator('.book-actions');

  for (const el of [cardTitle, cardMeta, cardPages, cardActions]) {
    assert.equal(await el.isVisible(), true);
  }

  const cardBox = await card.boundingBox();
  const cardTitleBox = await cardTitle.boundingBox();
  const cardMetaBox = await cardMeta.boundingBox();
  const cardPagesBox = await cardPages.boundingBox();
  const cardActionsBox = await cardActions.boundingBox();
  assert.ok(cardBox && cardTitleBox && cardMetaBox && cardPagesBox && cardActionsBox);

  assert.ok(cardTitleBox.y < cardMetaBox.y, 'meta should stack below title');
  assert.ok(cardMetaBox.y < cardPagesBox.y, 'pages should stack below meta');
  assert.ok(cardPagesBox.y < cardActionsBox.y, 'actions should stack below pages');
  assert.ok(
    cardBox.height >=
      cardTitleBox.height + cardMetaBox.height + cardPagesBox.height + cardActionsBox.height,
    'card height should accommodate all stacked rows',
  );

  // No horizontal overflow at 375px.
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth,
    `expected no horizontal overflow (scrollWidth=${overflow.scrollWidth}, clientWidth=${overflow.clientWidth})`,
  );
  assert.ok(cardBox.x + cardBox.width <= 375, 'book card must fit within 375px viewport');
});
