import assert from 'node:assert/strict';
import test from 'node:test';
import { startApp } from './mistake-fixture.mjs';

test('new-account tutorial saves real work and persists completion and dismissal', async t => {
  const { db, openPage, openEmailLink, signIn } = await startApp(t);
  const page = await openPage();
  const link = name => page.getByRole('button', { name, exact: true });
  const tutorial = page.locator('.tutorial-panel');
  const step = title => tutorial.getByRole('heading', { name: title, exact: true }).waitFor();
  const next = () => tutorial.getByRole('button', { name: 'Continue', exact: true }).click();
  const accountStatus = () => db.query(`select status from tutorial_progress join account_usernames using (user_id)
    where username = 'tutorial_check'`);

  await link('New here? Create an account').click();
  await page.getByLabel('Username').fill('tutorial_check');
  await page.getByLabel('Email').fill('tutorial_check@example.test');
  await page.getByLabel('Password').fill('password123');
  await link('Create account').click();
  await page.getByRole('heading', { name: 'Verify your email' }).waitFor();
  assert.equal(await page.locator('.app-shell').count(), 0);
  await openEmailLink(page, 'tutorial_check', 'signup');
  await step('Welcome to Mistake Book');
  await page.getByLabel('Interface language').selectOption('zh-CN');
  await step('欢迎使用错题本');
  await page.locator('.language-switch').selectOption('en');
  await page.mouse.click(5, 895);
  await step('Open Mistake Book');
  await page.getByLabel('Switch workspace').selectOption('mistake-book');
  await next();
  await step('Quick capture');
  await next();
  await page.locator('#mistake-text').fill('I added fractions without using a common denominator.');
  await link('Save to Inbox').click();
  await step('Inbox');
  await page.locator('[data-tour="captured-record"]').click();
  await link('Add mistake instance').click();
  const diagnosis = page.locator('[data-tour="diagnosis-fields"]');
  await diagnosis.getByLabel('First wrong step or belief').fill('Added the denominators');
  await diagnosis.getByLabel('Evidence').fill('Both denominators changed');
  await diagnosis.getByRole('combobox', { name: 'Error category', exact: true }).selectOption('reasoning_error');
  await diagnosis.getByLabel('Cause').fill('Treated denominators like numerators');
  await diagnosis.getByLabel('Corrected reasoning').fill('Use a common denominator first');
  await next();
  await step('Original Work');
  await next();
  await step('Correct Solution');
  await next();
  await page.getByLabel('Primary Pattern').selectOption('new');
  await page.getByLabel('Pattern title').fill('Common denominators');
  await next();
  await link('Confirm mistake instance').click();
  await step('Choose a record type');
  await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('set:problem');
  await page.locator('[data-tour="mistake-classification"]').getByRole('button', { name: 'Save classification' }).click();
  await page.locator('[data-tour="finish-record"]').click();
  await step('Review your mistakes');
  await next();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Switch workspace').selectOption('cards');
  await next();
  await step('Choose a deck');
  await page.locator('[data-tour="deck"]').click();
  const deckMenu = page.locator('[data-tour="deck-options"]');
  await deckMenu.getByRole('textbox').fill('Fractions');
  await deckMenu.getByRole('textbox').press('Enter');
  await step('Create a card');
  await link('New Card').click();
  await page.locator('[data-tour="card-front"] .cm-content').fill('How do you add fractions?');
  await next();
  await page.locator('[data-tour="card-back"] .cm-content').fill('Use a common denominator.');
  await next();
  await next();
  await link('Save card').click();
  await step('Preview your saved flashcard');
  await page.locator('[data-tour="card-preview"]').getByText('Use a common denominator.').waitFor();
  await next();
  await step("You're ready to go!");
  const completed = page.waitForResponse(response => response.url().includes('/tutorial_progress?') && response.request().method() === 'PATCH');
  await tutorial.getByRole('button', { name: 'Finish', exact: true }).click();
  assert.ok((await completed).ok());
  assert.equal((await accountStatus()).rows[0].status, 'completed');
  assert.deepEqual((await db.query('select workflow from mb_records')).rows, [{ workflow: 'complete' }]);
  assert.deepEqual((await db.query('select title from mb_patterns')).rows, [{ title: 'Common denominators' }]);
  assert.deepEqual((await db.query('select front, back from cards')).rows, [
    { front: 'How do you add fractions?', back: 'Use a common denominator.' },
  ]);

  async function signBackIn() {
    await link('Sign out').click();
    await page.getByLabel('Username').fill('tutorial_check');
    await page.getByLabel('Password').fill('password123');
    const loaded = page.waitForResponse(response => response.url().includes('/tutorial_progress?') && response.request().method() === 'GET');
    await link('Continue').click();
    assert.equal((await (await loaded).json())[0].status, (await accountStatus()).rows[0].status);
    assert.equal(await tutorial.count(), 0);
  }
  await signBackIn();
  await link('Help Center').click();
  const help = page.getByRole('dialog', { name: 'Help Center' });
  for (const name of ['Creating Mistakes', 'Diagnosing Mistakes', 'Reviewing Mistakes', 'Creating Flashcards']) {
    const summary = help.getByText(name, { exact: true });
    await summary.click();
    assert.equal(await summary.locator('..').locator('p:visible').count() > 0, true);
  }
  await help.getByRole('button', { name: 'Replay Tutorial' }).click();
  await step('Welcome to Mistake Book');
  const dismissed = page.waitForResponse(response => response.url().includes('/tutorial_progress?') && response.request().method() === 'PATCH');
  await page.keyboard.press('Escape');
  assert.ok((await dismissed).ok());
  assert.equal((await accountStatus()).rows[0].status, 'dismissed');
  await signBackIn();
  await page.getByLabel('Interface language').selectOption('zh-CN');
  await page.getByRole('button', { name: '帮助中心', exact: true }).click();
  await page.getByRole('dialog', { name: '帮助中心' }).getByText('诊断错题', { exact: true }).waitFor();

  const existing = await signIn('existing_tutorial_check');
  const existingProgress = existing.waitForResponse(response => response.url().includes('/tutorial_progress?'));
  await existing.reload();
  assert.equal((await (await existingProgress).json())[0].status, 'dismissed');
  assert.equal(await existing.locator('.tutorial-panel').count(), 0);
});
