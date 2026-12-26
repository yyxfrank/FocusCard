import assert from 'node:assert/strict';
import { test } from 'node:test';
import { png } from '../local-storage/file-fixtures.mjs';
import { startApp } from './mistake-fixture.mjs';

const origin = 'https://fixture.supabase.invalid';
const uploads = origin + '/storage/v1/object/mistake-book/**';
const unavailable = ['/storage/v1/object/mistake-book'];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const image = name => ({ name, mimeType: 'image/png', buffer: png });

async function transfer(page, event, name) {
  await page.getByRole('textbox', { name: 'Quick capture' }).evaluate((target, { event, name, bytes }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/png' }));
    transfer.setData('text/html', '<img src="https://private.invalid/ignore">');
    const action = event === 'paste' ? new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer })
      : new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer });
    target.dispatchEvent(action);
  }, { event, name, bytes: [...png] });
}

test('image-only capture waits for ready evidence and resumes a failed sibling after reload', { timeout: 60_000 }, async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('image_owner');
  const other = await addAccount('image_other');
  const page = await openPage('/?view=mistake-book', owner, { expectedUnavailable: unavailable });
  await page.addInitScript(() => {
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    window.captureBlobUrls = new Set();
    URL.createObjectURL = blob => {
      const url = create(blob);
      window.captureBlobUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = url => {
      window.captureBlobUrls.delete(url);
      revoke(url);
    };
  });
  await transfer(page, 'paste', 'Question.png');
  await button(page, 'Remove Question.png').waitFor();
  await transfer(page, 'drop', 'Attempt.png');
  await button(page, 'Remove Attempt.png').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Quick capture' }).inputValue(), '');
  assert.equal(await page.locator('img[src^="https://private.invalid"]').count(), 0);

  const firstWrite = Promise.withResolvers();
  const allowFirst = Promise.withResolvers();
  let requests = 0;
  await page.route(uploads, async route => {
    if (++requests === 1) {
      firstWrite.resolve();
      await allowFirst.promise;
      return route.fallback();
    }
    return route.fulfill({ status: 503, json: { message: 'Upload interrupted' } });
  });
  await button(page, 'Save to Inbox').click();
  try {
    await firstWrite.promise;
    const { rows: [draft] } = await db.query('select id, captured_text, published_at from mb_records');
    assert.equal(draft.captured_text, null);
    assert.equal(draft.published_at, null);
    assert.equal(await button(page, /Image capture/).count(), 0);
    assert.equal((await db.query('select id from mb_files where record_id = $1', [draft.id])).rows.length, 2);
  } finally {
    allowFirst.resolve();
  }
  await page.getByRole('alert').getByText('Upload unconfirmed').waitFor();
  await page.getByRole('button', { name: /Image capture/ }).waitFor();
  await page.unroute(uploads);
  await db.query("update mb_files set expires_at = now() - interval '1 hour' where state = 'pending'");

  await page.reload();
  await button(page, '错误记录').click();
  const recovery = page.getByRole('region', { name: 'Pending image uploads' });
  await recovery.getByText('Attempt.png', { exact: true }).click();
  await recovery.getByLabel('Resume Attempt.png').setInputFiles(image('Attempt.png'));
  await recovery.waitFor({ state: 'hidden' });
  assert.equal((await db.query("select id from mb_files where state = 'ready'")).rows.length, 2);

  await page.getByRole('button', { name: /Image capture \(1\)/ }).click();
  await page.getByRole('region', { name: 'Original capture' }).getByText('Image capture (1)', { exact: true }).waitFor();
  const section = page.getByRole('region', { name: /Attachments/ });
  await section.getByLabel('Role for Attempt.png').selectOption('attempt');
  await page.waitForFunction(() => {
    const role = document.querySelector('[aria-label="Role for Attempt.png"]');
    return role?.value === 'attempt' && !role.disabled;
  });
  await section.getByLabel('Choose attachments').setInputFiles(image('Context.png'));
  const handle = name => section.getByRole('button', { name: `Reorder ${name}`, exact: true });
  const question = handle('Question.png');
  assert.equal(await question.getAttribute('title'), 'Drag to reorder');
  const contextRow = handle('Context.png').locator('xpath=ancestor::li');
  await contextRow.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('[aria-label="Reorder Context.png"]')?.disabled === false);
  const grabs = section.getByRole('button', { name: /^Reorder / });
  const order = () => grabs.evaluateAll(items => items.map(item => item.getAttribute('aria-label').slice('Reorder '.length)));
  const source = await question.boundingBox();
  const target = await contextRow.boundingBox();
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.8, { steps: 8 });
  await contextRow.locator('[data-drop-position="after"]').waitFor();
  await page.mouse.up();
  await section.getByRole('status').getByText('Image order updated.').waitFor();
  await section.getByRole('button', { name: 'Reorder Question.png' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Reorder Question.png"]').disabled);
  assert.deepEqual(await order(), ['Attempt.png', 'Context.png', 'Question.png']);
  assert.equal(await section.getByRole('button', { name: /thumbnails/i }).count(), 0);
  assert.equal(await section.getByLabel('Role for Attempt.png').inputValue(), 'attempt');

  await question.press('Space');
  await question.press('ArrowUp');
  await question.press('Escape');
  assert.deepEqual(await order(), ['Attempt.png', 'Context.png', 'Question.png']);
  await question.press('Space');
  await question.press('ArrowUp');
  await question.press('Space');
  await page.waitForFunction(() => {
    const handles = [...document.querySelectorAll('[aria-label^="Reorder "]')];
    return handles[1]?.getAttribute('aria-label') === 'Reorder Question.png' && !handles[1].disabled;
  });
  await button(page, 'Back to Inbox').click();
  await page.getByRole('button', { name: /Image capture/ }).click();
  await grabs.nth(2).waitFor();
  assert.deepEqual(await order(), ['Attempt.png', 'Question.png', 'Context.png']);

  page.once('dialog', dialog => dialog.accept());
  await section.getByRole('button', { name: 'Delete Question.png', exact: true }).click();
  await section.getByRole('button', { name: 'Delete Question.png', exact: true }).waitFor({ state: 'hidden' });
  page.once('dialog', dialog => dialog.accept());
  await section.getByRole('button', { name: 'Delete Context.png', exact: true }).click();
  await section.getByRole('button', { name: 'Delete Context.png', exact: true }).waitFor({ state: 'hidden' });
  assert.ok(await section.getByRole('button', { name: 'Delete Attempt.png', exact: true }).isDisabled());

  const preview = section.getByRole('button', { name: 'Preview Attempt.png', exact: true });
  await preview.click();
  const privateImage = page.getByRole('dialog').getByRole('img', { name: 'Attempt.png' });
  await privateImage.waitFor();
  const url = await privateImage.getAttribute('src');
  assert.ok(await page.evaluate(url => window.captureBlobUrls.has(url), url));
  await button(page, 'Close preview').click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByText('Sign in to FocusCards').waitFor();
  assert.equal(await page.locator('img[src^="blob:"]').count(), 0);
  assert.equal(await page.evaluate(() => window.captureBlobUrls.size), 0);
  const secondPage = await openPage('/?view=mistake-book', other);
  await secondPage.getByText(/Your Inbox is empty/).waitFor();
  assert.equal(await secondPage.getByRole('region', { name: 'Pending image uploads' }).count(), 0);
});

