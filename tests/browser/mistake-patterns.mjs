import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './mistake-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('Patterns are global, search direct evidence and retire without moving evidence', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('pattern_owner');
  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 414, height: 860 } });
  const patterns = page.getByRole('region', { name: 'Patterns', exact: true });
  const evidence = page.getByRole('region', { name: 'Related mistakes', exact: true });
  const search = evidence.getByRole('form', { name: 'Mistake search' });
  const heading = title => patterns.getByRole('heading', { name: title, exact: true });
  const status = text => evidence.getByRole('status').filter({ hasText: text }).waitFor();

  await button(page, 'Patterns').click();
  await button(patterns, 'New Pattern').click();
  const create = patterns.getByRole('form', { name: 'New Pattern', exact: true });
  for (const label of ['Scope', 'Subject', 'Topic']) {
    assert.equal(await create.getByLabel(label, { exact: true }).count(), 0);
  }
  await create.getByLabel('Pattern title').fill('Check constraints');
  await create.getByLabel('Shared cause').fill('Skipped a condition');
  await button(create, 'Save Pattern').click();
  await heading('Check constraints').waitFor();
  await button(patterns, 'Back to Patterns').click();

  await button(patterns, 'New Pattern').click();
  await create.getByLabel('Pattern title').fill('Check matrix size');
  await button(create, 'Save Pattern').click();
  await heading('Check matrix size').waitFor();
  assert.equal(await patterns.getByText(/Global|Domain/).count(), 0);
  assert.equal(await patterns.getByRole('form', { name: 'Confirm Pattern link' }).count(), 0);

  await button(patterns, 'Edit Pattern').click();
  const editor = patterns.getByRole('form', { name: 'Edit Pattern', exact: true });
  await editor.getByLabel('Rule', { exact: true }).fill('Compare matrix dimensions before multiplying.');
  await button(editor, 'Save Pattern').click();
  await patterns.getByText('Compare matrix dimensions before multiplying.', { exact: false }).waitFor();

  const { rows: [constraints] } = await db.query("select id from mb_patterns where user_id = $1 and title = 'Check constraints'", [owner.user.id]);
  const { rows: [matrix] } = await db.query("select id from mb_patterns where user_id = $1 and title = 'Check matrix size'", [owner.user.id]);
  const year = crypto.randomUUID();
  const course = crypto.randomUUID();
  await db.query("insert into mb_years (id,user_id,name) values ($1,$2,'Pattern test year')", [year, owner.user.id]);
  await db.query("insert into mb_courses (id,user_id,year_id,name) values ($1,$2,$3,'Modeling')", [course, owner.user.id, year]);
  const { rows: [direct, shared] } = await db.query(`insert into mb_records (id,user_id,captured_text,published_at,kind)
    values (gen_random_uuid(),$1,'Global record capture',now(),'concept'),
      (gen_random_uuid(),$1,'Matrix exercise capture',now(),'problem') returning id`, [owner.user.id]);
  await db.query(`update mb_records set archived_at = now(), course_id = $1, academic_year_id = $2, tags = array['algebra']
    where id = $3`, [course, year, shared.id]);
  await db.query(`insert into mb_occurrences
    (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
    values (gen_random_uuid(),$1,$2,now(),'Missed a condition','Global evidence','condition_omission','Cause','Correction',$3,now()),
      (gen_random_uuid(),$1,$4,now(),'Multiplied incompatible matrices','The inner dimensions differ','condition_omission','Cause','Correction',$5,now()),
      (gen_random_uuid(),$1,$4,now(),'Copied a negative sign incorrectly','Sign differs','execution_error','Cause','Correction',$5,now())`,
  [owner.user.id, direct.id, constraints.id, shared.id, matrix.id]);

  await button(patterns, 'Back to Patterns').click();
  await patterns.getByRole('button', { name: 'Refresh Patterns' }).click();
  await patterns.getByRole('listitem').filter({ hasText: 'Check constraints' }).getByText('1', { exact: true }).waitFor();
  await button(patterns, 'Check constraints').click();
  await heading('Check constraints').waitFor();
  await status('1 confirmed direct mistake · 1 matching mistake instance');
  await patterns.locator('dt').getByText('Direct mistakes', { exact: true }).waitFor();
  assert.equal(await patterns.getByText('Related-pattern mistakes', { exact: true }).count(), 0);

  await button(patterns, 'Back to Patterns').click();
  await button(patterns, 'Check matrix size').click();
  await heading('Check matrix size').waitFor();
  await patterns.getByText('Recurring', { exact: true }).waitFor();
  await status('2 confirmed direct mistakes · 2 matching mistake instances');

  await search.getByText('Filters', { exact: true }).click();
  assert.equal(await search.getByLabel('Subject', { exact: true }).count(), 0);
  assert.equal(await search.getByLabel('Topic', { exact: true }).count(), 0);
  assert.equal(await search.getByLabel('Mistake source', { exact: true }).count(), 0);
  await search.getByLabel('Academic Year', { exact: true }).selectOption({ label: 'Pattern test year' });
  await search.getByLabel('Course', { exact: true }).selectOption({ label: 'Pattern test year / Modeling' });
  await search.getByLabel('Error category').selectOption('condition_omission');
  await search.getByLabel('Type').selectOption('problem');
  await search.getByLabel('Tags (one per line)').fill('algebra');
  await search.getByRole('searchbox').fill('inner dimensions');
  await button(search, 'Search').click();
  await status('2 confirmed direct mistakes · 1 matching mistake instance');
  const summary = evidence.locator('summary').filter({ hasText: 'Matrix exercise capture' });
  await summary.click();
  await evidence.getByText('The inner dimensions differ', { exact: true }).waitFor();
  assert.equal(await evidence.getByText('Sign differs', { exact: true }).count(), 0);
  await evidence.getByText('Academic Year · Pattern test year', { exact: true }).waitFor();
  await evidence.getByText('Course · Modeling', { exact: true }).waitFor();
  assert.equal(await evidence.getByRole('list', { name: 'Matching records' }).locator(':scope > li').count(), 1);
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));

  await search.getByRole('searchbox').fill('no such text');
  await button(search, 'Search').click();
  await status('2 confirmed direct mistakes · 0 matching mistake instances');
  assert.equal(await evidence.getByText(/Matrix exercise capture/).count(), 0);

  await button(search, 'Clear search').click();
  await status('2 confirmed direct mistakes · 2 matching mistake instances');
  await evidence.locator('summary').filter({ hasText: 'Matrix exercise capture' }).click();
  await evidence.getByText('The inner dimensions differ', { exact: true }).waitFor();
  await evidence.getByText('Sign differs', { exact: true }).waitFor();
  await button(evidence, 'Open original record').click();
  await page.getByRole('heading', { name: 'Record Detail', exact: true }).waitFor();
  await page.getByText('The inner dimensions differ', { exact: true }).waitFor();
  await button(page, 'Back to Patterns').click();
  await heading('Check matrix size').waitFor();
  await status('2 confirmed direct mistakes · 2 matching mistake instances');

  page.once('dialog', dialog => dialog.accept());
  await button(patterns, 'Retire Pattern').click();
  await button(patterns, 'Restore Pattern').waitFor();
  await status('2 confirmed direct mistakes · 2 matching mistake instances');
  await button(patterns, 'Back to Patterns').click();
  assert.equal(await button(patterns, 'Check matrix size').count(), 0);
  await patterns.getByLabel('Include retired').check();
  await button(patterns, 'Check matrix size').click();
  await button(patterns, 'Restore Pattern').click();
  await button(patterns, 'Retire Pattern').waitFor();

  await button(page, 'All Records').click();
  await button(page, 'Search related mistakes').click();
  await patterns.getByLabel('Search by Pattern').selectOption(constraints.id);
  await heading('Check constraints').waitFor();
  await status('1 confirmed direct mistake · 1 matching mistake instance');
});
