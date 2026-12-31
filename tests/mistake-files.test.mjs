import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createMistakeFilesApi, validateAttachment } from '../focuscards-web/src/lib/mistakeBook/files.js';
import { validateImage } from '../focuscards-web/src/lib/mistakeBook/images.js';
import { png } from './local-storage/file-fixtures.mjs';

const alice = randomUUID();
const bob = randomUUID();
const byteLimit = 10485760;
const bucket = 'mistake-book';
const readOperations = ['storage.object.get_authenticated', 'object.get_authenticated_info',
  'storage.s3.object.get', 'storage.s3.object.info'];

test('Mistake Book private file lifecycle and Storage rules', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = async (query, params) => (await db.query(query, params)).rows;
  const as = async (user, operation = '') => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('storage.test_operation', $2, false)",
      [user ?? '', operation]);
    await db.exec(user ? 'set role authenticated' : 'set role anon');
  };
  const command = async (name, id) => (await sql(`select * from public.mb_${name}($1)`, [id]))[0];
  const resolveDownload = id => sql('select * from public.mb_resolve_file_download($1)', [id]);
  const reserve = async (id, size = 20, type = 'image/png', purpose = 'record_image') =>
    (await sql('select * from public.mb_reserve_file($1, $2, $3, $4)', [id, purpose, type, size]))[0];
  const put = (key, owner = alice, metadata = { mimetype: 'image/png', size: 20 }, target = bucket) =>
    sql('insert into storage.objects (bucket_id, name, owner_id, metadata) values ($1, $2, $3, $4)',
      [target, key, owner, metadata]);
  const object = (key, target = bucket) =>
    sql('select name, metadata from storage.objects where bucket_id = $1 and name = $2', [target, key]);

  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${alice}'), ('${bob}');
  `);
  await db.exec(await readFile(new URL('./storage-fixture.sql', import.meta.url), 'utf8'));
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const name of ['202612230001_mistake_book_foundation', '202612230002_mistake_book_record_commands',
    '202612240001_mistake_book_detail_fields', '202612240002_mistake_book_organization', '202612240003_mistake_book_batch_archive',
    '202612250001_mistake_book_private_files', '202612250002_mistake_book_file_write_lock',
    '202612250003_mistake_book_file_read_operations', '202612250004_mistake_book_file_download_proxy',
    '202612260001_mistake_book_record_attachments', '202612260002_mistake_book_image_capture',
    '202612260003_mistake_book_image_reordering']) {
    await db.exec(await readFile(new URL(name + '.sql', migrations), 'utf8'));
  }
  // Model a project with legacy policies that permit operations in other buckets.
  await db.exec(`
    create policy broad_buckets on storage.buckets for all using (true) with check (true);
    create policy broad_objects on storage.objects for all using (true) with check (true);
    insert into storage.buckets (id, file_size_limit, allowed_mime_types)
      values ('${bucket}', ${byteLimit}, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']),
      ('unrelated', 100, array['image/png']);
  `);

  const id = randomUUID();
  await t.test('fails closed before configuration and blocks direct writes and signed-out requests', async () => {
    await as(alice);
    await assert.rejects(reserve(id), /storage is unavailable/);
    assert.deepEqual(await sql("update storage.buckets set public = true where id = 'unrelated' returning id"),
      [{ id: 'unrelated' }]);
    assert.deepEqual(await sql("update storage.buckets set public = true where id = 'mistake-book' returning id"), []);
    await as(null, 'object.upload');
    await assert.rejects(reserve(id), { code: '42501' });
    await assert.rejects(sql('select * from public.mb_files'), { code: '42501' });
    await assert.rejects(resolveDownload(id), { code: '42501' });
    await assert.rejects(put(`${alice}/${id}/original.png`), { code: '42501' });
    await db.exec(`reset role;
      insert into mb_private.file_settings(quota_bytes, max_pending)
        values (${byteLimit + 20}, 2);`);
    await as(alice);
    await assert.rejects(sql('update public.mb_files set charged_bytes = 0'), { code: '42501' });
  });

  const key = `${alice}/${id}/original.png`;
  await t.test('holds the bucket ceiling, validates input and gives each owner an independent quota', async () => {
    await as(alice);
    await assert.rejects(reserve(randomUUID(), 1, 'application/pdf'), { code: '22023' });
    await assert.rejects(reserve(randomUUID(), byteLimit + 1), { code: '22023' });
    const file = await reserve(id);
    assert.equal(file.object_key, key);
    assert.equal(file.charged_bytes, byteLimit);
    assert.deepEqual(await reserve(id), file);
    await assert.rejects(reserve(id, 21), { code: '23505' });
    await assert.rejects(reserve(randomUUID()), { code: '54000' });
    assert.equal((await command('finalize_file', id)).state, 'pending');
    await as(bob);
    const bobFile = await reserve(id, 20, 'application/pdf', 'library_document');
    assert.equal(bobFile.object_key, `${bob}/${id}/original.pdf`);
    assert.equal((await sql('select count(*)::int as count from public.mb_files'))[0].count, 1);
    await assert.rejects(command('finalize_file', randomUUID()), { code: 'P0002' });
  });

  await t.test('binds Storage inserts to the reservation, exact identity and authenticated upload operation', async () => {
    await as(bob, 'object.upload');
    await assert.rejects(put(key, bob), { code: '42501' });
    await as(alice, 'object.sign_upload_url');
    await assert.rejects(put(key), { code: '42501' });
    await as(alice, 'tus.upload');
    await assert.rejects(put(key), { code: '42501' });
    await as(alice, 'object.upload');
    await assert.rejects(put(key, bob), { code: '42501' });
    await assert.rejects(put(key, alice, { mimetype: 'image/png', size: 21 }), { code: '42501' });
    await assert.rejects(put(key, alice, { mimetype: 'image/png', size: 20, contentEncoding: 'gzip' }),
      { code: '42501' });
    await assert.rejects(put(key + '.txt'), { code: '42501' });
    await put('unrelated.png', alice, { mimetype: 'image/png', size: 20 }, 'unrelated');
    assert.equal((await object('unrelated.png', 'unrelated')).length, 1);
  });

  await t.test('verifies the committed Storage row and recovers a lost upload or finalization response', async () => {
    await db.exec('reset role');
    // Wrong bucket, owner, byte size and media type cannot finalize a reservation.
    await put(key, alice, undefined, 'unrelated');
    await as(alice);
    assert.equal((await command('finalize_file', id)).state, 'pending');
    await db.exec('reset role');
    await assert.rejects(put(key, bob), { code: '42501' });
    await put(key, alice, { mimetype: 'image/jpeg', size: 21 });
    await sql('update storage.objects set user_metadata = $1 where name = $2 and bucket_id = $3',
      [{ mimetype: 'image/png', size: 20 }, key, bucket]);
    await as(alice);
    await assert.rejects(command('finalize_file', id), { code: '22023' });
    assert.equal((await reserve(id)).charged_bytes, byteLimit);
    await db.exec('reset role');
    await sql('delete from storage.objects where bucket_id = $1 and name = $2', [bucket, key]);
    await as(alice, 'object.upload');
    await put(key);
    for (const operation of readOperations) {
      await as(alice, operation);
      assert.deepEqual(await object(key), []);
    }
    assert.deepEqual(await resolveDownload(id), []);
    const ready = await command('finalize_file', id);
    assert.equal(ready.state, 'ready');
    assert.equal(ready.charged_bytes, 20);
    assert.deepEqual(await reserve(id), ready);
    assert.deepEqual(await command('finalize_file', id), ready);
    assert.equal((await reserve(randomUUID())).charged_bytes, byteLimit);
  });

  await t.test('resolves only the ready owner file and denies all direct Storage reads', async () => {
    await as(bob);
    assert.deepEqual(await resolveDownload(id), []);
    await as(alice);
    assert.deepEqual(await resolveDownload(id), [{ object_key: key, media_type: 'image/png', expected_bytes: 20 }]);
    await db.exec('reset role');
    await sql('update storage.objects set metadata = null where bucket_id = $1 and name = $2', [bucket, key]);
    await as(alice);
    assert.deepEqual(await resolveDownload(id), []);
    await db.exec('reset role');
    await sql('update storage.objects set metadata = $1 where bucket_id = $2 and name = $3',
      [{ mimetype: 'image/png', size: 20 }, bucket, key]);
    for (const operation of readOperations) {
      for (const user of [alice, bob, null]) {
        await as(user, operation);
        assert.deepEqual(await object(key), []);
      }
    }
    for (const operation of ['storage.object.list', 'storage.object.list_v2', 'storage.object.sign',
      'storage.object.sign_upload_url', 'storage.object.get_signed', 'storage.object.get_public',
      'storage.object.copy', 'object.head_authenticated_info', 'storage.render.image_authenticated', 'object.get', '']) {
      await as(alice, operation);
      assert.deepEqual(await object(key), []);
    }
    await as(alice, 'object.upload_update');
    assert.deepEqual(await sql('update storage.objects set metadata = null where bucket_id = $1 returning name', [bucket]), []);
    await as(alice, 'object.delete_many');
    assert.deepEqual(await sql('delete from storage.objects where bucket_id = $1 returning name', [bucket]), []);
    assert.equal((await resolveDownload(id)).length, 1);
  });

  await t.test('keeps charges during deletion, then tombstones once after verified absence', async () => {
    await as(alice);
    await assert.rejects(command('finish_file_delete', id), { code: '55000' });
    const deleting = await command('begin_file_delete', id);
    assert.deepEqual(await resolveDownload(id), []);
    assert.equal(deleting.state, 'deleting');
    assert.equal(deleting.charged_bytes, 20);
    assert.deepEqual(await command('begin_file_delete', id), deleting);
    assert.deepEqual(await command('finish_file_delete', id), deleting);
    await assert.rejects(reserve(randomUUID()), { code: '54000' });
    for (const operation of readOperations) {
      await as(alice, operation);
      assert.deepEqual(await object(key), []);
    }
    await db.exec('reset role');
    await assert.rejects(sql('update storage.objects set version = $1 where bucket_id = $2 and name = $3',
      [randomUUID(), bucket, key]), { code: '42501' });
    await as(alice, 'object.delete_many');
    assert.equal((await command('finish_file_delete', id)).state, 'deleting');
    assert.deepEqual(await sql('delete from storage.objects where bucket_id = $1 returning name', [bucket]), [{ name: key }]);
    const deleted = await command('finish_file_delete', id);
    assert.deepEqual(await resolveDownload(id), []);
    assert.equal(deleted.state, 'deleted');
    assert.equal(deleted.charged_bytes, 0);
    assert.deepEqual(await command('finish_file_delete', id), deleted);
    assert.deepEqual(await reserve(id), deleted);
    for (const operation of readOperations) {
      await as(alice, operation);
      assert.deepEqual(await object(key), []);
    }
    await as(alice, 'object.upload');
    await assert.rejects(put(key), { code: '42501' });
    await db.exec('reset role');
    await assert.rejects(put(key), { code: '42501' });
    assert.deepEqual(await object(key), []);
  });

  await t.test('releases an expired empty reservation once and rejects a late Storage write', async () => {
    await as(alice);
    const [pending] = await sql("select * from public.mb_files where state = 'pending'");
    await db.exec('reset role');
    await sql("update public.mb_files set expires_at = now() - interval '1 second' where user_id = $1 and id = $2",
      [alice, pending.id]);
    await as(alice, 'object.upload');
    await assert.rejects(put(pending.object_key), { code: '42501' });
    const deleting = await command('begin_file_delete', pending.id);
    assert.equal(deleting.charged_bytes, byteLimit);
    await assert.rejects(reserve(randomUUID()), { code: '54000' });
    assert.equal((await command('finish_file_delete', pending.id)).charged_bytes, 0);
    assert.equal((await reserve(randomUUID())).state, 'pending');
    await db.exec('reset role');
    await assert.rejects(put(pending.object_key), { code: '42501' });
  });
  await t.test('record attachments bind the owner, record and original name on the first reservation', async () => {
    const record = randomUUID();
    const other = randomUUID();
    const id = randomUUID();
    const attach = (recordId, name, fileId = id) => sql(
      "select * from mb_reserve_record_attachment($1,$2,$3,'application/pdf',20)", [fileId, recordId, name]);
    await db.exec('reset role; update mb_private.file_settings set quota_bytes = quota_bytes * 2');
    await as(bob);
    await sql('select * from mb_create_record($1,$2)', [other, 'Foreign record']);
    await as(alice);
    await sql('select * from mb_create_record($1,$2)', [record, 'Owner record']);
    await assert.rejects(attach(other, 'diagram.pdf'), { code: 'P0002' });
    await assert.rejects(attach(record, '../diagram.pdf'), { code: '22023' });
    const [file] = await attach(record, '原稿.pdf');
    assert.equal(file.record_id, record);
    assert.equal(file.original_filename, '原稿.pdf');
    assert.equal(file.purpose, 'library_document');
    assert.deepEqual(await attach(record, '原稿.pdf'), [file]);
    await assert.rejects(attach(record, 'changed.pdf'), { code: '23505' });
    await as(bob);
    assert.deepEqual(await sql('select id from mb_files where record_id = $1', [record]), []);
    await assert.rejects(attach(record, '原稿.pdf'), { code: 'P0002' });
    await as(null);
    await assert.rejects(attach(record, '原稿.pdf'), { code: '42501' });
  });
  await t.test('image capture reserves atomically and publishes once with only owned ready images', async () => {
    const recordId = randomUUID();
    const rejectedId = randomUUID();
    const images = ['question.png', 'attempt.png'].map(filename => ({ id: randomUUID(), filename, media_type: 'image/png', bytes: 20 }));
    const capture = (id, manifest = images) => sql('select * from mb_create_image_capture($1,$2)', [id, JSON.stringify(manifest)]);
    const record = () => sql('select captured_text, published_at, revision from mb_records where id = $1', [recordId]);
    const edit = (id, role, neighbor = null, direction = null) => sql('select * from mb_edit_record_image($1,$2,$3,$4)',
      [id, role, neighbor, direction]);

    await db.exec('reset role; update mb_private.file_settings set quota_bytes = 1073741824, max_pending = 20');
    await as(alice);
    const bad = [{ ...images[0], id: randomUUID() }, { ...images[1], media_type: 'application/pdf' }];
    await assert.rejects(capture(rejectedId, bad), { code: '22023' });
    assert.deepEqual(await sql('select id from mb_records where id = $1', [rejectedId]), []);
    assert.deepEqual(await sql('select id from mb_files where id = $1', [bad[0].id]), []);
    assert.equal((await capture(recordId))[0].captured_text, null);
    assert.equal((await capture(recordId))[0].published_at, null);
    await assert.rejects(capture(recordId, images.toReversed()), { code: '23505' });
    const [first, second] = await sql('select * from mb_files where record_id = $1 order by attachment_position', [recordId]);
    assert.deepEqual([first.id, second.id], images.map(image => image.id));
    assert.equal((await command('finalize_file', first.id)).state, 'pending');

    const [pdf] = await sql("select * from mb_reserve_record_attachment($1,$2,'source.pdf','application/pdf',20)", [randomUUID(), recordId]);
    await as(alice, 'object.upload');
    await put(pdf.object_key, alice, { mimetype: 'application/pdf', size: 20 });
    assert.equal((await command('finalize_file', pdf.id)).state, 'ready');
    assert.equal((await record())[0].published_at, null);

    await as(bob);
    assert.deepEqual(await record(), []);
    await assert.rejects(capture(recordId), { code: '23505' });
    await assert.rejects(command('finalize_file', first.id), { code: 'P0002' });
    await assert.rejects(edit(first.id, 'context'), { code: 'P0002' });
    await as(null);
    await assert.rejects(capture(recordId), { code: '42501' });

    await as(alice, 'object.upload');
    await put(first.object_key);
    assert.equal((await command('finalize_file', first.id)).state, 'ready');
    const [published] = await record();
    assert.ok(published.published_at);
    assert.equal(published.captured_text, null);
    assert.equal(published.revision, 2);
    assert.equal((await capture(recordId))[0].revision, 2);
    await assert.rejects(command('begin_file_delete', first.id), { code: '23514' });

    await db.exec('reset role');
    await sql("update mb_files set expires_at = now() - interval '1 hour' where id = $1", [second.id]);
    await as(alice, 'object.upload');
    const renewed = await command('renew_record_image_reservation', second.id);
    assert.ok(Date.parse(renewed.expires_at) > Date.now());
    assert.equal(renewed.charged_bytes, second.charged_bytes);
    await put(second.object_key);
    await command('finalize_file', second.id);
    assert.deepEqual((await record())[0].published_at, published.published_at);
    assert.equal((await edit(second.id, 'attempt'))[0].attachment_role, 'attempt');
    assert.equal((await edit(second.id, null, first.id, -1))[0].attachment_position, 1);
    assert.equal((await edit(second.id, null, first.id, -1))[0].attachment_position, 1);
    assert.equal((await command('begin_file_delete', first.id)).state, 'deleting');
    await assert.rejects(command('begin_file_delete', second.id), { code: '23514' });
    const [edited] = await sql('select * from mb_save_record_draft($1,$2,$3,$4,$5,$6)',
      [recordId, (await record())[0].revision, 'Example sheet', 'Later transcription', 'I missed a sign.', null]);
    assert.equal(edited.captured_text, null);
    assert.equal(edited.workflow, 'analysing');
    await assert.rejects(command('begin_file_delete', second.id), { code: '23514' });
  });

  await t.test('mixed capture preserves owner-scoped upload intents and cancellation without a reservation', async () => {
    const recordId = randomUUID();
    const text = '  Keep the original words.  ';
    const images = ['working.png', 'later.png'].map(filename => ({ id: randomUUID(), filename, media_type: 'image/png', bytes: 20 }));
    const capture = () => sql('select * from mb_create_image_capture($1,$2,$3)', [recordId, JSON.stringify(images), text]);
    const attachments = () => sql('select * from mb_record_attachments($1)', [recordId]);
    const cancel = id => sql('select mb_cancel_image_intent($1) as cancelled', [id]);
    const reserveImage = (image, filename = image.filename) => sql('select * from mb_reserve_record_attachment($1,$2,$3,$4,$5)',
      [image.id, recordId, filename, image.media_type, image.bytes]);

    await as(alice);
    const [record] = await capture();
    assert.equal(record.captured_text, text);
    assert.ok(record.published_at);
    assert.deepEqual((await attachments()).map(file => file.state), ['awaiting_reservation', 'awaiting_reservation']);
    assert.deepEqual(await sql('select id from mb_files where record_id = $1', [recordId]), []);
    await as(bob);
    assert.deepEqual(await attachments(), []);
    assert.deepEqual(await cancel(images[0].id), [{ cancelled: false }]);
    await as(alice);
    await assert.rejects(reserveImage(images[0], 'wrong.png'), { code: '23505' });
    assert.equal((await reserveImage(images[1]))[0].attachment_position, 2);
    assert.deepEqual((await attachments()).map(file => file.state), ['awaiting_reservation', 'pending']);
    assert.deepEqual(await cancel(images[0].id), [{ cancelled: true }]);
    await assert.rejects(reserveImage(images[0]), { code: '55000' });
    assert.deepEqual(await cancel(images[1].id), [{ cancelled: false }]);
    assert.deepEqual(await capture(), [record]);
    assert.deepEqual((await attachments()).map(file => file.id), [images[1].id]);
  });

  await t.test('direct image moves preserve intermediate order, pending slots and ownership', async () => {
    const record = randomUUID();
    const otherRecord = randomUUID();
    const manifest = ['one.png', 'pending.png', 'three.png', 'four.png', 'five.png']
      .map(filename => ({ id: randomUUID(), filename, media_type: 'image/png', bytes: 20 }));
    const [one, pending, three, four, five] = manifest;
    const capture = (id, images) => sql('select * from mb_create_image_capture($1,$2)', [id, JSON.stringify(images)]);
    const order = async () => (await sql('select id from mb_record_attachments($1)', [record])).map(file => file.id);
    const move = (id, target, after) => sql('select * from mb_move_record_image($1,$2,$3)', [id, target, after]);

    await as(alice, 'object.upload');
    await capture(record, manifest);
    const foreignTarget = { ...one, id: randomUUID() };
    await capture(otherRecord, [foreignTarget]);
    for (const image of [one, three, four, five, foreignTarget]) {
      const [file] = await sql('select object_key from mb_files where id = $1', [image.id]);
      await put(file.object_key);
      await command('finalize_file', image.id);
    }
    await move(one.id, five.id, true);
    const moved = [three.id, pending.id, four.id, five.id, one.id];
    assert.deepEqual(await order(), moved);
    await move(one.id, five.id, true);
    assert.deepEqual(await order(), moved);
    await move(one.id, three.id, false);
    assert.deepEqual(await order(), manifest.map(image => image.id));
    await assert.rejects(move(one.id, pending.id, true), { code: 'P0002' });
    await assert.rejects(move(one.id, foreignTarget.id, false), { code: 'P0002' });
    await as(bob);
    await assert.rejects(move(one.id, five.id, true), { code: 'P0002' });
    await as(null);
    await assert.rejects(move(one.id, five.id, true), { code: '42501' });
  });

  await t.test('image capture numbers backfill and advance per owner on publication', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    await db.exec('reset role');
    await sql('insert into auth.users values ($1), ($2)', [owner, other]);
    const capture = async (text = null) => {
      const id = randomUUID();
      const image = { id: randomUUID(), filename: 'image.png', media_type: 'image/png', bytes: 20 };
      await sql('select * from mb_create_image_capture($1,$2,$3)', [id, JSON.stringify([image]), text]);
      return { id, file: image.id };
    };
    const publish = async ({ file }, account) => {
      const [{ object_key }] = await sql('select object_key from mb_files where id = $1', [file]);
      await put(object_key, account);
      await command('finalize_file', file);
    };
    const number = async id => (await sql('select image_capture_number from mb_records where id = $1', [id]))[0]?.image_capture_number;
    const search = async archived => (await sql(`select mb_search_records($1, '', null, null,
      '{}', '{}', '{}', '{}', '{}', null, null) as results`, [archived]))[0].results.rows;

    await as(owner, 'object.upload');
    const first = await capture();
    const second = await capture();
    await publish(first, owner);
    await publish(second, owner);
    const published = await sql('select id, revision from mb_records where published_at is not null order by published_at, id');
    await sql('select * from mb_set_record_archived($1,$2,true)', [published[0].id, published[0].revision]);
    const pending = await capture();
    const mixed = await capture('My original text');

    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260004_mistake_book_image_capture_numbers.sql', migrations), 'utf8'));
    await as(owner, 'object.upload');
    assert.equal(await number(published[0].id), 1);
    assert.equal(await number(published[1].id), 2);
    assert.equal(await number(pending.id), null);
    assert.equal(await number(mixed.id), null);
    assert.equal((await search(true))[0].image_capture_number, 1);
    assert.equal((await search(false)).find(row => row.id === published[1].id).image_capture_number, 2);

    const next = await capture();
    await publish(next, owner);
    assert.equal(await number(next.id), 3);
    await command('finalize_file', next.file);
    assert.equal(await number(next.id), 3);
    await publish(pending, owner);
    assert.equal(await number(pending.id), 4);

    await as(other, 'object.upload');
    const separate = await capture();
    await publish(separate, other);
    assert.equal(await number(separate.id), 1);
    assert.equal(await number(next.id), undefined);
  });

  await t.test('library files are owner scoped, reused by citations and retained when archived and unlinked', async () => {
    await db.exec('reset role');
    for (const name of ['202612260005_mistake_book_course_library', '202612260006_mistake_book_course_library_commands']) {
      await db.exec(await readFile(new URL(`${name}.sql`, migrations), 'utf8'));
    }
    const [owner, year, course, otherCourse, folder, otherFolder, doc, file, record, another, link, otherLink, note] =
      Array.from({ length: 13 }, () => randomUUID());
    await sql('insert into auth.users values ($1)', [owner]);

    const saveFolder = (kind, id, parent, name) => sql('select mb_save_library_folder($1,$2,$3,$4,null,false)', [kind, id, parent, name]);
    const reserveDocument = () => sql("select mb_reserve_library_document($1,$2,$3,'Paper','official_handout','paper.pdf',20)", [doc, file, folder]);
    const addLink = (id, rec, cross, page = 2) => sql("select mb_save_record_document($1,$2,$3,$4,' Q1 ',' evidence ',null,$5)", [id, rec, doc, page, cross]);
    const unlink = (id, rec) => sql('select mb_delete_record_document($1,$2,1)', [id, rec]);
    const catalog = async () => (await sql('select mb_library_catalog() as result'))[0].result;
    const update = (revision, archived) => sql("select mb_update_library_document($1,$2,$3,'Renamed','textbook',null,null,null,$4)",
      [doc, revision, otherFolder, archived]);

    await as(owner, 'object.upload');
    await saveFolder('year', year, null, '2026');
    await saveFolder('course', course, year, 'Calculus');
    await saveFolder('course', otherCourse, year, 'Physics');
    await saveFolder('type', folder, course, 'Past papers');
    await saveFolder('type', otherFolder, otherCourse, 'Examples');
    await reserveDocument();
    await reserveDocument();
    await sql("select mb_create_record($1,'First record'), mb_create_record($2,'Second record')", [record, another]);
    await sql('select mb_set_record_course($1,1,$3), mb_set_record_course($2,1,$4)', [record, another, course, otherCourse]);
    assert.equal((await catalog()).documents[0].state, 'pending');
    await assert.rejects(addLink(link, record, false), { code: 'P0002' });
    const [{ object_key }] = await sql('select object_key from mb_files where id = $1', [file]);
    await put(object_key, owner, { mimetype: 'application/pdf', size: 20 });
    await command('finalize_file', file);
    await addLink(link, record, false);
    await addLink(link, record, false);
    await assert.rejects(addLink(otherLink, another, false), { code: '22023' });
    await addLink(otherLink, another, true);
    await assert.rejects(addLink(randomUUID(), record, false), { code: '23505' });
    await assert.rejects(sql("select mb_save_source_conflict($1,$2,$3,$4,'Different records',false)",
      [note, record, link, otherLink]), { code: '23503' });
    await assert.rejects(sql("select mb_delete_library_folder('type',$1,1)", [folder]), { code: '23503' });

    await as(bob);
    assert.equal((await catalog()).documents.length, 0);
    assert.deepEqual(await resolveDownload(file), []);
    await assert.rejects(addLink(randomUUID(), record, true), { code: 'P0002' });
    await as(null);
    await assert.rejects(catalog(), { code: '42501' });
    await assert.rejects(reserveDocument(), { code: '42501' });

    await as(owner);
    await update(1, false);
    await update(2, true);
    const [archived] = (await catalog()).documents;
    assert.equal(archived.id, doc);
    assert.equal(archived.file_id, file);
    assert.equal(archived.resource_type_id, otherFolder);
    assert.ok(archived.archived_at);
    const sources = async rec => (await sql('select mb_record_sources($1) as result', [rec]))[0].result.links;
    assert.equal((await sources(record))[0].question, 'Q1');
    assert.equal((await sources(another))[0].page, 2);
    await unlink(otherLink, another);
    assert.deepEqual(await sources(another), []);
    await assert.rejects(command('begin_file_delete', file), { code: '55000' });
    assert.equal((await resolveDownload(file)).length, 1);
  });

  await t.test('library upgrades drop legacy metadata and preserve linked documents through archive and deletion', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260007_mistake_book_document_mistakes.sql', migrations), 'utf8'));
    const [owner, other, year, course, folder, file, doc, first, second, otherRecord] =
      Array.from({ length: 10 }, () => randomUUID());
    await sql('insert into auth.users values ($1), ($2)', [owner, other]);
    const documentMistakes = async id => (await sql('select mb_document_mistakes($1) as result', [id]))[0].result;
    const linkable = async (id, text) => (await sql('select mb_linkable_records($1, $2) as result', [id, text]))[0].result;
    const link = (id, recordId) => sql('select mb_save_record_document($1,$2,$3,null,null,null,null,true)', [id, recordId, doc]);

    await as(owner);
    await sql("select mb_save_library_folder('year',$1,null,'IB',null,false)", [year]);
    await sql("select mb_save_library_folder('course',$1,$2,'Control',null,false)", [course, year]);
    await sql("select mb_save_library_folder('type',$1,$2,'Handouts',null,false)", [folder, course]);
    await sql("select mb_reserve_library_document($1,$2,$3,'Paper','official_handout','paper.pdf',20)", [doc, file, folder]);
    const [{ object_key: key }] = await sql('select object_key from mb_files where id = $1', [file]);
    await as(owner, 'object.upload');
    await put(key, owner, { mimetype: 'application/pdf', size: 20 });
    await command('finalize_file', file);
    await as(owner);
    await sql("select mb_create_record($1,'Quadratic sign slip'), mb_create_record($2,'Chain rule mix-up')", [first, second]);
    assert.deepEqual(await documentMistakes(doc), []);
    assert.deepEqual((await linkable(doc, '')).map(row => row.id).sort(), [first, second].sort());
    await link(randomUUID(), first);
    await link(randomUUID(), second);
    await assert.rejects(link(randomUUID(), first), { code: '23505' });
    const linkedRows = await documentMistakes(doc);
    assert.equal(linkedRows.length, 2);
    assert.deepEqual(linkedRows.map(row => row.record_id).sort(), [first, second].sort());
    assert.equal(linkedRows.find(row => row.captured_text === 'Quadratic sign slip').record_id, first);

    await sql('select mb_set_record_archived($1, 1, true)', [second]);
    const afterArchive = await documentMistakes(doc);
    assert.equal(afterArchive.length, 2);
    assert.ok(afterArchive.find(row => row.record_id === second).archived_at);
    const available = await linkable(doc, '');
    assert.deepEqual(available.map(row => row.id), [first]);
    assert.equal(available[0].linked, true);
    assert.deepEqual((await linkable(doc, 'quadratic')).map(row => row.id), [first]);
    assert.deepEqual(await linkable(doc, 'no such text'), []);

    await sql("select mb_update_library_document($1, 1, $2, 'Paper', 'official_handout', 'Old author', 'Old edition', 'Old notes', true)", [doc, folder]);
    assert.equal((await documentMistakes(doc)).length, 2);
    assert.equal((await sql('select mb_record_sources($1) as result', [first]))[0].result.links.length, 1);

    await as(other);
    await sql("select mb_create_record($1,'Other user mistake')", [otherRecord]);
    assert.deepEqual(await documentMistakes(doc), []);
    assert.deepEqual((await linkable(doc, '')).map(row => row.id), [otherRecord]);
    assert.equal((await linkable(doc, ''))[0].linked, false);
    await assert.rejects(link(randomUUID(), first), { code: 'P0002' });
    await assert.rejects(link(randomUUID(), otherRecord), { code: 'P0002' });
    await as(owner);
    await assert.rejects(link(randomUUID(), otherRecord), { code: 'P0002' });
    await as(null);
    await assert.rejects(documentMistakes(doc), { code: '42501' });
    await assert.rejects(linkable(doc, ''), { code: '42501' });

    await as(owner);
    const [row] = (await documentMistakes(doc)).filter(item => item.record_id === first);
    await sql('select mb_delete_record_document($1, $2, $3)', [row.id, first, row.revision]);
    assert.equal((await documentMistakes(doc)).length, 1);
    assert.equal((await sql('select count(*)::int as n from mb_records where id = $1', [first]))[0].n, 1);
    assert.equal((await sql("select count(*)::int as n from mb_documents where id = $1", [doc]))[0].n, 1);

    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260008_mistake_book_document_metadata_and_delete.sql', migrations), 'utf8'));
    assert.deepEqual(await sql(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'mb_documents' and column_name in ('author', 'edition', 'notes')`), []);

    await as(other);
    await assert.rejects(command('begin_file_delete', file), { code: 'P0002' });
    await as(owner);
    await assert.rejects(command('begin_file_delete', file), { code: '23503' });
    assert.equal((await resolveDownload(file)).length, 1);
    const [remaining] = await documentMistakes(doc);
    await sql('select mb_delete_record_document($1, $2, $3)', [remaining.id, second, remaining.revision]);
    await sql("select mb_update_library_document($1, 2, $2, 'Renamed', 'official_handout', false)", [doc, folder]);

    assert.equal((await command('begin_file_delete', file)).state, 'deleting');
    assert.equal((await command('finish_file_delete', file)).charged_bytes, 20);
    assert.deepEqual(await resolveDownload(file), []);
    await assert.rejects(link(randomUUID(), first), { code: 'P0002' });
    await as(owner, 'object.delete_many');
    assert.deepEqual(await sql('delete from storage.objects where bucket_id = $1 and name = $2 returning name', [bucket, key]), [{ name: key }]);
    const deleted = await command('finish_file_delete', file);
    assert.equal(deleted.state, 'deleted');
    assert.equal(deleted.charged_bytes, 0);
    assert.deepEqual(await command('finish_file_delete', file), deleted);
    assert.deepEqual(await sql('select id from mb_documents where id = $1', [doc]), []);
    assert.equal((await sql('select id from mb_records where id in ($1,$2)', [first, second])).length, 2);
  });

  await t.test('academic context reuses Course Library categories and maps legacy subjects safely', async () => {
    await db.exec('reset role');
    const [legacyOwner, legacyOther, legacyYear, legacyCourse, legacySubject, unmappedSubject,
      recordCourseOnly, recordMapped, recordUnmapped] = Array.from({ length: 9 }, () => randomUUID());
    await sql('insert into auth.users values ($1), ($2)', [legacyOwner, legacyOther]);
    await sql("insert into public.mb_years (id, user_id, name) values ($1, $2, 'Legacy Year')", [legacyYear, legacyOwner]);
    await sql("insert into public.mb_courses (id, user_id, year_id, name) values ($1, $2, $3, 'Control')",
      [legacyCourse, legacyOwner, legacyYear]);
    await sql("insert into public.mb_subjects (id, user_id, name) values ($1, $2, 'Control'), ($3, $2, 'Unmapped')",
      [legacySubject, legacyOwner, unmappedSubject]);
    await sql(`insert into public.mb_records (id, user_id, captured_text, published_at, course_id)
      values ($1, $2, 'Course only', now(), $3)`, [recordCourseOnly, legacyOwner, legacyCourse]);
    await sql(`insert into public.mb_records (id, user_id, captured_text, published_at, subject_id)
      values ($1, $2, 'Subject maps', now(), $3), ($4, $2, 'Subject unmapped', now(), $5)`,
    [recordMapped, legacyOwner, legacySubject, recordUnmapped, unmappedSubject]);

    await db.exec(await readFile(new URL('202612260009_mistake_book_academic_context.sql', migrations), 'utf8'));
    const legacy = Object.fromEntries((await sql(`select captured_text, course_id, academic_year_id, subject_id
      from public.mb_records where user_id = $1`, [legacyOwner])).map(row => [row.captured_text, row]));
    assert.equal(legacy['Course only'].academic_year_id, legacyYear);
    assert.equal(legacy['Subject maps'].course_id, legacyCourse);
    assert.equal(legacy['Subject maps'].academic_year_id, legacyYear);
    assert.equal(legacy['Subject maps'].subject_id, legacySubject);
    assert.equal(legacy['Subject unmapped'].course_id, null);
    assert.equal(legacy['Subject unmapped'].academic_year_id, null);
    assert.equal(legacy['Subject unmapped'].subject_id, unmappedSubject);

    const [owner, other, first, second, third, fourth, yearIB, courseControl, typeA, typeB] =
      Array.from({ length: 10 }, () => randomUUID());
    await sql('insert into auth.users values ($1), ($2)', [owner, other]);
    await as(owner);
    await sql("select mb_save_library_folder('year',$1,null,'IB',null,false)", [yearIB]);
    await sql("select mb_save_library_folder('course',$1,$2,'Control',null,false)", [courseControl, yearIB]);
    await sql("select mb_save_library_folder('type',$1,$2,'Handouts',null,false)", [typeA, courseControl]);
    await sql("select mb_save_library_folder('type',$1,$2,'Past papers',null,false)", [typeB, courseControl]);
    await sql("select mb_create_record($1,'First'), mb_create_record($2,'Second'), mb_create_record($3,'Third'), mb_create_record($4,'Fourth')",
      [first, second, third, fourth]);
    const save = async (id, revision, yearId, yearName, courseId, courseName) =>
      (await sql('select * from mb_save_record_academic_context($1,$2,$3,$4,$5,$6)',
        [id, revision, yearId, yearName, courseId, courseName]))[0];
    const options = async () => (await sql('select mb_academic_context_options() as result'))[0].result;
    const courseRecords = async id => (await sql('select mb_course_records($1) as result', [id]))[0].result;
    const countYears = async () => (await sql('select count(*)::int as n from mb_years where user_id = $1', [owner]))[0].n;
    const countCourses = async () => (await sql('select count(*)::int as n from mb_courses where user_id = $1', [owner]))[0].n;

    const reused = await save(first, 1, yearIB, null, courseControl, null);
    assert.equal(reused.academic_year_id, yearIB);
    assert.equal(reused.course_id, courseControl);
    assert.equal(reused.revision, 2);
    const trimmed = await save(second, 1, null, '  ib  ', null, ' CONTROL ');
    assert.equal(trimmed.academic_year_id, yearIB);
    assert.equal(trimmed.course_id, courseControl);
    assert.equal(await countYears(), 1);
    assert.equal(await countCourses(), 1);

    const createdCourse = await save(third, 1, yearIB, null, null, ' Embedded Systems ');
    assert.equal(createdCourse.academic_year_id, yearIB);
    assert.ok(createdCourse.course_id);
    const [{ name: embeddedName }] = await sql('select name from mb_courses where id = $1', [createdCourse.course_id]);
    assert.equal(embeddedName, 'Embedded Systems');
    const copiedTypes = await sql('select name from mb_resource_types where user_id = $1 and course_id = $2 order by name',
      [owner, createdCourse.course_id]);
    assert.deepEqual(copiedTypes.map(row => row.name), ['Handouts', 'Past papers']);
    const createdAgain = await save(third, createdCourse.revision, yearIB, null, null, 'embedded systems');
    assert.equal(createdAgain.course_id, createdCourse.course_id);
    assert.equal(await countCourses(), 2);

    const createdHierarchy = await save(fourth, 1, null, ' Part II ', null, ' Advanced Robotics ');
    const [{ name: partName }] = await sql('select name from mb_years where id = $1', [createdHierarchy.academic_year_id]);
    const [{ name: roboticsName }] = await sql('select name from mb_courses where id = $1', [createdHierarchy.course_id]);
    assert.equal(partName, 'Part II');
    assert.equal(roboticsName, 'Advanced Robotics');
    assert.notEqual(createdHierarchy.academic_year_id, yearIB);
    assert.equal((await sql('select count(*)::int as n from mb_resource_types where user_id = $1 and course_id = $2',
      [owner, createdHierarchy.course_id]))[0].n, 2);
    const hierarchyAgain = await save(fourth, createdHierarchy.revision, null, 'part ii', null, 'advanced robotics');
    assert.equal(hierarchyAgain.academic_year_id, createdHierarchy.academic_year_id);
    assert.equal(hierarchyAgain.course_id, createdHierarchy.course_id);
    assert.equal(await countYears(), 2);
    assert.equal(await countCourses(), 3);

    const yearOnly = await save(first, reused.revision, yearIB, null, null, null);
    assert.equal(yearOnly.academic_year_id, yearIB);
    assert.equal(yearOnly.course_id, null);
    assert.equal(yearOnly.revision, 3);
    await assert.rejects(save(fourth, hierarchyAgain.revision, yearIB, null, createdHierarchy.course_id, null),
      { code: '22023' });
    await assert.rejects(save(fourth, 1, null, 'Ghost Year', null, 'Ghost Course'), { code: 'P0001' });
    assert.equal((await sql("select count(*)::int as n from mb_years where user_id = $1 and lower(name) = 'ghost year'", [owner]))[0].n, 0);
    assert.equal((await sql("select count(*)::int as n from mb_courses where user_id = $1 and lower(name) = 'ghost course'", [owner]))[0].n, 0);
    assert.equal((await sql('select count(*)::int as n from mb_record_documents where user_id = $1', [owner]))[0].n, 0);

    const listed = await courseRecords(createdCourse.course_id);
    assert.deepEqual(listed.map(row => row.id), [third]);
    const loadedOptions = await options();
    assert.ok(loadedOptions.years.some(row => row.id === createdHierarchy.academic_year_id));
    assert.ok(loadedOptions.courses.some(row => row.id === createdCourse.course_id));

    await as(other);
    assert.deepEqual(await options(), { years: [], courses: [] });
    assert.deepEqual(await courseRecords(createdCourse.course_id), []);
    await assert.rejects(save(third, createdAgain.revision, yearIB, null, null, null), { code: 'P0001' });
    const otherRecord = randomUUID();
    await sql("select mb_create_record($1,'Other record')", [otherRecord]);
    await assert.rejects(save(otherRecord, 1, yearIB, null, null, null), { code: 'P0002' });
    const otherHierarchy = await save(otherRecord, 1, null, 'Other year', null, 'Other course');
    assert.notEqual(otherHierarchy.academic_year_id, yearIB);
    assert.notEqual(otherHierarchy.course_id, createdCourse.course_id);
    assert.ok((await options()).years.some(row => row.id === otherHierarchy.academic_year_id));
    await as(owner);
    assert.ok(!(await options()).years.some(row => row.id === otherHierarchy.academic_year_id));
    await as(null);
    await assert.rejects(options(), { code: '42501' });
    await assert.rejects(courseRecords(createdCourse.course_id), { code: '42501' });
  });

  await t.test('batch academic context applies only to selected current revisions and can preserve or clear courses', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260010_mistake_book_batch_academic_context.sql', migrations), 'utf8'));
    const [owner, year, course, first, second, untouched] = Array.from({ length: 6 }, () => randomUUID());
    await sql('insert into auth.users values ($1)', [owner]);
    await as(owner);
    await sql("select mb_save_library_folder('year',$1,null,'Year A',null,false)", [year]);
    await sql("select mb_save_library_folder('course',$1,$2,'Course A',null,false)", [course, year]);
    for (const id of [first, second, untouched]) {
      await sql("select mb_create_record($1,'Captured text')", [id]);
      await sql('select mb_save_record_academic_context($1,1,$2,null,$3,null)', [id, year, course]);
    }
    const context = async id => (await sql('select academic_year_id, course_id, revision from mb_records where id = $1', [id]))[0];
    const batch = async (records, yearChanged, yearId, yearName, courseChanged, courseId, courseName) =>
      (await sql('select mb_batch_save_record_academic_context($1,$2,$3,$4,$5,$6,$7) as result',
        [JSON.stringify(records), yearChanged, yearId, yearName, courseChanged, courseId, courseName]))[0].result;
    const selection = [{ id: first, revision: 2 }, { id: second, revision: 1 }];

    const result = await batch(selection, true, null, 'Year B', true, null, 'Course B');
    assert.deepEqual(new Map(result.map(row => [row.id, row.status])), new Map([[first, 'updated'], [second, 'stale']]));
    const moved = await context(first);
    assert.notEqual(moved.academic_year_id, year);
    assert.notEqual(moved.course_id, course);
    assert.deepEqual(await context(second), await context(untouched));

    await batch([{ id: second, revision: 2 }], true, moved.academic_year_id, null, true, null, ' Course B ');
    assert.equal((await context(second)).course_id, moved.course_id);
    await batch([{ id: first, revision: moved.revision }], true, null, ' year b ', false, null, null);
    assert.equal((await context(first)).course_id, moved.course_id);
    await batch([{ id: first, revision: (await context(first)).revision }], true, year, null, false, null, null);
    assert.deepEqual(await context(first), { academic_year_id: year, course_id: null, revision: 5 });
    await batch([{ id: second, revision: 3 }], false, null, null, true, null, null);
    assert.deepEqual(await context(second), { academic_year_id: moved.academic_year_id, course_id: null, revision: 4 });
    await batch([{ id: second, revision: 4 }], true, null, null, false, null, null);
    assert.deepEqual(await context(second), { academic_year_id: null, course_id: null, revision: 5 });
    assert.deepEqual(await context(untouched), { academic_year_id: year, course_id: course, revision: 2 });

    await assert.rejects(batch([{ id: untouched, revision: 2 }, { id: randomUUID(), revision: 1 }],
      true, null, 'Unused year', false, null, null), /Some records are unavailable/);
    assert.deepEqual(await context(untouched), { academic_year_id: year, course_id: course, revision: 2 });
    await as(bob);
    await assert.rejects(batch([{ id: first, revision: 5 }], true, null, null, false, null, null), /Some records are unavailable/);
    await as(null);
    await assert.rejects(batch([{ id: first, revision: 5 }], true, null, null, false, null, null), { code: '42501' });
  });

  await t.test('occurrence drafts, confirmation, correction, citations and Finish are owner-scoped and retry-safe', async () => {
    await db.exec('reset role');
    for (const migration of ['202612260011_mistake_book_occurrences', '202612260012_mistake_book_occurrence_commands']) {
      await db.exec(await readFile(new URL(`${migration}.sql`, migrations), 'utf8'));
    }
    const [owner, other, record, foreignRecord, first, second, year, course, folder, doc, file] =
      Array.from({ length: 11 }, () => randomUUID());
    await sql('insert into auth.users values ($1), ($2)', [owner, other]);
    const fields = { wrong_step: 'Apply the rule before checking the domain', evidence: 'The written steps show the assumption',
      cause: 'Treated the condition as optional', category: 'condition_omission', correction: 'Check the domain first',
      rule_trigger: 'Before applying the rule', rule_action: 'Write the domain condition', rule_verification: 'Check every input' };
    const write = (action, id, recordRevision, occurrenceRevision, options = {}) => sql(
      'select mb_write_occurrence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as result',
      [options.record ?? record, recordRevision, id, occurrenceRevision, options.request ?? randomUUID(), action,
        JSON.stringify(options.fields ?? fields), JSON.stringify(options.sources ?? []), options.pattern ?? null, options.title ?? null, options.reason ?? null]);
    const current = async () => (await sql('select mb_record_diagnosis($1) as result', [record]))[0].result;
    const revision = async () => (await sql('select revision from mb_records where id = $1', [record]))[0].revision;
    const finish = async () => sql('select workflow from mb_finish_record($1,$2)', [record, await revision()]);

    await as(owner, 'object.upload');
    await sql("select mb_create_record($1,'Original capture')", [record]);
    await sql("select mb_save_record_classification($1,1,'problem',null,null,null,'{}')", [record]);
    await sql("select mb_save_library_folder('year',$1,null,'Occurrence year',null,false)", [year]);
    await sql("select mb_save_library_folder('course',$1,$2,'Course',null,false)", [course, year]);
    await sql("select mb_save_library_folder('type',$1,$2,'References',null,false)", [folder, course]);
    await sql("select mb_reserve_library_document($1,$2,$3,'Reference PDF','textbook','reference.pdf',20)", [doc, file, folder]);
    const [{ object_key }] = await sql('select object_key from mb_files where id = $1', [file]);
    await put(object_key, owner, { mimetype: 'application/pdf', size: 20 });
    await command('finalize_file', file);
    const draftRequest = randomUUID();
    const draft = { request: draftRequest, fields: { wrong_step: fields.wrong_step } };
    assert.equal((await write('draft', first, 2, null, draft))[0].result.workflow, 'analysing');
    await write('draft', first, 2, null, draft);
    assert.equal((await current()).occurrences.length, 1);
    assert.equal((await current()).occurrences[0].confirmed_at, null);
    assert.deepEqual((await current()).patterns, []);
    await assert.rejects(finish(), /Finish requires/);
    await assert.rejects(write('confirm', first, 3, 1, { title: 'An invalid Pattern', fields: draft.fields }), { code: '23514' });
    assert.deepEqual((await current()).patterns, []);
    await assert.rejects(write('confirm', first, 3, 1), { code: '22023' });
    await assert.rejects(write('confirm', first, 3, 1, { title: 'Bad citation', sources: [{ document_id: randomUUID() }] }), { code: 'P0002' });
    const confirmation = { title: 'Skip domain checks', request: randomUUID(), sources: [{ document_id: doc, page: 2, question: 'Q4' }] };
    const accepted = await write('confirm', first, 3, 1, confirmation);
    assert.deepEqual(await write('confirm', first, 3, 1, confirmation), accepted);
    await assert.rejects(write('confirm', first, 3, 1, { ...confirmation, title: 'Changed title' }), { code: '23505' });
    const { occurrences: [confirmed], patterns: [pattern] } = await current();
    assert.equal(confirmed.pattern_id, pattern.id);
    assert.equal(confirmed.sources[0].document_id, doc);
    assert.equal(confirmed.sources[0].page, 2);
    assert.equal(confirmed.history[0].action, 'confirm');

    await assert.rejects(write('correct', first, 4, 2), /correction or void reason/);
    const revised = { ...fields, cause: 'Confused the rule with a similar one' };
    await write('correct', first, 4, 2, { fields: revised, reason: 'Reviewed the worked solution' });
    const [corrected] = (await current()).occurrences;
    assert.equal(corrected.id, first);
    assert.equal(corrected.pattern_id, pattern.id);
    assert.equal(corrected.history[1].before.cause, fields.cause);
    assert.equal(corrected.history[1].after.cause, revised.cause);
    assert.deepEqual(corrected.sources, []);
    await assert.rejects(command('begin_file_delete', file), /diagnosis history/);
    await assert.rejects(write('correct', first, 4, 2, { reason: 'Stale edit' }), /Record revision conflict/);
    assert.deepEqual(await finish(), [{ workflow: 'complete' }]);

    await write('draft', second, 6, null, { fields: { wrong_step: 'Separate error during substitution' } });
    await assert.rejects(finish(), /Finish requires/);
    await write('confirm', second, 7, 1, { pattern: pattern.id, fields: { ...fields, wrong_step: 'Separate error during substitution' } });
    assert.equal((await current()).occurrences.filter(item => item.confirmed_at && !item.voided_at).length, 2);
    assert.deepEqual(await finish(), [{ workflow: 'complete' }]);
    await write('void', second, 9, 2, { reason: 'This step was only a transcription error' });
    assert.equal((await current()).occurrences.filter(item => item.confirmed_at && !item.voided_at).length, 1);
    assert.equal((await current()).occurrences.find(item => item.id === second).history.at(-1).action, 'void');
    await write('void', first, 10, 3, { reason: 'Source showed this was not an error' });
    assert.equal((await sql('select workflow from mb_records where id = $1', [record]))[0].workflow, 'analysing');
    await as(other);
    assert.deepEqual(await current(), { occurrences: [], patterns: [] });
    await sql("select mb_create_record($1,'Foreign capture')", [foreignRecord]);
    await assert.rejects(write('confirm', randomUUID(), 1, null, { record: foreignRecord, pattern: pattern.id }), { code: 'P0002' });
    await assert.rejects(write('draft', randomUUID(), 11, null), { code: 'P0001' });
    await as(null);
    await assert.rejects(current(), { code: '42501' });
  });

  await t.test('replaces stored record error types with search over live occurrence categories', async () => {
    const old = randomUUID();
    const categorized = randomUUID();
    const foreign = randomUUID();
    await db.exec('reset role');
    await sql(`insert into mb_records (id, user_id, captured_text, published_at, kind, tags, initial_error_type)
      values ($1, $2, 'Classification migration sample', now(), 'problem', array['checks'], 'calculation_execution'),
        ($3, $2, 'Multiple diagnoses', now(), null, array['checks'], null),
        ($4, $5, 'Foreign diagnoses', now(), null, array['checks'], null)`,
    [old, alice, categorized, foreign, bob]);
    await sql(`insert into mb_occurrences (id, user_id, record_id, observed_at, category, voided_at)
      values (gen_random_uuid(), $1, $2, now(), 'execution_error', null),
        (gen_random_uuid(), $1, $2, now(), 'execution_error', null),
        (gen_random_uuid(), $1, $2, now(), 'condition_omission', null),
        (gen_random_uuid(), $1, $2, now(), 'reasoning_error', now()),
        (gen_random_uuid(), $3, $4, now(), 'execution_error', null)`, [alice, categorized, bob, foreign]);
    await db.exec(await readFile(new URL('202612260013_mistake_book_occurrence_categories.sql', migrations), 'utf8'));

    assert.deepEqual(await sql(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'mb_records' and column_name = 'initial_error_type'`), []);
    assert.deepEqual(await sql('select * from mb_occurrences where record_id = $1', [old]), []);

    const search = async (text, categories) => (await sql(`select mb_search_records(
      p_archived => false, p_text => $1, p_from => null, p_until => null, p_subjects => null, p_topics => null,
      p_kinds => null, p_categories => $2, p_tags => array['checks'], p_before => null, p_before_id => null) as result`,
    [text, categories]))[0].result;
    async function checkSearch(text, categories, ids) {
      const { rows, count, hasMore } = await search(text, categories);
      assert.deepEqual({ ids: rows.map(row => row.id).sort(), count, hasMore },
        { ids: [...ids].sort(), count: ids.length, hasMore: false });
    }
    await as(alice);
    await checkSearch('', [], [old, categorized]);
    await checkSearch('', ['execution_error', 'condition_omission'], [categorized]);
    await checkSearch('EXECUTION error', [], [categorized]);
    await checkSearch('Multiple diagnoses', ['condition_omission'], [categorized]);
    await checkSearch('condition omission', ['execution_error'], []);
    await checkSearch('calculation execution', [], []);
    await checkSearch('reasoning error', [], []);
    await checkSearch('', ['reasoning_error'], []);

    const classify = (id, revision) => sql(`select kind, tags, revision
      from mb_save_record_classification($1, $2, 'concept', null, null, array[' Reviewed '])`, [id, revision]);
    assert.deepEqual(await sql('select kind, tags, revision from mb_records where id = $1', [old]),
      [{ kind: 'problem', tags: ['checks'], revision: 1 }]);
    assert.deepEqual(await classify(old, 1), [{ kind: 'concept', tags: ['reviewed'], revision: 2 }]);
    await assert.rejects(classify(foreign, 1), /Record not found/);
    const batch = async changes => (await sql('select mb_batch_classify_records($1, $2) as result',
      [JSON.stringify([{ id: old, revision: 2 }]), JSON.stringify(changes)]))[0].result;
    await assert.rejects(batch({ initial_error_type: 'calculation_execution' }), /Invalid classification changes/);
    assert.deepEqual(await batch({ kind: 'problem' }), [{ id: old, status: 'updated' }]);
    assert.deepEqual(await sql('select tags, revision from mb_records where id = $1', [old]),
      [{ tags: ['reviewed'], revision: 3 }]);
  });

  await t.test('drops stored record reasoning and confirms occurrences with optional rules', async () => {
    const [record, first] = [randomUUID(), randomUUID()];
    await db.exec('reset role');
    await sql(`insert into mb_records (id, user_id, captured_text, published_at, kind, question_md, original_reasoning_md)
      values ($1, $2, 'Preserved capture', now(), 'problem', 'Preserved question', 'Retired reasoning example')`, [record, alice]);
    await db.exec(await readFile(new URL('202612260014_mistake_book_optional_rules.sql', migrations), 'utf8'));
    assert.deepEqual(await sql(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'mb_records' and column_name = 'original_reasoning_md'`), []);

    await as(alice);
    const search = query => sql(`select mb_search_records(false, $1, null, null, null, null, null, null, null, null, null)->'count' as count`, [query]);
    assert.deepEqual(await search('retired reasoning example'), [{ count: 0 }]);
    assert.deepEqual(await search('preserved question'), [{ count: 1 }]);
    const linkable = async query => (await sql('select mb_linkable_records($1,$2) as records', [randomUUID(), query]))[0].records;
    assert.deepEqual(await linkable('retired reasoning example'), []);
    assert.deepEqual((await linkable('preserved question')).map(item => item.id), [record]);
    const editDraft = () => sql(`select workflow, revision, question_md from mb_save_record_draft($1,1,null,'Updated question',null)`, [record]);
    assert.deepEqual(await editDraft(), [{ workflow: 'inbox', revision: 2, question_md: 'Updated question' }]);
    assert.deepEqual(await sql(`select note, workflow from mb_edit_record($1,2,'Note',null,'Updated question','Source')`, [record]),
      [{ note: 'Note', workflow: 'inbox' }]);

    const fields = { wrong_step: 'Ignored a condition', evidence: 'The written work skips it', category: 'condition_omission',
      cause: 'Assumed it was optional', correction: 'Check the condition before substituting' };
    const write = (action, recordRevision, occurrenceRevision, diagnosis, title = null, reason = null) =>
      sql('select mb_write_occurrence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [record, recordRevision, first, occurrenceRevision, randomUUID(), action, JSON.stringify(diagnosis), '[]', null, title, reason]);
    await write('draft', 3, null, { wrong_step: fields.wrong_step });
    await assert.rejects(write('confirm', 4, 1, { ...fields, evidence: '' }, 'Optional Rule test'), { code: '23514' });
    await write('confirm', 4, 1, fields, 'Optional Rule test');
    const [confirmed] = await sql(`select id, pattern_id, confirmed_at, rule_trigger, rule_action, rule_verification
      from mb_occurrences where id = $1`, [first]);
    assert.ok(confirmed.pattern_id && confirmed.confirmed_at);
    assert.deepEqual([confirmed.rule_trigger, confirmed.rule_action, confirmed.rule_verification], [null, null, null]);
    assert.deepEqual(await sql('select workflow from mb_finish_record($1,5)', [record]), [{ workflow: 'complete' }]);

    await write('correct', 6, 2, { ...fields, rule_trigger: 'Before substituting' }, null, 'Add a reminder');
    assert.deepEqual(await sql(`select id, pattern_id, confirmed_at, rule_trigger, rule_action, rule_verification
      from mb_occurrences where id = $1`, [first]), [{ ...confirmed, rule_trigger: 'Before substituting' }]);
    assert.deepEqual(await sql(`select workflow, captured_text from mb_records where id = $1`, [record]),
      [{ workflow: 'complete', captured_text: 'Preserved capture' }]);
  });

  await t.test('unifies Patterns as global and preserves direct evidence across migration', async () => {
    const [global, domainA, domainB, uniqueDomain, foreign, directRecord, sharedRecord, unrelatedRecord, freshRecord] =
      Array.from({ length: 9 }, () => randomUUID());
    const [year, course, bobRecord] = [randomUUID(), randomUUID(), randomUUID()];
    await db.exec('reset role');
    for (const migration of ['202612260015_mistake_book_patterns', '202612260016_mistake_book_pattern_evidence']) {
      await db.exec(await readFile(new URL(`${migration}.sql`, migrations), 'utf8'));
    }
    const legacySave = async (id, title, options = {}) => (await sql(
      'select * from mb_save_pattern($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [id, options.revision ?? null, title, options.scope ?? 'global', options.subject ?? null, options.subjectName ?? null,
        options.topic ?? null, options.cause ?? null, options.rule ?? null, options.retired ?? false],
    ))[0];
    await as(bob);
    await legacySave(foreign, 'Foreign pattern', { scope: 'domain', subjectName: 'Private subject' });
    await as(alice);
    assert.deepEqual((await sql("select scope from mb_patterns where title = 'Optional Rule test'")).map(p => p.scope), ['global']);
    await legacySave(global, 'Shared title');
    await legacySave(domainA, 'Shared title', { scope: 'domain', subjectName: 'Linear Systems', cause: 'Cause A', rule: 'Rule A' });
    await legacySave(domainB, 'shared title', { scope: 'domain', subjectName: 'Trigonometry' });
    await legacySave(uniqueDomain, 'Distinct domain', { scope: 'domain', subjectName: 'Geometry' });
    await sql('select mb_set_pattern_link($1,$2,$3,$4)', [global, domainA, true, 'Linked before migration']);
    await sql('select mb_set_pattern_link($1,$2,$3,$4)', [global, domainB, true, null]);

    await db.exec('reset role');
    await sql("insert into mb_years (id,user_id,name) values ($1,$2,'Pattern test year')", [year, alice]);
    await sql("insert into mb_courses (id,user_id,year_id,name) values ($1,$2,$3,'Modeling')", [course, alice, year]);
    await sql(`insert into mb_records (id,user_id,captured_text,published_at,kind,archived_at,course_id,academic_year_id,tags)
      values ($1,$5,'Direct capture',now(),'concept',null,null,null,'{}'),
        ($2,$5,'Shared original record',now(),'problem',now(),$6,$7,array['algebra']),
        ($3,$5,'Unrelated capture',now(),'problem',null,null,null,'{}'),
        ($4,$5,'Fresh capture',now(),'problem',null,null,null,'{}')`,
    [directRecord, sharedRecord, unrelatedRecord, freshRecord, alice, course, year]);
    await sql(`insert into mb_occurrences
      (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at,voided_at)
      select gen_random_uuid(),$1::uuid,$2::uuid,'2026-12-01T10:00:00Z'::timestamptz,'Skip the constraint','Evidence from one record',
        case when n = 1 then 'condition_omission' else 'execution_error' end,'Cause','Correction',$3::uuid,
        now(),case when n = 53 then now() end
      from generate_series(1,53) n
      union all
      select gen_random_uuid(),$1,$4::uuid,'2026-12-01T10:00:00Z','Global error','Evidence','reasoning_error',
        'Cause','Correction',$5::uuid,now(),null
      union all
      select gen_random_uuid(),$1,$6::uuid,'2026-12-01T10:00:00Z','Distinct error','Evidence','reasoning_error',
        'Cause','Correction',$7::uuid,now(),null`, [alice, sharedRecord, domainA, directRecord, global, unrelatedRecord, uniqueDomain]);
    await sql(`insert into mb_occurrences (id,user_id,record_id,observed_at,wrong_step,category)
      values (gen_random_uuid(),$1,$2,now(),'Draft error','retrieval_failure')`, [alice, sharedRecord]);
    await sql(`insert into mb_records (id,user_id,captured_text,published_at,kind)
      values ($1,$2,'Bob capture',now(),'problem')`, [bobRecord, bob]);
    await sql(`insert into mb_occurrences
      (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at)
      values (gen_random_uuid(),$1,$2,now(),'Bob error','Evidence','reasoning_error','Cause','Correction',$3,now())`,
    [bob, bobRecord, foreign]);

    await db.exec('reset role');
    const beforePatterns = await sql('select id, title, shared_cause, rule, retired_at, revision, created_at, updated_at from mb_patterns order by id');
    const beforeOccurrences = await sql('select id, user_id, pattern_id, confirmed_at, voided_at from mb_occurrences order by id');
    assert.equal((await sql('select count(*)::int as total from mb_pattern_links'))[0].total, 2);

    await db.exec(await readFile(new URL('202612260017_mistake_book_global_patterns.sql', migrations), 'utf8'));

    const columns = (await sql(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'mb_patterns'`)).map(row => row.column_name);
    for (const removed of ['scope', 'subject_id', 'topic_id']) assert.ok(!columns.includes(removed));
    assert.equal((await sql("select to_regclass('public.mb_pattern_links') as name"))[0].name, null);
    assert.equal((await sql("select to_regprocedure('public.mb_set_pattern_link(uuid,uuid,boolean,text)') as name"))[0].name, null);
    assert.equal((await sql("select to_regprocedure('public.mb_save_pattern(uuid,integer,text,text,uuid,text,uuid,text,text,boolean)') as name"))[0].name, null);
    assert.deepEqual(await sql('select id, user_id, pattern_id, confirmed_at, voided_at from mb_occurrences order by id'),
      beforeOccurrences);

    const afterPatterns = new Map((await sql('select id, title, shared_cause, rule, retired_at, revision, created_at, updated_at from mb_patterns'))
      .map(row => [row.id, row]));
    const beforeById = new Map(beforePatterns.map(row => [row.id, row]));
    for (const id of [global, domainA, domainB, uniqueDomain, foreign]) {
      assert.ok(afterPatterns.has(id));
      const before = beforeById.get(id);
      const after = afterPatterns.get(id);
      for (const key of ['shared_cause', 'rule', 'retired_at', 'revision', 'created_at', 'updated_at']) {
        assert.deepEqual(after[key], before[key]);
      }
    }
    assert.equal(afterPatterns.get(uniqueDomain).title, 'Distinct domain');
    const sharedTitles = [global, domainA, domainB].map(id => afterPatterns.get(id).title);
    assert.equal(new Set(sharedTitles.map(title => title.toLowerCase())).size, 3);
    assert.ok(sharedTitles.some(title => title.toLowerCase() === 'shared title'));

    await as(alice);
    const save = async (id, title, options = {}) => (await sql('select * from mb_save_pattern($1,$2,$3,$4,$5,$6)',
      [id, options.revision ?? null, title, options.cause ?? null, options.rule ?? null, options.retired ?? false]))[0];
    const catalog = async () => (await sql('select mb_pattern_catalog() as result'))[0].result;
    const evidence = async (pattern, filters = {}, cursor = null) =>
      (await sql('select mb_search_pattern_evidence($1,$2,$3,$4) as result',
        [pattern, JSON.stringify(filters), cursor?.observed_at ?? null, cursor?.id ?? null]))[0].result;
    const counts = async id => (await catalog()).patterns.filter(p => p.id === id).map(p => p.direct_count);
    const firstCatalog = await catalog();
    assert.deepEqual(Object.keys(firstCatalog).sort(), ['courses', 'patterns', 'years']);
    assert.ok(firstCatalog.patterns.every(p => !('scope' in p) && !('linked_count' in p) && !('subject_id' in p)));
    assert.deepEqual(await counts(global), [1]);
    assert.deepEqual(await counts(domainA), [52]);
    assert.deepEqual(await counts(domainB), [0]);
    assert.deepEqual(await counts(uniqueDomain), [1]);
    await assert.rejects(save(randomUUID(), 'DISTINCT DOMAIN'), { code: '23505' });

    const newPattern = randomUUID();
    const created = await save(newPattern, 'New global pattern', { cause: 'Cause', rule: 'Rule' });
    assert.deepEqual([created.title, created.shared_cause, created.rule], ['New global pattern', 'Cause', 'Rule']);
    const renamed = await save(newPattern, 'Renamed pattern', { revision: created.revision, cause: 'Updated cause', rule: 'Updated rule' });
    assert.deepEqual([renamed.title, renamed.shared_cause, renamed.rule], ['Renamed pattern', 'Updated cause', 'Updated rule']);
    await assert.rejects(save(newPattern, 'Stale title', { revision: created.revision }), { code: 'P0001' });

    const distinctBefore = firstCatalog.patterns.find(p => p.id === uniqueDomain);
    const retired = await save(uniqueDomain, 'Distinct domain', { revision: distinctBefore.revision, retired: true });
    assert.ok(retired.retired_at);
    assert.deepEqual(await counts(uniqueDomain), [1]);
    const fields = JSON.stringify({ wrong_step: 'First step', evidence: 'Signs', category: 'reasoning_error', cause: 'Cause', correction: 'Check' });
    await assert.rejects(sql(`select mb_write_occurrence($1,1,$2,null,$3,'confirm',$4,'[]',$5,null,null)`,
      [freshRecord, randomUUID(), randomUUID(), fields, uniqueDomain]), { code: 'P0002' });
    const restored = await save(uniqueDomain, 'Distinct domain', { revision: retired.revision, cause: distinctBefore.shared_cause, retired: false });
    assert.equal(restored.retired_at, null);

    const combined = await evidence(domainA);
    const next = await evidence(domainA, {}, combined.rows.at(-1));
    assert.deepEqual([combined.count, combined.total, combined.rows.length, combined.hasMore, next.rows.length, next.hasMore],
      [52, 52, 50, true, 2, false]);
    assert.equal(new Set([...combined.rows, ...next.rows].map(row => row.id)).size, 52);
    assert.deepEqual([...new Set([...combined.rows, ...next.rows].map(row => row.record_id))], [sharedRecord]);
    const filtered = await evidence(domainA, {
      year, course, category: 'condition_omission', kind: 'problem', tags: ['algebra'],
      text: 'Evidence FROM one record', from: '2026-12-01T10:00:00Z', until: '2026-12-02T00:00:00Z',
    });
    assert.deepEqual([filtered.count, filtered.total, filtered.rows.length], [1, 52, 1]);
    assert.equal(filtered.rows[0].archived_at !== null, true);
    assert.deepEqual([filtered.rows[0].year, filtered.rows[0].course, filtered.rows[0].pattern_title],
      ['Pattern test year', 'Modeling', afterPatterns.get(domainA).title]);
    assert.ok(!('linked' in filtered.rows[0]) && !('domain' in filtered.rows[0]) && !('record_subject' in filtered.rows[0]));
    assert.deepEqual([(await evidence(domainA, { kind: 'concept' })).count, (await evidence(domainA, { kind: 'concept' })).total], [0, 52]);
    assert.equal((await evidence(domainA, { until: '2026-12-01T10:00:00Z' })).count, 0);
    assert.equal((await evidence(domainA, { category: 'retrieval_failure' })).count, 0);
    const diagnosis = (await sql('select mb_record_diagnosis($1) as result', [sharedRecord]))[0].result;
    assert.ok(diagnosis.patterns.every(p => !('scope' in p) && !('subject' in p)));

    await db.exec('reset role');
    const [{ total: expectedTotal }] = await sql(`select count(*)::int as total
      from mb_occurrences o join mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
      where o.user_id = $1 and o.confirmed_at is not null and o.voided_at is null and r.published_at is not null`, [alice]);
    await as(alice);
    const all = await evidence(null);
    assert.equal(all.total, expectedTotal);
    assert.ok(all.rows.some(row => row.pattern_id === domainA && row.record_id === sharedRecord));

    await as(bob);
    const bobCatalog = await catalog();
    assert.deepEqual(bobCatalog.patterns.map(p => p.id), [foreign]);
    assert.equal(bobCatalog.patterns[0].direct_count, 1);
    assert.deepEqual(await evidence(global), { rows: [], count: 0, total: 0, hasMore: false });
    assert.equal((await evidence(foreign)).count, 1);
  });

  await t.test('groups Repeated Knowledge Gaps from record Tags with owner isolation and filtering', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260018_mistake_book_knowledge_gaps.sql', migrations), 'utf8'));
    const [yearA, yearB, courseA, courseB, pattern1, pattern2, bobPattern,
      r1, r2, r3, r4, r5, r6, bobRecord] = Array.from({ length: 14 }, () => randomUUID());
    await sql(`insert into mb_years (id,user_id,name) values ($1,$2,'Gap Year A'), ($3,$2,'Gap Year B')`,
      [yearA, alice, yearB]);
    await sql(`insert into mb_courses (id,user_id,year_id,name) values
      ($1,$2,$3,'Gap Course A'), ($4,$2,$5,'Gap Course B')`, [courseA, alice, yearA, courseB, yearB]);
    await sql(`insert into mb_patterns (id,user_id,title) values
      ($1,$2,'Gap Pattern A'), ($3,$2,'Gap Pattern B'), ($4,$5,'Bob Gap Pattern')`,
    [pattern1, alice, pattern2, bobPattern, bob]);
    await sql(`insert into mb_records (id,user_id,captured_text,published_at,captured_at,kind,workflow,archived_at,
      course_id,academic_year_id,tags,question_source,source_text)
      values
        ($1,$8,'R1 vessel capture',now(),'2026-12-01T10:00:00Z','problem','inbox',null,$9,$10,
          array[' Diffusion ','Thin Wall Pressure Vessels','diffusion'],'Vessel question source','Original source text'),
        ($2,$8,'R2 diffusion capture',now(),'2026-12-02T10:00:00Z','concept','inbox',now(),$11,$12,
          array['diffusion'],null,null),
        ($3,$8,'R3 no occurrence capture',now(),'2026-12-03T10:00:00Z','problem','inbox',null,null,null,
          array['diffusion'],null,null),
        ($4,$8,'R4 all voided capture',now(),'2026-12-04T10:00:00Z','problem','inbox',null,null,null,
          array['diffusion'],null,null),
        ($5,$8,'R5 draft and voided capture',now(),'2026-12-05T10:00:00Z','problem','inbox',null,$9,null,
          array['diffusion'],null,null),
        ($6,$8,'R6 convolution capture',now(),'2026-12-06T10:00:00Z','concept','inbox',null,null,null,
          array['Convolution','thin wall pressure vessels'],null,null),
        ($7,$13,'Bob diffusion capture',now(),'2026-12-07T10:00:00Z','problem','inbox',null,null,null,
          array['Diffusion'],null,null)`,
    [r1, r2, r3, r4, r5, r6, bobRecord, alice, courseA, yearA, courseB, yearB, bob]);
    await sql(`insert into mb_occurrences
      (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at,voided_at)
      values
        (gen_random_uuid(),$1,$2,'2026-12-01T10:00:00Z','Wrong thin-wall assumption','Evidence A',
          'condition_omission','Cause A','Correction A',$9,now(),null),
        (gen_random_uuid(),$1,$2,'2026-12-01T10:05:00Z','Sign slip','Evidence B',
          'execution_error','Cause B','Correction B',$10,now(),null),
        (gen_random_uuid(),$1,$3,'2026-12-02T10:00:00Z','Wrong diffusion boundary condition','Evidence C',
          'execution_error','Cause C','Correction C',$10,now(),null),
        (gen_random_uuid(),$1,$4,'2026-12-04T10:00:00Z','Voided error','Evidence D',
          'reasoning_error','Cause D','Correction D',$9,now(),now()),
        (gen_random_uuid(),$1,$5,'2026-12-05T10:00:00Z','Voided old error','Evidence E',
          'retrieval_failure','Cause E','Correction E',$10,now(),now()),
        (gen_random_uuid(),$1,$5,'2026-12-05T10:10:00Z','Draft diffusion error','Evidence F',
          null,null,null,null,null,null),
        (gen_random_uuid(),$1,$6,'2026-12-06T10:00:00Z','Convolution interpretation','Evidence G',
          'knowledge_gap','Cause G','Correction G',$10,now(),null),
        (gen_random_uuid(),$7,$8,'2026-12-07T10:00:00Z','Bob error','Evidence H',
          'retrieval_failure','Cause H','Correction H',$11,now(),null)`,
    [alice, r1, r2, r4, r5, r6, bob, bobRecord, pattern1, pattern2, bobPattern]);
    await sql(`update mb_records set workflow = 'complete' where id in ($1, $2, $3, $4)`,
      [r1, r2, r6, bobRecord]);
    await sql(`update mb_records set workflow = 'analysing' where id = $1`, [r5]);

    await as(alice);
    const gaps = async (filters = {}) => (await sql('select mb_knowledge_gaps($1::jsonb) as result', [JSON.stringify(filters)]))[0].result;
    const gap = (result, tag) => result.gaps.find(item => item.tag === tag);
    const detail = async (tag, filters = {}, cursor = null) =>
      (await sql('select mb_search_knowledge_gap($1,$2::jsonb,$3,$4) as result',
        [tag, JSON.stringify(filters), cursor?.captured_at ?? null, cursor?.id ?? null]))[0].result;

    const all = await gaps();
    assert.deepEqual(Object.keys(all).sort(), ['courses', 'gaps', 'tags', 'years']);
    assert.equal(gap(all, 'diffusion').record_count, 4);
    assert.equal(gap(all, 'diffusion').status, 'repeated');
    assert.equal(new Date(gap(all, 'diffusion').latest_captured_at).toISOString(), '2026-12-05T10:00:00.000Z');
    assert.deepEqual(gap(all, 'diffusion').years, ['Gap Year A', 'Gap Year B']);
    assert.deepEqual(gap(all, 'diffusion').courses, ['Gap Course A', 'Gap Course B']);
    assert.equal(gap(all, 'diffusion').has_unassigned_year, true);
    assert.equal(gap(all, 'diffusion').has_unassigned_course, true);
    assert.deepEqual([gap(all, 'thin wall pressure vessels').record_count, gap(all, 'thin wall pressure vessels').status],
      [2, 'repeated']);
    assert.deepEqual(gap(all, 'thin wall pressure vessels').years, ['Gap Year A']);
    assert.equal(gap(all, 'thin wall pressure vessels').has_unassigned_year, true);
    assert.deepEqual(gap(all, 'thin wall pressure vessels').courses, ['Gap Course A']);
    assert.equal(gap(all, 'thin wall pressure vessels').has_unassigned_course, true);
    assert.deepEqual([gap(all, 'convolution').record_count, gap(all, 'convolution').status,
      gap(all, 'convolution').years, gap(all, 'convolution').courses], [1, 'single', [], []]);
    assert.ok(all.tags.includes('diffusion') && all.tags.includes('thin wall pressure vessels')
      && all.tags.includes('convolution'));
    assert.equal(new Set(all.tags).size, all.tags.length);
    assert.ok(all.tags.every(tag => tag === tag.trim().toLowerCase()));

    const yearAFiltered = await gaps({ year: yearA });
    assert.deepEqual([gap(yearAFiltered, 'diffusion').record_count, gap(yearAFiltered, 'thin wall pressure vessels').record_count],
      [2, 1]);
    assert.equal(gap(yearAFiltered, 'convolution'), undefined);
    const courseBFiltered = await gaps({ course: courseB });
    assert.equal(gap(courseBFiltered, 'diffusion').record_count, 1);
    const tagFiltered = await gaps({ tag: ' Thin Wall Pressure Vessels ' });
    assert.deepEqual(tagFiltered.gaps.map(item => [item.tag, item.record_count]), [['thin wall pressure vessels', 2]]);
    assert.deepEqual([gap(await gaps({ kind: 'concept' }), 'diffusion').record_count,
      gap(await gaps({ kind: 'concept' }), 'convolution').record_count], [1, 1]);
    const categoryFiltered = await gaps({ category: 'condition_omission' });
    assert.deepEqual([gap(categoryFiltered, 'diffusion').record_count, gap(categoryFiltered, 'thin wall pressure vessels').record_count],
      [1, 1]);
    const executionFiltered = await gaps({ category: 'execution_error' });
    assert.deepEqual([gap(executionFiltered, 'diffusion').record_count, gap(executionFiltered, 'thin wall pressure vessels').record_count],
      [2, 1]);
    const textOccurrence = await gaps({ text: 'Convolution interpretation' });
    assert.deepEqual([gap(textOccurrence, 'convolution').record_count, gap(textOccurrence, 'thin wall pressure vessels').record_count],
      [1, 1]);
    assert.equal(gap(textOccurrence, 'diffusion'), undefined);
    const textTag = await gaps({ text: 'diffusion' });
    assert.deepEqual([gap(textTag, 'diffusion').record_count, gap(textTag, 'thin wall pressure vessels').record_count],
      [4, 1]);
    const dateFiltered = await gaps({ from: '2026-12-01T10:00:00Z', until: '2026-12-02T10:00:00Z' });
    assert.deepEqual([gap(dateFiltered, 'diffusion').record_count, gap(dateFiltered, 'thin wall pressure vessels').record_count],
      [1, 1]);
    const combined = await gaps({ course: courseA, tag: 'diffusion', from: '2026-12-02T00:00:00Z' });
    assert.deepEqual(combined.gaps.map(item => [item.tag, item.record_count]), [['diffusion', 1]]);

    const diffusionDetail = await detail(' Diffusion ');
    assert.equal(diffusionDetail.count, 4);
    assert.equal(diffusionDetail.hasMore, false);
    assert.deepEqual(diffusionDetail.rows.map(row => row.id), [r5, r3, r2, r1]);
    assert.deepEqual(diffusionDetail.rows.map(row => row.workflow), ['analysing', 'inbox', 'complete', 'complete']);
    assert.equal(diffusionDetail.rows.find(row => row.id === r2).archived_at !== null, true);
    assert.equal(diffusionDetail.rows.find(row => row.id === r3).occurrences.length, 0);
    const r5Row = diffusionDetail.rows.find(row => row.id === r5);
    assert.deepEqual(r5Row.occurrences.map(item => item.wrong_step), ['Draft diffusion error']);
    const r1Row = diffusionDetail.rows.find(row => row.id === r1);
    assert.deepEqual(r1Row.occurrences.map(item => [item.pattern_title, item.category]),
      [['Gap Pattern A', 'condition_omission'], ['Gap Pattern B', 'execution_error']]);
    assert.equal(r1Row.question_source, 'Vessel question source');
    assert.equal(r1Row.source_text, 'Original source text');
    assert.equal(diffusionDetail.rows.find(row => row.id === r2).occurrences[0].pattern_title, 'Gap Pattern B');

    const categoryDetail = await detail('diffusion', { category: 'condition_omission' });
    assert.deepEqual([categoryDetail.count, categoryDetail.rows.map(row => row.id)], [1, [r1]]);
    assert.deepEqual(categoryDetail.rows[0].occurrences.map(item => [item.category, item.matches_filter]),
      [['condition_omission', true], ['execution_error', false]]);
    const bothExecution = await detail('diffusion', { category: 'execution_error' });
    assert.deepEqual([bothExecution.count, bothExecution.rows.map(row => row.id)], [2, [r2, r1]]);
    const textDetail = await detail('diffusion', { text: 'boundary condition' });
    assert.deepEqual([textDetail.count, textDetail.rows.map(row => row.id),
      textDetail.rows[0].occurrences.map(item => item.matches_filter)], [1, [r2], [true]]);
    const recordTextDetail = await detail('diffusion', { text: 'R3 no occurrence' });
    assert.deepEqual([recordTextDetail.count, recordTextDetail.rows.map(row => row.id),
      recordTextDetail.rows[0].occurrences], [1, [r3], []]);
    const thinWallRecordDetail = await detail('thin wall pressure vessels', { text: 'diffusion' });
    assert.deepEqual([thinWallRecordDetail.count, thinWallRecordDetail.rows.map(row => row.id),
      thinWallRecordDetail.rows[0].occurrences.map(item => item.matches_filter)], [1, [r1], [true, true]]);

    await assert.rejects(gaps({ unknown: 'value' }), { code: '22023' });
    await assert.rejects(gaps({ category: 'bad' }), { code: '22023' });
    await assert.rejects(gaps({ year: 'not-a-uuid' }), { code: '22023' });
    await assert.rejects(gaps({ from: 'not-a-date' }), { code: '22023' });
    await assert.rejects(gaps({ from: '2026-12-02T00:00:00Z', until: '2026-12-01T00:00:00Z' }), { code: '22023' });
    await assert.rejects(gaps([]), { code: '22023' });
    await assert.rejects(detail('   '), { code: '22023' });
    await assert.rejects(sql("select mb_search_knowledge_gap('diffusion','{}'::jsonb,now(),null)"), { code: '22023' });
    await assert.rejects(detail('diffusion', { tag: 'convolution' }), { code: '22023' });
    await assert.rejects(detail('diffusion', { kind: 'invalid' }), { code: '22023' });

    await db.exec('reset role');
    await sql(`insert into mb_records (id,user_id,captured_text,published_at,captured_at,kind,workflow,tags)
      select gen_random_uuid(), $1, 'Page ' || n, now(),
        '2026-10-01T00:00:00Z'::timestamptz + make_interval(secs => n / 2), 'problem', 'inbox', array['pagination gap']
      from generate_series(1, 52) n`, [alice]);
    await as(alice);
    const firstPage = await detail('pagination gap');
    const secondPage = await detail('pagination gap', {}, firstPage.rows.at(-1));
    assert.deepEqual([firstPage.count, firstPage.rows.length, firstPage.hasMore,
      secondPage.count, secondPage.rows.length, secondPage.hasMore], [52, 50, true, 52, 2, false]);
    const pagedIds = [...firstPage.rows, ...secondPage.rows].map(row => row.id);
    assert.equal(new Set(pagedIds).size, 52);

    await as(bob);
    const bobGaps = await gaps();
    assert.deepEqual([gap(bobGaps, 'diffusion').record_count, gap(bobGaps, 'diffusion').status], [1, 'single']);
    assert.equal(gap(bobGaps, 'thin wall pressure vessels'), undefined);
    assert.ok(bobGaps.tags.includes('diffusion') && !bobGaps.tags.includes('thin wall pressure vessels'));
    const bobDetail = await detail('diffusion');
    assert.deepEqual([bobDetail.count, bobDetail.rows.map(row => row.id)], [1, [bobRecord]]);
    const foreignDetail = await detail('thin wall pressure vessels');
    assert.deepEqual([foreignDetail.count, foreignDetail.rows], [0, []]);
    await as(alice);
    assert.equal((await detail('diffusion')).count, 4);
  });

  await t.test('reassigns and voids Pattern membership with history and updated evidence counts', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260019_mistake_book_pattern_membership.sql', migrations), 'utf8'));
    await db.exec(await readFile(new URL('202612260020_mistake_book_reassign_new_pattern.sql', migrations), 'utf8'));
    const [patternA, patternB, patternC, bobPattern, r1, r2, o1, o2, o3, draft, stopped] =
      Array.from({ length: 11 }, () => randomUUID());
    await sql(`insert into mb_patterns (id,user_id,title,retired_at) values
      ($1,$5,'Member A',null), ($2,$5,'Member B',null), ($3,$5,'Member C',now()), ($4,$6,'Bob Member',null)`,
    [patternA, patternB, patternC, bobPattern, alice, bob]);
    await sql(`insert into mb_records (id,user_id,captured_text,published_at,kind)
      values ($1,$3,'Membership record one',now(),'problem'), ($2,$3,'Membership record two',now(),'problem')`,
    [r1, r2, alice]);
    await sql(`insert into mb_occurrences
      (id,user_id,record_id,observed_at,wrong_step,evidence,category,cause,correction,pattern_id,confirmed_at,voided_at)
      values
        ($1,$6,$7,now(),'Occurrence one','Evidence one','reasoning_error','Cause one','Correction one',$9,now(),null),
        ($2,$6,$7,now(),'Occurrence two','Evidence two','execution_error','Cause two','Correction two',$10,now(),null),
        ($3,$6,$8,now(),'Occurrence three','Evidence three','condition_omission','Cause three','Correction three',$10,now(),null),
        ($4,$6,$8,now(),'Draft occurrence','Draft evidence',null,null,null,null,null,null),
        ($5,$6,$8,now(),'Stopped occurrence','Stopped evidence','knowledge_gap','Cause stopped','Correction stopped',$9,now(),now())`,
    [o1, o2, o3, draft, stopped, alice, r1, r2, patternA, patternB]);
    await sql("update mb_records set workflow = 'complete' where id = $1", [r1]);

    await as(alice);
    const reassign = (id, revision, pattern) => sql('select * from mb_reassign_occurrence_pattern($1,$2,$3)', [id, revision, pattern]);
    const voidMembership = (id, revision) => sql('select * from mb_void_occurrence_pattern($1,$2)', [id, revision]);
    const catalog = async () => (await sql('select mb_pattern_catalog() as result'))[0].result;
    const counts = async id => (await catalog()).patterns.filter(pattern => pattern.id === id).map(pattern => pattern.direct_count);
    const evidence = async pattern => (await sql('select mb_search_pattern_evidence($1,$2::jsonb,$3,$4) as result',
      [pattern, '{}', null, null]))[0].result;
    const history = id => sql(`select action, previous_pattern_id, new_pattern_id, created_at
      from mb_pattern_membership_history where user_id = $1 and occurrence_id = $2 order by created_at, id`, [alice, id]);
    const diagnosis = async () => (await sql('select mb_record_diagnosis($1) as result', [r1]))[0].result;

    assert.deepEqual([(await counts(patternA))[0], (await counts(patternB))[0]], [1, 2]);
    const movedRows = await reassign(o1, 1, patternB);
    assert.equal(movedRows.length, 1);
    const moved = movedRows[0];
    assert.equal(moved.id, o1);
    assert.equal(moved.pattern_id, patternB);
    assert.equal(moved.membership_voided_at, null);
    assert.equal(moved.wrong_step, 'Occurrence one');
    assert.equal(moved.cause, 'Cause one');
    assert.ok(moved.confirmed_at);
    assert.ok(moved.revision > 1);
    assert.deepEqual(await counts(patternA), [0]);
    assert.deepEqual(await counts(patternB), [3]);
    assert.deepEqual(await evidence(patternA), { rows: [], count: 0, total: 0, hasMore: false });
    assert.equal((await evidence(patternB)).total, 3);
    const firstHistory = await history(o1);
    assert.equal(firstHistory.length, 1);
    assert.deepEqual([firstHistory[0].action, firstHistory[0].previous_pattern_id, firstHistory[0].new_pattern_id], ['reassign', patternA, patternB]);
    assert.ok(firstHistory[0].created_at);
    const movedDiagnosis = await diagnosis();
    const movedOccurrence = movedDiagnosis.occurrences.find(item => item.id === o1);
    assert.equal(movedOccurrence.pattern_id, patternB);
    assert.deepEqual(movedOccurrence.membership_history.map(entry => [entry.action, entry.previous_pattern_title, entry.new_pattern_title]),
      [['reassign', 'Member A', 'Member B']]);

    await assert.rejects(reassign(o1, 1, patternB), { code: 'P0001' });
    await assert.rejects(reassign(o2, 1, patternB), { code: '22023' });
    await assert.rejects(reassign(o2, 1, patternC), { code: 'P0002' });
    await assert.rejects(reassign(o2, 1, bobPattern), { code: 'P0002' });
    await assert.rejects(reassign(o2, 1, null), { code: '22023' });
    await assert.rejects(reassign(draft, 1, patternB), { code: '22023' });
    await assert.rejects(reassign(stopped, 1, patternB), { code: '22023' });
    await assert.rejects(voidMembership(draft, 1), { code: '22023' });
    await assert.rejects(voidMembership(stopped, 1), { code: '22023' });
    await assert.rejects(voidMembership(o1, 1), { code: 'P0001' });

    const voidedRows = await voidMembership(o1, moved.revision);
    const voided = voidedRows[0];
    assert.equal(voided.id, o1);
    assert.equal(voided.pattern_id, patternB);
    assert.ok(voided.membership_voided_at);
    assert.equal(voided.voided_at, null);
    assert.ok(voided.confirmed_at);
    assert.equal(voided.wrong_step, 'Occurrence one');
    assert.ok(voided.revision > moved.revision);
    assert.deepEqual(await counts(patternA), [0]);
    assert.deepEqual(await counts(patternB), [2]);
    const remainingEvidence = await evidence(patternB);
    assert.equal(remainingEvidence.total, 2);
    assert.deepEqual(remainingEvidence.rows.map(row => row.id).sort(), [o2, o3].sort());
    const secondHistory = await history(o1);
    assert.equal(secondHistory.length, 2);
    assert.deepEqual([secondHistory[1].action, secondHistory[1].previous_pattern_id, secondHistory[1].new_pattern_id], ['void', patternB, null]);
    const voidedDiagnosis = (await diagnosis()).occurrences.find(item => item.id === o1);
    assert.ok(voidedDiagnosis.membership_voided_at);
    assert.equal(voidedDiagnosis.pattern_id, patternB);
    assert.deepEqual(voidedDiagnosis.membership_history.map(entry => [entry.action, entry.previous_pattern_title, entry.new_pattern_title]),
      [['reassign', 'Member A', 'Member B'], ['void', 'Member B', null]]);

    const repeatedVoid = (await voidMembership(o1, voided.revision))[0];
    assert.equal(repeatedVoid.revision, voided.revision);
    assert.equal((await history(o1)).length, 2);

    const restoredRows = await reassign(o1, voided.revision, patternA);
    const restored = restoredRows[0];
    assert.equal(restored.pattern_id, patternA);
    assert.equal(restored.membership_voided_at, null);
    assert.deepEqual(await counts(patternA), [1]);
    assert.deepEqual(await counts(patternB), [2]);
    const thirdHistory = await history(o1);
    assert.equal(thirdHistory.length, 3);
    assert.deepEqual([thirdHistory[2].action, thirdHistory[2].previous_pattern_id, thirdHistory[2].new_pattern_id], ['reassign', patternB, patternA]);
    await assert.rejects(voidMembership(o1, voided.revision), { code: 'P0001' });

    const createAndReassign = (id, revision, title) =>
      sql('select * from mb_create_and_reassign_occurrence_pattern($1,$2,$3)', [id, revision, title]);
    const createdOccurrence = (await createAndReassign(o2, 1, '  Member D  '))[0];
    const newPatternId = createdOccurrence.pattern_id;
    assert.equal(createdOccurrence.id, o2);
    assert.ok(newPatternId && newPatternId !== patternB);
    assert.equal(createdOccurrence.membership_voided_at, null);
    assert.equal(createdOccurrence.wrong_step, 'Occurrence two');
    assert.ok(createdOccurrence.revision > 1);
    const [newPattern] = await sql('select id, user_id, title, shared_cause, rule, retired_at from mb_patterns where id = $1', [newPatternId]);
    assert.deepEqual([newPattern.id, newPattern.user_id, newPattern.title, newPattern.shared_cause, newPattern.rule, newPattern.retired_at],
      [newPatternId, alice, 'Member D', null, null, null]);
    assert.deepEqual(await counts(patternA), [1]);
    assert.deepEqual(await counts(patternB), [1]);
    assert.deepEqual(await counts(newPatternId), [1]);
    assert.deepEqual((await history(o2)).map(entry => [entry.action, entry.previous_pattern_id, entry.new_pattern_id]),
      [['reassign', patternB, newPatternId]]);
    const createdDiagnosis = (await diagnosis()).occurrences.find(item => item.id === o2);
    assert.deepEqual(createdDiagnosis.membership_history.map(entry => [entry.action, entry.previous_pattern_title, entry.new_pattern_title]),
      [['reassign', 'Member B', 'Member D']]);
    await assert.rejects(createAndReassign(o3, 1, 'MEMBER D'), { code: '23505' });
    assert.deepEqual((await sql('select pattern_id from mb_occurrences where id = $1', [o3]))[0], { pattern_id: patternB });
    assert.equal((await history(o3)).length, 0);
    await assert.rejects(createAndReassign(o3, 1, '   '), { code: '22023' });
    await assert.rejects(createAndReassign(o3, 1, 'x'.repeat(181)), { code: '22023' });
    await assert.rejects(createAndReassign(draft, 1, 'Member E'), { code: '22023' });
    await assert.rejects(createAndReassign(o2, 1, 'Member E'), { code: 'P0001' });
    assert.deepEqual(await sql("select id from mb_patterns where title in ('Member E', 'x')"), []);

    await as(bob);
    await assert.rejects(reassign(o1, restored.revision, patternB), { code: 'P0002' });
    await assert.rejects(voidMembership(o1, restored.revision), { code: 'P0002' });
    await assert.rejects(createAndReassign(o2, createdOccurrence.revision, 'Bob stole Pattern'), { code: 'P0002' });
    assert.deepEqual(await sql('select id from mb_pattern_membership_history'), []);
    assert.deepEqual(await sql('select id from mb_patterns where id = $1', [newPatternId]), []);
    const bobTitles = (await sql('select title from mb_patterns where user_id = $1', [bob])).map(row => row.title);
    assert.ok(bobTitles.includes('Bob Member') && !bobTitles.includes('Member A') && !bobTitles.includes('Member B'));
    await as(alice);
    assert.equal((await history(o1)).length, 3);
    assert.deepEqual([(await counts(patternA))[0], (await counts(patternB))[0], (await counts(newPatternId))[0]], [1, 1, 1]);
  });

  await t.test('review history upgrades the writer-owned command as a non-superuser', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612260021_mistake_book_review.sql', migrations), 'utf8'));
    // Model a migration role that administers the writer but does not inherit it.
    await db.exec(`create role review_migrator nosuperuser inherit;
      grant mb_record_writer to review_migrator with admin true, inherit false, set false;
      grant usage, create on schema public, mb_private to review_migrator;
      grant usage on schema auth to review_migrator;
      grant references on auth.users, mb_records, mb_patterns, mb_occurrences to review_migrator;
      grant select on mb_records, mb_patterns, mb_occurrences, mb_years, mb_courses to review_migrator;
      grant trigger on mb_occurrences to review_migrator;
      grant update (observed_at) on mb_occurrences to review_migrator with grant option;
      alter table mb_review_attempts owner to review_migrator;
      alter view mb_private.reviewable_targets owner to review_migrator;
      set role review_migrator;`);
    const writerRights = async () => (await sql(`select pg_get_userbyid(proowner) as owner, prosecdef,
      pg_has_role(current_user, proowner, 'USAGE') as inherited, proacl::text as acl
      from pg_proc where pronamespace = 'mb_private'::regnamespace and proname = 'write_occurrence'`))[0];
    const before = await writerRights();
    assert.equal(before.owner, 'mb_record_writer');
    assert.equal(before.inherited, false);
    const [command] = await sql(`select pg_get_functiondef(oid) as definition from pg_proc
      where pronamespace = 'mb_private'::regnamespace and proname = 'write_occurrence'`);
    await assert.rejects(db.exec(command.definition), { code: '42501', message: /must be owner of function write_occurrence/ });
    await db.exec(await readFile(new URL('202612260022_mistake_book_review_history.sql', migrations), 'utf8'));
    assert.deepEqual(await writerRights(), before);
  });

  await t.test('evidence upgrade preserves historical text and attachment roles', async () => {
    const record = randomUUID();
    await as(alice);
    await sql("select mb_create_record($1, 'Legacy question')", [record]);
    await sql("select mb_save_record_draft($1, 1, null, null, 'Legacy solution')", [record]);
    await db.exec('reset role');
    const attachments = () => sql('select id, user_id, record_id, attachment_role, state from mb_files order by user_id, id');
    const before = await attachments();
    assert.ok(before.some(row => row.attachment_role === 'question'));
    await db.exec(await readFile(new URL('202612270023_mistake_book_original_work.sql', migrations), 'utf8'));
    assert.deepEqual(await attachments(), before);
    assert.deepEqual(await sql('select original_work_md, corrected_solution_md from mb_records where id = $1', [record]),
      [{ original_work_md: null, corrected_solution_md: 'Legacy solution' }]);
    await as(null);
    await assert.rejects(sql("select mb_review_evidence($1, 'answer')", [randomUUID()]), { code: '42501' });
  });

  await t.test('AI approval is owner scoped, detects attachment role drift and preserves review and Pattern state', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612280024_mistake_ai_diagnosis.sql', migrations), 'utf8'));
    await db.exec(await readFile(new URL('202612310025_mistake_ai_providers.sql', migrations), 'utf8'));
    await db.exec(await readFile(new URL('202612310026_mistake_optional_pattern.sql', migrations), 'utf8'));
    const [image] = await sql(`select id, record_id, attachment_role from mb_files where user_id = $1
      and state = 'ready' and attachment_role in ('question','attempt','solution') and record_id is not null limit 1`, [alice]);
    assert.ok(image);
    const context = async (record, target = null) => (await sql('select mb_ai_context($1,$2) as result', [record, target]))[0].result;
    const ticket = (record, scope) => ({
      record, revision: scope.revision, attachment_version: scope.attachment_version,
      target: scope.occurrence?.id ?? null, target_revision: scope.occurrence?.revision ?? null,
      request: randomUUID(), model: 'gpt-5-mini', generated_at: new Date().toISOString(),
    });
    const approve = async (proposal, fields, owner = alice) => {
      await db.exec('reset role');
      return db.transaction(async tx => {
        await tx.exec('set local role service_role');
        return (await tx.query('select mb_apply_ai_diagnosis($1,$2,$3) as result', [owner, proposal, fields])).rows[0].result;
      });
    };
    await as(bob);
    assert.equal(await context(image.record_id), null);
    await as(alice);
    const stale = ticket(image.record_id, await context(image.record_id));
    await assert.rejects(sql('select mb_apply_ai_diagnosis($1,$2,$3)', [alice, stale, { cause: 'Analysis' }]), { code: '42501' });
    await sql('select mb_edit_record_image($1,$2,null,null)', [image.id, image.attachment_role === 'solution' ? 'attempt' : 'solution']);
    const changed = await context(image.record_id);
    assert.equal(changed.revision, stale.revision);
    assert.notEqual(changed.attachment_version, stale.attachment_version);
    await assert.rejects(approve(stale, { cause: 'Analysis' }), { code: '40001' });
    assert.deepEqual(await sql('select * from mb_ai_diagnosis_acceptances'), []);

    const scope = ticket(image.record_id, changed);
    await assert.rejects(approve(scope, { cause: 'Analysis' }, bob), { code: 'P0001', message: 'Record not found' });
    const protectedState = async () => (await sql(`select jsonb_build_array(
      (select jsonb_agg(to_jsonb(t) order by t.kind,t.target_id) from mb_review_targets t),
      (select jsonb_agg(to_jsonb(p) order by p.id) from mb_patterns p),
      (select jsonb_agg(to_jsonb(f) order by f.id) from mb_files f)
    ) as result`))[0].result;
    const before = await protectedState();
    const result = await approve(scope, { cause: 'Edited AI cause', category: 'reasoning_error' });
    assert.equal(result.id, image.record_id);
    assert.deepEqual(await approve(scope, { cause: 'Edited AI cause', category: 'reasoning_error' }), result);
    await assert.rejects(approve(scope, { cause: 'Changed after approval' }), { code: '23505' });
    const [saved] = await sql('select cause, category, confirmed_at, pattern_id from mb_occurrences where id = $1', [scope.request]);
    assert.deepEqual(saved, { cause: 'Edited AI cause', category: 'reasoning_error', confirmed_at: null, pattern_id: null });
    assert.deepEqual(await protectedState(), before);
    await as(alice);
    assert.equal((await sql('select model from mb_ai_diagnosis_acceptances'))[0].model, 'gpt-5-mini');
    const next = ticket(image.record_id, await context(image.record_id, scope.request));
    await sql('select mb_save_record_draft($1,$2,null,$3,null,null)', [image.record_id, next.revision, 'New question text']);
    await assert.rejects(approve(next, { cause: 'Outdated' }), { code: 'P0001' });
    await as(alice);
    const [confirmed] = await sql(`select id, record_id, category, confirmed_at from mb_occurrences
      where user_id = $1 and confirmed_at is not null and voided_at is null limit 1`, [alice]);
    assert.ok(confirmed);
    const toCorrect = ticket(confirmed.record_id, await context(confirmed.record_id, confirmed.id));
    await db.exec('reset role');
    const beforeCorrection = await protectedState();
    await approve({ ...toCorrect, provider: 'deepseek', model: 'deepseek-flash' }, { cause: 'Reviewed AI correction' });
    assert.deepEqual(await sql('select provider, model from mb_ai_diagnosis_acceptances where request_id = $1', [toCorrect.request]),
      [{ provider: 'deepseek', model: 'deepseek-flash' }]);
    assert.deepEqual(await protectedState(), beforeCorrection);
    const [corrected] = await sql('select cause, category, confirmed_at from mb_occurrences where id = $1', [confirmed.id]);
    assert.equal(corrected.cause, 'Reviewed AI correction');
    assert.equal(corrected.category, confirmed.category);
    assert.deepEqual(corrected.confirmed_at, confirmed.confirmed_at);
    await as(bob);
    assert.deepEqual(await sql('select * from mb_ai_diagnosis_acceptances'), []);

    await as(alice);
    const independentRecord = randomUUID(), independent = randomUUID();
    await sql('select mb_create_record($1,$2)', [independentRecord, 'An isolated calculation error']);
    const diagnosis = { wrong_step: 'Mixed signs', evidence: 'Original calculation', cause: 'Reversed the sign',
      correction: 'Keep the negative sign', category: 'execution_error' };
    await sql(`select mb_write_occurrence($1,1,$2,null,$3,'confirm',$4,'[]',null,null,null)`,
      [independentRecord, independent, randomUUID(), diagnosis]);
    const [unassigned] = await sql('select pattern_id, confirmed_at, revision from mb_occurrences where id = $1', [independent]);
    assert.equal(unassigned.pattern_id, null);
    assert.ok(unassigned.confirmed_at);
    await sql('select mb_void_occurrence_pattern($1,$2)', [independent, unassigned.revision]);
    const [assigned] = await sql('select (mb_create_and_reassign_occurrence_pattern($1,$2,$3)).pattern_id as id',
      [independent, unassigned.revision, 'Later Pattern assignment']);
    assert.ok(assigned.id);
    assert.deepEqual(await sql('select previous_pattern_id, new_pattern_id from mb_pattern_membership_history where occurrence_id = $1',
      [independent]), [{ previous_pattern_id: null, new_pattern_id: assigned.id }]);
  });

  await t.test('record deletion is owner scoped and retryable and sends its attachments through Storage cleanup', async () => {
    await db.exec('reset role');
    await db.exec(await readFile(new URL('202612310027_mistake_record_delete.sql', migrations), 'utf8'));
    const [record] = await sql(`select r.id, r.revision from mb_records r
      where r.user_id = $1 and r.published_at is not null and exists (
        select 1 from mb_files f where f.user_id = r.user_id and f.record_id = r.id and f.state = 'ready'
      ) limit 1`, [alice]);
    assert.ok(record);
    const remove = revision => sql('select mb_delete_record($1,$2) as id', [record.id, revision]);
    await as(bob);
    await assert.rejects(remove(record.revision), /Record not found/);
    assert.deepEqual(await sql('select * from mb_deleted_record_files()'), []);
    await as(alice);
    const files = await sql(`select id, object_key from mb_files where record_id = $1 and state = 'ready'
      and not exists (select 1 from mb_documents d where d.user_id = mb_files.user_id and d.file_id = mb_files.id)`, [record.id]);
    assert.ok(files.length);
    await assert.rejects(remove(record.revision + 1), /Record revision conflict/);
    assert.deepEqual(await remove(record.revision), [{ id: record.id }]);
    assert.deepEqual(await remove(record.revision), [{ id: record.id }]);
    assert.deepEqual(await sql('select id from mb_records where id = $1', [record.id]), []);
    await assert.rejects(sql('select mb_create_record($1,$2)', [record.id, 'Capture retry']), /capture was deleted/i);
    for (const { id, object_key } of files) {
      const pending = await sql('select * from mb_deleted_record_files()');
      assert.ok(pending.some(file => file.id === id));
      await as(alice, 'object.delete_many');
      await sql("delete from storage.objects where bucket_id = 'mistake-book' and name = $1", [object_key]);
      assert.equal((await command('finish_file_delete', id)).state, 'deleted');
      assert.equal((await sql('select * from mb_deleted_record_files()')).some(file => file.id === id), false);
    }

    await db.exec('reset role');
    const [example] = await sql(`select r.id as record_id, r.revision as record_revision, o.id as occurrence_id,
      o.revision as occurrence_revision, o.pattern_id from mb_occurrences o
      join mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
      join mb_patterns p on (p.user_id, p.id) = (o.user_id, o.pattern_id)
      where r.user_id = $1 and p.title = 'Later Pattern assignment'`, [alice]);
    const snapshotInput = { example_id: example.occurrence_id, example_revision: example.occurrence_revision,
      example_record_revision: example.record_revision, answer: 'Evidence belonging to the deleted record' };
    const session = randomUUID();
    for (const [kind, target] of [['pattern', example.pattern_id], ['occurrence', example.occurrence_id]]) {
      await sql(`insert into mb_review_attempts
        (user_id, request_id, session_id, kind, target_id, attempt_no, mode, rating, submitted_at, input, result)
        values ($1,$2,$3,$4,$5,1,'practice','Familiar',now(),$6,'{}')`, [alice, randomUUID(), session, kind, target, snapshotInput]);
    }
    await as(alice);
    await sql('select mb_delete_record($1,$2)', [example.record_id, example.record_revision]);
    assert.deepEqual(await sql('select kind, rating, material, input from mb_review_attempts where session_id = $1', [session]),
      [{ kind: 'pattern', rating: 'Familiar', material: { record_deleted: true }, input: {} }]);
    assert.deepEqual(await sql('select id from mb_patterns where id = $1', [example.pattern_id]), [{ id: example.pattern_id }]);
  });
});

test('attachment validation applies the image and PDF limits before upload', () => {
  for (const type of ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']) {
    const bytes = (type === 'application/pdf' ? 30 : 10) * 1024 * 1024;
    assert.equal(validateAttachment({ name: 'fixture', type, size: bytes }), null);
    assert.ok(validateAttachment({ name: 'fixture', type, size: bytes + 1 }));
  }
  assert.ok(validateAttachment({ name: 'bad.svg', type: 'image/svg+xml', size: 10 }));
  assert.ok(validateAttachment({ name: 'zero.png', type: 'image/png', size: 0 }));
});

test('raster validation rejects spoofed signatures and excessive dimensions before decoding', async () => {
  await validateImage(new Blob([png], { type: 'image/png' }));
  await assert.rejects(validateImage(new Blob([png], { type: 'image/jpeg' })), /image format/);
  await assert.rejects(validateImage(new Blob(['<svg onload="alert(1)" />'], { type: 'image/png' })), /image format/);
  const widePng = Buffer.from(png);
  widePng.writeUInt32BE(8193, 16);
  await assert.rejects(validateImage(new Blob([widePng], { type: 'image/png' })), /pixels/);
  const largePng = Buffer.from(png);
  largePng.writeUInt32BE(5000, 16);
  largePng.writeUInt32BE(5000, 20);
  await assert.rejects(validateImage(new Blob([largePng], { type: 'image/png' })), /megapixels/);
});

test('web file client reconciles lost upload and deletion replies with the initiating session', async () => {
  const id = randomUUID();
  const key = `${alice}/${id}/original.png`;
  const blob = new Blob(['fixture'], { type: 'image/png' });
  const signal = new AbortController().signal;
  const file = {
    id, user_id: alice, object_key: key, media_type: blob.type,
    state: 'pending', expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  let sessionUser = alice;
  let objectExists = false;
  let uploads = 0;
  let removals = 0;

  const accountHeader = (name, value) => assert.deepEqual([name, value], ['Authorization', 'Bearer alice']);
  const client = {
    auth: {
      async getSession() {
        return { data: { session: { user: { id: sessionUser }, access_token: 'alice' } }, error: null };
      },
    },
    rpc(name, params) {
      assert.equal(params.p_id, id);
      return {
        single() { return this; },
        setHeader(header, value) { accountHeader(header, value); return this; },
        async abortSignal(boundSignal) {
          assert.equal(boundSignal, signal);
          if (name === 'mb_reserve_file') {
            assert.equal(params.p_expected_bytes, blob.size);
            assert.equal(params.p_media_type, blob.type);
          } else if (name === 'mb_finalize_file' && objectExists) {
            file.state = 'ready';
          } else if (name === 'mb_begin_file_delete') {
            file.state = 'deleting';
          } else if (name === 'mb_finish_file_delete' && !objectExists) {
            file.state = 'deleted';
          }
          return { data: { ...file }, error: null };
        },
      };
    },
    storage: {
      from(name) {
        assert.equal(name, bucket);
        return {
          setHeader(header, value) { accountHeader(header, value); return this; },
          async upload(path, body, options) {
            assert.equal(path, key);
            assert.equal(body, blob);
            assert.equal(options.upsert, false);
            uploads += 1;
            objectExists = true;
            return { error: new Error('Upload acknowledgement lost') };
          },
          async remove(paths) {
            assert.deepEqual(paths, [key]);
            removals += 1;
            if (removals === 1) return { error: new Error('Storage temporarily unavailable') };
            objectExists = false;
            return { error: new Error('Delete acknowledgement lost') };
          },
        };
      },
    },
  };

  const api = createMistakeFilesApi(client, alice);
  const upload = { id, purpose: 'record_image', blob };
  assert.equal((await api.upload(upload, signal)).state, 'ready');
  assert.equal((await api.upload(upload, signal)).state, 'ready');
  assert.equal(uploads, 1);

  await assert.rejects(api.remove(id, signal), /Storage temporarily unavailable/);
  assert.equal(file.state, 'deleting');
  assert.equal((await api.remove(id, signal)).state, 'deleted');
  assert.equal(removals, 2);

  sessionUser = bob;
  await assert.rejects(api.upload(upload, signal), /Account changed/);
  assert.equal(uploads, 1);
});
