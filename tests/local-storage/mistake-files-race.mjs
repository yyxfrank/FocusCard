import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { png, smallPdfWithPadding } from './file-fixtures.mjs';
import { createDownloadHandler } from '../../supabase/functions/mistake-file-download/handler.mjs';

const { StorageClient } = createRequire(new URL('../../focuscards-web/package.json', import.meta.url))('@supabase/storage-js');

const database = new URL(process.env.FOCUSCARD_STORAGE_TEST_DB ?? '');
const storage = new URL(process.env.FOCUSCARD_STORAGE_TEST_URL ?? '');
const secret = process.env.FOCUSCARD_STORAGE_TEST_JWT_SECRET;
const psql = process.env.FOCUSCARD_STORAGE_TEST_PSQL ?? 'psql';
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.pathname, '/focuscard_storage_test');
assert.equal(storage.origin, `http://127.0.0.1:${storage.port}`);
assert.ok(secret?.length >= 32, 'Use the disposable Storage server’s JWT secret');

const cli = ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '-v', 'ON_ERROR_STOP=1', '--dbname', database.href];
const exec = promisify(execFile);
const sql = async statement => (await exec(psql, [...cli, '-c', statement], { timeout: 20_000 })).stdout.trim();
const owner = randomUUID();
const foreignUser = randomUUID();
const bucket = 'mistake-book';
const limit = 8 * 1024 * 1024;

function jwt(role, user = owner) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ role, sub: user ?? undefined, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600 }),
  ].join('.');
  return input + '.' + createHmac('sha256', secret).update(input).digest('base64url');
}

function request(path, { role = 'authenticated', method = 'GET', headers, body } = {}) {
  return fetch(new URL(path, storage), {
    method, body, headers: { Authorization: `Bearer ${jwt(role)}`, ...headers },
    signal: AbortSignal.timeout(20_000),
  });
}

async function expectStatus(response, status) {
  const text = await response.text();
  assert.equal(response.status, status, text);
}

function command(name, args) {
  // Authentication and the app RPC use the same owner claim as the Storage request.
  return sql(`begin;
    set local role authenticated;
    set local request.jwt.claim.sub = '${owner}';
    select row_to_json(f) from public.mb_${name}(${args}) f;
    commit;`).then(JSON.parse);
}

