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

test('Pattern membership can be reassigned or voided without losing the occurrence', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('membership_owner');
  const patternA = crypto.randomUUID();
  const patternB = crypto.randomUUID();
  const patternC = crypto.randomUUID();
  const r1 = crypto.randomUUID();
  const r2 = crypto.randomUUID();
  const o1 = crypto.randomUUID();
  const o2 = crypto.randomUUID();
  const o3 = crypto.randomUUID();
  await db.query(`insert into mb_patterns (id,user_id,title,retired_at) values
    ($1,$4,'Pattern A',null), ($2,$4,'Pattern B',null), ($3,$4,'Retired pattern',now())`,
  [patternA, patternB, patternC, owner.user.id]);
  await db.query(`insert into mb_records (id,user_id,captured_text,published_at,kind)
    values ($1,$3,'Membership question one',now(),'problem'), ($2,$3,'Membership question two',now(),'problem')`,
  [r1, r2, owner.user.id]);
  await db.query(`insert into mb_occurrences
    (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
    values
      ($1,$4,$5,now(),'Occurrence one','Evidence one','reasoning_error','Cause one','Correction one',$7,now()),
      ($2,$4,$5,now(),'Occurrence two','Evidence two','execution_error','Cause two','Correction two',$8,now()),
      ($3,$4,$6,now(),'Occurrence three','Evidence three','condition_omission','Cause three','Correction three',$8,now())`,
  [o1, o2, o3, owner.user.id, r1, r2, patternA, patternB]);
  await db.query("update mb_records set workflow = 'complete' where id in ($1,$2)", [r1, r2]);

  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 414, height: 860 } });
  await button(page, 'All Records').click();
  await page.getByRole('button', { name: /Membership question one/ }).click();
  const section = page.getByRole('region', { name: 'Mistake instances' });
  const occurrences = section.getByRole('list', { name: 'Mistake instances', exact: true });
  const occurrence = text => occurrences.getByRole('listitem').filter({ hasText: text });

  await occurrence('Occurrence one').getByText('Primary Pattern: Pattern A', { exact: true }).waitFor();
  await button(occurrence('Occurrence one'), 'Reassign Pattern').click();
  const form = occurrence('Occurrence one').getByRole('form', { name: 'Reassign Pattern' });
  const select = form.getByLabel('New Primary Pattern');
  const options = await select.locator('option').allTextContents();
  assert.ok(options.includes('Pattern B'));
  assert.ok(options.includes('Create new Pattern'));
  assert.ok(!options.includes('Pattern A'));
  assert.ok(!options.includes('Retired pattern'));
  await select.selectOption(patternB);
  await button(form, 'Confirm reassignment').click();
  await section.getByText('Pattern membership updated.', { exact: true }).waitFor();
  await occurrence('Occurrence one').getByText('Primary Pattern: Pattern B', { exact: true }).waitFor();

  const stored = async () => (await db.query(`select id, pattern_id, membership_voided_at, confirmed_at, voided_at,
      wrong_step, evidence, cause, correction, revision from mb_occurrences where id = $1`, [o1])).rows[0];
  const history = async () => (await db.query(`select action, previous_pattern_id, new_pattern_id
    from mb_pattern_membership_history where occurrence_id = $1 order by created_at, id`, [o1])).rows;
  let row = await stored();
  assert.equal(row.pattern_id, patternB);
  assert.equal(row.membership_voided_at, null);
  assert.ok(row.confirmed_at);
  assert.deepEqual([row.wrong_step, row.evidence, row.cause, row.correction],
    ['Occurrence one', 'Evidence one', 'Cause one', 'Correction one']);
  assert.deepEqual(await history(), [{ action: 'reassign', previous_pattern_id: patternA, new_pattern_id: patternB }]);
  await occurrence('Occurrence one').getByText('Pattern membership history', { exact: true }).click();
  await occurrence('Occurrence one').getByText(/Reassigned from Pattern A to Pattern B/).waitFor();

  page.once('dialog', dialog => dialog.accept());
  await button(occurrence('Occurrence one'), 'Void Pattern membership').click();
  await section.getByText('Pattern membership voided.', { exact: true }).waitFor();
  await occurrence('Occurrence one').getByText('Primary Pattern: Unassigned (membership voided; previously Pattern B)',
    { exact: true }).waitFor();
  assert.equal(await button(occurrence('Occurrence one'), 'Correct diagnosis').count(), 1);
  assert.equal(await button(occurrence('Occurrence one'), 'Void mistake instance').count(), 1);
  row = await stored();
  assert.equal(row.pattern_id, patternB);
  assert.ok(row.membership_voided_at);
  assert.equal(row.voided_at, null);
  assert.ok(row.confirmed_at);
  assert.deepEqual(await history(), [
    { action: 'reassign', previous_pattern_id: patternA, new_pattern_id: patternB },
    { action: 'void', previous_pattern_id: patternB, new_pattern_id: null },
  ]);
  const membershipHistory = occurrence('Occurrence one').getByText('Pattern membership history', { exact: true });
  if (!(await membershipHistory.evaluate(element => element.parentElement.open))) await membershipHistory.click();
  await occurrence('Occurrence one').getByText(/Membership voided \(previously Pattern B\)/).waitFor();

  await button(occurrence('Occurrence one'), 'Reassign Pattern').click();
  await form.getByLabel('New Primary Pattern').selectOption(patternA);
  await button(form, 'Confirm reassignment').click();
  await section.getByText('Pattern membership updated.', { exact: true }).waitFor();
  await occurrence('Occurrence one').getByText('Primary Pattern: Pattern A', { exact: true }).waitFor();
  row = await stored();
  assert.equal(row.pattern_id, patternA);
  assert.equal(row.membership_voided_at, null);
  assert.deepEqual((await history()).at(-1), { action: 'reassign', previous_pattern_id: patternB, new_pattern_id: patternA });

  await button(page, 'Back to All Records').click();
  await button(page, 'Patterns').click();
  const patterns = page.getByRole('region', { name: 'Patterns', exact: true });
  const patternRow = title => patterns.getByRole('listitem').filter({ hasText: title });
  await patternRow('Pattern B').waitFor();
  assert.equal(await patternRow('Pattern A').locator('dd').nth(1).innerText(), '1');
  assert.equal(await patternRow('Pattern A').locator('dd').nth(0).innerText(), 'Provisional');
  assert.equal(await patternRow('Pattern B').locator('dd').nth(1).innerText(), '2');
  assert.equal(await patternRow('Pattern B').locator('dd').nth(0).innerText(), 'Recurring');

  await button(page, 'All Records').click();
  await page.getByRole('button', { name: /Membership question one/ }).click();
  await occurrence('Occurrence one').getByText('Primary Pattern: Pattern A', { exact: true }).waitFor();
  await button(occurrence('Occurrence one'), 'Reassign Pattern').click();
  await form.getByLabel('New Primary Pattern').selectOption('new');
  const newTitle = form.getByLabel('New Pattern title');
  assert.equal(await newTitle.inputValue(), 'Occurrence one');
  await newTitle.fill('Brand new Pattern');
  await button(form, 'Confirm reassignment').click();
  await section.getByText('Pattern membership updated.', { exact: true }).waitFor();
  await occurrence('Occurrence one').getByText('Primary Pattern: Brand new Pattern', { exact: true }).waitFor();
  const custom = (await db.query(`select o.pattern_id, p.title, o.membership_voided_at
    from mb_occurrences o join mb_patterns p on (p.user_id, p.id) = (o.user_id, o.pattern_id)
    where o.id = $1`, [o1])).rows[0];
  assert.equal(custom.title, 'Brand new Pattern');
  assert.equal(custom.membership_voided_at, null);
  assert.deepEqual((await history()).at(-1), { action: 'reassign', previous_pattern_id: patternA, new_pattern_id: custom.pattern_id });

  await button(page, 'Back to All Records').click();
  await button(page, 'Patterns').click();
  await patternRow('Brand new Pattern').waitFor();
  assert.equal(await patternRow('Brand new Pattern').locator('dd').nth(1).innerText(), '1');
  assert.equal(await patternRow('Brand new Pattern').locator('dd').nth(0).innerText(), 'Provisional');
  assert.equal(await patternRow('Pattern A').locator('dd').nth(1).innerText(), '0');
  assert.equal(await patternRow('Pattern A').locator('dd').nth(0).innerText(), 'No direct mistakes');
  assert.equal(await patternRow('Pattern B').locator('dd').nth(1).innerText(), '2');
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));
});
