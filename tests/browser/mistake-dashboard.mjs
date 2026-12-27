import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const statsUrl = '**/rpc/mb_dashboard_counts*';
const workspace = page => page.getByRole('combobox', { name: 'Switch workspace' });
const logo = page => button(page, 'FocusCards');
const home = page => page.getByRole('heading', { name: 'Home' });
const capture = page => page.getByRole('textbox', { name: 'Quick capture' });
const focused = locator => locator.evaluate(node => document.activeElement === node);

test('interface language follows the user across sign-in and reload without clearing a draft', async t => {
  const { addAccount, openPage } = await startApp(t);
  await addAccount('locale_user');
  const page = await openPage('/');
  const switcher = page.locator('select').filter({ has: page.locator('option[value="zh-CN"]') });
  await switcher.selectOption('zh-CN');
  await page.getByRole('heading', { name: '登录忆卡通' }).waitFor();
  assert.equal(await page.title(), '忆卡通');
  await page.getByRole('link', { name: /忆卡通/ }).waitFor();
  await page.getByLabel('用户名').fill('locale_user');
  await switcher.selectOption('en');
  await page.getByRole('heading', { name: 'Sign in to FocusCards' }).waitFor();
  assert.equal(await page.title(), 'FocusCards');
  assert.equal(await page.getByLabel('Username').inputValue(), 'locale_user');
  await login(page, 'locale_user');
  await button(page, 'Capture a mistake').click();
  const draft = 'Save + 保持原文';
  await capture(page).fill(draft);
  await switcher.selectOption('zh-CN');
  await button(page, '忆卡通').waitFor();
  assert.equal(await page.getByRole('textbox', { name: '快速记录' }).inputValue(), draft);
  await page.getByRole('button', { name: '保存至收件箱' }).click();
  await page.getByRole('button', { name: /Save \+ 保持原文/ }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '错误记录' }).click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
  await page.getByRole('button', { name: /Save \+ 保持原文/ }).click();
  await page.getByText('原始作答', { exact: true }).first().waitFor();
  await switcher.selectOption('en');
  await page.getByRole('heading', { name: 'Record Detail' }).waitFor();
  await page.getByText(draft, { exact: true }).first().waitFor();
});

async function login(page, name) {
  await page.getByLabel('Username').fill(name);
  await page.getByLabel('Password').fill('fixture-password');
  await button(page, 'Continue').click();
  await page.getByText(name + '@example.com', { exact: true }).waitFor();
}

async function checkEmptyEditor(page) {
  await page.getByText('Type the question / prompt here…').waitFor();
  await page.getByText('Type the answer / explanation here…').waitFor();
}

async function checkHome(page) {
  await home(page).waitFor();
  const actions = page.getByRole('main').getByRole('button');
  assert.deepEqual(await actions.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))),
    ["Capture a mistake", "Create flashcards", "Mistake Review", "Flashcard Review"]);
  assert.ok(await button(page, "Mistake Review").isEnabled());
  assert.equal(await page.locator('.profile-stat').count(), 0);
}

async function openMistakes(page) {
  await workspace(page).selectOption({ label: 'Profile' });
  await button(page, 'Mistake Profile').click();
}

async function checkCounts(page, total, inbox) {
  const summary = page.getByRole('region', { name: "Mistake statistics" });
  await summary.getByText("Total mistakes", { exact: true }).waitFor();
  assert.deepEqual(await summary.locator('h3').allTextContents(), ["Total mistakes", "Inbox"]);
  assert.deepEqual(await summary.locator('strong').allTextContents(), [total, inbox]);
  assert.equal(await page.getByRole('region', { name: "Flashcard statistics" }).count(), 0);
}

