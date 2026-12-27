import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './mistake-fixture.mjs';
import { png } from '../local-storage/file-fixtures.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('Pattern and Subject Review schedule independently and preserve the first rating', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('review_owner');
  const other = await addAccount('review_other');
  const ownerId = owner.user.id;
  const year = crypto.randomUUID();
  const course = crypto.randomUUID();
  const otherCourse = crypto.randomUUID();
  const pattern = crypto.randomUUID();
  const provisional = crypto.randomUUID();
  await db.query("insert into mb_years (id,user_id,name) values ($1,$2,'2026')", [year, ownerId]);
  await db.query("insert into mb_courses (id,user_id,year_id,name) values ($1,$3,$4,'Control'),($2,$3,$4,'Algebra')",
    [course, otherCourse, ownerId, year]);
  await db.query(`insert into mb_patterns (id,user_id,title,shared_cause,created_at)
    values ($1,$3,'Check range','Range assumption',now()-interval '2 days'),
      ($2,$3,'Check dimensions','Dimension assumption',now()-interval '1 day')`,
    [pattern, provisional, ownerId]);
  const records = [];
  const occurrences = [];
  for (let i = 0; i < 4; i++) {
    const record = crypto.randomUUID();
    const occurrence = crypto.randomUUID();
    records.push(record); occurrences.push(occurrence);
    await db.query("insert into mb_records (id,user_id,captured_text,published_at,kind,course_id) values ($1,$2,$3,now(),'problem',$4)",
      [record, ownerId, `Original problem ${i + 1}`, i < 2 ? course : otherCourse]);
    await db.query(`insert into mb_occurrences
      (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
      values ($1,$2,$3,now(),'Wrong step','Supporting evidence','reasoning_error','Cause',$4,$5,now()-$6*interval '1 day')`,
    [occurrence, ownerId, record, `Corrected reasoning ${i + 1}`, i < 3 ? pattern : provisional, 4 - i]);
  }
  const page = await openPage('/', owner, { viewport: { width: 390, height: 850 } });
  await button(page, "Mistake Review").click();
  await page.getByRole('heading', { name: 'Mistake Review' }).waitFor();
  await button(page, 'Start scheduled review').click();
  await page.getByText('Pattern Review · 0 of 2 completed', { exact: true }).waitFor();
  const answer = async text => {
    assert.equal(await page.getByRole('region', { name: 'Review answer', exact: true }).count(), 0);
    assert.ok(await button(page, 'Reveal answer').isDisabled());
    await page.getByLabel('Your answer').fill(text);
    await button(page, 'Reveal answer').click();
    await page.getByRole('region', { name: 'Review answer', exact: true }).waitFor();
  };
  const schedule = async id => (await db.query(`select interval_days,ease_factor,due_at,mastery,paused_remaining::text
    from mb_review_targets where user_id = $1 and target_id = $2`, [ownerId, id])).rows[0];
  await answer('I cannot recall the trigger.');
  await page.getByRole('heading', { name: 'Check range', exact: true }).waitFor();
  await button(page, 'Forgotten').click();
  await page.getByRole('status').filter({ hasText: 'Rating saved.' }).waitFor();
  const firstSchedule = await schedule(pattern);
  assert.equal(firstSchedule.interval_days, 1);
  assert.equal(firstSchedule.ease_factor, 2.3);
  assert.equal(firstSchedule.mastery, 'diagnosed');
  assert.equal(await schedule(occurrences[0]), undefined);

  await answer('I can explain the provisional Pattern unaided.');
  await page.getByRole('heading', { name: 'Check dimensions', exact: true }).waitFor();
  await page.getByLabel('I met the evidence criterion independently.').check();
  await page.getByLabel('Supporting evidence', { exact: true }).fill('Compare the inner dimensions before multiplying.');
  await button(page, 'Familiar').click();
  await page.getByText('Pattern Review · 1 of 2 completed', { exact: true }).waitFor();
  assert.equal((await schedule(provisional)).mastery, 'understood');

  await page.getByText('Retry · attempt 2', { exact: true }).waitFor();
  await button(page, 'Pause').click();
  await page.getByText('Session paused.', { exact: true }).waitFor();
  await button(page, 'Resume').click();
  await answer('I partially recall the trigger.');
  await button(page, 'Unfamiliar').click();
  await page.getByText('Retry · attempt 3', { exact: true }).waitFor();
  await answer('Now I can state the trigger and check.');
  await button(page, 'Familiar').click();
  await page.getByRole('heading', { name: 'Session complete' }).waitFor();
  assert.deepEqual(await schedule(pattern), firstSchedule);
  assert.deepEqual((await db.query(`select mode,rating from mb_review_attempts where target_id=$1 order by attempt_no`, [pattern])).rows,
    [{ mode: 'scheduled', rating: 'Forgotten' }, { mode: 'retry', rating: 'Unfamiliar' }, { mode: 'retry', rating: 'Familiar' }]);

  await button(page, 'Back to review setup').click();
  await page.getByRole('searchbox', { name: 'Find a Pattern' }).fill('Check range');
  await button(page, 'Find practice items').click();
  await button(page, 'Check range').click();
  await answer('Practice from memory.');
  await button(page, 'Familiar').click();
  await page.getByRole('heading', { name: 'Session complete' }).waitFor();
  assert.deepEqual(await schedule(pattern), firstSchedule);
  assert.equal((await db.query("select count(*)::int as count from mb_review_attempts where target_id=$1 and mode='practice'", [pattern])).rows[0].count, 1);

  await button(page, 'Back to review setup').click();
  await button(page, 'Subject Review').click();
  await page.getByLabel('Academic Year').selectOption(year);
  await page.getByLabel('Course', { exact: true }).selectOption(course);
  await page.getByLabel('Exam date (optional)').fill('2027-01-15');
  await button(page, 'Save exam date').click();
  await page.getByText('Exam date saved.', { exact: true }).waitFor();
  assert.equal((await db.query('select exam_date::text from mb_courses where id=$1', [course])).rows[0].exam_date, '2027-01-15');
  await button(page, 'Start scheduled review').click();
  await page.getByText('Subject Review · 0 of 2 completed', { exact: true }).waitFor();
  await page.getByText('Original problem 1', { exact: true }).waitFor();
  assert.equal(await page.getByText('Corrected reasoning 1', { exact: true }).count(), 0);
  await answer('My first working.');
  await page.getByText('Corrected reasoning 1', { exact: true }).waitFor();
  await button(page, 'Unfamiliar').click();
  await page.getByText('Original problem 2', { exact: true }).waitFor();
  const occurrenceSchedule = await schedule(occurrences[0]);
  assert.equal(occurrenceSchedule.interval_days, 1);
  assert.equal(occurrenceSchedule.ease_factor, 2.5);
  assert.equal(occurrenceSchedule.mastery, null);
  assert.equal(await schedule(occurrences[1]), undefined);
  assert.equal(await schedule(occurrences[2]), undefined);
  assert.deepEqual(await schedule(pattern), firstSchedule);

  page.once('dialog', dialog => dialog.accept());
  await button(page, 'End session').click();
  await button(page, 'Start scheduled review').click();
  await page.getByText('Subject Review · 0 of 1 completed', { exact: true }).waitFor();
  await page.getByText('Original problem 2', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth));

  await db.query('update mb_records set archived_at=now() where id=$1', [records[0]]);
  assert.ok((await schedule(occurrences[0])).paused_remaining);
  assert.deepEqual(await schedule(pattern), firstSchedule);
  await db.query('update mb_records set archived_at=null where id=$1', [records[0]]);
  const restored = await schedule(occurrences[0]);
  assert.equal(restored.paused_remaining, null);
  assert.ok(restored.due_at >= occurrenceSchedule.due_at);
  await db.query('update mb_patterns set retired_at=now() where id=$1', [pattern]);
  assert.ok((await schedule(pattern)).paused_remaining);
  assert.deepEqual(await schedule(occurrences[0]), restored);

  const { rows: [first] } = await db.query(`select input, result from mb_review_attempts
    where user_id = $1 and target_id = $2 and mode = 'scheduled'`, [ownerId, pattern]);
  const submit = (role, input, revision = null, interval = null, ease = null) => db.transaction(async tx => {
    await tx.exec(role === 'authenticated' ? 'set local role authenticated' : 'set local role service_role');
    return (await tx.query('select mb_submit_review_rating($1,$2,$3,$4,$5) as result',
      [ownerId, input, revision, interval, ease])).rows[0].result;
  });
  await assert.rejects(submit('authenticated', first.input), { code: '42501' });
  assert.deepEqual(await submit('service_role', first.input), first.result);
  await assert.rejects(submit('service_role', { ...first.input, rating: 'Familiar' }), { code: '23505' });

  page.once('dialog', dialog => dialog.accept());
  await button(page, 'End session').click();
  await button(page, 'Pattern Review').click();
  await button(page, 'Start scheduled review').click();
  await page.getByText('No scheduled reviews are due.', { exact: true }).waitFor();
  const makeDue = () => db.query("update mb_review_targets set due_at=now()-interval '1 second' where target_id=$1", [provisional]);
  async function passTransfer(prompt, reference) {
    await button(page, 'Start scheduled review').click();
    await page.getByText('Use a new transfer question', { exact: true }).click();
    await page.getByLabel('New question', { exact: true }).fill(prompt);
    await page.getByLabel('Source and locator', { exact: true }).fill(reference);
    await page.getByLabel('Expected answer or rubric', { exact: true }).fill('Show the dimension check.');
    await button(page, 'Confirm new question').click();
    await answer('I compared both inner dimensions first.');
    await page.getByLabel('I met the evidence criterion independently.').check();
    await page.getByLabel('Supporting evidence', { exact: true }).fill('My working shows the two dimensions.');
    await button(page, 'Familiar').click();
    await page.getByRole('heading', { name: 'Session complete' }).waitFor();
    await button(page, 'Back to review setup').click();
  }
  await makeDue();
  await passTransfer('Can a 5 × 8 matrix multiply a 7 × 5 matrix?', 'Workshop sheet A, Q3');
  const applied = await schedule(provisional);
  assert.equal(applied.mastery, 'applied');
  assert.equal(applied.interval_days, 3);
  await button(page, 'Start scheduled review').click();
  await page.getByText('No scheduled reviews are due.', { exact: true }).waitFor();
  await makeDue();
  await passTransfer('Can a 2 × 6 matrix multiply a 6 × 4 matrix?', 'Workshop sheet B, Q7');
  const retained = await schedule(provisional);
  assert.equal(retained.mastery, 'retained');
  assert.equal(retained.interval_days, 8);

  await makeDue();
  const { rows: [last] } = await db.query(`select a.input, s.revision from mb_review_attempts a
    join mb_review_targets s using (user_id, kind, target_id) where a.target_id=$1 order by a.submitted_at desc limit 1`, [provisional]);
  const replayedQuestion = { ...last.input, request_id: crypto.randomUUID(), session_id: crypto.randomUUID(), schedule_revision: last.revision };
  await assert.rejects(submit('service_role', { ...replayedQuestion, schedule_revision: last.revision - 1 },
    last.revision, 20, 2.5), { code: '40001' });
  await assert.rejects(submit('service_role', replayedQuestion, last.revision, 20, 2.5), { code: '22023' });
  assert.equal((await schedule(provisional)).interval_days, 8);
  await db.query('update mb_patterns set retired_at=now() where id=$1', [provisional]);
  assert.equal((await schedule(provisional)).paused_remaining, '00:00:00');
  await db.query('update mb_patterns set retired_at=null where id=$1', [provisional]);
  assert.equal((await db.query('select due_at<=now() as due from mb_review_targets where target_id=$1', [provisional])).rows[0].due, true);

  const otherPage = await openPage('/', other);
  await button(otherPage, "Mistake Review").click();
  await button(otherPage, 'Start scheduled review').click();
  await otherPage.getByText('No scheduled reviews are due.', { exact: true }).waitFor();
});

