import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { png, smallPdfWithPadding } from '../local-storage/file-fixtures.mjs';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('record attachments upload, reopen, preview, download and delete through the lifecycle', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('attachment_owner');
  const origin = 'https://fixture.supabase.invalid';
  const page = await openPage('/?view=mistake-book', owner, {
    expectedUnavailable: ['/storage/v1/object/mistake-book', '/rest/v1/rpc/mb_finalize_file', '/functions/v1/mistake-file-download/'],
  });
  await page.getByRole('textbox', { name: 'Quick capture' }).fill('Check the sign convention in the worked example.');
  await button(page, 'Save to Inbox').click();
  await page.getByRole('button', { name: /Check the sign convention/ }).click();
  const section = page.getByRole('region', { name: /^Attachments/ }).first();
  await section.getByText('No attachments yet.').waitFor();
  const picker = section.getByLabel('Choose attachments');
  await picker.setInputFiles({ name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await section.getByRole('alert').getByText(/Choose a PNG/).waitFor();
  assert.equal((await db.query('select count(*)::int as n from mb_files')).rows[0].n, 0);

  const raster = async type => Buffer.from(await page.evaluate(type => {
    const image = document.createElement('canvas');
    image.width = image.height = 16;
    const context = image.getContext('2d');
    context.fillStyle = '#2563eb';
    context.fillRect(0, 0, 16, 16);
    return image.toDataURL(type).split(',')[1];
  }, type), 'base64');
  const pdf = Buffer.from(await smallPdfWithPadding(29 * 1024 * 1024).arrayBuffer());
  const originals = new Map([
    ['Original work.png', png],
    ['Free-body diagram.jpg', await raster('image/jpeg')],
    ['Sign convention.webp', await raster('image/webp')],
    ['Worked example.pdf', pdf],
  ]);
  await page.route(origin + '/storage/v1/object/mistake-book/**', route => route.fulfill({
    status: 503, json: { message: 'Temporary upload failure' },
  }), { times: 1 });
  await picker.setInputFiles([
    { name: 'Original work.png', mimeType: 'image/png', buffer: png },
    { name: 'Free-body diagram.jpg', mimeType: 'image/jpeg', buffer: originals.get('Free-body diagram.jpg') },
    { name: 'Sign convention.webp', mimeType: 'image/webp', buffer: originals.get('Sign convention.webp') },
    { name: 'Worked example.pdf', mimeType: 'application/pdf', buffer: pdf },
  ]);
  const retry = section.getByRole('button', { name: 'Retry upload', exact: true });
  await retry.waitFor({ timeout: 20000 });
  const [pending] = (await db.query("select id from mb_files where state = 'pending'")).rows;
  let attempts = 0;
  const finalizePath = origin + '/rest/v1/rpc/mb_finalize_file';
  const failFinalize = route => ++attempts === 2
    ? route.fulfill({ status: 503, json: { message: 'Finalization response unavailable' } })
    : route.fallback();
  await page.route(finalizePath, failFinalize);
  await retry.click();
  await retry.waitFor();
  await page.unroute(finalizePath, failFinalize);
  await retry.click();
  await section.getByRole('heading', { name: 'Attachments (4)' }).waitFor({ timeout: 20000 });
  const rows = (await db.query("select * from mb_files where state = 'ready'")).rows;
  assert.equal(rows.length, 4);
  assert.equal(rows.find(row => row.original_filename === 'Original work.png').id, pending.id);
  assert.equal(new Set(rows.map(row => row.record_id)).size, 1);

  const pngDownload = button(page, 'Download Original work.png');
  const pngRoute = origin + '/functions/v1/mistake-file-download/' + pending.id;
  await page.route(pngRoute, route => route.fulfill({ status: 503 }), { times: 1 });
  await pngDownload.click();
  await section.getByRole('alert').getByText('Unable to read this file. Try again.').waitFor();
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    window.attachmentBlobUrls = new Set();
    URL.createObjectURL = blob => {
      const url = create(blob);
      window.attachmentBlobUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = url => {
      window.attachmentBlobUrls.delete(url);
      revoke(url);
    };
  });
  const release = Promise.withResolvers();
  let pngRequests = 0;
  const slowDownload = async route => {
    pngRequests++;
    await release.promise;
    await route.fallback();
  };
  await page.route(pngRoute, slowDownload);
  for (const [filename, original] of originals) {
    const saving = page.waitForEvent('download');
    await button(page, `Download ${filename}`).click();
    if (filename === 'Original work.png') {
      try {
        assert.equal(await pngDownload.textContent(), 'Downloading…');
        assert.ok(await pngDownload.isDisabled());
        assert.ok(await button(page, 'Preview Original work.png').isDisabled());
        assert.ok(await button(page, 'Delete Original work.png').isDisabled());
        assert.ok(await button(page, 'Download Worked example.pdf').isEnabled());
        await pngDownload.evaluate(element => element.click());
      } finally {
        release.resolve();
      }
    }
    const download = await saving;
    assert.equal(download.suggestedFilename(), filename);
    assert.ok((await readFile(await download.path())).equals(original), `${filename} has the original bytes`);
  }
  await page.unroute(pngRoute, slowDownload);
  assert.equal(pngRequests, 1);
  await page.waitForFunction(() => window.attachmentBlobUrls.size === 0);

  if (process.env.FOCUSCARD_ATTACHMENT_SCREENSHOTS === '1') {
    const dir = new URL('../../screenshots/mistake-attachments/', import.meta.url);
    await mkdir(dir, { recursive: true });
    for (const [layout, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ['Light', 'Dark']) {
        await page.evaluate(theme => window.dispatchEvent(new StorageEvent('storage', {
          key: 'focuscards.theme', newValue: theme.toLowerCase(),
        })), theme);
        await page.waitForFunction(theme => document.documentElement.dataset.theme === theme.toLowerCase(), theme);
        await section.scrollIntoViewIfNeeded();
        await page.screenshot({ path: fileURLToPath(new URL(`${layout}-${theme.toLowerCase()}.png`, dir)), animations: 'disabled' });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  await button(page, 'Preview Original work.png').click();
  assert.ok(await pngDownload.isDisabled());
  assert.ok(await button(page, 'Delete Original work.png').isDisabled());
  const image = page.getByRole('dialog').getByRole('img', { name: 'Original work.png' });
  await image.waitFor();
  const bytes = await image.evaluate(async img => {
    await img.decode();
    return [...new Uint8Array(await (await fetch(img.src)).arrayBuffer())];
  });
  assert.deepEqual(bytes, [...png]);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.ok(await pngDownload.isEnabled());
  assert.ok(await button(page, 'Delete Original work.png').isEnabled());

  await button(page, 'Preview Worked example.pdf').click();
  const dialog = page.getByRole('dialog');
  assert.match(await dialog.getByTitle('PDF preview of Worked example.pdf').getAttribute('src'), /^blob:/);
  const saving = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download PDF' }).click();
  const download = await saving;
  assert.equal(download.suggestedFilename(), 'Worked example.pdf');
  assert.ok((await readFile(await download.path())).equals(pdf));
  await button(page, 'Close preview').click();

  const releaseDelete = Promise.withResolvers();
  await page.route(origin + '/storage/v1/object/mistake-book', async route => {
    await releaseDelete.promise;
    await route.fulfill({ status: 503, json: { message: 'Temporary deletion failure' } });
  }, { times: 1 });
  page.once('dialog', confirmation => confirmation.accept());
  await button(page, 'Delete Original work.png').click();
  try {
    assert.ok(await pngDownload.isDisabled());
    assert.ok(await button(page, 'Preview Original work.png').isDisabled());
    assert.ok(await button(page, 'Delete Original work.png').isDisabled());
  } finally {
    releaseDelete.resolve();
  }
  const retryDelete = button(page, 'Retry deletion of Original work.png');
  await retryDelete.waitFor();
  assert.equal(await section.getByRole('heading', { name: 'Attachments (4)' }).count(), 1);
  assert.deepEqual((await db.query("select state, charged_bytes from mb_files where original_filename = 'Original work.png'")).rows,
    [{ state: 'deleting', charged_bytes: png.length }]);
  await retryDelete.click();
  await section.getByRole('heading', { name: 'Attachments (3)' }).waitFor();
  assert.deepEqual((await db.query("select state, charged_bytes from mb_files where original_filename = 'Original work.png'")).rows,
    [{ state: 'deleted', charged_bytes: 0 }]);
  await button(page, 'Back to Inbox').click();
  await page.getByRole('button', { name: /Check the sign convention/ }).click();
  await section.getByRole('heading', { name: 'Attachments (3)' }).waitFor();
});

test('browser previews an authenticated image and downloads a PDF through the file API', async t => {
  const { addAccount, openPage } = await startApp(t);
  const owner = await addAccount('download_owner');
  const page = await openPage('/?view=mistake-book', owner);
  const imageId = crypto.randomUUID();
  const pdfId = crypto.randomUUID();
  const pdf = Buffer.from(await smallPdfWithPadding().arrayBuffer());
  const project = 'https://fixture.supabase.invalid';
  const files = new Map([[imageId, [png, 'image/png', 'original.png']],
    [pdfId, [pdf, 'application/pdf', 'original.pdf']]]);
  const requests = [];
  // The underlying fixture rejects unexpected authenticated routes. Track any
  // Storage attempt separately to verify the frontend never falls back.
  await page.route(project + '/storage/**', route => {
    requests.push(['Storage']);
    return route.abort();
  });
  await page.route(project + '/functions/v1/mistake-file-download/*', route => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/').at(-1);
    const [bytes, mediaType, filename] = files.get(id);
    const range = request.headers().range;
    const method = request.method();
    assert.equal(request.headers().authorization, `Bearer ${owner.access_token}`);
    assert.equal(request.headers().apikey, 'fixture');
    requests.push([id, method, range ?? null]);
    return route.fulfill({
      status: range ? 206 : 200,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Content-Disposition, Content-Range, Accept-Ranges',
        'cache-control': 'private, no-store',
        'content-type': mediaType, 'accept-ranges': 'bytes',
        'content-disposition': `attachment; filename="${filename}"`,
        'content-length': String(range ? 8 : bytes.length),
        ...(range ? { 'content-range': `bytes 0-7/${bytes.length}` } : {}),
      },
      body: method === 'HEAD' ? '' : range ? bytes.subarray(0, 8) : bytes,
    });
  });

  const result = await page.evaluate(async ({ owner, imageId, pdfId }) => {
    const { supabase } = await import('/src/lib/supabase.js');
    const { createMistakeFilesApi } = await import('/src/lib/mistakeBook/files.js');
    const api = createMistakeFilesApi(supabase, owner);
    const image = await api.download(imageId);
    const img = new Image();
    img.src = URL.createObjectURL(image.blob);
    try {
      await img.decode();
    } finally {
      URL.revokeObjectURL(img.src);
    }

    const metadata = await api.head(pdfId);
    const part = await api.download(pdfId, { range: 'bytes=0-7' });
    const full = await api.download(pdfId);
    const link = document.createElement('a');
    link.textContent = 'Save fixture PDF';
    link.download = full.headers.get('content-disposition').match(/filename="([^"]+)"/)[1];
    link.href = URL.createObjectURL(full.blob);
    document.body.append(link);
    return {
      imageWidth: img.naturalWidth, type: full.blob.type,
      length: Number(metadata.headers.get('content-length')),
      range: part.headers.get('content-range'), status: part.status,
      bytes: [...new Uint8Array(await part.blob.arrayBuffer())],
    };
  }, { owner: owner.user.id, imageId, pdfId });

  assert.deepEqual(result, {
    imageWidth: 1, type: 'application/pdf', length: pdf.length,
    range: `bytes 0-7/${pdf.length}`, status: 206, bytes: [...pdf.subarray(0, 8)],
  });
  const saving = page.waitForEvent('download');
  const link = page.getByRole('link', { name: 'Save fixture PDF' });
  await link.click();
  const download = await saving;
  assert.equal(download.suggestedFilename(), 'original.pdf');
  assert.ok((await readFile(await download.path())).equals(pdf));
  await link.evaluate(link => { URL.revokeObjectURL(link.href); link.remove(); });
  assert.deepEqual(requests, [[imageId, 'GET', null], [pdfId, 'HEAD', null],
    [pdfId, 'GET', 'bytes=0-7'], [pdfId, 'GET', null]]);
});

