import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { startApp } from './mistake-fixture.mjs';
import { smallPdfWithPadding } from '../local-storage/file-fixtures.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('library PDF uploads once, opens in the canvas viewer and remains linked across courses and moves', { timeout: 90_000 }, async t => {
  const { addAccount, openPage, db } = await startApp(t);
  const owner = await addAccount('course_library');
  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 425, height: 840 } });
  await button(page, 'Course Library').click();

  async function folder(kind, name) {
    await button(page, `New ${kind}`).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await button(page, 'Save folder').click();
    await button(page, `Manage ${kind}`).waitFor();
  }

  await folder('academic year', '2026–27');
  await folder('course', 'Calculus');
  await folder('resource type', 'Past papers');
  await button(page, 'Add PDF').click();
  const bytes = Buffer.from(await smallPdfWithPadding(20).arrayBuffer());
  await page.getByLabel('PDF file', { exact: true }).setInputFiles({ name: 'Practice.pdf', mimeType: 'application/pdf', buffer: bytes });
  await page.getByLabel('Document title').fill('Practice paper');
  await page.getByLabel('Source kind', { exact: true }).selectOption('official_handout');
  await button(page, 'Upload PDF').click();
  await button(page, 'View PDF').click();
  const viewer = page.getByRole('dialog', { name: 'Practice paper' });
  const sandbox = viewer.locator('iframe[title="Isolated PDF preview"]');
  await sandbox.contentFrame().getByRole('img', { name: 'PDF page 1' }).waitFor();
  assert.equal(await sandbox.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await sandbox.evaluate(frame => frame.contentDocument), null);
  assert.equal(await sandbox.contentFrame().locator('object, embed').count(), 0);
  await button(viewer, 'Close PDF').click();
  const downloading = page.waitForEvent('download');
  await button(page, 'Download PDF').click();
  const downloaded = await downloading;
  assert.equal(downloaded.suggestedFilename(), 'Practice.pdf');
  assert.ok((await readFile(await downloaded.path())).equals(bytes));

  await folder('resource type', 'Reference');
  await folder('course', 'Physics');
  const capture = page.getByRole('textbox', { name: 'Quick capture' });
  for (const text of ['A derivative sign error', 'A physics approximation']) {
    await capture.fill(text);
    await button(page, 'Save to Inbox').click();
    await page.getByText('Saved to Inbox', { exact: true }).waitFor();
  }
  await button(page, 'Inbox').click();

  async function openSources(text, course) {
    await page.getByRole('button', { name: new RegExp(text) }).click();
    await page.getByText('Course sources', { exact: true }).click();
    await page.getByLabel('Record course').selectOption({ label: `2026–27 / ${course}` });
    await button(page, 'Save course').click();
    await page.getByText('Course saved.', { exact: true }).waitFor();
    await button(page, 'Add source').click();
  }

  async function link(question) {
    await page.getByLabel('Library document').selectOption({ label: 'Practice paper' });
    await page.getByLabel('Page number').fill('1');
    await page.getByLabel('Question locator').fill(question);
    await button(page, 'Link source').click();
    await page.getByText(`Page 1 · Question ${question}`, { exact: true }).waitFor();
  }

  await openSources('A derivative sign error', 'Calculus');
  await link('Q1');
  await button(page, 'Add source').click();
  await link('Q2');
  await button(page, 'Add conflict note').click();
  await page.getByLabel('First citation').selectOption({ index: 1 });
  await page.getByLabel('Second citation').selectOption({ index: 1 });
  await page.getByLabel('Your assessment').fill('Check which approximation each question assumes.');
  await button(page, 'Save conflict note').click();
  await page.getByText('Check which approximation each question assumes.', { exact: true }).waitFor();
  await button(page, 'Back to Inbox').click();

  await openSources('A physics approximation', 'Physics');
  assert.equal(await page.getByLabel('Library document').locator('option').count(), 1);
  await page.getByLabel('Browse another course').check();
  await page.getByLabel('Course to browse').selectOption({ label: '2026–27 / Calculus' });
  await link('Q3');
  assert.deepEqual((await db.query('select count(*)::int as links, count(distinct document_id)::int as documents from mb_record_documents')).rows,
    [{ links: 3, documents: 1 }]);
  assert.equal((await db.query('select count(*)::int as n from mb_files')).rows[0].n, 1);

  await page.getByText('Course sources', { exact: true }).click();
  await button(page, 'Back to Inbox').click();
  await button(page, 'Course Library').click();
  await page.getByLabel('Academic year', { exact: true }).selectOption({ label: '2026–27' });
  await page.getByLabel('Course', { exact: true }).selectOption({ label: 'Calculus' });
  await page.getByLabel('Resource type', { exact: true }).selectOption({ label: 'Past papers' });
  await button(page, 'Manage document').click();
  await page.getByLabel('Document title').fill('Renamed paper');
  await page.getByLabel('Document resource type').selectOption({ label: '2026–27 / Calculus / Reference' });
  await button(page, 'Save document').click();
  await page.getByText('Renamed paper', { exact: true }).waitFor();
  await button(page, 'Inbox').click();
  await page.getByRole('button', { name: /A physics approximation/ }).click();
  await page.getByText('Course sources', { exact: true }).click();
  await page.getByText('Renamed paper', { exact: true }).waitFor();
  await page.getByText('Page 1 · Question Q3', { exact: true }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Unlink source').click();
  await page.getByText('No linked documents.', { exact: true }).waitFor();
  assert.equal((await db.query('select count(*)::int as n from mb_files')).rows[0].n, 1);
});
