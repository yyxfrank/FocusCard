import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createMistakeFilesApi, validateAttachment } from '../focuscards-web/src/lib/mistakeBook/files.js';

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
    '202612250001_mistake_book_private_files', '202612250002_mistake_book_file_write_lock',
    '202612250003_mistake_book_file_read_operations', '202612250004_mistake_book_file_download_proxy',
    '202612260001_mistake_book_record_attachments']) {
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