test('Subject Review loads Original Work on request and keeps the solution out of pre-reveal responses', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('image_review_owner');
  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 390, height: 850 } });
  await page.getByLabel('Choose capture images').setInputFiles(['Question.png', 'Working.png']
    .map(name => ({ name, mimeType: 'image/png', buffer: png })));
  await button(page, 'Remove Working.png').waitFor();
  await button(page, 'Save to Inbox').click();
  await page.getByRole('button', { name: /Image capture \(1\)/ }).click();
  const workingRole = page.getByLabel('Role for Working.png');
  await workingRole.selectOption('attempt');
  await page.waitForFunction(() => {
    const role = document.querySelector('[aria-label="Role for Working.png"]');
    return role?.value === 'attempt' && !role.disabled;
  });
  const solutionField = page.getByLabel('Correct Solution', { exact: true });
  const solutionSection = solutionField.locator('xpath=ancestor::section[1]');
  await solutionSection.getByLabel('Choose attachments').setInputFiles({
    name: 'Solution.png', mimeType: 'image/png', buffer: png,
  });
  await button(page, 'Preview Solution.png').waitFor();

  const user = owner.user.id;
  const year = crypto.randomUUID();
  const course = crypto.randomUUID();
  const pattern = crypto.randomUUID();
  await db.query("insert into mb_years (id,user_id,name) values ($1,$2,'2026')", [year, user]);
  await db.query("insert into mb_courses (id,user_id,year_id,name) values ($1,$2,$3,'Control')", [course, user, year]);
  await db.query("insert into mb_patterns (id,user_id,title) values ($1,$2,'Check initialization')", [pattern, user]);
  const { rows: [record] } = await db.query(`update mb_records set course_id=$1, original_work_md='My first attempt.',
    corrected_solution_md='The corrected result is 42.' where user_id=$2 returning id,captured_text`, [course, user]);
  assert.equal(record.captured_text, null);
  await db.query(`insert into mb_occurrences
    (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
    values (gen_random_uuid(),$1,$2,now(),'Used wrong initial state','Working image','reasoning_error',
      'Initial condition was skipped','Set the initial state first.',$3,now())`, [user, record.id, pattern]);
  const { rows: [working] } = await db.query("select id from mb_files where record_id=$1 and attachment_role='attempt'", [record.id]);
  const { rows: [solution] } = await db.query("select id from mb_files where record_id=$1 and attachment_role='solution'", [record.id]);

  await page.reload();
  await button(page, "Mistake Review").click();
  await button(page, 'Subject Review').click();
  await page.getByLabel('Academic Year').selectOption(year);
  await page.getByLabel('Course', { exact: true }).selectOption(course);
  const downloads = [];
  const sections = [];
  page.on('request', request => {
    if (request.url().includes('/functions/v1/mistake-file-download/')) downloads.push(new URL(request.url()).pathname);
    if (request.url().endsWith('/rpc/mb_review_evidence')) sections.push(request.postDataJSON().p_section);
  });
  const queueResponse = page.waitForResponse(response => response.url().endsWith('/rpc/mb_review_queue'));
  await button(page, 'Start scheduled review').click();
  const question = page.getByRole('img', { name: 'Question.png', exact: true });
  await question.waitFor();
  await page.waitForFunction(() => document.querySelector('img[alt="Question.png"]')?.naturalWidth > 0);
  assert.equal(downloads.some(path => path.endsWith(working.id)), false);
  assert.equal(await page.getByRole('img', { name: 'Working.png', exact: true }).count(), 0);
  assert.equal(await page.getByText('Set the initial state first.', { exact: true }).count(), 0);
  assert.deepEqual(sections, ['question']);
  const queue = await (await queueResponse).text();
  assert.doesNotMatch(queue, /corrected_solution_md|The corrected result|Solution\.png|original_work_md/);

  await page.getByText('Show Original Work', { exact: true }).click();
  await page.getByText('My first attempt.', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('img[alt="Working.png"]')?.naturalWidth > 0);
  assert.deepEqual(sections, ['question', 'attempt']);
  assert.equal(downloads.some(path => path.endsWith(solution.id)), false);
  assert.equal(await page.getByText('The corrected result is 42.', { exact: true }).count(), 0);

  await page.getByLabel('Your answer').fill('I checked the starting state before doing the calculation.');
  await button(page, 'Reveal answer').click();
  await page.waitForFunction(() => document.querySelector('img[alt="Solution.png"]')?.naturalWidth > 0);
  assert.ok(downloads.some(path => path.endsWith(solution.id)));
  await page.getByText('The corrected result is 42.', { exact: true }).waitFor();
  await page.getByText('Set the initial state first.', { exact: true }).waitFor();
  await button(page, 'Familiar').click();
  await page.getByRole('heading', { name: 'Session complete' }).waitFor();
  await button(page, 'Inbox').click();
  await page.getByRole('button', { name: /Image capture \(1\)/ }).click();
  await page.getByText('Review history', { exact: true }).click();
  await page.getByText('Scheduled review · Familiar', { exact: true }).click();
  await page.getByText('I checked the starting state before doing the calculation.', { exact: true }).waitFor();
  await page.getByText(/Images: .*Question.png \(question\).*Working.png \(attempt\).*Solution.png \(solution\)/).waitFor();
  await button(page, 'Check initialization').click();
  await page.getByText('Review history', { exact: true }).click();
  await page.getByText('No review history yet.', { exact: true }).waitFor();

  await button(page, 'Review').click();
  sections.length = 0;
  downloads.length = 0;
  await button(page, 'Start scheduled review').click();
  await question.waitFor();
  assert.deepEqual(sections, ['question']);
  assert.equal(await page.getByText('The corrected result is 42.', { exact: true }).count(), 0);
  assert.equal(downloads.some(path => path.endsWith(solution.id)), false);
  await page.getByLabel('Your answer').fill('Read the initial state first.');
  await button(page, 'Reveal answer').click();
  await page.getByText('The corrected result is 42.', { exact: true }).waitFor();
  assert.ok(sections.includes('answer'));
});

