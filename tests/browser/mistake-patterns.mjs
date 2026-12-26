import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('Patterns create, link, filter, navigate and retire without moving evidence', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('pattern_owner');
  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 414, height: 860 } });
  const patterns = page.getByRole('region', { name: 'Patterns', exact: true });
  const evidence = page.getByRole('region', { name: 'Related mistakes', exact: true });
  const search = evidence.getByRole('form', { name: 'Mistake search' });
  const heading = title => patterns.getByRole('heading', { name: title, exact: true });
  const status = (scope, text) => scope.getByRole('status').filter({ hasText: text }).waitFor();

  await button(page, 'Patterns').click();
  await button(patterns, 'New Pattern').click();
  const create = patterns.getByRole('form', { name: 'New Pattern', exact: true });
  await create.getByLabel('Pattern title').fill('Check constraints');
  await button(create, 'Save Pattern').click();
  await heading('Check constraints').waitFor();
  await button(patterns, 'Back to Patterns').click();
  await button(patterns, 'New Pattern').click();
  await create.getByLabel('Pattern title').fill('Check matrix size');
  await create.getByLabel('Scope').selectOption('domain');
  assert.ok(await button(create, 'Save Pattern').isDisabled());
  await create.getByLabel('Subject', { exact: true }).selectOption('new');
  await create.getByLabel('New subject name').fill('Linear Algebra');
  await button(create, 'Save Pattern').click();
  await heading('Check matrix size').waitFor();

  await button(patterns, 'Edit Pattern').click();
  const editor = patterns.getByRole('form', { name: 'Edit Pattern', exact: true });
  await editor.getByLabel('Rule', { exact: true }).fill('Compare matrix dimensions before multiplying.');
  await button(editor, 'Save Pattern').click();
  await patterns.getByText('Compare matrix dimensions before multiplying.', { exact: false }).waitFor();

  const { rows: [global] } = await db.query("select id from mb_patterns where user_id = $1 and scope = 'global'", [owner.user.id]);
  const { rows: [domain] } = await db.query("select id from mb_patterns where user_id = $1 and scope = 'domain'", [owner.user.id]);
  const { rows: [direct, linked] } = await db.query(`insert into mb_records (id,user_id,captured_text,published_at,kind)
    values (gen_random_uuid(),$1,'Global record capture',now(),'problem'),
      (gen_random_uuid(),$1,'Matrix exercise capture',now(),'problem') returning id`, [owner.user.id]);
  await db.query(`insert into mb_occurrences
    (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
    values (gen_random_uuid(),$1,$2,now(),'Missed a condition','Global evidence','condition_omission','Cause','Correction',$3,now()),
      (gen_random_uuid(),$1,$4,now(),'Multiplied incompatible matrices','The inner dimensions differ','condition_omission','Cause','Correction',$5,now()),
      (gen_random_uuid(),$1,$4,now(),'Copied a negative sign incorrectly','Sign differs','execution_error','Cause','Correction',$5,now())`,
  [owner.user.id, direct.id, global.id, linked.id, domain.id]);

  await button(patterns, 'Back to Patterns').click();
  await button(patterns, 'Check constraints').click();
  await heading('Check constraints').waitFor();
  await status(evidence, '1 matching mistake instance');
  const linkForm = patterns.getByRole('form', { name: 'Confirm Pattern link' });
  await linkForm.getByLabel('Domain Pattern').selectOption(domain.id);
  await linkForm.getByLabel('Link explanation').fill('Both errors skip a condition.');
  await button(linkForm, 'Confirm link').click();
  await status(patterns, 'Pattern link confirmed.');
  await status(evidence, '3 matching mistake instances');
  await patterns.getByText('Provisional', { exact: true }).waitFor();
  await patterns.locator('dt').getByText('Direct mistakes', { exact: true }).waitFor();
  await patterns.locator('dt').getByText('Related-pattern mistakes', { exact: true }).waitFor();

  await search.getByLabel('Mistake source').selectOption({ label: 'Direct mistakes' });
  await button(search, 'Search').click();
  await status(evidence, '1 matching mistake instance');
  assert.equal(await evidence.getByText(/Matrix exercise capture/).count(), 0);
  await search.getByLabel('Mistake source').selectOption({ label: 'Related-pattern mistakes' });
  await button(search, 'Search').click();
  await status(evidence, '2 matching mistake instances');
  const summary = evidence.getByText('Matrix exercise capture · 2 mistake instances', { exact: true });
  await summary.click();
  const matches = evidence.getByRole('list', { name: 'Matching mistake instances' });
  await matches.getByText('The inner dimensions differ', { exact: true }).waitFor();
  await matches.getByText('Sign differs', { exact: true }).waitFor();
  assert.equal(await evidence.getByRole('list', { name: 'Matching records' }).locator(':scope > li').count(), 1);
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));

  await search.getByText('Filters', { exact: true }).click();
  assert.equal(await search.getByLabel('Subject', { exact: true }).count(), 0);
  assert.equal(await search.getByLabel('Topic', { exact: true }).count(), 0);
  await search.getByLabel('Course', { exact: true }).waitFor();
  await search.getByLabel('Error category').selectOption('condition_omission');
  await search.getByRole('searchbox').fill('inner dimensions');
  await button(search, 'Search').click();
  await status(evidence, '1 matching mistake instance');
  await evidence.getByText('Matrix exercise capture · 1 mistake instance', { exact: true }).click();
  assert.equal(await evidence.getByText('Sign differs', { exact: true }).count(), 0);
  await button(evidence, 'Open original record').click();
  await page.getByRole('heading', { name: 'Record Detail', exact: true }).waitFor();
  await page.getByText('The inner dimensions differ', { exact: true }).waitFor();
  await button(page, 'Back to Patterns').click();
  await heading('Check constraints').waitFor();
  await status(evidence, '3 matching mistake instances');

  page.once('dialog', dialog => dialog.accept());
  await button(patterns, 'Remove link to Check matrix size').click();
  await status(patterns, 'Pattern link removed.');
  await status(evidence, '1 matching mistake instance');
  await button(patterns, 'Back to Patterns').click();
  await button(patterns, 'Check matrix size').click();
  await status(evidence, '2 matching mistake instances');
  await patterns.getByText('Recurring', { exact: true }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await button(patterns, 'Retire Pattern').click();
  await button(patterns, 'Restore Pattern').waitFor();
  await status(evidence, '2 matching mistake instances');
  await button(patterns, 'Back to Patterns').click();
  assert.equal(await button(patterns, 'Check matrix size').count(), 0);
  await patterns.getByLabel('Include retired').check();
  await button(patterns, 'Check matrix size').click();
  await button(patterns, 'Restore Pattern').click();
  await button(patterns, 'Retire Pattern').waitFor();

  await button(page, 'All Records').click();
  await button(page, 'Search related mistakes').click();
  await patterns.getByLabel('Search by Pattern').selectOption(domain.id);
  await heading('Check matrix size').waitFor();
  await status(evidence, '2 matching mistake instances');
});
