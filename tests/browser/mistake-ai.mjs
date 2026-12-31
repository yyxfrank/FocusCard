import assert from 'node:assert/strict';
import { test } from 'node:test';
import { png } from '../local-storage/file-fixtures.mjs';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('Mistake Book tests OpenAI, reviews a multimodal draft, and saves only approved edits', { timeout: 60_000 }, async t => {
  const charges = [];
  const apiKey = 'test-openai-key';
  const { db, addAccount, openPage } = await startApp(t, { openAI(body, options) {
    assert.equal(options.headers.Authorization, 'Bearer ' + apiKey);
    assert.equal(body.store, false);
    const checking = body.text.format.name === 'connection_check';
    charges.push(checking ? 'test' : 'analyze');
    if (!checking) {
      const content = body.input[0].content;
      assert.ok(content.some(item => item.type === 'input_image' && item.image_url === 'data:image/png;base64,' + png.toString('base64')));
      assert.ok(content.some(item => item.text?.includes('Check the force direction')));
      assert.ok(content.some(item => item.text?.includes('The force points left')));
    }
    const answer = checking ? { ok: true } : {
      version: 1, summary: 'The signs need checking.', evidence_status: 'inferred',
      pattern_title: 'Inconsistent reference axis',
      evidence_refs: ['question.capture', 'solution.text'], limitations: [], missing_information: ['Original Work'],
      knowledge_gaps: [], fields: { wrong_step: 'Used the positive sign', evidence: 'Correct solution points left',
        category: 'execution_error', cause: 'Reference axis may have changed', correction: 'Use the negative sign',
        rule_trigger: 'Before adding forces', rule_action: 'Choose an axis', rule_verification: 'Check signs against the axis' },
    };
    return Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(answer) }] }] });
  } });
  const account = await addAccount('mistake_ai');
  const page = await openPage('/?view=mistake-book', account);
  await page.getByRole('textbox', { name: 'Quick capture' }).fill('Check the force direction');
  await page.getByText('Add Original Work or Correct Solution', { exact: true }).click();
  await page.getByLabel('Correct Solution', { exact: true }).last().fill('The force points left');
  await page.getByRole('textbox', { name: 'Quick capture' }).evaluate((field, bytes) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(bytes)], 'Diagram.png', { type: 'image/png' }));
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, [...png]);
  await button(page, 'Remove Diagram.png').waitFor();
  await button(page, 'Save to Inbox').click();
  await page.getByRole('button', { name: /Check the force direction/ }).click();
  await button(page, 'Analyze with AI').click();
  await page.locator('#ai-api-key').fill(apiKey);
  const mistakeSettings = page.getByRole('form', { name: 'Mistake Book AI' });
  await button(mistakeSettings, 'Use Flashcard AI settings').click();
  await mistakeSettings.getByText('Flashcard AI settings applied to Mistake Book.').waitFor();
  assert.equal(await page.locator('#mistake-ai-api-key').inputValue(), apiKey);
  assert.equal(await page.locator('#mistake-ai-api-key').getAttribute('type'), 'password');
  await mistakeSettings.getByRole('combobox').selectOption('gemini');
  await mistakeSettings.getByRole('textbox', { name: 'Model name' }).fill('custom-gemini-model');
  await page.locator('#mistake-ai-api-key').fill('gemini-key-for-test');
  await button(mistakeSettings, 'Save and enable').click();
  await mistakeSettings.getByText('AI settings saved to your account.').waitFor();
  assert.equal(await button(mistakeSettings, 'Test Connection').isEnabled(), true);
  assert.equal(await page.locator('#ai-api-key').inputValue(), apiKey);
  await button(mistakeSettings, 'Use Flashcard AI settings').click();
  await mistakeSettings.getByText('Flashcard AI settings applied to Mistake Book.').waitFor();
  await button(mistakeSettings, 'Test Connection').click();
  await page.getByText('Connection, image input and JSON output verified.').waitFor();
  const workspace = page.getByRole('combobox', { name: 'Switch workspace', exact: true });
  await workspace.selectOption({ label: 'Mistake Book' });
  await page.getByRole('button', { name: /Check the force direction/ }).click();
  await page.getByText('OpenAI evidence scope · 1 selected images').waitFor();
  assert.deepEqual(charges, ['test']);
  page.once('dialog', async dialog => {
    assert.match(dialog.message(), /screenshots.*OpenAI/);
    await dialog.accept();
  });
  await button(page, 'Analyze with AI').click();
  await page.getByText('The signs need checking.').waitFor();
  await page.getByText('Suggested Pattern · Inconsistent reference axis').waitFor();
  await button(page, 'Discard AI Draft').click();
  assert.equal((await db.query('select id from mb_occurrences')).rows.length, 0);
  await button(page, 'Analyze with AI').click();
  await page.getByText('The signs need checking.').waitFor();
  const cause = page.getByLabel('Cause', { exact: true });
  await cause.fill('Edited: verify the reference axis.');
  await cause.locator('xpath=..').getByLabel('Accept this change').check();
  await page.getByLabel('Keep this suggestion for confirmation').check();
  await button(page, 'Save approved diagnosis').click();
  await page.getByText('Approved AI diagnosis saved.').waitFor();
  const { rows } = await db.query('select cause, category, pattern_id, confirmed_at from mb_occurrences');
  assert.deepEqual(rows, [{ cause: 'Edited: verify the reference axis.', category: null, pattern_id: null, confirmed_at: null }]);
  assert.deepEqual(charges, ['test', 'analyze', 'analyze']);
  assert.equal((await db.query('select * from mb_review_targets')).rows.length, 0);
  await button(page, 'Review suggested Pattern').click();
  assert.equal(await page.getByLabel('Pattern title', { exact: true }).inputValue(), 'Inconsistent reference axis');
  await page.getByLabel('Primary Pattern', { exact: true }).selectOption('');
  await button(page, 'Cancel').click();

  await workspace.selectOption({ label: 'Profile' });
  await button(page, 'AI API').click();
  await mistakeSettings.getByRole('combobox').selectOption('gemini');
  await button(mistakeSettings, 'Save and enable').click();
  await mistakeSettings.getByText('AI settings saved to your account.').waitFor();
  await workspace.selectOption({ label: 'Mistake Book' });
  await button(page, 'All Records').click();
  await page.getByRole('button', { name: /Check the force direction/ }).click();
  await page.getByText('Gemini evidence scope · 1 selected images').waitFor();
  const consent = page.waitForEvent('dialog');
  const canceledAnalysis = button(page, 'Analyze with AI').click();
  const dialog = await consent;
  assert.match(dialog.message(), /screenshots.*Gemini/);
  await dialog.dismiss();
  await canceledAnalysis;
  assert.equal(await page.getByText('AI Draft', { exact: true }).count(), 0);

  await page.reload();
  await button(page, 'Capture a mistake').click();
  await button(page, 'All Records').click();
  await page.getByRole('button', { name: /Check the force direction/ }).click();
  await page.getByText('Edited: verify the reference axis.', { exact: true }).waitFor();
  await page.getByText('Gemini evidence scope · 1 selected images').waitFor();
});