test('Review history preserves material, and only a genuinely new direct mistake requests reassessment', async t => {
  const { db, addAccount, openPage } = await startApp(t);
  const owner = await addAccount('reassessment_owner');
  const stranger = await addAccount('reassessment_other');
  const user = owner.user.id;
  const year = crypto.randomUUID();
  const course = crypto.randomUUID();
  const pattern = crypto.randomUUID();
  const unrelated = crypto.randomUUID();
  const exampleRecord = crypto.randomUUID();
  const example = crypto.randomUUID();
  const [old, fresh] = [crypto.randomUUID(), crypto.randomUUID()];
  const retainedAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
  await db.query("insert into mb_years (id,user_id,name) values ($1,$2,'2026')", [year, user]);
  await db.query("insert into mb_courses (id,user_id,year_id,name) values ($1,$2,$3,'Control')", [course, user, year]);
  await db.query(`insert into mb_patterns (id,user_id,title) values ($1,$3,'Initial conditions'),($2,$3,'Unrelated Pattern')`,
    [pattern, unrelated, user]);
  await db.query(`insert into mb_records (id,user_id,captured_text,published_at,kind,course_id) values
    ($1,$4,'Original example at review',now(),'problem',$5),($2,$4,'Late-discovered old mistake',now(),'problem',$5),
    ($3,$4,'Genuine new mistake',now(),'problem',$5)`, [exampleRecord, old, fresh, user, course]);
  await db.query(`insert into mb_occurrences (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
    values ($1,$2,$3,$4,'Skipped initial state','Working','reasoning_error','Cause','Correction',$5,$4)`,
    [example, user, exampleRecord, retainedAt, pattern]);
  await db.query(`insert into mb_review_targets (user_id,pattern_id,mastery,applied_at,due_at,interval_days,ease_factor)
    values ($1,$2,'retained',$4::timestamptz-interval '3 days',now()+interval '6 days',8,2.5),
      ($1,$3,'retained',$4::timestamptz-interval '3 days',now()+interval '6 days',8,2.5)`, [user, pattern, unrelated, retainedAt]);
  const { rows: [source] } = await db.query(`select r.revision as record_revision, o.revision as occurrence_revision
    from mb_records r join mb_occurrences o on o.record_id=r.id where o.id=$1`, [example]);
  const previous = { example_id: example, example_revision: source.occurrence_revision,
    example_record_revision: source.record_revision, answer: 'Previously submitted retention evidence' };
  await db.query(`insert into mb_review_attempts (user_id,request_id,session_id,kind,target_id,attempt_no,mode,rating,submitted_at,input,result)
    values ($1,gen_random_uuid(),gen_random_uuid(),'pattern',$2,1,'scheduled','Familiar',$3,$4,
      jsonb_build_object('mastery_before','applied','mastery','retained','interval_days',8,'ease_factor',2.5,'due_at',now()+interval '6 days'))`,
    [user, pattern, retainedAt, previous]);
  await db.query("update mb_records set question_md='Edited question after review' where id=$1", [exampleRecord]);

  const page = await openPage('/?view=mistake-book', owner, { timezoneId: 'UTC' });
  const saved = async id => (await db.query(`select revision,mastery,interval_days,ease_factor,applied_at,due_at
    from mb_review_targets where user_id=$1 and target_id=$2`, [user, id])).rows[0];
  const original = await saved(pattern);
  const untouched = await saved(unrelated);
  const utcInput = days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 16);
  async function diagnose(label, observation, asDraft = false) {
    await button(page, 'Inbox').click();
    await page.getByRole('region', { name: 'Inbox' }).getByRole('button', { name: new RegExp(label) }).click();
    await button(page, 'Add mistake instance').click();
    const editor = page.getByRole('form', { name: 'Mistake instance draft' });
    await editor.getByLabel('First wrong step or belief').fill('I used an incorrect initial state.');
    await editor.getByLabel('Evidence', { exact: true }).fill('The first line used the wrong value.');
    await editor.getByRole('combobox', { name: 'Error category', exact: true }).selectOption('reasoning_error');
    await editor.getByLabel('Cause', { exact: true }).fill('I skipped the initial conditions.');
    await editor.getByLabel('Corrected reasoning', { exact: true }).fill('Write the initial state before solving.');
    await editor.getByLabel('When the mistake happened').fill(observation);
    if (asDraft) {
      await button(editor, 'Save mistake instance draft').click();
      await button(page, 'Edit mistake instance draft').click();
      assert.equal(await editor.getByLabel('When the mistake happened').inputValue(), observation);
      await editor.getByLabel('When the mistake happened').fill('');
    }
    await editor.getByLabel('Primary Pattern').selectOption(pattern);
    await button(editor, 'Confirm mistake instance').click();
    await page.getByText('Mistake instance confirmed.', { exact: true }).waitFor();
  }

  await diagnose('Late-discovered old mistake', utcInput(20));
  assert.deepEqual(await saved(pattern), original);
  assert.equal((await db.query('select count(*)::int as count from mb_review_reassessments')).rows[0].count, 0);
  await button(page, 'Back to Inbox').click();
  await diagnose('Genuine new mistake', utcInput(20), true);
  const reassessed = await saved(pattern);
  assert.ok(reassessed.due_at < original.due_at);
  assert.deepEqual({ ...reassessed, due_at: original.due_at, revision: original.revision }, original);
  assert.equal(reassessed.revision, original.revision + 1);
  assert.deepEqual(await saved(unrelated), untouched);
  const { rows: [event] } = await db.query('select * from mb_review_reassessments');
  assert.equal(event.record_id, fresh);
  assert.equal(event.pattern_id, pattern);
  assert.equal(await saved(event.occurrence_id), undefined);

  await page.getByText('Review history', { exact: true }).click();
  await page.getByText('No review history yet.', { exact: true }).waitFor();
  await button(page, 'Initial conditions').click();
  await page.getByText('Review history', { exact: true }).click();
  await page.getByText('Reassessment pending.', { exact: true }).waitFor();
  await page.getByText('Scheduled review · Familiar', { exact: true }).click();
  await page.getByText('Previously submitted retention evidence', { exact: true }).waitFor();
  const historyEntries = page.getByRole('list', { name: 'Review history entries' });
  await historyEntries.getByText('Original example at review', { exact: true }).waitFor();
  assert.equal(await historyEntries.getByText('Edited question after review', { exact: true }).count(), 0);
  await page.getByText('Reassessment requested', { exact: true }).click();
  await button(page, 'Open causing record').waitFor();

  const forUser = (id, job) => db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
    return job(tx);
  });
  const history = (id, kind, target, at = null, type = null, entry = null) => forUser(id, async tx =>
    (await tx.query('select mb_review_history($1,$2,$3,$4,$5) as result', [kind, target, at, type, entry])).rows[0].result);
  assert.deepEqual((await history(stranger.user.id, 'pattern', pattern)).entries, []);
  assert.deepEqual((await history(user, 'occurrence', event.occurrence_id)).entries, []);

  await button(page, 'Review').click();
  await button(page, 'Start scheduled review').click();
  await page.getByText('Due for reassessment after a new mistake.', { exact: true }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'End session').click();

  const { rows: sourceRows } = await forUser(user, tx => tx.query("select mb_review_queue('pattern',null,false,gen_random_uuid()) as items"));
  const item = sourceRows[0].items.find(row => row.target_id === pattern);
  const request = {
    request_id: crypto.randomUUID(), session_id: crypto.randomUUID(), kind: 'pattern', target_id: pattern, course_id: null,
    attempt_no: 1, mode: 'scheduled', rating: 'Unfamiliar', answer: 'Injected insert failure', assessment: { met: false },
    example_id: item.example_id, example_revision: item.example_revision, example_record_revision: item.example_record_revision,
    content_revision: item.content_revision, schedule_revision: item.schedule_revision,
  };
  const write = input => db.transaction(async tx => {
    await tx.exec('set local role service_role');
    return (await tx.query('select mb_submit_review_rating($1,$2,$3,$4,$5) as result',
      [user, input, item.schedule_revision, 10, 2.5])).rows[0].result;
  });
  await db.exec("alter table mb_review_attempts add constraint force_review_insert_failure check (input->>'answer' <> 'Injected insert failure')");
  await assert.rejects(write(request), { code: '23514' });
  assert.deepEqual(await saved(pattern), reassessed);
  assert.equal((await history(user, 'pattern', pattern)).entries.length, 2);
  const success = { ...request, answer: 'I can only partly explain the check.' };
  const competing = { ...success, request_id: crypto.randomUUID(), session_id: crypto.randomUUID() };
  const results = await Promise.allSettled([write(success), write(competing)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /not due|schedule changed/);
  const winner = results[0].status === 'fulfilled' ? success : competing;
  assert.deepEqual(await write(winner), results.find(result => result.status === 'fulfilled').value);
  const pageOfHistory = await history(user, 'pattern', pattern);
  assert.equal(pageOfHistory.entries.length, 3);
  assert.equal(pageOfHistory.reassessment_pending, false);
  const newest = pageOfHistory.entries[0];
  assert.equal((await history(user, 'pattern', pattern, newest.at, newest.type, newest.id)).entries.length, 2);
});
