import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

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
    await page.getByLabel('Subject', { exact: true }).waitFor();
    const classification = page.getByRole('form', { name: 'Classification' });
    assert.ok((await classification.boundingBox()).y > (await evidence.boundingBox()).y);
    for (const control of [questionSource, page.getByLabel('Question description'), page.getByLabel('Original reasoning'),
      page.getByLabel('Corrected solution'), button(page, 'Save draft'), button(page, 'Save classification')]) {
      const box = await control.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 720, 'Analysis inputs and save actions fit on the first screen');
    }

    assert.equal(await questionSource.evaluate(input => input.tagName), 'INPUT');
    assert.equal(await questionSource.getAttribute('type'), 'text');
    assert.equal(await questionSource.getAttribute('placeholder'), 'e.g. Structure EP1 · Q3');
    await questionSource.fill('Structure EP1 · Q3');
    await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('problem');
    await page.getByRole('combobox', { name: 'Initial error type', exact: true }).selectOption('calculation_execution');
    await button(page, 'New subject').click();
    await page.getByLabel('Subject name').fill('数学');
    await button(page, 'Create label').click();
    await button(page, 'New topic').click();
    await page.getByLabel('Topic name').fill('代数');
    await button(page, 'Create label').click();
    await page.getByLabel('Topic').locator('option', { hasText: '代数' }).waitFor({ state: 'attached' });
    await page.getByLabel('New tag').fill(' SIGN ');
    await button(page, 'Add tag').click();
    await page.getByLabel('New tag').fill('sign');
    await page.getByLabel('New tag').press('Enter');
    await button(page, 'Save classification').click();
    await page.getByText('Classification saved.').waitFor();
    const classified = await saved();
    assert.equal(classified.revision, 2);
    assert.equal(classified.workflow, 'inbox');
    assert.equal(classified.question_source, null);
    assert.equal(classified.kind, 'problem');
    assert.equal(classified.initial_error_type, 'calculation_execution');
    assert.ok(classified.topic_id && classified.subject_id);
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

  await t.test('failed save keeps text, then reasoning moves the record to All Records', async () => {
    await page.getByLabel('Question description').fill('Solve $-x = 2$.');
    await page.getByLabel('Original reasoning').fill('I divided by $1$ instead of $-1$.');
    await page.getByLabel('Corrected solution').fill('Divide by −1.\nTherefore x = −2.');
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
    assert.equal(await page.getByLabel('Corrected solution').inputValue(), 'Divide by −1.\nTherefore x = −2.');
    assert.equal((await saved()).revision, revision);
    await shot(page, '02-save-failed');
    await button(page, 'Save draft').click();
    await page.getByText('Draft saved. Find this record in All Records.').waitFor();
    const record = await saved();
    assert.equal(record.revision, revision + 1);
    assert.equal(record.workflow, 'analysing');
    assert.equal(record.captured_text, capture);
    assert.equal(record.corrected_solution_md, 'Divide by −1.\nTherefore x = −2.');

    await button(page, 'Back to Inbox').click();
    await page.getByText(/Your Inbox is empty/).waitFor();
    await button(page, 'All Records').click();
    await item(page).waitFor();
    await shot(page, '03-all-records');
    await item(page).click();
    await page.getByLabel('Original reasoning').waitFor();
    assert.equal(await page.getByLabel('Original reasoning').inputValue(), 'I divided by $1$ instead of $-1$.');
    assert.equal(await page.getByLabel('Question description').inputValue(), 'Solve $-x = 2$.');
    assert.equal(await page.getByLabel('Corrected solution').inputValue(), 'Divide by −1.\nTherefore x = −2.');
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
    await button(bob, '错误记录').click();
    await button(bob, 'All Records').click();
    await bob.getByText(/No active records/).waitFor();
    assert.equal(await item(bob).count(), 0);
    await shot(bob, '06-other-account');
  });

  await t.test('classification help is accessible and all eight types persist independently of historical fields', async () => {
    const { rows: [legacy] } = await db.query(`insert into mb_records
      (id, user_id, captured_text, published_at, note, source_text, capture_reason)
      values (gen_random_uuid(), $1, 'Historical record', now(), 'Personal note', E'Quoted source\\nSecond line', 'guess')
      returning id`, [alice.user.id]);
    await page.getByRole('region', { name: 'All Records' }).getByRole('button', { name: 'Refresh All Records' }).click();
    await page.getByRole('button', { name: /Historical record/ }).click();
    const initialType = page.getByRole('combobox', { name: 'Initial error type', exact: true });
    assert.equal(await initialType.inputValue(), '');
    assert.equal(await questionSource.inputValue(), '');
    assert.equal(await page.getByLabel('Corrected solution').inputValue(), '');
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

    const typeOptions = [
      ['Calculation / Execution Error', 'calculation_execution'],
      ['Question Interpretation Error', 'question_interpretation'],
      ['Formula / Principle Application Error', 'formula_application'],
      ['Condition / Assumption Omission', 'condition_omission'],
      ['Problem Setup / Modelling Error', 'problem_modelling'],
      ['Conceptual Misunderstanding', 'conceptual_misunderstanding'],
      ['Recall Failure', 'recall_failure'],
      ['Guess / Unreliable Method', 'guess_unreliable_method'],
    ];
    await button(page, 'About Initial error type').click();
    const errorDialog = page.getByRole('dialog', { name: 'Initial error type' });
    assert.deepEqual(await errorDialog.locator('dt').allTextContents(), typeOptions.map(([name]) => name));
    assert.equal(await errorDialog.locator('dd').count(), 8);
    await page.keyboard.press('Tab');
    assert.equal(await errorDialog.getByRole('region').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.activeElement.scrollTop > 0);
    await shot(page, '10-error-help-scrolled');
    await page.mouse.click(2, 2);
    await errorDialog.waitFor({ state: 'hidden' });

    for (const [label, code] of [...typeOptions, ['Unspecified', null]]) {
      await initialType.selectOption({ label });
      await button(page, 'Save classification').click();
      await page.getByText('Classification saved.', { exact: true }).waitFor();
      const { rows: [result] } = await db.query('select * from mb_records where id = $1', [legacy.id]);
      assert.equal(result.initial_error_type, code);
      assert.equal(result.capture_reason, 'guess');
      assert.equal(result.workflow, 'inbox');
      assert.ok(await button(page, 'Finish').isDisabled());
    }

    await questionSource.fill('Textbook Chapter 6');
    await page.getByLabel('Corrected solution').fill('Apply equilibrium.\nSolve for the reaction.');
    await button(page, 'Save draft').click();
    await page.getByText('Draft saved.', { exact: true }).waitFor();
    await button(page, 'Back to All Records').click();
    await page.getByRole('button', { name: /Historical record/ }).click();
    assert.equal(await questionSource.inputValue(), 'Textbook Chapter 6');
    assert.equal(await page.getByLabel('Corrected solution').inputValue(), 'Apply equilibrium.\nSolve for the reaction.');
    assert.equal(await page.getByLabel('Original reasoning').inputValue(), '');
    assert.equal(await initialType.inputValue(), '');
    const { rows: [result] } = await db.query('select * from mb_records where id = $1', [legacy.id]);
    assert.equal(result.note, 'Personal note');
    assert.equal(result.source_text, 'Quoted source\nSecond line');
    assert.equal(result.workflow, 'inbox');
    await button(page, 'Dark').click();
    await button(page, 'About Initial error type').click();
    assert.ok(await errorDialog.evaluate(el => el.getBoundingClientRect().width < innerWidth
      && el.getBoundingClientRect().height < innerHeight));
    await shot(page, '11-error-help-mobile-dark');
    await errorDialog.getByRole('button', { name: 'Close' }).click();
    await errorDialog.waitFor({ state: 'hidden' });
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