test('Mistake Book record detail', async t => {
  const { db, openPage, addAccount, signIn, shot } = await startApp(t);
  const alice = await addAccount('alice');
  const page = await openPage('/?view=mistake-book', alice);
  const capture = '  错题原文\nDrop the negative sign.  ';
  const item = page => page.getByRole('listitem').filter({ hasText: 'Drop the negative sign.' }).getByRole('button');
  const saved = async () => (await db.query('select * from mb_records where captured_text = $1', [capture])).rows[0];
  const questionSource = page.getByLabel('Question source', { exact: true });

  await t.test('capture opens as verbatim evidence and incomplete classification saves in Inbox', async () => {
    await page.getByRole('textbox', { name: 'Quick capture' }).fill(capture);
    await button(page, 'Save to Inbox').click();
    await item(page).press('Enter');
    const evidence = page.getByRole('region', { name: 'Original capture' });
    await evidence.waitFor();
    assert.equal(await evidence.locator('p').textContent(), capture);
    assert.equal(await evidence.getByRole('textbox').count(), 0);
    assert.ok(await button(page, 'Finish').isDisabled());
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('combobox', { name: 'Type', exact: true }).waitFor();
    const classification = page.getByRole('form', { name: 'Classification' });
    assert.ok((await classification.boundingBox()).y > (await evidence.boundingBox()).y);
    const evidenceControls = [questionSource, page.getByLabel('Question description'),
      page.getByLabel('Original Work', { exact: true }), page.getByLabel('Correct Solution'), button(page, 'Save draft')];
    const evidencePositions = await Promise.all(evidenceControls.map(async control => (await control.boundingBox()).y));
    assert.deepEqual(evidencePositions, [...evidencePositions].sort((a, b) => a - b));
    await button(page, 'Save classification').waitFor();

    assert.equal(await questionSource.evaluate(input => input.tagName), 'INPUT');
    assert.equal(await questionSource.getAttribute('type'), 'text');
    assert.equal(await questionSource.getAttribute('placeholder'), 'e.g. Structure EP1 · Q3');
    await questionSource.fill('Structure EP1 · Q3');
    await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption({ label: 'Problem' });
    await page.getByLabel('Tags', { exact: true }).selectOption('add');
    await page.getByLabel('Tag name').fill(' SIGN ');
    await button(page, 'Add tag').click();
    await page.getByLabel('Tags', { exact: true }).selectOption({ label: 'sign' });
    await button(page, 'Save classification').click();
    await page.getByText('Classification saved.').waitFor();
    const classified = await saved();
    assert.equal(classified.revision, 2);
    assert.equal(classified.workflow, 'inbox');
    assert.equal(classified.question_source, null);
    assert.equal(classified.kind, 'problem');
    assert.deepEqual(classified.tags, ['sign']);
    assert.equal(await questionSource.inputValue(), 'Structure EP1 · Q3');
    await button(page, 'Save draft').click();
    await page.getByText('Draft saved.', { exact: true }).waitFor();
    assert.equal((await saved()).workflow, 'inbox');
    await shot(page, '01-incomplete');

    await questionSource.fill('Unconfirmed draft');
    page.once('dialog', dialog => dialog.dismiss());
    await button(page, 'FocusCards').click();
    assert.equal(await questionSource.inputValue(), 'Unconfirmed draft');
    page.once('dialog', dialog => dialog.accept());
    await button(page, 'Back to Inbox').click();
    await item(page).click();
    assert.equal(await questionSource.inputValue(), 'Structure EP1 · Q3');
  });

  await t.test('failed save keeps text, then an occurrence moves the record to All Records', async () => {
    await page.getByLabel('Question description').fill('Solve $-x = 2$.');
    await page.getByLabel('Correct Solution').fill('Divide by −1.\nTherefore x = −2.');
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (...args) => {
        if (!String(args[0]).includes('/rpc/mb_save_record_draft')) return fetch(...args);
        window.fetch = fetch;
        return Promise.resolve(Response.json({ message: 'Unavailable' }, { status: 503 }));
      };
    });
    const revision = (await saved()).revision;
    await button(page, 'Save draft').click();
    await page.getByRole('alert').filter({ hasText: 'Couldn’t confirm the save' }).waitFor();
    assert.equal(await page.getByLabel('Correct Solution').inputValue(), 'Divide by −1.\nTherefore x = −2.');
    assert.equal((await saved()).revision, revision);
    await shot(page, '02-save-failed');
    await button(page, 'Save draft').click();
    await page.getByText('Draft saved.', { exact: true }).waitFor();
    const record = await saved();
    assert.equal(record.revision, revision + 1);
    assert.equal(record.workflow, 'inbox');
    assert.equal(record.captured_text, capture);
    assert.equal(record.corrected_solution_md, 'Divide by −1.\nTherefore x = −2.');

    const occurrences = page.getByRole('region', { name: 'Mistake instances' });
    await button(occurrences, 'Add mistake instance').click();
    await occurrences.getByLabel('First wrong step or belief').fill('Divided by 1 instead of −1.');
    await button(occurrences, 'Save mistake instance draft').click();
    await occurrences.getByText('Mistake instance draft saved.').waitFor();
    assert.equal((await saved()).workflow, 'analysing');
    await button(page, 'Back to Inbox').click();
    await page.getByText(/Your Inbox is empty/).waitFor();
    await button(page, 'All Records').click();
    await item(page).waitFor();
    await shot(page, '03-all-records');
    await item(page).click();
    await occurrences.getByText('Divided by 1 instead of −1.').waitFor();
    assert.equal(await page.getByLabel('Question description').inputValue(), 'Solve $-x = 2$.');
    assert.equal(await page.getByLabel('Correct Solution').inputValue(), 'Divide by −1.\nTherefore x = −2.');
    assert.equal(await questionSource.inputValue(), 'Structure EP1 · Q3');
    assert.ok(await button(page, 'Finish').isDisabled());
  });

  await t.test('second tab detects a stale revision, guards the local draft and can explicitly reload', async () => {
    const second = await openPage('/?view=mistake-book', alice);
    await button(second, 'All Records').click();
    await item(second).click();
    await second.getByLabel('Question source', { exact: true }).fill('Second tab saved version');
    await button(second, 'Save draft').click();
    await second.getByText('Draft saved.', { exact: true }).waitFor();
    await questionSource.fill('Conflicting local draft');
    await button(page, 'Save draft').click();
    await page.getByRole('alert').filter({ hasText: 'This record changed' }).waitFor();
    assert.equal(await questionSource.inputValue(), 'Conflicting local draft');
    assert.equal((await saved()).question_source, 'Second tab saved version');
    assert.ok(await button(page, 'Save draft').isDisabled());
    assert.ok(await button(page, 'Save classification').isDisabled());
    await shot(page, '04-conflict');
    page.once('dialog', dialog => dialog.dismiss());
    await button(page, 'Reload saved version').click();
    assert.equal(await questionSource.inputValue(), 'Conflicting local draft');
    page.once('dialog', dialog => dialog.accept());
    await button(page, 'Reload saved version').click();
    await page.getByRole('alert').filter({ hasText: 'This record changed' }).waitFor({ state: 'hidden' });
    assert.equal(await questionSource.inputValue(), 'Second tab saved version');
    await page.setViewportSize({ width: 320, height: 740 });
    assert.ok(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth));
    await shot(page, '05-narrow-reloaded');
    await second.close();
  });

  await t.test('All Records stays scoped to published, active records of the current account', async () => {
    await db.query(`insert into mb_records(id, user_id, captured_text, published_at, archived_at)
      values (gen_random_uuid(), $1, 'Private archived record', now(), now()),
        (gen_random_uuid(), $1, 'Unpublished record', null, null)`, [alice.user.id]);
    await button(page, 'Back to All Records').click();
    await item(page).waitFor();
    assert.equal(await page.getByRole('region', { name: 'All Records' }).getByRole('listitem').count(), 1);
    const bob = await signIn('bob');
    await button(bob, "Capture a mistake").click();
    await button(bob, 'All Records').click();
    await bob.getByText(/No active records/).waitFor();
    assert.equal(await item(bob).count(), 0);
    await shot(bob, '06-other-account');
  });

  await t.test('record type help is accessible and type persists independently of historical fields', async () => {
    const { rows: [legacy] } = await db.query(`insert into mb_records
      (id, user_id, captured_text, published_at, note, source_text, capture_reason)
      values (gen_random_uuid(), $1, 'Historical record', now(), 'Personal note', E'Quoted source\\nSecond line', 'guess')
      returning id`, [alice.user.id]);
    const allRecords = page.getByRole('region', { name: 'All Records' });
    await allRecords.getByRole('button', { name: 'Refresh All Records' }).click();
    const historicalRecord = allRecords.getByRole('button', { name: /Historical record/ });
    await historicalRecord.waitFor();
    assert.equal(await allRecords.getByRole('listitem').count(), 2);
    await historicalRecord.click();
    const type = page.getByRole('combobox', { name: 'Type', exact: true });
    assert.equal(await type.inputValue(), '');
    assert.equal(await page.getByRole('combobox', { name: 'Initial error type', exact: true }).count(), 0);
    assert.equal(await questionSource.inputValue(), '');
    assert.equal(await page.getByLabel('Correct Solution').inputValue(), '');
    assert.equal(await page.getByText('Previous record fields', { exact: true }).count(), 0);
    assert.equal(await page.getByText('Personal note', { exact: true }).count(), 0);

    const typeHelp = button(page, 'About Type');
    await typeHelp.press('Enter');
    const typeDialog = page.getByRole('dialog', { name: 'Type', exact: true });
    await typeDialog.getByText(/specific question or exercise/).waitFor();
    await typeDialog.getByText(/conceptual knowledge gap/).waitFor();
    assert.equal(await typeDialog.getByRole('button', { name: 'Close' }).evaluate(el => el === document.activeElement), true);
    await shot(page, '09-type-help');
    await page.keyboard.press('Escape');
    await typeDialog.waitFor({ state: 'hidden' });
    assert.equal(await typeHelp.evaluate(el => el === document.activeElement), true);

    for (const [label, code] of [['Problem', 'problem'], ['Concept', 'concept'], ['Clear', null]]) {
      await type.selectOption({ label });
      await button(page, 'Save classification').click();
      await page.getByText('Classification saved.', { exact: true }).waitFor();
      const { rows: [result] } = await db.query('select * from mb_records where id = $1', [legacy.id]);
      assert.equal(result.kind, code);
      assert.equal(result.capture_reason, 'guess');
      assert.equal(result.workflow, 'inbox');
      assert.ok(await button(page, 'Finish').isDisabled());
    }

    await questionSource.fill('Textbook Chapter 6');
    await page.getByLabel('Correct Solution').fill('Apply equilibrium.\nSolve for the reaction.');
    await button(page, 'Save draft').click();
    await page.getByText('Draft saved.', { exact: true }).waitFor();
    await button(page, 'Back to All Records').click();
    await page.getByRole('button', { name: /Historical record/ }).click();
    assert.equal(await questionSource.inputValue(), 'Textbook Chapter 6');
    assert.equal(await page.getByLabel('Correct Solution').inputValue(), 'Apply equilibrium.\nSolve for the reaction.');
    assert.equal(await page.getByLabel('Original reasoning').count(), 0);
    assert.equal(await type.inputValue(), '');
    const { rows: [result] } = await db.query('select * from mb_records where id = $1', [legacy.id]);
    assert.equal(result.note, 'Personal note');
    assert.equal(result.source_text, 'Quoted source\nSecond line');
    assert.equal(result.workflow, 'inbox');
    await button(page, 'Dark').click();
    await typeHelp.click();
    assert.ok(await typeDialog.evaluate(el => el.getBoundingClientRect().width < innerWidth
      && el.getBoundingClientRect().height < innerHeight));
    await shot(page, '11-type-help-mobile-dark');
    await typeDialog.getByRole('button', { name: 'Close' }).click();
    await typeDialog.waitFor({ state: 'hidden' });
  });

  await t.test('returning to Flashcards preserves Markdown, code and math rendering', async () => {
    await db.query("insert into decks(name, user_id) values ('Algebra', $1)", [alice.user.id]);
    const cards = await openPage('/?view=cards', alice);
    await button(cards, 'Select Deck...').click();
    await cards.getByText('Algebra', { exact: true }).click();
    const front = cards.locator('.cm-content').first();
    await front.fill(['## Algebra', '$x^2$', '', '```js', 'const answer = 2;', '```'].join('\n'));
    await cards.getByRole('heading', { name: 'Algebra', exact: true }).waitFor();
    await cards.locator('.katex').waitFor();
    await cards.locator('code.language-js').filter({ hasText: 'const answer = 2;' }).waitFor();
    const workspace = cards.getByRole('combobox', { name: 'Switch workspace' });
    await workspace.selectOption('mistake-book');
    await cards.getByRole('textbox', { name: 'Quick capture' }).waitFor();
    await workspace.selectOption('cards');
    await cards.locator('.katex').waitFor();
    await cards.locator('code.language-js').filter({ hasText: 'const answer = 2;' }).waitFor();
    await shot(cards, '07-card-preview');
  });
});