function startCommand(name, args) {
  const session = spawn(psql, cli, { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(session, 'exit');
  const lines = createInterface({ input: session.stdout });
  const output = [];
  const done = (async () => {
    for await (const line of lines) if (line.trim()) output.push(line.trim());
    const [code] = await exited;
    assert.equal(code, 0, `mb_${name} must succeed`);
    return JSON.parse(output.at(-1));
  })();
  done.catch(() => {});
  session.stdin.end(`begin;
    set local role authenticated;
    set local request.jwt.claim.sub = '${owner}';
    select row_to_json(f) from public.mb_${name}(${args}) f;
    commit;\n`);
  return { done, stop: () => session.kill() };
}

function reserve() {
  return command('reserve_file', `'${randomUUID()}'::uuid, 'record_image', 'image/png', ${png.length}`);
}

function upload(file, checkpoint) {
  const headers = { 'Content-Type': 'image/png', 'x-upsert': 'false' };
  if (checkpoint) {
    headers['x-metadata'] = Buffer.from(JSON.stringify({ checkpoint })).toString('base64');
  }
  return request(`/object/${bucket}/${file.object_key}`, { method: 'POST', headers, body: png });
}

function removeObject(file) {
  return request(`/object/${bucket}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: [file.object_key] }),
  });
}

async function holdLock(key) {
  const session = spawn(psql, cli, { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(session, 'exit');
  const lines = createInterface({ input: session.stdout });
  session.stdin.write(`begin;\nselect pg_advisory_xact_lock(${key});\nselect pg_backend_pid();\n`);
  const pid = await Promise.race([
    (async () => {
      for await (const line of lines) if (/^\d+$/.test(line)) return Number(line);
    })(),
    wait(5000, undefined, { ref: false }),
  ]);
  if (!pid) session.kill();
  assert.ok(pid, 'The checkpoint transaction must hold the advisory lock');
  return { pid, release: () => { session.stdin.end('commit;\n'); return exited; } };
}

async function blockedBy(pid) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const waiter = await sql(`select pid from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`);
    if (waiter) return Number(waiter);
    await wait(50);
  }
  assert.fail(`No concurrent database session blocked by PID ${pid}`);
}

test('Mistake Book Storage HTTP lifecycle', async t => {
  assert.equal(await sql("select to_regclass('public.mb_files') is null and not exists (select 1 from storage.objects)"),
    't', 'Use a fresh database with Storage initialized');
  await sql(`create schema if not exists auth;
    create table if not exists auth.users(id uuid primary key);
    create or replace function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;
    insert into auth.users values ('${owner}'), ('${foreignUser}');`);
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  for (const id of ['202612230001_mistake_book_foundation', '202612230002_mistake_book_record_commands',
    '202612250001_mistake_book_private_files', '202612250002_mistake_book_file_write_lock',
    '202612250003_mistake_book_file_read_operations', '202612250004_mistake_book_file_download_proxy']) {
    await sql(await readFile(new URL(id + '.sql', migrations), 'utf8'));
  }

  await expectStatus(await request('/bucket', {
    role: 'service_role', method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: limit,
      allowed_mime_types: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] }),
  }), 200);

  await sql(`insert into mb_private.file_settings(quota_bytes, max_pending) values (${3 * limit}, 3);
    create schema storage_race_test;
    create function storage_race_test.pause_metadata_write()
      returns trigger language plpgsql as $$
    begin
      -- Let authenticated permission probes finish. Pause the privileged
      -- INSERT from the real Storage request in its committing transaction.
      if current_user <> 'authenticated' and new.user_metadata->>'checkpoint' = tg_argv[0] then
        perform pg_advisory_xact_lock(tg_argv[1]::bigint);
      end if;
      return new;
    end;
    $$;
    create trigger aa_test_before_write_lock before insert on storage.objects
      for each row when (new.bucket_id = '${bucket}')
      execute function storage_race_test.pause_metadata_write('before', '91231');
    create trigger zz_test_after_write_lock before insert on storage.objects
      for each row when (new.bucket_id = '${bucket}')
      execute function storage_race_test.pause_metadata_write('after', '91232');`);

  await t.test('deletion can tombstone before an authorized Storage request reaches the trigger', async () => {
    const file = await reserve();
    const gate = await holdLock(91231);
    const response = upload(file, 'before');
    try {
      await blockedBy(gate.pid);
      const deleting = await command('begin_file_delete', `'${file.id}'`);
      assert.equal(deleting.charged_bytes, limit);
      const tombstone = await command('finish_file_delete', `'${file.id}'`);
      assert.equal(tombstone.state, 'deleted');
      assert.equal(tombstone.charged_bytes, 0);
    } finally {
      await gate.release();
    }
    const rejected = await response;
    assert.equal(rejected.ok, false);
    const error = await rejected.json();
    assert.equal(error.code, 'AccessDenied');
    assert.equal(error.message, 'No pending reservation for this object');
    assert.equal(await sql(`select count(*) from storage.objects where bucket_id = '${bucket}' and name = '${file.object_key}'`), '0');
    assert.equal((await command('finish_file_delete', `'${file.id}'`)).state, 'deleted');
  });

  await t.test('deletion waits for a Storage metadata write and retains the charge until removal', async () => {
    const file = await reserve();
    const gate = await holdLock(91232);
    const response = upload(file, 'after');
    let deferredDelete;
    try {
      const writerPid = await blockedBy(gate.pid);
      deferredDelete = command('begin_file_delete', `'${file.id}'`);
      await blockedBy(writerPid);
    } finally {
      await gate.release();
    }
    await expectStatus(await response, 200);
    const deleting = await deferredDelete;
    assert.equal(deleting.state, 'deleting');
    assert.equal(deleting.charged_bytes, limit);
    assert.deepEqual(await command('finish_file_delete', `'${file.id}'`), deleting);
    await expectStatus(await removeObject(file), 200);
    const tombstone = await command('finish_file_delete', `'${file.id}'`);
    assert.equal(tombstone.charged_bytes, 0);
    assert.deepEqual(await command('begin_file_delete', `'${file.id}'`), tombstone);
    assert.deepEqual(await command('finish_file_delete', `'${file.id}'`), tombstone);
  });

  await t.test('upload trigger blocked by deletion lock rejects the write after deletion commits', async t => {
    const file = await reserve();
    await sql(`create function storage_race_test.pause_pending_delete()
      returns trigger language plpgsql as $$
    begin
      perform pg_advisory_xact_lock(tg_argv[0]::bigint);
      return new;
    end;
    $$;
    create trigger aa_test_pause_pending_delete before update on public.mb_files
      for each row when (
        old.user_id = '${owner}'::uuid and old.id = '${file.id}'::uuid
        and old.state = 'pending' and new.state = 'deleting'
      )
      execute function storage_race_test.pause_pending_delete('91233');`);
    t.after(async () => {
      await sql(`drop trigger if exists aa_test_pause_pending_delete on public.mb_files;
        drop function if exists storage_race_test.pause_pending_delete();`);
    });

    const gate = await holdLock(91233);
    const deletion = startCommand('begin_file_delete', `'${file.id}'`);
    let uploadResponse;
    try {
      try {
        // The deletion RPC has taken FOR UPDATE and is paused before its UPDATE commits.
        const deletePid = await blockedBy(gate.pid);
        uploadResponse = upload(file);
        // The Storage trigger must now wait for FOR SHARE on the same pending row.
        await blockedBy(deletePid);
      } finally {
        await gate.release();
      }
      const deleting = await deletion.done;
      assert.equal(deleting.state, 'deleting');
      assert.equal(deleting.charged_bytes, limit);
      const rejected = await uploadResponse;
      assert.equal(rejected.ok, false);
      const error = await rejected.json();
      assert.equal(error.code, 'AccessDenied');
      assert.equal(error.message, 'No pending reservation for this object');
      assert.equal(await sql(`select count(*) from storage.objects where bucket_id = '${bucket}' and name = '${file.object_key}'`), '0');
    } finally {
      deletion.stop();
      if (uploadResponse) await uploadResponse.catch(() => {});
    }
  });

  await t.test('lost acknowledgements recover by UUID and unfinished Storage writes stay unavailable', async () => {
    const file = await reserve();
    assert.equal((await command('finalize_file', `'${file.id}'`)).state, 'pending');
    await expectStatus(await upload(file), 200);
    // The service committed, but the application did not process the upload reply.
    const ready = await command('finalize_file', `'${file.id}'`);
    assert.equal(ready.state, 'ready');
    assert.equal(ready.charged_bytes, png.length);
    assert.deepEqual(await command('finalize_file', `'${file.id}'`), ready);
    await command('begin_file_delete', `'${file.id}'`);
    await expectStatus(await removeObject(file), 200);
    // The caller likewise recovers by re-running finalization after the delete reply is lost.
    assert.equal((await command('finish_file_delete', `'${file.id}'`)).state, 'deleted');
  });

  await t.test('the proxy alone serves ready PNG and PDF bytes and revokes identical URLs', async () => {
    // The standalone Storage fixture has no Auth or PostgREST gateways.
    // Supply their local equivalents and use real PostgreSQL and HTTP Storage.
    const token = jwt('authenticated');
    const proxy = createDownloadHandler({
      url: storage.origin, publicKey: 'local', secretKey: jwt('service_role', null),
    }, async (input, options) => {
      const target = new URL(input);
      if (target.pathname.startsWith('/storage/v1/')) {
        target.pathname = target.pathname.slice('/storage/v1'.length);
        return fetch(target, options);
      }
      if (options.headers.authorization !== `Bearer ${token}`) return new Response(null, { status: 401 });
      if (target.pathname === '/auth/v1/user') return Response.json({ id: owner, role: 'authenticated' });
      assert.equal(target.pathname, '/rest/v1/rpc/mb_resolve_file_download');
      const { p_id } = JSON.parse(options.body);
      assert.match(p_id, /^[0-9a-f-]{36}$/);
      const resolved = await sql(`begin;
        set local role authenticated;
        set local request.jwt.claim.sub = '${owner}';
        select row_to_json(f) from public.mb_resolve_file_download('${p_id}') f;
        commit;`);
      return Response.json(resolved ? [JSON.parse(resolved)] : []);
    });
    const ownerBucket = new StorageClient(storage.origin, { Authorization: `Bearer ${jwt('authenticated')}` }).from(bucket);
    const foreignBucket = new StorageClient(storage.origin,
      { Authorization: `Bearer ${jwt('authenticated', foreignUser)}` }).from(bucket);
    const signedOutBucket = new StorageClient(storage.origin,
      { Authorization: `Bearer ${jwt('anon', null)}` }).from(bucket);
    const pdf = smallPdfWithPadding();
    assert.ok(pdf.size > 6 * 1024 * 1024);

    for (const [purpose, blob] of [['record_image', new Blob([png], { type: 'image/png' })], ['library_document', pdf]]) {
      const id = `'${randomUUID()}'`;
      const { object_key: key } = await command('reserve_file', `${id}, '${purpose}', '${blob.type}', ${blob.size}`);
      assert.ifError((await ownerBucket.upload(key, blob, { upsert: false })).error);
      assert.ok((await ownerBucket.info(key)).error, 'Pending metadata is private');
      assert.ok((await ownerBucket.download(key)).error, 'Pending bytes are private');
      const ready = await command('finalize_file', id);
      assert.equal(ready.state, 'ready');
      assert.equal(ready.charged_bytes, blob.size);

      const read = (method = 'GET', extra = {}) => proxy(new Request(
        `${storage.origin}/mistake-file-download/${ready.id}`,
        { method, headers: { Authorization: `Bearer ${token}`, ...extra } },
      ));
      const info = await read('HEAD');
      assert.equal(info.status, 200);
      assert.equal(Number(info.headers.get('content-length')), blob.size);
      assert.equal(info.headers.get('content-type'), blob.type);
      for (const direct of [ownerBucket, foreignBucket, signedOutBucket]) {
        assert.ok((await direct.info(key)).error, 'Direct metadata is denied');
        assert.ok((await direct.download(key)).error, 'Direct Storage downloads are denied');
      }
      const listing = await ownerBucket.list(owner);
      assert.ifError(listing.error);
      assert.deepEqual(listing.data, []);
      assert.ok((await ownerBucket.createSignedUrl(key, 60)).error, 'Download signing is denied');

      const directDelete = await ownerBucket.remove([key]);
      if (!directDelete.error) assert.deepEqual(directDelete.data, []);
      const downloaded = await read();
      assert.equal(downloaded.status, 200);
      assert.ok(Buffer.from(await downloaded.arrayBuffer()).equals(Buffer.from(await blob.arrayBuffer())),
        'Owner download after the denied direct delete must match the upload exactly');
      const partial = await read('GET', { Range: 'bytes=0-7' });
      assert.equal(partial.status, 206);
      assert.deepEqual(await partial.arrayBuffer(), await blob.slice(0, 8).arrayBuffer());

      assert.equal((await command('begin_file_delete', id)).state, 'deleting');
      assert.equal((await read()).status, 404);
      assert.equal((await read('HEAD')).status, 404);
      assert.equal((await read('GET', { Range: 'bytes=0-7' })).status, 404);
      assert.ok((await ownerBucket.info(key)).error, 'Deleting metadata is private');
      assert.ok((await ownerBucket.download(key)).error, 'Previously downloaded bytes are private while deleting');
      assert.ifError((await ownerBucket.remove([key])).error);
      assert.equal((await command('finish_file_delete', id)).state, 'deleted');
    }
  });
});