test('pasting saves each AI configuration across sign-in and clearing removes only that key', { timeout: 60_000 }, async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const account = await addAccount('saved_ai');
  const other = await addAccount('other_ai');
  const page = await openPage('/?view=profile', account);
  const flash = page.getByRole('form', { name: 'Flashcard AI' });
  const mistakes = page.getByRole('form', { name: 'Mistake Book AI' });
  const flashKey = flash.locator('#ai-api-key');
  const mistakeKey = mistakes.locator('#mistake-ai-api-key');
  const flashValue = 'fake-flashcard-key';
  const mistakeValue = 'fake-mistake-key';
  const paste = (field, value) => field.evaluate((element, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, value);
  const saved = form => form.getByText('AI settings saved to your account.').waitFor();

  await button(page, 'AI API').click();
  await flash.getByRole('combobox').selectOption('gemini');
  await flash.getByRole('textbox', { name: 'Model name' }).fill('custom-flash-model');
  await paste(flashKey, ' ' + flashValue + '\n');
  await saved(flash);
  await mistakes.getByRole('combobox').selectOption('deepseek');
  await paste(mistakeKey, mistakeValue);
  await saved(mistakes);
  assert.equal(await page.evaluate(value => Object.values(localStorage).some(entry => entry.includes(value)), flashValue), false);

  await assert.rejects(db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [other.user.id]);
    return tx.query('select * from public.get_account_ai_settings($1)', [account.user.id]);
  }), { code: '42501' });
  await assert.rejects(db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [other.user.id]);
    return tx.query("select public.save_account_ai_provider($1, 'flashcards', 'gemini', null, '', false)", [account.user.id]);
  }), { code: '42501' });
  await assert.rejects(db.transaction(async tx => {
    await tx.exec('set local role anon');
    return tx.query('select * from public.get_account_ai_settings($1)', [account.user.id]);
  }), { code: '42501' });

  await button(page, 'Sign out').click();
  await page.getByLabel('Username').fill('saved_ai');
  await page.getByLabel('Password').fill('fixture-password');
  await button(page, 'Continue').click();
  const workspace = page.getByRole('combobox', { name: 'Switch workspace', exact: true });
  await workspace.selectOption('profile');
  await button(page, 'AI API').click();
  assert.equal(await flash.getByRole('combobox').inputValue(), 'gemini');
  assert.equal(await flash.getByRole('textbox', { name: 'Model name' }).inputValue(), 'custom-flash-model');
  assert.equal(await flashKey.getAttribute('type'), 'password');
  assert.equal(await flashKey.inputValue(), flashValue);
  assert.equal(await mistakes.getByRole('combobox').inputValue(), 'deepseek');
  assert.equal(await mistakeKey.inputValue(), mistakeValue);

  await button(flash, 'Clear key').click();
  await flash.getByText("The provider's API key was cleared.").waitFor();
  const { rows } = await db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [account.user.id]);
    return tx.query('select feature, api_key from public.get_account_ai_settings($1)', [account.user.id]);
  });
  assert.equal(rows.find(row => row.feature === 'flashcards').api_key, null);
  assert.equal(rows.find(row => row.feature === 'mistakes').api_key, mistakeValue);
  assert.equal((await db.query('select id from vault.secrets')).rows.length, 1);
  await db.query('delete from auth.users where id = $1', [account.user.id]);
  assert.equal((await db.query('select id from vault.secrets')).rows.length, 0);
});