test('organize and recover Mistake Book records', async t => {
  const { db, addAccount, openPage, shot } = await startApp(t);
  const account = await addAccount('organizer');
  const { rows } = await db.query(`insert into mb_records(id, user_id, captured_text, published_at, tags)
    values (gen_random_uuid(), $1, '梁弯曲 %_LAB A', now(), array['beam']),
      (gen_random_uuid(), $1, '梁弯曲 %_lab B', now(), array['moment']),
      (gen_random_uuid(), $1, '梁弯曲 ZZlab C', now(), array['beam'])
    returning id, captured_text`, [account.user.id]);
  const subject = crypto.randomUUID();
  const topic = crypto.randomUUID();
  await db.query("insert into mb_subjects(id, user_id, name) values ($1, $2, 'Mechanics')", [subject, account.user.id]);
  await db.query("insert into mb_topics(id, user_id, subject_id, name) values ($1, $2, $3, 'Bending')", [topic, account.user.id, subject]);
  await db.query('update mb_records set subject_id = $1, topic_id = $2 where id = $3', [subject, topic, rows[0].id]);
  const page = await openPage('/?view=mistake-book', account);
  const a = page.getByRole('button', { name: /%_LAB A/ });
  const b = page.getByRole('button', { name: /%_lab B/ });
  const c = page.getByRole('button', { name: /ZZlab C/ });
  const search = page.getByRole('searchbox', { name: 'Search records' });
  await button(page, 'All Records').click();
  await search.fill('梁弯曲 %_');
  await button(page, 'Search').click();
  // Search phrases are literal and contiguous.
  await a.waitFor();
  await b.waitFor();
  await c.waitFor({ state: 'hidden' });
  await shot(page, 's15-literal');

  await button(page, 'Select records').click();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_LAB A' }).check();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_lab B' }).check();
  const batch = page.getByRole('form', { name: 'Batch classification' });
  assert.equal(await batch.getByRole('combobox', { name: 'Type', exact: true }).inputValue(), '');
  assert.ok(await button(page, 'Save batch classification').isDisabled());
  await batch.getByRole('combobox', { name: 'Type', exact: true }).selectOption({ label: 'Problem' });
  await shot(page, 's15-batch');
  await db.query('update mb_records set note = $1 where id = $2', ['Edited in another tab', rows[1].id]);
  await button(page, 'Save batch classification').click();
  await page.getByText(/LAB A · Updated/).waitFor();
  await page.getByText(/lab B · Stale/).waitFor();
  await shot(page, 's15-results');

  const record = async id => (await db.query('select * from mb_records where id = $1', [id])).rows[0];
  assert.equal((await record(rows[0].id)).kind, 'problem');
  assert.deepEqual((await record(rows[0].id)).tags, ['beam']);
  assert.equal((await record(rows[1].id)).kind, null);
  assert.equal((await record(rows[2].id)).kind, null);
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_LAB A' }).check();
  await batch.getByRole('combobox', { name: 'Tags', exact: true }).selectOption('clear');
  await button(page, 'Save batch classification').click();
  await page.getByText(/LAB A · Updated/).waitFor();
  assert.deepEqual((await record(rows[0].id)).tags, []);

  await page.getByText('Filters', { exact: true }).click();
  await button(page, 'Types').click();
  const typeFilter = page.getByRole('region', { name: 'Types filter' });
  await typeFilter.getByRole('checkbox', { name: 'Problem', exact: true }).check();
  await typeFilter.getByRole('checkbox', { name: 'Concept', exact: true }).check();
  await page.keyboard.press('Escape');
  await b.waitFor({ state: 'hidden' });
  await a.click();
  await button(page, 'Archive record').click();
  await page.getByText('Record archived.', { exact: true }).waitFor();
  await button(page, 'Back to All Records').click();
  await page.getByText('No matching records.', { exact: true }).waitFor();
  await button(page, 'Archive').click();
  await a.click();
  await page.getByRole('region', { name: 'Original capture' }).getByText('梁弯曲 %_LAB A', { exact: true }).waitFor();
  await shot(page, 's15-archived-detail');
  await button(page, 'Restore record').click();
  await page.getByText('Record restored.', { exact: true }).waitFor();
  await button(page, 'Back to Archive').click();
  await page.getByText('No matching records.', { exact: true }).waitFor();
  await button(page, 'All Records').click();
  await a.waitFor();
  await button(page, 'Clear search').click();
  await c.waitFor();
  await shot(page, 's15-restored');

  await button(page, 'Select records').click();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_LAB A' }).check();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_lab B' }).check();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 ZZlab C' }).check();
  await db.query('update mb_records set note = $1 where id = $2', ['Edited before archive', rows[2].id]);
  await shot(page, 'batch-archive-selection');
  await button(page, 'Archive selected').click();
  await page.getByText(/LAB A · Archived/).waitFor();
  await page.getByText(/lab B · Archived/).waitFor();
  await page.getByText(/ZZlab C · Stale/).waitFor();
  await a.waitFor({ state: 'hidden' });
  await b.waitFor({ state: 'hidden' });
  await c.waitFor();
  assert.equal((await record(rows[2].id)).archived_at, null);
  await shot(page, 'batch-archive-results');

  await button(page, 'Archive').click();
  await a.waitFor();
  await b.waitFor();
  await button(page, 'Select records').click();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_LAB A' }).check();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_lab B' }).check();
  await shot(page, 'batch-restore-selection');
  await button(page, 'Restore selected').click();
  await page.getByText(/LAB A · Restored/).waitFor();
  await page.getByText(/lab B · Restored/).waitFor();
  await page.getByText('No archived records.', { exact: true }).waitFor();
  await button(page, 'All Records').click();
  await a.waitFor();
  await b.waitFor();
  assert.equal((await record(rows[0].id)).kind, 'problem');
  assert.equal((await record(rows[1].id)).note, 'Edited in another tab');

  await button(page, 'Select records').click();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_LAB A' }).check();
  await page.getByRole('checkbox', { name: 'Select 梁弯曲 %_lab B' }).check();
  const tagSelect = batch.getByLabel('Tags', { exact: true });
  await tagSelect.selectOption({ label: 'moment' });
  await tagSelect.selectOption('add');
  await batch.getByLabel('Tag name').fill(' Exam ');
  await batch.getByRole('button', { name: 'Add tag' }).click();
  await button(page, 'Save batch classification').click();
  await page.getByText(/lab B · Updated/).waitFor();
  const first = await record(rows[0].id);
  const second = await record(rows[1].id);
  assert.deepEqual(first.tags, ['exam', 'moment']);
  assert.deepEqual(second.tags, ['exam', 'moment']);
  assert.equal(second.kind, null);
  assert.equal(first.kind, 'problem');

  await a.click();
  const single = page.getByRole('form', { name: 'Classification', exact: true });
  const typeField = single.getByRole('combobox', { name: 'Type', exact: true });
  await typeField.selectOption({ label: 'Concept' });
  await typeField.selectOption({ label: 'Problem' });
  assert.ok(await button(page, 'Save classification').isDisabled());
  await single.getByLabel('Tags', { exact: true }).selectOption('clear');
  await button(page, 'Save classification').click();
  await page.getByText('Classification saved.', { exact: true }).waitFor();
  const cleared = await record(rows[0].id);
  assert.deepEqual(cleared.tags, []);
  assert.equal(cleared.kind, 'problem');
  assert.equal(cleared.subject_id, subject);
  assert.equal(cleared.topic_id, topic);
});