test('mixed capture publishes text before transfer and splitting images requires explicit selection', { timeout: 60_000 }, async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('image_mixed');
  const page = await openPage('/?view=mistake-book', owner, { expectedUnavailable: unavailable, viewport: { width: 375, height: 812 } });
  const fileInput = page.getByLabel('Choose capture images');
  await page.getByRole('textbox', { name: 'Quick capture' }).fill('Remember the direction of friction.');
  await fileInput.setInputFiles(image('Working.png'));
  await button(page, 'Remove Working.png').waitFor();
  const firstWrite = Promise.withResolvers();
  const allowFailure = Promise.withResolvers();
  const fail = async route => {
    firstWrite.resolve();
    await allowFailure.promise;
    return route.fulfill({ status: 503, json: { message: 'Upload interrupted' } });
  };
  await page.route(uploads, fail);
  await button(page, 'Save to Inbox').click();
  try {
    await firstWrite.promise;
    const { rows: [record] } = await db.query('select id, captured_text, published_at from mb_records');
    assert.equal(record.captured_text, 'Remember the direction of friction.');
    assert.ok(record.published_at);
  } finally {
    allowFailure.resolve();
  }
  await page.getByRole('alert').getByText('Upload unconfirmed').waitFor();
  await page.unroute(uploads, fail);
  await page.getByRole('list', { name: 'Capture upload queue' }).getByRole('button', { name: 'Retry upload' }).click();
  await page.getByRole('list', { name: 'Capture upload queue' }).waitFor({ state: 'hidden' });
  assert.equal((await db.query('select id from mb_records')).rows.length, 1);
  assert.equal((await db.query("select id from mb_files where state = 'ready'")).rows.length, 1);

  await fileInput.setInputFiles([image('A.png'), image('B.png')]);
  const split = page.getByRole('checkbox', { name: /Save each image as its own record/ });
  await split.waitFor();
  assert.equal(await split.isChecked(), false);
  await split.check();
  await button(page, 'Save to Inbox').click();
  await page.getByRole('button', { name: /Image capture/ }).nth(1).waitFor();
  await page.getByRole('button', { name: /Image capture \(1\)/ }).waitFor();
  await page.getByRole('button', { name: /Image capture \(2\)/ }).waitFor();
  await button(page, 'All Records').click();
  const allRecords = page.getByRole('region', { name: 'All Records' });
  await allRecords.getByRole('button', { name: /Image capture \(1\)/ }).waitFor();
  await allRecords.getByRole('button', { name: /Image capture \(2\)/ }).waitFor();
  assert.equal((await db.query('select distinct record_id from mb_files')).rows.length, 3);
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
});

