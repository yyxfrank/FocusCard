import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const capture = page => page.getByRole('textbox', { name: 'Quick capture' });
const rows = page => page.getByRole('region', { name: 'Inbox' }).getByRole('listitem');
const workspace = page => page.getByRole('combobox', { name: 'Switch workspace' });

test('Mistake Book in the signed-in web app', async t => {
  const { db, signIn, shot } = await startApp(t);
  const page = await signIn('alice');
  const open = () => workspace(page).selectOption({ label: 'Mistake Book' });
  const text = capture(page);
  const save = button(page, 'Save to Inbox');
  const first = '  I divided both sides by x and lost the solution x = 0.\nCheck for zero before cancelling a factor.  ';
  const second = 'I used the arithmetic mean for two equal distances travelled at different speeds.';

  await t.test('no deck required, loading, empty and whitespace states', async () => {
    await button(page, "Create flashcards").click();
    await button(page, 'Editor').waitFor();
    await shot(page, '01-cards');
    const gate = Promise.withResolvers();
    await page.route('**/rest/v1/mb_records?*', async route => {
      await gate.promise;
      await route.fallback();
    });
    await open();
    await page.getByText('Loading Inbox…').waitFor();
    await shot(page, '02-loading');
    gate.resolve();
    await page.getByText(/Your Inbox is empty/).waitFor();
    assert.ok(await text.evaluate(node => node === document.activeElement));
    await shot(page, '03-empty');
    for (const value of ['', ' \n\t\u0085\u00a0\u3000\ufeff']) {
      await text.fill(value);
      assert.ok(await save.isDisabled());
      await text.press('Control+Enter');
      assert.equal(await text.inputValue(), value);
    }
    await shot(page, '04-whitespace');
    assert.equal((await db.query('select id from mb_records')).rows.length, 0);
  });

  await t.test('rapid submissions publish a single verbatim capture', async () => {
    const gate = Promise.withResolvers();
    await page.route('**/rpc/mb_create_record*', async route => {
      await gate.promise;
      await route.fallback();
    });
    await text.fill(first);
    await shot(page, '05-quick-capture');
    await save.dblclick();
    await text.press('Control+Enter');
    assert.ok(await button(page, 'Saving…').isDisabled());
    assert.ok(await button(page, 'FocusCards').isDisabled());
    assert.ok(await workspace(page).isDisabled());
    await shot(page, '06-saving');
    gate.resolve();
    await page.getByText('Saved to Inbox').waitFor();
    await rows(page).getByText(/I divided/).waitFor();
    assert.equal(await text.inputValue(), '');
    assert.deepEqual((await db.query('select captured_text from mb_records')).rows, [{ captured_text: first }]);
    await shot(page, '07-saved');
  });

  await t.test('offline save, lost response and failed Inbox refresh recover independently', async () => {
    // Fail before sending, then drop the retry response after PostgreSQL commits.
    await page.evaluate(() => {
      const fetch = window.fetch;
      let offline = true;
      window.fetch = async (...args) => {
        if (!String(args[0]).includes('/rpc/mb_create_record')) return fetch(...args);
        if (offline) {
          offline = false;
        } else {
          window.fetch = fetch;
          await fetch(...args);
        }
        throw new TypeError('Failed to fetch');
      };
    });
    await text.fill(second);
    await save.click();
    await page.getByText(/Couldn’t confirm the save/).waitFor();
    assert.equal(await text.inputValue(), second);
    assert.equal(await page.getByText('Saved to Inbox').count(), 0);
    assert.equal((await db.query('select id from mb_records')).rows.length, 1);
    await shot(page, '08-retry');
    await button(page, 'Retry save').click();
    await button(page, 'Retry save').waitFor();
    assert.equal((await db.query('select id from mb_records')).rows.length, 2);
    assert.equal(await text.inputValue(), second);
    await shot(page, '08-response-lost');
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/rest/v1/mb_records')) {
          window.fetch = fetch;
          return Promise.resolve(Response.json({ message: 'Read failed' }, { status: 500 }));
        }
        return fetch(...args);
      };
    });
    await button(page, 'Retry save').click();
    await page.getByText(/Couldn’t load your Inbox/).waitFor();
    assert.equal(await rows(page).first().locator('p').innerText(), second);
    await shot(page, '09-refresh-failed');
    await button(page, 'Retry').click();
    await page.getByText('Refresh', { exact: true }).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
    assert.equal(await rows(page).count(), 2);
    await shot(page, '10-inbox');
  });

  await t.test('reload starts at Home, re-entry displays saved items newest first', async () => {
    await page.reload();
    await button(page, "Capture a mistake").click();
    await rows(page).nth(1).waitFor();
    assert.deepEqual(await rows(page).locator('p').allInnerTexts(), [second, first.trim()]);
    assert.equal(await rows(page).getByText('inbox', { exact: true }).count(), 2);
    assert.ok(await rows(page).first().locator('time').innerText());
    await shot(page, '11-reopened');
    await page.setViewportSize({ width: 375, height: 812 });
    await shot(page, '12-mobile-light');
    await button(page, 'Dark').click();
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
    await shot(page, '12-mobile-dark');
    await button(page, 'Sign out').click();
    await page.getByText('Sign in to FocusCards').waitFor();
    assert.equal(await page.getByText(second).count(), 0);
    await shot(page, '13-signed-out');
  });

  await t.test('second account cannot see the first, and card drafts and shortcuts stay separate', async () => {
    const bob = await signIn('bob');
    await bob.getByText('bob@example.com').waitFor();
    await db.exec(`insert into decks(name, user_id) select 'Calculus', user_id from account_usernames where username = 'bob'`);
    await bob.reload();
    await button(bob, "Create flashcards").click();
    await button(bob, 'Select Deck...').click();
    await bob.getByText('Calculus').click();
    const editors = bob.locator('.cm-content');
    await editors.first().fill('Derivative of sin(x)?');
    await editors.last().fill('cos(x)');
    await shot(bob, '14-card-draft');
    await workspace(bob).selectOption({ label: 'Mistake Book' });
    await bob.getByText(/Your Inbox is empty/).waitFor();
    await capture(bob).fill('I missed the inner derivative in sin(3x).');
    await shot(bob, '15-second-account');
    await capture(bob).press('Control+Enter');
    await rows(bob).getByText(/inner derivative/).waitFor();
    assert.equal(await rows(bob).count(), 1);
    assert.equal((await db.query('select id from cards')).rows.length, 0);
    await shot(bob, '16-keyboard-save');
    await workspace(bob).selectOption({ label: 'Flashcards' });
    await editors.last().waitFor();
    assert.deepEqual(await editors.allInnerTexts(), ['Derivative of sin(x)?', 'cos(x)']);
    assert.ok(await workspace(bob).evaluate(node => node === document.activeElement));
    await shot(bob, '17-draft-restored');
    await bob.keyboard.press('Control+Enter');
    await bob.getByText('Card saved').waitFor();
    await button(bob, 'Cards').click();
    await bob.getByText('1 card', { exact: true }).waitFor();
    await workspace(bob).selectOption({ label: 'Mistake Book' });
    await capture(bob).waitFor();
    await workspace(bob).selectOption({ label: 'Flashcards' });
    await bob.getByText('1 card', { exact: true }).waitFor();
    await shot(bob, '18-cards-restored');
  });

  await t.test('paging preserves tied timestamps and excludes archived, unpublished and analysing records', async () => {
    const library = await signIn('claire');
    await db.exec(`
      insert into mb_records (id, user_id, captured_text, published_at, archived_at)
      select lpad(n::text, 32, '0')::uuid, user_id, 'Entry ' || n,
        case when n <> 53 then now() end, case when n = 54 then now() end
      from account_usernames cross join generate_series(1, 55) n where username = 'claire';
      insert into mb_occurrences (id, user_id, record_id, observed_at, wrong_step)
      select gen_random_uuid(), user_id, id, captured_at, 'Analysis started' from mb_records where captured_text = 'Entry 55';
      update mb_records set workflow = 'analysing' where captured_text = 'Entry 55';
    `);
    await button(library, "Capture a mistake").click();
    await button(library, 'Load more').waitFor();
    assert.equal(await rows(library).count(), 50);
    await shot(library, '19-first-page');
    await button(library, 'Load more').click();
    await rows(library).nth(51).waitFor();
    assert.deepEqual(await rows(library).locator('p').allInnerTexts(),
      Array.from({ length: 52 }, (_, index) => 'Entry ' + (52 - index)));
    await rows(library).last().scrollIntoViewIfNeeded();
    await shot(library, '20-last-page');
    assert.ok((await button(library, 'FocusCards').boundingBox()).y < 20);
    await button(library, 'FocusCards').click();
    await button(library, "Capture a mistake").waitFor();
  });
});