test('structured diagnosis keeps stable occurrences through draft, confirmation, correction and void', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('diagnosis_owner');
  const { rows: [record] } = await db.query(`insert into mb_records (id, user_id, captured_text, published_at, kind)
    values (gen_random_uuid(), $1, 'Original analysis question', now(), 'problem') returning id`, [owner.user.id]);
  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 414, height: 860 } });
  const records = page.getByRole('button', { name: /Original analysis question/ });
  await records.click();
  const section = page.getByRole('region', { name: 'Mistake instances' });
  const finish = button(section, 'Finish');
  assert.ok(await finish.isDisabled());
  await button(section, 'Add mistake instance').click();
  const draft = section.getByRole('form', { name: 'Mistake instance draft' });
  const draftRule = draft.getByText('Rule (optional)', { exact: true });
  const draftTrigger = draft.getByRole('textbox', { name: 'Rule trigger', exact: true });
  assert.equal(await draftTrigger.isVisible(), false);
  await draftRule.press('Enter');
  await draftTrigger.waitFor();
  for (const [title, explanation] of [
    ['Error category', /first wrong step or belief/], ['Rule trigger', /cue that should remind you/],
    ['Rule action', /concrete step to take/], ['Rule verification', /check that the action worked/],
  ]) {
    const helpButton = button(draft, `About ${title}`);
    await helpButton.press('Enter');
    const help = page.getByRole('dialog', { name: title, exact: true });
    await help.waitFor();
    await help.getByText(explanation).waitFor();
    if (title === 'Error category') {
      assert.deepEqual(await help.locator('dt').allTextContents(), [
        'Knowledge gap', 'Misunderstanding', 'Retrieval failure', 'Condition omission', 'Reasoning error', 'Execution error',
      ]);
    }
    await page.keyboard.press('Escape');
    await help.waitFor({ state: 'hidden' });
    assert.ok(await helpButton.evaluate(el => el === document.activeElement));
  }
  await draftRule.click();
  assert.equal(await draftTrigger.isVisible(), false);
  await draft.getByLabel('First wrong step or belief').fill('Ignored the domain');
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
  assert.ok(await button(draft, 'Confirm mistake instance').isDisabled());
  await button(draft, 'Save mistake instance draft').click();
  await section.getByText('Mistake instance draft saved.', { exact: true }).waitFor();
  const { rows: [first] } = await db.query('select id from mb_occurrences where record_id = $1', [record.id]);

  await button(page, 'Back to Inbox').click();
  await button(page, 'All Records').click();
  await records.click();
  await button(section, 'Edit mistake instance draft').click();
  assert.equal(await draftTrigger.isVisible(), false);
  assert.equal(await draft.getByLabel('First wrong step or belief').inputValue(), 'Ignored the domain');
  for (const [label, value] of [
    ['Evidence', 'The written attempt skips the condition'], ['Cause', 'Treated the condition as optional'],
    ['Corrected reasoning', 'Check the domain before substituting'],
  ]) await draft.getByRole('textbox', { name: label, exact: true }).fill(value);
  await draft.getByRole('combobox', { name: 'Error category', exact: true }).selectOption('condition_omission');
  await draft.getByLabel('Primary Pattern', { exact: true }).selectOption('new');
  await draft.getByLabel('Pattern title').fill('Missing domain check');
  assert.equal(await draft.getByText(/before confirming/).count(), 0);
  await button(draft, 'Confirm mistake instance').click();
  await section.getByText('Primary Pattern: Missing domain check', { exact: true }).waitFor();
  const { rows: [confirmed] } = await db.query('select id, pattern_id from mb_occurrences where record_id = $1', [record.id]);
  assert.equal(confirmed.id, first.id);
  assert.deepEqual((await db.query('select rule_trigger, rule_action, rule_verification from mb_occurrences where id = $1', [first.id])).rows,
    [{ rule_trigger: null, rule_action: null, rule_verification: null }]);

  await button(section, 'Correct diagnosis').click();
  const editor = section.getByRole('form', { name: 'Correct diagnosis' });
  await editor.getByLabel('Cause', { exact: true }).fill('Used the wrong theorem');
  assert.ok(await button(editor, 'Confirm correction').isDisabled());
  await editor.getByLabel('Reason for correction').fill('Compared with the original worked example');
  await button(editor, 'Confirm correction').click();
  await section.getByText('Diagnosis corrected.', { exact: true }).waitFor();
  await section.getByText('Diagnosis history', { exact: true }).click();
  await section.getByText('Compared with the original worked example', { exact: true }).waitFor();
  const { rows: [corrected] } = await db.query('select id, pattern_id, cause from mb_occurrences where record_id = $1', [record.id]);
  assert.deepEqual(corrected, { ...confirmed, cause: 'Used the wrong theorem' });

  page.once('dialog', dialog => dialog.accept());
  await button(section, 'Add separate mistake instance').click();
  await draft.getByLabel('First wrong step or belief').fill('A separate sign error');
  await button(draft, 'Save mistake instance draft').click();
  await section.getByText('A separate sign error', { exact: true }).waitFor();
  assert.ok(await finish.isDisabled());
  await button(section, 'Discard draft').click();
  const voidForm = section.getByRole('form', { name: 'Void mistake instance' });
  await voidForm.getByLabel('Reason for voiding').fill('This entry duplicates the original draft.');
  await button(voidForm, 'Confirm void').click();
  await finish.click();
  await section.getByText('Diagnosis complete.', { exact: true }).waitFor();
  assert.deepEqual((await db.query('select workflow, captured_text from mb_records where id = $1', [record.id])).rows,
    [{ workflow: 'complete', captured_text: 'Original analysis question' }]);
  assert.deepEqual((await db.query('select confirmed_at is not null as confirmed, voided_at is not null as voided from mb_occurrences where record_id = $1 order by created_at',
    [record.id])).rows, [{ confirmed: true, voided: false }, { confirmed: false, voided: true }]);

  await button(section, 'Correct diagnosis').click();
  const editTrigger = editor.getByRole('textbox', { name: 'Rule trigger', exact: true });
  assert.equal(await editTrigger.isVisible(), false);
  await editor.getByText('Rule (optional)', { exact: true }).click();
  await editTrigger.fill('Before applying the rule');
  await editor.getByRole('textbox', { name: 'Rule action', exact: true }).fill('Write the domain condition');
  await editor.getByLabel('Reason for correction').fill('Add a checklist after finishing');
  await button(editor, 'Confirm correction').click();
  await section.getByText('Diagnosis corrected.', { exact: true }).waitFor();
  await section.getByText('Diagnosis complete.', { exact: true }).waitFor();
  const occurrences = section.getByRole('list', { name: 'Mistake instances', exact: true });
  const confirmedOccurrence = occurrences.getByRole('listitem').filter({ has: button(page, 'Correct diagnosis') });
  const ruleSummary = confirmedOccurrence.locator(':scope > details > summary').filter({ hasText: /^Rule$/ });
  const savedRule = ruleSummary.locator('..').getByText('Before applying the rule', { exact: true });
  assert.equal(await savedRule.isVisible(), false);
  await ruleSummary.click();
  await savedRule.waitFor();
  assert.deepEqual((await db.query('select id, pattern_id, rule_trigger, rule_action, rule_verification from mb_occurrences where id = $1', [first.id])).rows,
    [{ ...confirmed, rule_trigger: 'Before applying the rule', rule_action: 'Write the domain condition', rule_verification: null }]);

  await button(page, 'Back to All Records').click();
  await page.getByRole('searchbox', { name: 'Search records' }).fill('condition omission');
  await button(page, 'Search').click();
  await page.getByRole('region', { name: 'All Records', exact: true }).and(page.locator('[aria-busy="false"]'))
    .getByRole('button', { name: /Original analysis question/ }).waitFor();
});

