import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './mistake-fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('Knowledge Gaps aggregate record Tags, filter and drill down into records', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('gap_owner');
  const year = crypto.randomUUID();
  const course = crypto.randomUUID();
  const pattern = crypto.randomUUID();
  const r1 = crypto.randomUUID();
  const r2 = crypto.randomUUID();
  const r3 = crypto.randomUUID();
  const r4 = crypto.randomUUID();
  const r5 = crypto.randomUUID();
  const r6 = crypto.randomUUID();
  await db.query("insert into mb_years (id,user_id,name) values ($1,$2,'2026')", [year, owner.user.id]);
  await db.query("insert into mb_courses (id,user_id,year_id,name) values ($1,$2,$3,'Structures')", [course, owner.user.id, year]);
  await db.query("insert into mb_patterns (id,user_id,title) values ($1,$2,'Check barriers')", [pattern, owner.user.id]);
  await db.query(`insert into mb_records (id,user_id,captured_text,published_at,captured_at,kind,workflow,archived_at,
      course_id,academic_year_id,tags,question_source,source_text)
    values
      ($1,$7,'Vessel pressure question',now(),now() - interval '2 days','problem','inbox',null,$8,$9,
        array['thin-wall pressure vessels','diffusion'],'Vessel source','Source text for vessel'),
      ($2,$7,'Boundary condition question',now(),now() - interval '1 day','problem','inbox',null,null,null,
        array['diffusion','thin-wall pressure vessels'],null,null),
      ($3,$7,'Archived diffusion record',now(),now() - interval '3 days','concept','inbox',now(),$8,$9,
        array['diffusion'],null,null),
      ($4,$7,'Unfinished diffusion capture',now(),now() - interval '4 days','problem','inbox',null,null,null,
        array['diffusion'],null,null),
      ($5,$7,'Voided only diffusion record',now(),now() - interval '5 days','problem','inbox',null,null,null,
        array['diffusion'],null,null),
      ($6,$7,'Convolution question',now(),now() - interval '6 days','problem','inbox',null,null,null,
        array['convolution'],null,null)`,
  [r1, r2, r3, r4, r5, r6, owner.user.id, course, year]);
  await db.query(`insert into mb_occurrences
      (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at,voided_at)
    values
      (gen_random_uuid(),$1,$2,now() - interval '2 days','Wrong thin-wall assumption','Wall assumption evidence',
        'condition_omission','Cause thin','Use thin-wall model',$6,now(),null),
      (gen_random_uuid(),$1,$2,now() - interval '2 days','Arithmetic sign slip','Sign evidence',
        'execution_error','Cause sign','Check sign',$6,now(),null),
      (gen_random_uuid(),$1,$3,now() - interval '1 day','Ignored diffusion boundary condition','Draft evidence',
        null,null,null,null,null,null),
      (gen_random_uuid(),$1,$4,now() - interval '3 days','Wrong archived step','Archived evidence',
        'reasoning_error','Cause archived','Fix archived step',$6,now(),null),
      (gen_random_uuid(),$1,$5,now() - interval '5 days','Voided step','Voided evidence',
        'retrieval_failure','Cause voided','Fix voided step',$6,now(),now())`,
  [owner.user.id, r1, r2, r3, r5, pattern]);
  await db.query("update mb_records set workflow = 'complete' where id in ($1,$2)", [r1, r3]);
  await db.query("update mb_records set workflow = 'analysing' where id = $1", [r2]);

  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 414, height: 860 } });
  await button(page, 'Knowledge Gaps').click();
  const gaps = page.getByRole('region', { name: 'Knowledge Gaps', exact: true });
  await gaps.getByRole('heading', { name: 'Knowledge Gaps', exact: true }).waitFor();
  const filterForm = gaps.getByRole('form', { name: 'Knowledge Gap filters' });
  const list = gaps.getByRole('list', { name: 'Knowledge Gaps' });
  const row = tag => list.getByRole('listitem').filter({ hasText: tag });
  const recordCount = async item => item.locator('dd').first().innerText();

  await row('thin-wall pressure vessels').waitFor();
  assert.equal(await row('thin-wall pressure vessels').getByText('Repeated', { exact: true }).count(), 1);
  assert.equal(await recordCount(row('thin-wall pressure vessels')), '2');
  await row('thin-wall pressure vessels').getByText('2026, Unassigned', { exact: true }).waitFor();
  await row('thin-wall pressure vessels').getByText('Structures, Unassigned', { exact: true }).waitFor();
  assert.equal(await recordCount(row('diffusion')), '4');
  assert.equal(await list.getByText('convolution', { exact: true }).count(), 0);

  await gaps.getByLabel('Include single').check();
  await row('convolution').getByText('Single', { exact: true }).waitFor();
  assert.equal(await recordCount(row('convolution')), '1');
  await gaps.getByLabel('Sort by').selectOption('alpha');
  assert.equal(await list.getByRole('listitem').first().getByRole('button').innerText(), 'convolution');

  await filterForm.getByText('Filters', { exact: true }).click();
  assert.equal(await filterForm.getByLabel('Subject', { exact: true }).count(), 0);
  assert.equal(await filterForm.getByLabel('Topic', { exact: true }).count(), 0);
  await filterForm.getByLabel('Academic Year', { exact: true }).selectOption({ label: '2026' });
  await filterForm.getByLabel('Course', { exact: true }).selectOption({ label: '2026 / Structures' });
  await button(filterForm, 'Search').click();
  await row('thin-wall pressure vessels').getByText('Single', { exact: true }).waitFor();
  assert.equal(await recordCount(row('thin-wall pressure vessels')), '1');
  assert.equal(await recordCount(row('diffusion')), '2');
  assert.equal(await list.getByText('convolution', { exact: true }).count(), 0);

  await filterForm.getByLabel('Tag', { exact: true }).selectOption('diffusion');
  await button(filterForm, 'Search').click();
  await row('diffusion').getByText('Repeated', { exact: true }).waitFor();
  assert.equal(await recordCount(row('diffusion')), '2');
  assert.equal(await list.getByRole('listitem').count(), 1);

  await button(filterForm, 'Clear search').click();
  await list.getByRole('button', { name: 'diffusion', exact: true }).click();
  await gaps.getByRole('heading', { name: 'diffusion', exact: true }).waitFor();
  await gaps.getByRole('status').filter({ hasText: '4 records affected · Repeated' }).waitFor();
  const records = gaps.getByRole('list', { name: 'Knowledge Gap records' });
  const record = title => records.getByRole('listitem').filter({ hasText: title });
  await record('Vessel pressure question').waitFor();
  await record('Archived diffusion record').getByText(/Archived/).first().waitFor();
  await record('Boundary condition question').getByText(/Analysing/).first().waitFor();
  await record('Unfinished diffusion capture').getByText(/Inbox/).first().waitFor();
  assert.equal(await record('Voided only diffusion record').count(), 0);

  const vessel = record('Vessel pressure question');
  await vessel.locator('summary').click();
  await vessel.getByText('Wrong thin-wall assumption', { exact: true }).waitFor();
  await vessel.getByText('Arithmetic sign slip', { exact: true }).waitFor();
  await vessel.getByText('Primary Pattern: Check barriers', { exact: true }).first().waitFor();
  await vessel.getByText('Academic Year · 2026', { exact: true }).waitFor();
  await vessel.getByText('Course · Structures', { exact: true }).waitFor();
  await vessel.getByText('Workflow · Complete', { exact: true }).waitFor();
  await vessel.getByText('Question source · Vessel source', { exact: false }).waitFor();
  await vessel.getByText('Source · Source text for vessel', { exact: false }).waitFor();

  const unfinished = record('Unfinished diffusion capture');
  await unfinished.locator('summary').click();
  await unfinished.getByText('No occurrences yet.', { exact: true }).waitFor();
  await unfinished.getByText('Academic Year · Unassigned', { exact: true }).waitFor();
  await unfinished.getByText('Course · Unassigned', { exact: true }).waitFor();

  const detailFilters = gaps.getByRole('form', { name: 'Knowledge Gap filters' });
  await detailFilters.getByText('Filters', { exact: true }).click();
  assert.equal(await detailFilters.getByLabel('Tag', { exact: true }).count(), 0);
  await detailFilters.getByLabel('Error Category', { exact: true }).selectOption('condition_omission');
  await button(detailFilters, 'Search').click();
  await gaps.getByRole('status').filter({ hasText: '1 record affected · Single' }).waitFor();
  assert.equal(await records.getByRole('listitem').count(), 1);
  const filteredVessel = record('Vessel pressure question');
  await filteredVessel.locator('summary').click();
  await filteredVessel.getByText('Wrong thin-wall assumption', { exact: true }).waitFor();
  await filteredVessel.getByText('Arithmetic sign slip', { exact: true }).waitFor();
  assert.equal(await filteredVessel.getByText('Matched filter', { exact: true }).count(), 1);

  await button(detailFilters, 'Clear search').click();
  await gaps.getByRole('status').filter({ hasText: '4 records affected · Repeated' }).waitFor();
  await detailFilters.getByText('Filters', { exact: true }).click();
  await detailFilters.getByRole('searchbox').fill('boundary condition');
  await button(detailFilters, 'Search').click();
  await gaps.getByRole('status').filter({ hasText: '1 record affected · Single' }).waitFor();
  assert.equal(await records.getByRole('listitem').count(), 1);
  const boundary = record('Boundary condition question');
  await boundary.locator('summary').click();
  await boundary.getByText('Ignored diffusion boundary condition', { exact: true }).waitFor();
  assert.equal(await boundary.getByText('Matched filter', { exact: true }).count(), 1);

  await button(detailFilters, 'Clear search').click();
  await gaps.getByRole('status').filter({ hasText: '4 records affected · Repeated' }).waitFor();
  const openedRecord = record('Vessel pressure question');
  await openedRecord.locator('summary').click();
  await openedRecord.getByRole('button', { name: 'Open original record' }).click();
  await page.getByRole('heading', { name: 'Record Detail', exact: true }).waitFor();
  await page.getByText('Vessel pressure question').first().waitFor();
  await button(page, 'Back to Knowledge Gaps').click();
  await gaps.getByRole('heading', { name: 'diffusion', exact: true }).waitFor();
  await gaps.getByRole('status').filter({ hasText: '4 records affected · Repeated' }).waitFor();
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));

  await button(gaps, 'Back to Knowledge Gaps').click();
  await gaps.getByRole('heading', { name: 'Knowledge Gaps', exact: true }).waitFor();
  await list.getByRole('button', { name: 'diffusion', exact: true }).waitFor();
});
