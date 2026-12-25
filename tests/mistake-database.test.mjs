import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const alice = '10000000-0000-0000-0000-000000000001';
const bob = '20000000-0000-0000-0000-000000000002';
const tables = ['mb_subjects', 'mb_topics', 'mb_years', 'mb_courses', 'mb_records'];
const foundation = [
  '202612230001_mistake_book_foundation',
  '202612230002_mistake_book_record_commands',
  '202612230003_mistake_book_dashboard',
];

test('Mistake Book database foundation', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const one = async (sql, params) => {
    const result = await rows(sql, params);
    assert.equal(result.length, 1);
    return result[0];
  };
  const migrate = async (names) => {
    for (const name of names) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));
    }
  };
  const migrateFoundation = async () => {
    await db.exec('set role migrator');
    await migrate(foundation);
    await db.exec('reset role');
  };
  const asUser = async (id) => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await db.exec('set role authenticated');
  };
  const create = (id, text, note = null) =>
    one('select * from public.mb_create_record($1, $2, $3)', [id, text, note]);
  const read = (id) => one('select * from public.mb_records where id = $1', [id]);
  const edit = (id, revision, { note = null, observed = null, question = null, reasoning = null, source = null } = {}) =>
    one('select * from public.mb_edit_record($1, $2, $3, $4, $5, $6, $7)',
      [id, revision, note, observed, question, reasoning, source]);
  const classify = (id, revision, { kind = null, reason = null, course = null, subject = null, topic = null, tags = [] } = {}) =>
    one('select * from public.mb_classify_record($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, revision, kind, reason, course, subject, topic, tags]);
  const archive = (id, revision, value) =>
    one('select * from public.mb_set_record_archived($1, $2, $3)', [id, revision, value]);
  const subject = (name) => one('insert into public.mb_subjects(name) values ($1) returning *', [name]);
  const topic = (parent, name) =>
    one('insert into public.mb_topics(subject_id, name) values ($1, $2) returning *', [parent, name]);
  const year = (name) => one('insert into public.mb_years(name) values ($1) returning *', [name]);
  const course = (parent, name) =>
    one('insert into public.mb_courses(year_id, name) values ($1, $2) returning *', [parent, name]);

  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    -- Like hosted Supabase, the migration role can use auth but cannot grant its usage.
    create role migrator createrole;
    grant create on database postgres to migrator;
    grant create, usage on schema public to migrator with grant option;
    create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    grant usage on schema auth to authenticated, migrator;
    grant references on auth.users to migrator;
    insert into auth.users values ('${alice}', '{}'), ('${bob}', '{"role":"administrator"}');
  `);
  await migrate([
    '202610080001_user_isolation_and_reviews', '202610100001_refresh_review_rpcs',
    '202610100002_username_login', '202610130001_account_overview',
  ]);
  await db.exec("insert into public.decks(name) values ('Legacy')");
  await asUser(alice);
  const deck = await one("insert into public.decks(name, daily_review_limit) values ('Math', 1) returning id");
  const card = await one("insert into public.cards(deck_id, front, back) values ($1, 'Q', 'A') returning id", [deck.id]);
  await db.query("select public.record_review($1, 2, 2.3, now() + interval '2 days')", [card.id]);
  await db.exec("insert into public.check_ins(check_in_date) values ('2026-12-22')");
  const flashcards = () => one(`select public.get_account_overview('2099-01-01') as overview,
    public.get_daily_review_count($1) as reviewed, (select count(*) from public.get_due_counts()) as due,
    (select to_jsonb(c) from public.cards c where id = $2) as card`, [deck.id, card.id]);
  const before = await flashcards();
  // Exercise explicit revocations even on installations with broad defaults.
  await db.exec(`reset role;
    alter default privileges for role migrator in schema public grant all on tables to public, anon, authenticated, service_role;
    alter default privileges for role migrator grant execute on functions to anon, authenticated, service_role;`);
  await migrateFoundation();

  await t.test('dashboard counts published records and the live Inbox for the caller across all pages', async () => {
    const counts = async () => (await one('select public.mb_dashboard_counts() as counts')).counts;
    await asUser(alice);
    assert.deepEqual(await counts(), { total: 0, inbox: 0 });
    await db.exec('reset role; begin');
    try {
      await db.query(`insert into public.mb_records(id, user_id, captured_text, published_at)
        select gen_random_uuid(), $1, 'Entry ' || n, now() from generate_series(1, 1001) n`, [alice]);
      await db.query('insert into public.mb_records(id, user_id) values (gen_random_uuid(), $1)', [alice]);
      await asUser(alice);
      const item = await create(randomUUID(), 'Check the denominator');
      assert.deepEqual(await counts(), { total: 1002, inbox: 1002 });
      const hidden = await archive(item.id, item.revision, true);
      assert.deepEqual(await counts(), { total: 1002, inbox: 1001 });
      const restored = await archive(item.id, hidden.revision, false);
      assert.deepEqual(await counts(), { total: 1002, inbox: 1002 });
      await edit(item.id, restored.revision, { reasoning: 'Cancelled a possible zero' });
      assert.deepEqual(await counts(), { total: 1002, inbox: 1001 });
      await asUser(bob);
      assert.deepEqual(await counts(), { total: 0, inbox: 0 });
      await create(randomUUID(), 'A private record');
      assert.deepEqual(await counts(), { total: 1, inbox: 1 });
      await asUser(alice);
      assert.deepEqual(await counts(), { total: 1002, inbox: 1001 });
    } finally {
      await db.exec('rollback');
    }
  });

  await t.test('authenticated text capture preserves the original and allows incomplete records', async () => {
    await asUser(alice);
    const text = ' \n  计算 x²\n\t';
    const item = await create(randomUUID(), text);
    assert.deepEqual(await read(item.id), item);
    assert.equal(item.user_id, alice);
    assert.equal(item.captured_text, text);
    assert.deepEqual(item.published_at, item.captured_at);
    assert.deepEqual(item.created_at, item.updated_at);
    assert.equal(item.workflow, 'inbox');
    assert.equal(item.revision, 1);
    assert.deepEqual(item.tags, []);
    for (const key of ['kind', 'capture_reason', 'subject_id', 'topic_id', 'course_id', 'observed_at',
      'note', 'question_md', 'original_reasoning_md', 'source_text', 'archived_at']) {
      assert.equal(item[key], null, key);
    }
    for (const blank of [null, '', ' \t\r\n', '\u00a0\u3000\ufeff']) {
      await assert.rejects(create(randomUUID(), blank, 'note alone'), /capture text required/);
    }
    assert.deepEqual(await rows('select id from public.mb_records'), [{ id: item.id }]);
  });

  await t.test('only unpublished rows can lack original text, and blanks cannot be stored', async () => {
    await db.exec('reset role');
    const pending = await one(`insert into public.mb_records(id, user_id, captured_text)
      values (gen_random_uuid(), $1, null) returning *`, [alice]);
    assert.equal(pending.captured_text, null);
    assert.equal(pending.published_at, null);
    await assert.rejects(db.query(`insert into public.mb_records(id, user_id, captured_text, published_at)
      values (gen_random_uuid(), $1, null, now())`, [alice]), { code: '23514' });
    await assert.rejects(db.query(`insert into public.mb_records(id, user_id, captured_text)
      values (gen_random_uuid(), $1, $2)`, [alice, ' \n\t']), { code: '23514' });
    await asUser(alice);
    await assert.rejects(edit(pending.id, 1, { question: 'transcription' }), /Record not found/);
    await assert.rejects(classify(pending.id, 1, { kind: 'problem' }), /Record not found/);
    await assert.rejects(archive(pending.id, 1, true), /Record not found/);
  });

  await t.test('idempotent creation compares original inputs even after edits', async () => {
    await asUser(alice);
    const id = randomUUID();
    const initial = await create(id, 'evidence', 'initial');
    assert.deepEqual(await create(id, 'evidence', 'initial'), initial);
    const changed = await edit(id, 1, { note: 'edited' });
    assert.deepEqual(await create(id, 'evidence', 'initial'), changed);
    await assert.rejects(create(id, 'evidence', 'edited'), /Record ID conflict/);
    await assert.rejects(create(id, 'other', 'initial'), /Record ID conflict/);
    await assert.rejects(create(id, 'evidence', null), /Record ID conflict/);
    assert.deepEqual(await read(id), changed);
  });

  await t.test('names are trimmed, nonblank and locally unique within each owner and parent', async () => {
    await asUser(alice);
    const math = await subject(' \tMath\n');
    assert.equal(math.name, 'Math');
    assert.equal(math.revision, 1);
    assert.equal(math.user_id, alice);
    await assert.rejects(subject(' mATH '), { code: '23505' });
    await assert.rejects(subject('\n\t'), { code: '23514' });
    await topic(math.id, 'Probability');
    await assert.rejects(topic(math.id, ' probability '), { code: '23505' });
    await topic((await subject('Statistics')).id, 'Probability');
    const y = await year('2026');
    await assert.rejects(year(' 2026 '), { code: '23505' });
    await course(y.id, 'Calculus');
    await assert.rejects(course(y.id, 'CALCULUS'), { code: '23505' });
    await course((await year('2027')).id, 'Calculus');
    await asUser(bob);
    await topic((await subject('Math')).id, 'Probability');
    await course((await year('2026')).id, 'Calculus');
  });

  await t.test('referenced parents cannot be deleted and server-side renames only revise their own row', async () => {
    await asUser(alice);
    const s = await subject('Chemistry');
    const child = await topic(s.id, 'Equilibrium');
    const y = await year('2029');
    const c = await course(y.id, 'Organic chemistry');
    const { id } = await create(randomUUID(), 'observation');
    const saved = await classify(id, 1, { subject: s.id, topic: child.id, course: c.id });
    await db.exec('reset role');
    for (const [table, row] of [
      ['mb_subjects', s], ['mb_topics', child], ['mb_years', y], ['mb_courses', c],
    ]) {
      await assert.rejects(db.query(`delete from public.${table} where id = $1`, [row.id]), { code: '23503' });
      const renamed = await one(`update public.${table} set name = $2, revision = 99, updated_at = '2000-01-01'
        where id = $1 returning *`, [row.id, `  ${row.name} new  `]);
      assert.equal(renamed.name, `${row.name} new`);
      assert.equal(renamed.revision, 2);
      assert.ok(renamed.updated_at >= row.updated_at);
    }
    await asUser(alice);
    assert.deepEqual(await read(id), saved);
  });

  await t.test('classification checks parentage and codes, normalizes tags and leaves Inbox unchanged', async () => {
    await asUser(alice);
    const subjectId = (await subject('Algebra')).id;
    const topicId = (await topic(subjectId, 'Groups')).id;
    const other = (await subject('Geometry')).id;
    const courseId = (await course((await year('2025')).id, 'Structures')).id;
    const { id } = await create(randomUUID(), 'belief', 'private note');
    await assert.rejects(classify(id, 1, { topic: topicId }), { code: '23514' });
    await assert.rejects(classify(id, 1, { subject: other, topic: topicId }), { code: '23503' });
    await assert.rejects(classify(id, 1, { kind: 'quiz' }), { code: '23514' });
    await assert.rejects(classify(id, 1, { reason: 'unknown' }), { code: '23514' });
    const result = await classify(id, 1, {
      kind: 'concept', reason: 'conceptual_gap', subject: subjectId, topic: topicId,
      course: courseId, tags: [' Proof ', 'proof', '\t', ' A ', null, 'a'],
    });
    assert.equal(result.workflow, 'inbox');
    assert.equal(result.kind, 'concept');
    assert.equal(result.capture_reason, 'conceptual_gap');
    assert.equal(result.subject_id, subjectId);
    assert.equal(result.topic_id, topicId);
    assert.equal(result.course_id, courseId);
    assert.deepEqual(result.tags, ['a', 'proof']);
    assert.equal(result.note, 'private note');
    assert.equal(result.question_md, null);
    assert.equal(result.revision, 2);
    const cleared = await classify(id, 2, { kind: 'problem', subject: subjectId });
    assert.equal(cleared.topic_id, null);
    assert.equal(cleared.course_id, null);
    assert.deepEqual(cleared.tags, []);
  });

  await t.test('first saved reasoning starts analysis, and no transition can bypass confirmation', async () => {
    await asUser(alice);
    const initial = await create(randomUUID(), 'original');
    const { id } = initial;
    await classify(id, 1, { kind: 'concept' });
    const transcription = await edit(id, 2, { question: 'example', reasoning: ' \n' });
    assert.equal(transcription.kind, 'concept');
    assert.equal(transcription.workflow, 'inbox');
    await db.exec('reset role');
    const transition = (state) => db.query('update public.mb_records set workflow = $2 where id = $1', [id, state]);
    for (const state of ['unknown', 'analysing', 'complete']) {
      await assert.rejects(transition(state), /Invalid record workflow/);
    }
    await asUser(alice);
    const analysis = await edit(id, 3, { reasoning: 'I assumed x > 0', observed: '2026-12-01Z', source: 'paper' });
    assert.equal(analysis.workflow, 'analysing');
    assert.equal(analysis.original_reasoning_md, 'I assumed x > 0');
    assert.equal(analysis.source_text, 'paper');
    assert.equal(analysis.observed_at.toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(analysis.captured_text, initial.captured_text);
    assert.deepEqual(analysis.captured_at, initial.captured_at);
    assert.equal(analysis.revision, 4);
    await db.exec('reset role');
    await assert.rejects(transition('complete'), /Invalid record workflow/);
    await assert.rejects(transition('inbox'), /Invalid record workflow/);
    await assert.rejects(db.query("update public.mb_records set captured_text = 'rewrite' where id = $1", [id]), /original capture/);
    await assert.rejects(db.query('update public.mb_records set user_id = $2 where id = $1', [id, bob]), /identity/);
    await asUser(alice);
    assert.deepEqual(await read(id), analysis);
  });

  await t.test('conflicting revisions cannot overwrite edits or reversible archive state', async () => {
    await asUser(alice);
    const { id } = await create(randomUUID(), 'preserve');
    const saved = await edit(id, 1, { reasoning: 'reasoning' });
    assert.equal(saved.revision, 2);
    await assert.rejects(edit(id, 1, { note: 'stale' }), /revision conflict/);
    await assert.rejects(classify(id, 1, { kind: 'concept' }), /revision conflict/);
    await assert.rejects(classify(id, null), /revision conflict/);
    await assert.rejects(archive(id, 1, true), /revision conflict/);
    assert.deepEqual(await read(id), saved);
    const hidden = await archive(id, 2, true);
    assert.equal(hidden.revision, 3);
    assert.ok(hidden.archived_at);
    assert.equal(hidden.workflow, 'analysing');
    assert.deepEqual(await archive(id, 3, true), hidden);
    await assert.rejects(archive(id, 2, false), /revision conflict/);
    const restored = await archive(id, 3, false);
    assert.equal(restored.archived_at, null);
    assert.equal(restored.revision, 4);
    assert.equal(restored.original_reasoning_md, 'reasoning');
    assert.ok(restored.updated_at >= saved.updated_at);
  });

  await t.test('one revision per transaction and rollback after a late classification error', async () => {
    await asUser(alice);
    const { id } = await create(randomUUID(), 'original');
    await db.exec('begin; savepoint detail');
    await edit(id, 1, { note: 'committed' });
    await db.exec('release savepoint detail');
    const committed = await classify(id, 2, { kind: 'problem' });
    await db.exec('commit');
    assert.equal(committed.revision, 2);
    await db.exec('begin');
    await edit(id, 2, { note: 'temporary' });
    await assert.rejects(classify(id, 3, { course: randomUUID() }), { code: '23503' });
    await db.exec('rollback');
    assert.deepEqual(await read(id), committed);
  });

  await t.test('foreign records, taxonomy and courses stay isolated even for an administrator label', async () => {
    await asUser(alice);
    const s = await subject('Physics');
    const subtopic = await topic(s.id, 'Motion');
    const y = await year('2028');
    const c = await course(y.id, 'Mechanics');
    const { id } = await create(randomUUID(), 'private');
    const owned = await classify(id, 1, { subject: s.id, topic: subtopic.id, course: c.id });
    await asUser(bob);
    for (const table of tables) {
      assert.deepEqual(await rows(`select * from public.${table} where user_id = $1`, [alice]), []);
    }
    for (const unavailable of [id, randomUUID()]) {
      await assert.rejects(edit(unavailable, 2), /Record not found/);
      await assert.rejects(archive(unavailable, 2, true), /Record not found/);
      await assert.rejects(classify(unavailable, 2), /Record not found/);
      await assert.rejects(db.query('select mb_private.set_record_archived($1, 2, true)', [unavailable]), /Record not found/);
    }
    await assert.rejects(create(id, 'private'), /Record ID conflict/);
    await assert.rejects(topic(s.id, 'Foreign'), { code: '23503' });
    await assert.rejects(course(y.id, 'Foreign'), { code: '23503' });
    const local = await subject('Physics');
    const ownRecord = await create(randomUUID(), 'mine');
    for (const fields of [
      { subject: s.id }, { subject: s.id, topic: subtopic.id },
      { subject: local.id, topic: subtopic.id }, { course: c.id }, { course: randomUUID() },
    ]) {
      await assert.rejects(classify(ownRecord.id, 1, fields), { code: '23503' });
    }
    assert.deepEqual(await read(ownRecord.id), ownRecord);
    await asUser(alice);
    assert.deepEqual(await read(id), owned);
  });

  await t.test('direct client writes cannot set identity, revision, evidence, workflow or archive', async () => {
    await asUser(alice);
    const item = await create(randomUUID(), 'immutable');
    const denied = { code: '42501' };
    await assert.rejects(db.exec(`insert into public.mb_records(id, captured_text, published_at)
      values (gen_random_uuid(), 'direct', now())`), denied);
    for (const assignment of [
      "note = 'edit'", 'captured_text = null', 'captured_at = now()', 'published_at = null',
      "workflow = 'complete'", 'archived_at = now()', 'revision = 99', 'updated_at = now()',
      'user_id = gen_random_uuid()', 'id = gen_random_uuid()', "tags = '{fake}'", "kind = 'concept'",
      'revision_xid = pg_current_xact_id()', 'capture_note_digest = null',
    ]) {
      await assert.rejects(db.query(`update public.mb_records set ${assignment} where id = $1`, [item.id]), denied);
    }
    for (const table of tables) {
      await assert.rejects(db.exec(`delete from public.${table}`), denied);
      await assert.rejects(db.exec(`update public.${table} set revision = 42`), denied);
    }
    await assert.rejects(db.query("insert into public.mb_subjects(name, user_id) values ('fake', $1)", [bob]), denied);
    await assert.rejects(db.exec("insert into public.mb_years(name, revision) values ('fake', 2)"), denied);
    await assert.rejects(db.exec("insert into public.mb_subjects(name, id) values ('fake', gen_random_uuid())"), denied);
    await assert.rejects(db.query('select mb_private.lock_record($1, 1)', [item.id]), denied);
    assert.deepEqual(await read(item.id), item);
  });

  await t.test('anonymous and missing-identity sessions cannot read or invoke commands', async () => {
    const calls = [
      "create_record(gen_random_uuid(), 'text', null)",
      'edit_record(gen_random_uuid(), 1, null, null, null, null, null)',
      'classify_record(gen_random_uuid(), 1, null, null, null, null, null, null)',
      'set_record_archived(gen_random_uuid(), 1, true)',
    ];
    await asUser('');
    await assert.rejects(db.query('select public.mb_dashboard_counts()'), /Sign in/);
    for (const table of tables) assert.deepEqual(await rows(`select * from public.${table}`), []);
    await assert.rejects(subject('Missing identity'), { code: '42501' });
    for (const call of calls) {
      await assert.rejects(db.query(`select public.mb_${call}`), /Sign in/);
      await assert.rejects(db.query(`select mb_private.${call}`), /Sign in/);
    }
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select public.mb_dashboard_counts()'), { code: '42501' });
    for (const table of tables) await assert.rejects(db.query(`select * from public.${table}`), { code: '42501' });
    await assert.rejects(subject('Anonymous'), { code: '42501' });
    for (const call of calls) {
      await assert.rejects(db.query(`select public.mb_${call}`), { code: '42501' });
      await assert.rejects(db.query(`select mb_private.${call}`), { code: '42501' });
    }
  });

  await t.test('RLS and function grants survive broad defaults and migration replay on populated tables', async () => {
    await asUser(alice);
    const saved = await create(randomUUID(), 'keep through replay');
    await db.exec('reset role');
    await migrateFoundation();
    const relations = await rows(`select relname, relrowsecurity,
      has_table_privilege('authenticated', oid, 'UPDATE,DELETE,TRUNCATE') as mutable,
      has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as anonymous
      from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname = any($1)`, [tables]);
    assert.equal(relations.length, tables.length);
    for (const row of relations) {
      assert.ok(row.relrowsecurity && !row.mutable && !row.anonymous, row.relname);
    }
    const functions = await rows(`select proname, prosecdef, pronamespace::regnamespace::text as schema,
      pg_get_userbyid(proowner) as owner,
      has_function_privilege('anon', oid, 'EXECUTE') as anonymous,
      has_function_privilege('service_role', oid, 'EXECUTE') as service
      from pg_proc where (pronamespace = 'public'::regnamespace and left(proname, 3) = 'mb_')
        or pronamespace = 'mb_private'::regnamespace`);
    for (const fn of functions) {
      assert.equal(fn.anonymous, false, fn.proname);
      assert.equal(fn.service, false, fn.proname);
      if (fn.prosecdef) {
        assert.equal(fn.schema, 'mb_private', fn.proname);
        assert.equal(fn.owner, 'mb_record_writer', fn.proname);
      }
    }
    const role = await one(`select rolcanlogin, rolsuper, rolbypassrls,
      has_schema_privilege(oid, 'mb_private', 'CREATE') as can_create,
      has_schema_privilege(oid, 'auth', 'USAGE') as auth_access,
      pg_has_role('authenticated', oid, 'MEMBER') as client_member
      from pg_roles where rolname = 'mb_record_writer'`);
    for (const [privilege, granted] of Object.entries(role)) assert.equal(granted, false, privilege);
    await asUser(alice);
    assert.deepEqual(await read(saved.id), saved);
    assert.equal((await edit(saved.id, 1)).revision, 2);
  });

  await t.test('removing an account clears its linked records and labels without disturbing other owners', async () => {
    const departing = randomUUID();
    await db.exec('reset role');
    await db.query(`insert into auth.users values ($1, '{"username":"departing"}')`, [departing]);
    const linked = async (owner) => {
      await asUser(owner);
      const s = await subject('Optics');
      const t = await topic(s.id, 'Lenses');
      const c = await course((await year('2030')).id, 'Light');
      const { id } = await create(randomUUID(), 'refraction');
      return classify(id, 1, { subject: s.id, topic: t.id, course: c.id });
    };
    const retained = await linked(bob);
    await linked(departing);
    await db.exec('reset role');
    await db.query('delete from auth.users where id = $1', [departing]);
    for (const table of tables) {
      assert.deepEqual(await rows(`select id from public.${table} where user_id = $1`, [departing]), []);
    }
    await asUser(bob);
    assert.deepEqual(await read(retained.id), retained);
  });

  await t.test('detail fields migrate historical records without backfilling or changing legacy RPCs', async () => {
    await asUser(alice);
    const original = await create(randomUUID(), 'Original prompt', 'Personal note');
    const oldDraft = await edit(original.id, original.revision, {
      note: 'Personal note', source: 'Quoted source\nwith a second line',
    });
    const oldCourse = await course((await year('2031')).id, 'Structures');
    const legacy = await classify(original.id, oldDraft.revision, { reason: 'wrong_answer', course: oldCourse.id });

    await db.exec('reset role; set role migrator');
    await migrate(['202612240001_mistake_book_detail_fields']);
    await db.exec('reset role');
    await asUser(alice);
    assert.deepEqual(await read(original.id), {
      ...legacy, question_source: null, corrected_solution_md: null, initial_error_type: null,
    });

    const draft = (id, revision, source = 'Structures EP1 · Q3') =>
      one('select * from public.mb_save_record_draft($1, $2, $3, $4, $5, $6)',
        [id, revision, source, 'Statement', null, 'Correct solution']);
    const classification = (id, revision, errorType) =>
      one('select * from public.mb_save_record_classification($1, $2, $3, $4, $5, $6, $7)',
        [id, revision, 'problem', errorType, null, null, ['  Sign ', 'sign']]);
    await assert.rejects(draft(original.id, legacy.revision, 'Line one\nLine two'), { code: '23514' });
    const saved = await draft(original.id, legacy.revision);
    assert.equal(saved.revision, legacy.revision + 1);
    assert.equal(saved.workflow, 'inbox');
    assert.equal(saved.corrected_solution_md, 'Correct solution');
    assert.equal(saved.original_reasoning_md, null);
    await assert.rejects(classification(saved.id, saved.revision, 'wrong_answer'), { code: '23514' });
    assert.deepEqual(await read(saved.id), saved);

    const typed = await classification(saved.id, saved.revision, 'recall_failure');
    assert.deepEqual(typed.tags, ['sign']);
    assert.equal(typed.initial_error_type, 'recall_failure');
    assert.equal(typed.workflow, 'inbox');
    assert.equal(typed.revision, saved.revision + 1);
    for (const key of ['note', 'source_text', 'capture_reason', 'course_id', 'captured_text']) {
      assert.equal(typed[key], legacy[key], key);
    }
    await assert.rejects(draft(typed.id, saved.revision), /revision conflict/);
    await assert.rejects(classification(typed.id, saved.revision, null), /revision conflict/);
    await assert.rejects(db.query("update public.mb_records set question_source = 'direct' where id = $1", [typed.id]), { code: '42501' });

    const editedByOldClient = await edit(typed.id, typed.revision, { note: 'Updated legacy note' });
    const classifiedByOldClient = await classify(typed.id, editedByOldClient.revision, { reason: 'guess' });
    assert.equal(classifiedByOldClient.question_source, typed.question_source);
    assert.equal(classifiedByOldClient.corrected_solution_md, typed.corrected_solution_md);
    assert.equal(classifiedByOldClient.initial_error_type, typed.initial_error_type);
    await asUser(bob);
    await assert.rejects(draft(typed.id, classifiedByOldClient.revision), /Record not found/);
    await assert.rejects(classification(typed.id, classifiedByOldClient.revision, null), /Record not found/);
    await asUser('');
    await assert.rejects(draft(typed.id, classifiedByOldClient.revision), /Sign in/);
    await db.exec('reset role; set role anon');
    await assert.rejects(classification(typed.id, classifiedByOldClient.revision, null), { code: '42501' });
  });

  await t.test('organization keeps batches revision-checked, search literal and archives reversible', async () => {
    await db.exec('reset role; set role migrator');
    await migrate(['202612240002_mistake_book_organization']);
    await db.exec('reset role');
    await asUser(bob);
    const foreign = await create(randomUUID(), '仅审题 %_literal Bob');
    await asUser(alice);
    const s = await subject('结构力学');
    const topicRow = await topic(s.id, 'Bending');
    const first = await create(randomUUID(), '仅审题 %_LITERAL A', 'Historic note');
    const tagged = await classify(first.id, 1, { subject: s.id, topic: topicRow.id, tags: ['beam'] });
    const second = await create(randomUUID(), '仅审题 %_literal B');
    const unrelated = await create(randomUUID(), '仅审题 XYliteral');
    const batch = (records, changes) => one('select mb_batch_classify_records($1,$2) as result', [
      JSON.stringify(records.map(({ id, revision }) => ({ id, revision }))), JSON.stringify(changes),
    ]).then(row => row.result);
    const search = ({ str = '%_literal', subjects = [], kinds = [], tags = [], before = null, archived = false,
      observed = false, from = null, until = null } = {}) =>
      one('select mb_search_records($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as page',
        [archived, str, from, until, observed, subjects, [], kinds, [], tags, before?.captured_at ?? null, before?.id ?? null])
        .then(row => row.page);
    const snapshot = await read(tagged.id);
    for (const unavailable of [foreign.id, randomUUID()]) {
      await assert.rejects(batch([tagged, { id: unavailable, revision: 1 }], { kind: 'concept' }), /Some records are unavailable/);
      assert.deepEqual(await read(tagged.id), snapshot);
    }
    await assert.rejects(batch([tagged, tagged], { tags: null }), /Invalid selection/);
    await assert.rejects(batch(Array(51).fill(tagged), { tags: null }), /Select 1 to 50/);
    await assert.rejects(batch([tagged], { source_text: null }), /Invalid classification changes/);
    assert.deepEqual(await batch([tagged, { ...second, revision: 2 }], { kind: 'problem' }),
      [{ id: tagged.id, status: 'updated' }, { id: second.id, status: 'stale' }].sort((a, b) => a.id.localeCompare(b.id)));
    const updated = await read(tagged.id);
    assert.equal(updated.revision, tagged.revision + 1);
    assert.equal(updated.topic_id, topicRow.id);
    assert.equal(updated.note, 'Historic note');
    assert.deepEqual(updated.tags, ['beam']);
    assert.equal((await read(unrelated.id)).kind, null);
    assert.equal((await search()).count, 2);
    assert.equal((await search({ str: '仅审题', subjects: [s.id], kinds: ['problem', 'concept'], tags: ['beam', 'missing'] })).count, 1);
    assert.equal((await search({ from: '2100-01-01' })).count, 0);
    assert.equal((await search({ from: '2000-01-01', observed: true })).count, 0);
    const failed = await batch([updated, second], { subject_id: null });
    assert.equal(failed.find(row => row.id === updated.id).status, 'failed');
    assert.equal(failed.find(row => row.id === second.id).status, 'updated');
    assert.deepEqual(await read(updated.id), updated);
    assert.equal((await batch([updated], { tags: null, subject_id: null, topic_id: null }))[0].status, 'updated');
    const cleared = await read(updated.id);
    assert.equal(cleared.subject_id, null);
    assert.equal(cleared.topic_id, null);
    assert.deepEqual(cleared.tags, []);
    const hidden = await archive(cleared.id, cleared.revision, true);
    assert.equal((await search()).count, 1);
    assert.equal((await search({ archived: true })).rows[0].id, hidden.id);
    const restored = await archive(hidden.id, hidden.revision, false);
    assert.equal(restored.captured_text, first.captured_text);
    assert.equal((await search({ archived: true })).count, 0);

    await db.exec('reset role');
    await db.query(`insert into mb_records(id, user_id, captured_text, published_at, captured_at)
      select gen_random_uuid(), $1, 'same-page-token', now(), '2020-01-01 01:23:45.123456+00'
      from generate_series(1, 55)`, [alice]);
    await asUser(alice);
    const page1 = await search({ str: 'same-page-token' });
    const page2 = await search({ str: 'same-page-token', before: page1.rows.at(-1) });
    assert.equal(page1.count, 55);
    assert.equal(page2.count, 55);
    assert.equal(page1.rows.length, 50);
    assert.equal(page2.rows.length, 5);
    assert.equal(page1.hasMore, true);
    assert.equal(page2.hasMore, false);
    assert.equal(new Set([...page1.rows, ...page2.rows].map(row => row.id)).size, 55);
  });

  await t.test('batch archive is owner-scoped and revision-checked, and both search signatures use captured dates', async () => {
    await asUser(bob);
    const foreign = await create(randomUUID(), 'Foreign batch');
    await asUser(alice);
    const first = await create(randomUUID(), 'Batch archive test A');
    const second = await create(randomUUID(), 'Batch archive test B');
    const initial = await edit(first.id, first.revision, { observed: '1998-05-02Z', reasoning: 'Analysis draft' });
    await db.exec('reset role; set role migrator');
    await migrate(['202612240003_mistake_book_batch_archive']);
    await db.exec('reset role');
    await asUser(alice);
    const batch = (records, value) => one('select mb_batch_set_record_archived($1,$2) as result', [
      JSON.stringify(records.map(({ id, revision }) => ({ id, revision }))), value,
    ]).then(row => row.result);
    for (const invalid of [foreign.id, randomUUID()]) {
      await assert.rejects(batch([initial, { id: invalid, revision: 1 }], true), /Some records are unavailable/);
      assert.deepEqual(await read(first.id), initial);
    }
    await assert.rejects(batch([initial, initial], true), /Invalid selection/);
    await assert.rejects(batch(Array(51).fill(initial), true), /Select 1 to 50/);
    await assert.rejects(batch([initial], null), /Archive choice required/);

    const result = await batch([initial, { ...second, revision: second.revision + 1 }], true);
    assert.equal(result.find(row => row.id === initial.id).status, 'updated');
    assert.equal(result.find(row => row.id === second.id).status, 'stale');
    const archived = await read(first.id);
    assert.ok(archived.archived_at);
    assert.equal(archived.revision, initial.revision + 1);
    assert.deepEqual(await read(second.id), second);
    const oldSearch = await one(`select mb_search_records(true, 'Batch archive test', '1998-05-02', '1998-05-03',
      true, null, null, null, null, null, null, null) as page`);
    assert.equal(oldSearch.page.count, 0);
    const currentSearch = await one(`select mb_search_records(true, 'Batch archive test', '2000-01-01', null,
      null, null, null, null, null, null, null) as page`);
    assert.deepEqual(currentSearch.page.rows.map(row => row.id), [first.id]);
    const done = await batch([archived], false);
    assert.deepEqual(done, [{ id: first.id, status: 'updated' }]);
    const restored = await read(first.id);
    assert.equal(restored.archived_at, null);
    assert.equal(restored.workflow, 'analysing');
    assert.equal(restored.original_reasoning_md, initial.original_reasoning_md);
    assert.equal(restored.observed_at.toISOString(), initial.observed_at.toISOString());
    await db.exec('reset role; set role anon');
    await assert.rejects(batch([restored], true), { code: '42501' });
  });

  await t.test('existing Flashcards schedules, quota, check-ins, owner visibility and legacy rows survive', async () => {
    await asUser(alice);
    assert.deepEqual(await flashcards(), before);
    assert.equal(before.reviewed, 1);
    assert.equal(before.overview.decks.length, 1);
    assert.equal(before.overview.check_in_dates.length, 1);
    const second = await one("insert into public.cards(deck_id, front, back) values ($1, 'Q2', 'A2') returning id", [deck.id]);
    await assert.rejects(db.query("select public.record_review($1, 1, 2.5, now() + interval '1 day')", [second.id]), /Daily review limit/);
    await asUser(bob);
    assert.deepEqual(await rows('select * from public.cards'), []);
    assert.deepEqual(await rows('select * from public.review_events'), []);
    await db.exec('reset role');
    assert.deepEqual(await rows('select name from public.decks where user_id is null'), [{ name: 'Legacy' }]);
  });
});