test('batch selection edits academic context and opens classification help', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('batch_academic');
  await db.query(`insert into mb_records(id, user_id, captured_text, published_at)
    select gen_random_uuid(), $1, text, now() from unnest(array['First selection', 'Second selection', 'Leave untouched']) text`, [owner.user.id]);
  const page = await openPage('/?view=mistake-book', owner);
  await button(page, 'All Records').click();
  const academic = page.getByRole('form', { name: 'Batch academic context' });
  async function selectTwo() {
    await page.getByRole('checkbox', { name: 'Select First selection', exact: true }).check();
    await page.getByRole('checkbox', { name: 'Select Second selection', exact: true }).check();
  }

  await button(page, 'Select records').click();
  await selectTwo();
  const batch = page.getByRole('form', { name: 'Batch classification' });
  assert.equal(await batch.getByRole('combobox', { name: 'Initial error type', exact: true }).count(), 0);
  await button(batch, 'About Type').click();
  const help = page.getByRole('dialog', { name: 'Type', exact: true });
  await help.waitFor();
  await button(help, 'Close').click();
  await academic.getByLabel('Academic Year', { exact: true }).selectOption({ label: 'Add new academic year…' });
  await academic.getByLabel('New academic year name').fill('Year B');
  await academic.getByLabel('Course', { exact: true }).selectOption({ label: 'Add new course…' });
  await academic.getByLabel('New course name').fill('Control');
  await button(academic, 'Save batch academic context').click();
  await page.getByText('Second selection · Academic context updated', { exact: true }).waitFor();
  const contexts = () => db.query(`select r.captured_text, y.name as year, c.name as course
    from mb_records r left join mb_years y on r.academic_year_id = y.id left join mb_courses c on r.course_id = c.id
    where r.user_id = $1 order by r.captured_text`, [owner.user.id]);
  assert.deepEqual((await contexts()).rows, [
    { captured_text: 'First selection', year: 'Year B', course: 'Control' },
    { captured_text: 'Leave untouched', year: null, course: null },
    { captured_text: 'Second selection', year: 'Year B', course: 'Control' },
  ]);
  await selectTwo();
  await academic.getByLabel('Course', { exact: true }).selectOption({ label: 'Clear' });
  await button(academic, 'Save batch academic context').click();
  await page.getByText('Second selection · Academic context updated', { exact: true }).waitFor();
  assert.deepEqual((await contexts()).rows.map(({ year, course }) => [year, course]), [['Year B', null], [null, null], ['Year B', null]]);
});