test('mixed capture can resume after reload when the initial file reservation failed', { timeout: 60_000 }, async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('image_unreserved');
  const reserve = '/rest/v1/rpc/mb_reserve_record_attachment';
  const page = await openPage('/?view=mistake-book', owner, { expectedUnavailable: [reserve] });
  await page.route(origin + reserve, route => route.fulfill({ status: 503, json: { message: 'Reservation unavailable' } }));
  await page.getByRole('textbox', { name: 'Quick capture' }).fill('These words must be durable.');
  await page.getByLabel('Choose capture images').setInputFiles(image('Later.png'));
  await button(page, 'Remove Later.png').waitFor();
  await button(page, 'Save to Inbox').click();
  await page.getByRole('alert').getByText('Upload unconfirmed').waitFor();
  assert.equal((await db.query('select id from mb_files')).rows.length, 0);
  await page.unroute(origin + reserve);

  await page.reload();
  await button(page, '错误记录').click();
  await page.getByRole('button', { name: /These words must be durable/ }).waitFor();
  const recovery = page.getByRole('region', { name: 'Pending image uploads' });
  await recovery.getByText('Later.png', { exact: true }).click();
  await recovery.getByLabel('Resume Later.png').setInputFiles(image('Later.png'));
  await recovery.waitFor({ state: 'hidden' });
  assert.equal((await db.query("select id from mb_files where state = 'ready'")).rows.length, 1);
  assert.equal((await db.query('select id from mb_image_intents')).rows.length, 0);
  assert.equal((await db.query('select id from mb_records')).rows.length, 1);
});