test('authenticated learning dashboard', async t => {
  const { db, openPage, addAccount, shot } = await startApp(t);
  const alice = await addAccount('alice');
  await addAccount('bob');
  await db.query("insert into decks(name, user_id) values ('Calculus', $1), ('Algebra', $1)", [alice.user.id]);
  const page = await openPage();
  const record = button(page, "Capture a mistake");
  const create = button(page, "Create flashcards");
  const review = button(page, "Flashcard Review");
  const editors = page.locator('.cm-content');

  await t.test('Home has only four actions and Mistake Profile loads genuine zero counts', async () => {
    await page.getByText('Sign in to FocusCards').waitFor();
    await shot(page, '01-login');
    const gate = Promise.withResolvers();
    let requests = 0;
    await page.route(statsUrl, async route => { requests++; await gate.promise; await route.fallback(); });
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (...args) => String(args[0]).includes('/rest/v1/decks')
        ? Promise.resolve(Response.json({ message: 'Unavailable' }, { status: 400 }))
        : fetch(...args);
      window.restoreFetch = () => { window.fetch = fetch; };
    });
    await login(page, 'alice');
    await checkHome(page);
    await shot(page, '01-home');
    assert.equal(requests, 0);
    await review.click();
    await page.getByText(/Could not load decks/).waitFor();
    await shot(page, '01-picker-error');
    await page.evaluate(() => window.restoreFetch());
    await button(page, "Retry").click();
    await button(page, 'Calculus').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await focused(review));
    await button(page, "Flashcard Review").press('Enter');
    await button(page, 'Algebra').click();
    await page.getByText('Review · Algebra').waitFor();
    await logo(page).click();
    await openMistakes(page);
    await page.getByText("Loading mistake statistics…").waitFor();
    assert.equal(await page.locator('.profile-stat strong').count(), 0);
    await shot(page, '02-loading');
    gate.resolve();
    await checkCounts(page, '0', '0');
    await page.getByText(/Your Mistake Book is empty/).waitFor();
    await shot(page, '03-empty');
    await logo(page).click();
  });

  await t.test('breadcrumbs stay in place and protect a pending capture on every exit', async () => {
    const origin = await logo(page).boundingBox();
    const checkPosition = async () => {
      const box = await logo(page).boundingBox();
      assert.deepEqual([box.x, box.y], [origin.x, origin.y]);
      assert.equal(await page.getByRole('navigation').locator('[aria-current=page]').count(), 1);
    };
    await workspace(page).selectOption({ label: 'Mistake Book' });
    await capture(page).fill('Unsaved reasoning');
    await checkPosition();
    for (const leave of [() => logo(page).click(), () => workspace(page).selectOption({ label: 'Profile' })]) {
      page.once('dialog', dialog => dialog.dismiss());
      await leave();
      assert.equal(await capture(page).inputValue(), 'Unsaved reasoning');
      assert.equal(await workspace(page).inputValue(), 'mistake-book');
    }
    await shot(page, '03-protected');
    page.once('dialog', dialog => dialog.accept());
    await workspace(page).selectOption({ label: 'Flashcards' });
    await checkEmptyEditor(page);
    await checkPosition();
    assert.ok(await button(page, 'Cards').isDisabled());
    await workspace(page).selectOption({ label: 'Profile' });
    await button(page, 'Flashcard Profile').click();
    await page.getByText('Calculus').waitFor();
    await checkPosition();
    await logo(page).press('Enter');
    await checkHome(page);
    await checkPosition();
  });

  await t.test('keyboard capture returns focus and updates real totals', async () => {
    await record.press('Enter');
    await capture(page).waitFor();
    assert.ok(await focused(capture(page)));
    await capture(page).fill('I dropped the negative sign.');
    await shot(page, '04-capture');
    await capture(page).press('Control+Enter');
    await page.getByText('Saved to Inbox').waitFor();
    await shot(page, '05-saved');
    await logo(page).click();
    await checkHome(page);
    assert.ok(await focused(record));
    await openMistakes(page);
    await checkCounts(page, '1', '1');
    await shot(page, '06-return');
    await db.exec(`insert into mb_occurrences (id, user_id, record_id, observed_at, wrong_step)
      select gen_random_uuid(), user_id, id, captured_at, 'Sign change' from mb_records;
      update mb_records set workflow = 'analysing';
      insert into mb_records(id, user_id, captured_text, published_at, archived_at)
      select gen_random_uuid(), user_id, 'Example ' || n,
        case when n <> 5 then now() end, case when n = 4 then now() end
      from account_usernames cross join generate_series(1, 5) n where username = 'alice';`);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await checkCounts(page, '5', '3');
    await shot(page, '07-dashboard');
    await page.setViewportSize({ width: 375, height: 812 });
    await shot(page, '08-mobile-light');
    await button(page, 'Dark').click();
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
    await shot(page, '09-mobile-dark');
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot(page, '10-dark');
    await button(page, 'Light').click();
  });

  await t.test('a failed or malformed response never becomes zero and retry restores the counts', async () => {
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (...args) => {
        if (!String(args[0]).includes('/rpc/mb_dashboard_counts')) return fetch(...args);
        window.fetch = fetch;
        return Promise.resolve(Response.json({ code: 'PGRST202' }, { status: 404 }));
      };
    });
    await button(page, "Refresh statistics").click();
    await page.getByRole('alert').getByText(/202612230003_mistake_book_dashboard/).waitFor();
    assert.equal(await page.locator('.profile-stat strong').count(), 0);
    assert.ok(await logo(page).isEnabled());
    await shot(page, '11-failure');
    await page.route(statsUrl, route => route.fulfill({ json: { total: null, inbox: 0 } }), { times: 1 });
    await button(page, "Retry").click();
    await page.getByText(/Could not load mistake statistics/).waitFor();
    assert.equal(await page.locator('.profile-stat strong').count(), 0);
    await shot(page, '12-invalid');
    await button(page, "Retry").click();
    await checkCounts(page, '5', '3');
    await shot(page, '13-retry');
    await logo(page).click();
  });

  await t.test('card drafts survive Home and capture, only the editor shortcut saves a card', async () => {
    await create.click();
    await button(page, 'Select Deck...').click();
    await page.getByText('Calculus').click();
    await editors.first().fill('Derivative of x²?');
    await editors.last().fill('2x');
    await shot(page, '14-editor');
    await logo(page).click();
    await checkHome(page);
    assert.ok(await focused(create));
    await page.keyboard.press('Control+Enter');
    await home(page).waitFor();
    await shot(page, '15-draft');
    await record.click();
    await capture(page).fill('Another mistake');
    await capture(page).press('Control+Enter');
    await page.getByText('Saved to Inbox').waitFor();
    await logo(page).click();
    await review.click();
    await button(page, 'Algebra').click();
    await page.getByText('Review · Algebra').waitFor();
    await button(page, 'No cards due').waitFor();
    await logo(page).click();
    await create.click();
    await page.getByText('Calculus').waitFor();
    await editors.last().waitFor();
    assert.deepEqual(await editors.allInnerTexts(), ['Derivative of x²?', '2x']);
    assert.equal((await db.query('select * from cards')).rows.length, 0);
    await shot(page, '16-restored');
    await page.keyboard.press('Control+Enter');
    await page.getByText('Card saved').waitFor();
    assert.equal((await db.query('select * from cards')).rows.length, 1);
    await shot(page, '17-card-saved');
    await button(page, 'Review').click();
    await button(page, 'Start Review').waitFor();
    await logo(page).click();
    await review.click();
    await shot(page, '17-picker');
    await button(page, 'Calculus').click();
    await button(page, 'Start Review').waitFor();
    await shot(page, '18-review');
    await button(page, 'Start Review').click();
    await page.getByText('Derivative of x²?').waitFor();
    await shot(page, '18-review-question');
    page.once('dialog', dialog => dialog.dismiss());
    await logo(page).click();
    await page.getByText('Derivative of x²?').waitFor();
    assert.equal(await button(page, 'Review').getAttribute('aria-current'), 'page');
    await button(page, 'Reveal answer').click();
    await page.getByText('2x', { exact: true }).waitFor();
    await shot(page, '18-review-answer');
    await button(page, 'Familiar').click();
    await page.getByText('Daily check-in saved.').waitFor();
    assert.equal((await db.query('select * from review_events')).rows.length, 1);
    assert.equal((await db.query('select * from check_ins')).rows.length, 1);
    await shot(page, '18-review-complete');
    await button(page, 'Done').click();
    await checkHome(page);
    assert.ok(await focused(review));
    await create.click();
    await button(page, 'Cards').click();
    await page.getByTitle('Update card').waitFor();
    await button(page, 'Editor').click();
    await checkEmptyEditor(page);
    await button(page, 'Cards').click();
    await page.getByTitle('Update card').click();
    await editors.last().fill('2 × x');
    await logo(page).click();
    await shot(page, '19-edit');
    page.once('dialog', dialog => dialog.dismiss());
    await create.click();
    await checkHome(page);
    await workspace(page).selectOption({ label: 'Flashcards' });
    await page.getByText('Editing card').waitFor();
    assert.equal(await editors.last().innerText(), '2 × x');
    await shot(page, '20-resumed');
    await logo(page).click();
    page.once('dialog', dialog => dialog.accept());
    await create.click();
    await editors.last().waitFor();
    assert.equal(await page.getByText('Editing card').count(), 0);
    await checkEmptyEditor(page);
    await shot(page, '20-new-card');
    await logo(page).click();
  });

  await t.test('editor settings go straight to AI API and deck actions stay available', async () => {
    await create.click();
    await page.getByRole('checkbox', { name: "AI answer" }).check();
    await button(page, "API settings ↗").click();
    await page.getByLabel("Model name").waitFor();
    assert.equal(await button(page, 'AI API').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await page.locator('.profile-account-details dd').allTextContents(), [
      new Date(alice.user.created_at).toLocaleDateString('en'), '1 day',
    ]);
    await button(page, 'Flashcard Profile').click();
    await button(page, 'Actions for deck Algebra').click();
    await page.getByRole('menuitem', { name: "Start review" }).click();
    await page.getByText('Review · Algebra').waitFor();
    await logo(page).click();
  });

  await t.test('profile is separate and switching users clears previous counts and drafts', async () => {
    await workspace(page).selectOption({ label: 'Profile' });
    await button(page, 'Flashcard Profile').click();
    await page.getByText('Calculus').waitFor();
    await page.getByText("Checked in today").waitFor();
    assert.deepEqual(await page.locator('.profile-stat strong').allTextContents(), ['2', '1', '0', '1']);
    assert.equal(await page.getByRole('region', { name: "Mistake statistics" }).count(), 0);
    await shot(page, '21-profile');
    await page.setViewportSize({ width: 320, height: 740 });
    assert.ok(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth));
    await shot(page, '21-profile-narrow');
    await page.setViewportSize({ width: 1280, height: 900 });
    await button(page, 'AI API').click();
    await page.getByLabel("Model name").fill('test-model');
    assert.equal(await page.locator('.profile-stat').count(), 0);
    await shot(page, '21-ai');
    await button(page, 'Mistake Profile').click();
    await checkCounts(page, '6', '4');
    await button(page, 'AI API').click();
    assert.equal(await page.getByLabel("Model name").inputValue(), 'test-model');
    await logo(page).click();
    await create.click();
    await editors.first().fill('Private draft');
    await logo(page).click();
    await button(page, 'Sign out').click();
    await page.getByText('Sign in to FocusCards').waitFor();
    assert.ok(!(await page.getByLabel('Password').inputValue()), 'The previous password must be cleared on sign-out');
    assert.equal(await page.getByLabel('Username').inputValue(), '');
    await shot(page, '21-signed-out');
    await login(page, 'bob');
    await review.click();
    await page.getByText(/No decks yet/).waitFor();
    await button(page, "Cancel").click();
    await openMistakes(page);
    await checkCounts(page, '0', '0');
    await shot(page, '22-other-account');
    await logo(page).click();
    await create.click();
    await editors.first().waitFor();
    await checkEmptyEditor(page);
    await logo(page).click();
    await record.click();
    await page.getByText(/Your Inbox is empty/).waitFor();
    await shot(page, '23-other-inbox');
  });

  await t.test('narrow screens keep navigation in view across workspaces', async () => {
    await page.setViewportSize({ width: 320, height: 740 });
    for (const label of ['Flashcards', 'Profile', 'Mistake Book', 'Home']) {
      await workspace(page).selectOption({ label });
      if (label === 'Mistake Book') await capture(page).waitFor();
      const nav = page.getByRole('navigation');
      assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok((await logo(page).boundingBox()).y < 20);
      await shot(page, '23-narrow-' + label.toLowerCase().replace(' ', '-'));
    }
  });

  await t.test('protected destinations survive the login form and are consumed only once', async () => {
    for (const [view, target] of [
      ['mistake-book', capture], ['cards', p => button(p, 'Select Deck...')],
      ['profile', p => button(p, 'Mistake Profile')], ['https://invalid.example/', home],
    ]) {
      const link = await openPage('/?keep=1&view=' + encodeURIComponent(view) + '#anchor');
      const origin = new URL(link.url()).origin;
      await login(link, 'alice');
      await target(link).waitFor();
      await link.waitForURL(origin + '/?keep=1#anchor');
      await shot(link, '24-link-' + (view.startsWith('https') ? 'unknown' : view));
      await link.reload();
      await checkHome(link);
      await link.close();
    }
  });
});

test('disabled preview keeps Flashcards and makes no Mistake Book request', async t => {
  const { openPage, addAccount, shot } = await startApp(t, { enabled: false });
  await addAccount('dana');
  const page = await openPage('/?view=mistake-book');
  const requests = [];
  page.on('request', request => { if (request.url().includes('/mb_')) requests.push(request.url()); });
  await login(page, 'dana');
  await button(page, 'Select Deck...').waitFor();
  assert.deepEqual(await workspace(page).getByRole('option').allTextContents(), ['Flashcards', 'Profile']);
  await workspace(page).selectOption({ label: 'Profile' });
  await button(page, 'Flashcard Profile').waitFor();
  assert.equal(await button(page, 'Mistake Profile').count(), 0);
  await logo(page).click();
  await checkEmptyEditor(page);
  assert.deepEqual(requests, []);
  await shot(page, '25-preview-off');
});