test('Archive date and multi-select filters use local dates and keep server results in sync', async t => {
  const { db, addAccount, openPage, shot } = await startApp(t);
  const account = await addAccount('archive_test');
  async function insert(text, date, kind, category, tags) {
    const { rows: [record] } = await db.query(`insert into mb_records(id, user_id, captured_text, published_at, archived_at, captured_at,
        observed_at, kind, tags)
      values (gen_random_uuid(), $1, $2, now(), now(), $3, '2025-01-01T12:00:00Z', $4, $5)
      returning id`, [account.user.id, text, date, kind, tags]);
    if (category) {
      await db.query(`insert into mb_occurrences(id, user_id, record_id, observed_at, category)
        values (gen_random_uuid(), $1, $2, now(), $3)`, [account.user.id, record.id, category]);
    }
  }
  // The Pacific spring-forward day lasts 23 hours.
  await insert('Before local midnight', '2026-03-08T07:59:59Z', 'concept', 'retrieval_failure', ['metals']);
  await insert('At local midnight', '2026-03-08T08:00:00Z', 'problem', 'execution_error', ['algebra']);
  await insert('Late on local end date', '2026-03-09T06:59:59.999999Z', 'concept', 'retrieval_failure', ['bending']);
  await insert('At exclusive upper bound', '2026-03-09T07:00:00Z', 'concept', 'misunderstanding', ['algebra']);
  await insert('Without a type', '2026-03-09T08:00:00Z', null, null, ['bending']);
  const page = await openPage('/?view=mistake-book', account, { timezoneId: 'America/Los_Angeles' });
  const archive = page.getByRole('region', { name: 'Archive', exact: true });
  const start = page.getByLabel('Start date', { exact: true });
  const end = page.getByLabel('End date', { exact: true });
  const picker = name => archive.getByRole('button', { name: new RegExp('^' + name + '( · \\d+ selected)?$') });
  const panel = name => page.getByRole('region', { name: name + ' filter', exact: true });
  const record = text => archive.getByRole('button', { name: new RegExp('^' + text) });
  async function count(value) {
    await archive.and(page.locator('[aria-busy="false"]')).getByText(String(value), { exact: true }).waitFor();
  }
  async function dateRange(from, through) {
    await start.fill(from);
    await end.fill(through);
    await button(page, 'Search').click();
  }
  await button(page, 'All Records').click();
  await page.getByText('Filters', { exact: true }).click();
  await button(page, 'About Captured date').waitFor();
  assert.equal(await page.getByRole('button', { name: /^(Subjects|Topics)$/ }).count(), 0);
  assert.equal(await page.getByLabel('Date field').count(), 0);
  await button(page, 'Archive').click();
  await count(5);
  await shot(page, 'archive-default');
  await page.getByText('Filters', { exact: true }).click();
  assert.equal(await page.getByLabel('Date field').count(), 0);
  await button(page, 'About Captured date').click();
  await page.getByText('The date when this record was originally saved to FocusCards.').waitFor();
  await page.keyboard.press('Escape');
  await dateRange('2026-03-08', '2026-03-08');
  await count(2);
  await record('At local midnight').waitFor();
  await record('Late on local end date').waitFor();
  assert.equal(await record('At exclusive upper bound').count(), 0);
  await shot(page, 'archive-captured-date');
  await dateRange('2026-03-08', '');
  await count(4);
  await dateRange('', '2026-03-08');
  await count(3);
  await dateRange('2026-03-09', '2026-03-08');
  await page.getByRole('alert').getByText('End date must be on or after the start date.').waitFor();
  await count(3);
  await button(page, 'Clear date range').click();
  await count(5);
  assert.equal(await start.inputValue(), '');
  assert.equal(await end.inputValue(), '');

  await picker('Types').click();
  const typesPanel = panel('Types');
  await typesPanel.getByRole('checkbox', { name: 'Problem', exact: true }).check();
  await count(1);
  await typesPanel.getByRole('checkbox', { name: 'Concept', exact: true }).check();
  await count(4);
  await typesPanel.getByRole('checkbox', { name: 'Concept', exact: true }).uncheck();
  await count(1);
  await typesPanel.getByRole('checkbox', { name: 'Concept', exact: true }).check();
  await page.keyboard.press('Escape');
  await picker('Types').getByText(/2 selected/).waitFor();

  await picker('Error categories').click();
  const errors = panel('Error categories');
  await errors.getByRole('checkbox', { name: 'Execution error' }).check();
  await count(1);
  await errors.getByRole('checkbox', { name: 'Misunderstanding' }).check();
  await count(2);
  await errors.getByRole('checkbox', { name: 'Execution error' }).uncheck();
  await count(1);
  await page.keyboard.press('Escape');
  await button(page, 'Remove Misunderstanding from Error categories').click();
  await count(4);
  await button(page, 'Remove Concept from Types').click();
  await count(1);
  for (const group of ['Types', 'Error categories']) {
    await picker(group).click();
    await panel(group).getByRole('checkbox').first().check();
    await panel(group).getByRole('button', { name: 'Clear all' }).click();
    await page.keyboard.press('Escape');
    await button(page, group).waitFor();
  }
  await count(5);
  await dateRange('2026-03-08', '2026-03-08');
  await count(2);
  await button(page, 'Clear search').click();
  await count(5);
  await page.getByText('Filters', { exact: true }).click();
  assert.equal(await start.inputValue(), '');
  assert.equal(await end.inputValue(), '');
  assert.equal(await page.getByRole('searchbox', { name: 'Search records' }).inputValue(), '');
  const observed = await db.query(`select count(*)::int as total from mb_records where user_id = $1
    and observed_at = '2025-01-01T12:00:00Z'`, [account.user.id]);
  assert.equal(observed.rows[0].total, 5);

  const touch = await openPage('/?view=mistake-book', account, {
    hasTouch: true, viewport: { width: 360, height: 780 }, timezoneId: 'America/Los_Angeles',
  });
  await button(touch, 'Archive').tap();
  await button(touch, 'Dark').tap();
  await touch.getByText('Filters', { exact: true }).tap();
  await button(touch, 'Types').tap();
  await touch.getByRole('region', { name: 'Types filter' }).getByRole('checkbox', { name: 'Concept', exact: true }).tap();
  await touch.getByRole('button', { name: 'Types · 1 selected' }).waitFor();
  await shot(touch, 'archive-dark-touch');
  await touch.touchscreen.tap(4, 4);
  await touch.getByRole('region', { name: 'Types filter' }).waitFor({ state: 'hidden' });

  await db.query(`insert into mb_records(id, user_id, captured_text, published_at, archived_at, kind)
    select gen_random_uuid(), $1, 'Paging sample ' || n, now(), now(),
      case when n <= 27 then 'problem' else 'concept' end from generate_series(1, 55) n`, [account.user.id]);
  await page.getByRole('searchbox', { name: 'Search records' }).fill('Paging sample');
  await button(page, 'Search').click();
  await count(55);
  const resultRows = archive.getByRole('listitem');
  assert.equal(await resultRows.count(), 50);
  await button(page, 'Load more').click();
  await resultRows.nth(54).waitFor();
  const gate = Promise.withResolvers();
  const isEarlierFilter = request => {
    if (!request.url().includes('/rpc/mb_search_records')) return false;
    const body = request.postDataJSON();
    return body.p_text === 'Paging sample' && body.p_kinds.join() === 'problem';
  };
  await page.route('**/rpc/mb_search_records', async route => {
    if (isEarlierFilter(route.request())) await gate.promise;
    await route.fallback();
  });
  try {
    await picker('Types').click();
    await Promise.all([
      page.waitForRequest(isEarlierFilter),
      panel('Types').getByRole('checkbox', { name: 'Problem', exact: true }).check(),
    ]);
    await panel('Types').getByRole('checkbox', { name: 'Concept', exact: true }).check();
    await count(55);
    assert.equal(await resultRows.count(), 50);
  } finally {
    gate.resolve();
  }
  await panel('Types').getByRole('checkbox', { name: 'Problem', exact: true }).uncheck();
  await count(28);
  assert.equal(await resultRows.count(), 28);
  assert.equal(await button(page, 'Load more').count(), 0);
  await page.keyboard.press('Escape');
  await button(page, 'Clear search').click();
  await count(60);
  assert.equal(await resultRows.count(), 50);
  await page.reload();
  await button(page, "Capture a mistake").click();
  await button(page, 'Archive').click();
  await count(60);
  assert.equal(await page.getByRole('searchbox', { name: 'Search records' }).inputValue(), '');
});
