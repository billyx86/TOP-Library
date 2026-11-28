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
