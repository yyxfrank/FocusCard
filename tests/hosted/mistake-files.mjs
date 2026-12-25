import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:https';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { png, smallPdfWithPadding } from '../local-storage/file-fixtures.mjs';

const { createClient } = createRequire(new URL('../../focuscards-web/package.json', import.meta.url))('@supabase/supabase-js');
const stageRef = 'tbyyaudfhsrsiqulzuvb';
const stageUrl = `https://${stageRef}.supabase.co`;
const bucketName = 'mistake-book';
const bucketBytes = 30 * 1024 * 1024;
const blob = new Blob([png], { type: 'image/png' });

if (process.env.FOCUSCARD_HOSTED_TEST_PROJECT !== stageRef
  || !process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY
  || !process.env.FOCUSCARD_STAGING_ADMIN_KEY) {
  throw new Error('Set the explicit staging ref and both staging keys in the test process environment.');
}

const storageResponse = new AsyncLocalStorage();
const sqlToken = process.env.FOCUSCARD_STAGING_SQL_TOKEN;
const fixtureSecrets = new Set([
  process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY, process.env.FOCUSCARD_STAGING_ADMIN_KEY, sqlToken,
].filter(Boolean));

const client = (key, transport = fetch) => createClient(stageUrl, key, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  global: { fetch: async (input, options) => {
    const { captured, infoCacheNonce } = storageResponse.getStore() ?? {};
    const url = new URL(input);
    // The SDK's info() has no query or fetch options in this version.
    if (infoCacheNonce && options?.method === 'GET' && url.origin === stageUrl
      && url.pathname.startsWith(`/storage/v1/object/info/${bucketName}/`)) {
      url.searchParams.set('cacheNonce', infoCacheNonce);
      input = url.href;
      options = { ...options, cache: 'no-store' };
    }
    const response = await transport(input, options);
    if (captured && url.pathname.startsWith('/storage/v1/')) {
      captured.status = response.status;
      captured.requestId = response.headers.get('sb-request-id');
      captured.cfCacheStatus = response.headers.get('cf-cache-status');
      captured.age = response.headers.get('age');
      captured.cacheNonce = url.searchParams.get('cacheNonce');
      captured.fetchCache = options?.cache ?? null;
      if (!response.ok) captured.body = await response.clone().text().catch(() => undefined);
    }
    return response;
  } },
});
const publicClient = transport => client(process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY, transport);
const admin = client(process.env.FOCUSCARD_STAGING_ADMIN_KEY);
const adminBucket = admin.storage.from(bucketName);

async function captureStorage(operation, { infoCacheNonce } = {}) {
  const response = {};
  // The SDK starts a download when its builder is awaited.
  const result = await storageResponse.run({ captured: response, infoCacheNonce }, async () => operation());
  return { ...result, response };
}

function redact(text) {
  for (const secret of fixtureSecrets) {
    for (const value of new Set([secret, encodeURIComponent(secret)])) {
      text = text.replaceAll(value, '[redacted]');
    }
  }
  return text.replace(/\b(?:sb_(?:publishable|secret)_[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)(?![\w-])/g, '[redacted]');
}

function errorDetails({ error, response }) {
  let body;
  try { body = JSON.parse(response?.body); } catch { /* Empty or non-JSON response. */ }
  return redact(JSON.stringify({
    name: error.name,
    message: error.message,
    code: error.code ?? body?.code ?? body?.error ?? error.statusCode ?? null,
    httpStatus: response?.status ?? error.status ?? null,
    requestId: response?.requestId ?? null,
    cfCacheStatus: response?.cfCacheStatus ?? null,
    age: response?.age ?? null,
    cacheNonce: response?.cacheNonce ?? null,
    fetchCache: response?.fetchCache ?? null,
    body: response?.body ?? null,
  }));
}

function storageDiagnostics(result) {
  return result.error ? errorDetails(result) : redact(JSON.stringify(result.response));
}

function success(result, label) {
  if (result.error) assert.fail(`${label} failed ${errorDetails(result)}`);
  return result.data;
}

function allowedError(result, expected, label) {
  assert.ok(result.error, `${label} must be rejected`);
  const actual = [result.error.status, result.error.statusCode, result.error.code].map(String);
  assert.ok(expected.some(code => actual.includes(code)), `${label} returned ${actual.join('/')}`);
}

async function disposableAccounts(t, labels = ['alice', 'bob']) {
  const users = [];
  const objectKeys = new Set();
  t.after(async () => {
    if (objectKeys.size) {
      const keys = [...objectKeys];
      assert.ok(keys.every(key => users.some(user => key.startsWith(user.id + '/'))),
        'Only remove keys owned by this run’s disposable accounts');
      success(await captureStorage(() => adminBucket.remove(keys)), 'Remove exact fixture objects');
      for (const key of keys) {
        allowedError(await adminBucket.info(key), ['404', 'NoSuchKey'], 'Fixture object absence');
      }
    }
    for (const { id } of users) success(await admin.auth.admin.deleteUser(id), 'Remove disposable account');
  });

  for (const label of labels) {
    const email = `s21-${label}-${randomUUID()}@example.com`;
    const username = `s21_${label}_${randomBytes(8).toString('hex')}`;
    const password = randomBytes(24).toString('base64url') + '!Aa1';
    fixtureSecrets.add(password);
    const { user } = success(await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { username },
      app_metadata: { focuscard_fixture: 's2.1-staging' },
    }), 'Create disposable account');
    const account = { id: user.id };
    users.push(account);
    account.client = publicClient(async (input, options) => {
      const response = await fetch(input, options);
      if (response.ok && account.dropReply?.(String(input), options?.method)) {
        account.dropReply = null;
        await response.body?.cancel();
        throw new TypeError('Simulated lost fixture response');
      }
      return response;
    });
    const { session } = success(await account.client.auth.signInWithPassword({ email, password }), 'Sign in');
    assert.equal(session.user.id, user.id);
    fixtureSecrets.add(session.access_token);
    if (session.refresh_token) fixtureSecrets.add(session.refresh_token);
    account.token = session.access_token;
    account.bucket = account.client.storage.from(bucketName);
  }
  return { alice: users[0], bob: users[1], objectKeys };
}

function reserve(account, id, { type = 'image/png', size = png.length, purpose = 'record_image' } = {}) {
  return account.client.rpc('mb_reserve_file', {
    p_id: id, p_purpose: purpose, p_media_type: type, p_expected_bytes: size,
  }).single();
}

function command(account, name, id) {
  return account.client.rpc(`mb_${name}`, { p_id: id }).single();
}

function keyFor(account, id, extension = 'png') {
  return `${account.id}/${id}/original.${extension}`;
}

// Use the identical URL and token before and after deletion. A nonce here
// would hide a proxy or gateway cache that serves previously authorized bytes.
async function proxyRead(account, id, status, { method = 'GET', range } = {}) {
  const headers = { apikey: process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY };
  if (account) headers.Authorization = `Bearer ${account.token}`;
  if (range) headers.Range = range;
  const response = await fetch(`${stageUrl}/functions/v1/mistake-file-download/${id}`, {
    method, headers, redirect: 'error', signal: AbortSignal.timeout(60_000),
  });
  const details = JSON.stringify({
    method, status: response.status, id: response.headers.get('sb-request-id'),
    cache: response.headers.get('cf-cache-status'), age: response.headers.get('age'),
  });
  assert.equal(response.status, status, details);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/i, details);
  assert.match(response.headers.get('cache-control') ?? '', /\bprivate\b/i, details);
  assert.ok(!['HIT', 'STALE', 'UPDATING', 'REVALIDATED'].includes(response.headers.get('cf-cache-status')), details);
  assert.ok(!(Number(response.headers.get('age')) > 0), details);
  if (status >= 400) assert.equal((await response.arrayBuffer()).byteLength, 0, details);
  return response;
}

async function verifyReadyReads(account, file, bytes) {
  const info = await proxyRead(account, file.id, 200, { method: 'HEAD' });
  assert.equal(Number(info.headers.get('content-length')), bytes.length);
  assert.equal(info.headers.get('content-type'), file.media_type);
  const full = await proxyRead(account, file.id, 200);
  assert.ok(Buffer.from(await full.arrayBuffer()).equals(bytes), 'Proxy must return exact original bytes');
  const partial = await proxyRead(account, file.id, 206, { range: 'bytes=0-7' });
  assert.equal(partial.headers.get('content-range'), `bytes 0-7/${bytes.length}`);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(0, 8));
  const denied = ['403', '404', 'NoSuchKey', 'AccessDenied', 'Unauthorized'];
  allowedError(await account.bucket.info(file.object_key), denied, 'Direct owner info');
  allowedError(await account.bucket.download(file.object_key), denied, 'Direct owner download');
  const direct = await fetch(`${stageUrl}/storage/v1/object/authenticated/${bucketName}/${file.object_key}`, {
    headers: { apikey: process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY, Authorization: `Bearer ${account.token}` },
  });
  await direct.body?.cancel();
  assert.ok([400, 403, 404].includes(direct.status), `Explicit authenticated route returned ${direct.status}`);
}

function startSlowUpload(account, key) {
  const directUrl = `https://${stageRef}.storage.supabase.co/storage/v1/object/${bucketName}/${key}`;
  const upload = request(directUrl, {
    method: 'POST', headers: {
      apikey: process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY,
      Authorization: `Bearer ${account.token}`,
      'Content-Type': blob.type, 'Content-Length': png.length, 'x-upsert': 'false',
    },
  });
  let ended = false;
  const response = new Promise(resolve => {
    upload.once('response', incoming => {
      ended = true;
      incoming.resume();
      resolve({ status: incoming.statusCode });
    });
    upload.once('error', error => {
      ended = true;
      resolve({ error: error.code ?? error.name });
    });
  });
  const sent = new Promise((resolve, reject) => {
    upload.once('error', reject);
    upload.write(png.subarray(0, 16), resolve);
  });
  return {
    response, sent, get ended() { return ended; },
    finish() { upload.end(png.subarray(16)); },
    stop() { upload.destroy(); },
  };
}

const activate = process.env.FOCUSCARD_STAGING_VERIFICATION === 'enabled';
const downloadDiagnostic = process.env.FOCUSCARD_STAGING_VERIFICATION === 'download-diagnostic';

if (downloadDiagnostic) {
  test('FocusCard-Staging owner and admin download diagnostic', async t => {
    const { alice: owner, objectKeys } = await disposableAccounts(t, ['alice']);
    const id = randomUUID();
    const key = keyFor(owner, id);
    objectKeys.add(key);

    const reserved = success(await reserve(owner, id), 'Reserve diagnostic image');
    assert.equal(reserved.object_key, key);
    success(await captureStorage(() => owner.bucket.upload(key, blob, { upsert: false })), 'Upload diagnostic image');
    const ready = success(await command(owner, 'finalize_file', id), 'Finalize diagnostic image');
    assert.equal(ready.state, 'ready');
    assert.equal(ready.charged_bytes, png.length);
    t.diagnostic(`Fixture ${key}`);

    const ownerDownload = await captureStorage(() => owner.bucket.download(key));
    const ownerInfo = await captureStorage(() => owner.bucket.info(key));
    const adminDownload = await captureStorage(() => adminBucket.download(key));
    const adminInfo = await captureStorage(() => adminBucket.info(key));
    for (const [label, result] of [
      ['Owner download', ownerDownload], ['Owner info', ownerInfo],
      ['Admin download', adminDownload], ['Admin info', adminInfo],
    ]) {
      t.diagnostic(`${label} ${storageDiagnostics(result)}`);
    }

    if (sqlToken) {
      const response = await fetch(`https://api.supabase.com/v1/projects/${stageRef}/database/query/read-only`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sqlToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `select
            (select jsonb_build_object('bucket_id', o.bucket_id, 'name', o.name,
              'owner_id', o.owner_id, 'metadata', o.metadata)
             from storage.objects o where o.bucket_id = 'mistake-book' and o.name = $1) as object,
            (select jsonb_build_object('user_id', f.user_id, 'id', f.id, 'object_key', f.object_key,
              'state', f.state, 'expected_bytes', f.expected_bytes, 'charged_bytes', f.charged_bytes)
             from public.mb_files f where f.user_id = $2::uuid and f.id = $3::uuid) as file`,
          parameters: [key, owner.id, id],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.text();
      assert.ok(response.ok, `Read-only fixture query failed (${response.status}) ${redact(body)}`);
      t.diagnostic(`Database rows ${redact(body)}`);
      const [{ object, file }] = JSON.parse(body);
      assert.ok(object && file, 'Both fixture rows must exist');
      assert.equal(object.owner_id, owner.id);
      assert.equal(object.name, file.object_key);
      assert.equal(file.state, 'ready');
      assert.equal(Number(file.expected_bytes), png.length);
      assert.equal(Number(file.charged_bytes), png.length);
      assert.equal(object.metadata.size, png.length);
      assert.equal(object.metadata.mimetype, blob.type);
      assert.equal(object.metadata.contentEncoding ?? 'identity', 'identity');
    }

    await verifyReadyReads(owner, ready, png);
    const adminDownloaded = success(adminDownload, 'Admin download');
    assert.deepEqual(Buffer.from(await adminDownloaded.arrayBuffer()), png);
    success(adminInfo, 'Admin info');
  });
}

test('FocusCard-Staging file verification before activation', { skip: activate || downloadDiagnostic }, async t => {
  const { alice, bob, objectKeys } = await disposableAccounts(t);
  const anonymous = { client: publicClient() };
  const id = randomUUID();
  const key = keyFor(alice, id);
  const bucket = success(await captureStorage(() => admin.storage.getBucket(bucketName)), 'Read staging bucket');
  assert.equal(bucket.public, false);
  assert.equal(Number(bucket.file_size_limit), bucketBytes);

  await t.test('blocks reservations and standard upload before settings are approved', async () => {
    for (const account of [alice, bob]) {
      allowedError(await reserve(account, id), ['55000'], 'Disabled reservation');
      allowedError(await account.bucket.upload(keyFor(account, id), blob, { upsert: false }),
        ['403', 'Unauthorized', 'AccessDenied'], 'Disabled upload');
    }
    allowedError(await reserve(anonymous, id), ['42501'], 'Signed-out reservation');
    allowedError(await publicClient().storage.from(bucketName).upload(key, blob, { upsert: false }),
      ['401', '403', 'Unauthorized', 'AccessDenied'], 'Signed-out upload');
  });

  await t.test('owner-scoped RPCs hide unknown IDs from both authenticated accounts', async () => {
    for (const account of [alice, bob]) {
      for (const operation of ['finalize_file', 'begin_file_delete', 'finish_file_delete']) {
        allowedError(await command(account, operation, id), ['P0002'], operation);
      }
      const files = success(await account.client.from('mb_files').select('id').eq('id', id), 'Read fixture ID');
      assert.deepEqual(files, []);
    }
  });

  await t.test('rejects a Storage metadata commit without a reservation even when RLS is bypassed', async () => {
    objectKeys.add(key);
    allowedError(await adminBucket.upload(key, blob, { upsert: false }),
      ['403', 'AccessDenied', 'Unauthorized', '42501'], 'Commit without pending reservation');
    allowedError(await adminBucket.info(key), ['404', 'NoSuchKey'], 'Confirm rejected object absence');
    objectKeys.delete(key);
  });
});

test('FocusCard-Staging authenticated file lifecycle', { skip: !activate }, async t => {
  const quota = Number(process.env.FOCUSCARD_STAGING_QUOTA_BYTES);
  const maxPending = Number(process.env.FOCUSCARD_STAGING_MAX_PENDING);
  assert.ok(Number.isSafeInteger(quota) && quota >= bucketBytes && quota <= 4 * bucketBytes,
    'Set the approved staging-only quota. This suite exercises up to four simultaneous holds.');
  assert.ok(Number.isInteger(maxPending) && maxPending > 0 && maxPending <= 50,
    'Set the approved staging-only pending limit.');
  const { alice, bob, objectKeys } = await disposableAccounts(t);
  const anonBucket = publicClient().storage.from(bucketName);
  const denied = ['400', '401', '403', '404', 'NoSuchKey', 'AccessDenied', 'Unauthorized'];
  const id = randomUUID();
  const key = keyFor(alice, id);
  objectKeys.add(key);
  let image;
  let pdfFile;
  const races = [];

  await t.test('matches a reservation and rejects changed inputs for the same UUID', async () => {
    const initial = success(await reserve(alice, id), 'Reserve small image');
    assert.equal(initial.charged_bytes, bucketBytes);
    assert.deepEqual(success(await reserve(alice, id), 'Retry same UUID'), initial);
    allowedError(await reserve(alice, id, { size: png.length + 1 }), ['23505'], 'Changed size');
    allowedError(await reserve(alice, id, { type: 'image/jpeg' }), ['23505'], 'Changed media type');
  });

  await t.test('rejects unsupported and oversized files at the RPC and Storage boundaries', async () => {
    allowedError(await reserve(alice, randomUUID(), { type: 'image/svg+xml' }), ['22023'], 'Unsupported MIME');
    allowedError(await reserve(alice, randomUUID(), { size: bucketBytes + 1 }), ['22023'], 'Oversized reservation');
    allowedError(await alice.bucket.upload(key, new Blob(['data'], { type: 'image/svg+xml' })),
      ['400', '403', '415', 'InvalidMimeType', 'Unauthorized'], 'Unsupported MIME upload');
    allowedError(await alice.bucket.upload(key, new Blob([Buffer.alloc(bucketBytes + 1)], { type: blob.type })),
      ['413', 'EntityTooLarge'], 'Oversized Storage payload');
  });

  await t.test('rejects TUS and a foreign or signed-out upload using a valid reserved key', async () => {
    const userKey = process.env.FOCUSCARD_STAGING_PUBLISHABLE_KEY;
    const tusMetadata = Object.entries({ bucketName, objectName: key, contentType: blob.type })
      .map(([name, value]) => `${name} ${Buffer.from(value).toString('base64')}`).join(',');
    const response = await fetch(`${stageUrl}/storage/v1/upload/resumable`, {
      method: 'POST', headers: {
        apikey: userKey, Authorization: `Bearer ${alice.token}`, 'Tus-Resumable': '1.0.0',
        'Upload-Length': String(png.length), 'Upload-Metadata': tusMetadata,
      },
    });
    assert.ok([401, 403, 404, 405].includes(response.status), `TUS create returned ${response.status}`);
    await response.body?.cancel();
    allowedError(await alice.bucket.createSignedUploadUrl(key), denied, 'Signed upload to a pending reservation');
    allowedError(await alice.bucket.upload(key, blob, { upsert: true }), denied, 'Upsert to a pending reservation');
    for (const bucket of [bob.bucket, anonBucket]) {
      allowedError(await bucket.upload(key, blob, { upsert: false }), denied, 'Non-owner upload');
    }
  });

  await t.test('uploads a small raster image with the owner JWT and recovers finalization', async () => {
    assert.equal(success(await command(alice, 'finalize_file', id), 'Before upload').state, 'pending');
    alice.dropReply = (url, method) => method === 'POST' && url.endsWith(`/object/${bucketName}/${key}`);
    const upload = await alice.bucket.upload(key, blob, { upsert: false });
    assert.ok(upload.error && alice.dropReply === null, 'Lose the successful JWT upload response');
    allowedError(await alice.bucket.download(key), denied, 'Pending object is private');
    allowedError(await alice.bucket.info(key), denied, 'Pending object metadata is private');
    await proxyRead(alice, id, 404);
    alice.dropReply = (url, method) => method === 'POST' && url.includes('/rpc/mb_finalize_file');
    const finalized = await command(alice, 'finalize_file', id);
    assert.ok(finalized.error && alice.dropReply === null, 'Lose the successful finalization response');
    image = success(await command(alice, 'finalize_file', id), 'Replayed finalization');
    assert.equal(image.state, 'ready');
    assert.equal(image.charged_bytes, png.length);
    await verifyReadyReads(alice, image, png);
  });

  await t.test('blocks other users, signed-out reads, listing, signing, public URL, replace, copy and direct deletion', async () => {
    assert.ok(image, 'A ready fixture is required for policy tests');
    for (const method of ['GET', 'HEAD']) {
      await proxyRead(bob, id, 404, { method });
      await proxyRead(null, id, 401, { method });
    }
    for (const bucket of [bob.bucket, anonBucket]) {
      allowedError(await bucket.download(key), denied, 'Non-owner download');
      allowedError(await bucket.info(key), denied, 'Non-owner metadata');
    }
    assert.deepEqual(success(await captureStorage(() => alice.bucket.list(alice.id)), 'Owner Storage list'), []);
    allowedError(await alice.bucket.createSignedUrl(key, 60), denied, 'Signed download URL');
    allowedError(await alice.bucket.createSignedUploadUrl(key), denied, 'Signed upload URL');
    const publicUrl = alice.bucket.getPublicUrl(key).data.publicUrl;
    const publicResponse = await fetch(publicUrl);
    assert.ok([400, 401, 403, 404].includes(publicResponse.status), `Public URL returned ${publicResponse.status}`);
    await publicResponse.body?.cancel();
    allowedError(await alice.bucket.update(key, blob), denied, 'Replace');
    const copyKey = keyFor(alice, randomUUID());
    objectKeys.add(copyKey);
    allowedError(await alice.bucket.copy(key, copyKey), denied, 'Copy');
    const directDelete = await alice.bucket.remove([key]);
    if (directDelete.error) allowedError(directDelete, denied, 'Direct delete');
    else assert.deepEqual(directDelete.data, []);
    const download = await proxyRead(alice, id, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  });

  await t.test('concurrent reservations fit byte quota and open holds across two sessions', async () => {
    assert.ok(image, 'Complete one file to test byte quota separately');
    // A second client uses the same legitimate account token and a separate HTTP session.
    const independent = { client: publicClient() };
    const requests = Array.from({ length: Math.floor(quota / bucketBytes) + 2 }, () => randomUUID());
    const results = await Promise.all(requests.map((fileId, index) => {
      if (index % 2 === 0) return reserve(alice, fileId);
      return independent.client.rpc('mb_reserve_file', {
        p_id: fileId, p_purpose: 'record_image', p_media_type: blob.type, p_expected_bytes: png.length,
      }).setHeader('Authorization', `Bearer ${alice.token}`).single();
    }));
    for (const result of results) {
      if (result.error) allowedError(result, ['54000'], 'Concurrent quota rejection');
      else races.push(result.data);
    }
    assert.equal(races.length, Math.min(maxPending, Math.floor((quota - image.charged_bytes) / bucketBytes)));
    assert.ok(results.some(result => result.error), 'At least one concurrent request must exceed a limit');
  });

  await t.test('standard upload and finalize a PDF above 6 MiB', async () => {
    const pdf = smallPdfWithPadding();
    assert.ok(pdf.size > 6 * 1024 * 1024);
    const pdfId = randomUUID();
    const pdfKey = keyFor(bob, pdfId, 'pdf');
    objectKeys.add(pdfKey);
    success(await reserve(bob, pdfId, { type: pdf.type, size: pdf.size, purpose: 'library_document' }), 'Reserve PDF');
    success(await captureStorage(() => bob.bucket.upload(pdfKey, pdf, { upsert: false })), 'Standard PDF upload');
    pdfFile = success(await command(bob, 'finalize_file', pdfId), 'Finalize PDF');
    assert.equal(pdfFile.charged_bytes, pdf.size);
    await verifyReadyReads(bob, pdfFile, Buffer.from(await pdf.arrayBuffer()));
  });

  await t.test('rejects a late upload, recovers a lost deletion reply and releases quota after absence', async () => {
    assert.ok(image && pdfFile && races.length, 'A ready object and pending holds are required');
    const raceFile = races[0];
    objectKeys.add(raceFile.object_key);
    const inFlight = startSlowUpload(alice, raceFile.object_key);
    try {
      await inFlight.sent;
      assert.equal(inFlight.ended, false, 'Slow request should be open before beginning deletion');
      const cleanup = [
        [alice, image], [bob, pdfFile], ...races.map(file => [alice, file]),
      ];
      const deleting = await Promise.all(cleanup.map(async ([account, file]) => [
        account, success(await command(account, 'begin_file_delete', file.id), 'Begin deletion'),
      ]));
      assert.equal(deleting[0][1].state, 'deleting');
      assert.equal(deleting[1][1].state, 'deleting');
      for (const [account, file] of [[alice, image], [bob, pdfFile]]) {
        await Promise.all([
          proxyRead(account, file.id, 404),
          proxyRead(account, file.id, 404, { method: 'HEAD' }),
          proxyRead(account, file.id, 404, { range: 'bytes=0-7' }),
        ]);
        allowedError(await account.bucket.download(file.object_key), denied, 'Direct replay while deleting');
      }

      const freshReads = await Promise.all([
        ['PNG download', () => alice.bucket.download(key, { cacheNonce: randomUUID() }, { cache: 'no-store' })],
        ['PDF download', () => bob.bucket.download(pdfFile.object_key, { cacheNonce: randomUUID() }, { cache: 'no-store' })],
        ['PNG metadata', () => alice.bucket.info(key), { infoCacheNonce: randomUUID() }],
        ['PDF metadata', () => bob.bucket.info(pdfFile.object_key), { infoCacheNonce: randomUUID() }],
      ].map(async ([label, operation, options]) => [label, await captureStorage(operation, options)]));
      for (const [label, result] of freshReads) {
        t.diagnostic(`Deleting ${label} using a fresh URL ${storageDiagnostics(result)}`);
      }
      const nonces = freshReads.map(([, result]) => result.response.cacheNonce);
      assert.ok(nonces.every(Boolean) && new Set(nonces).size === freshReads.length, 'Each fresh URL uses its own nonce');
      for (const [label, result] of freshReads) {
        assert.equal(result.response.fetchCache, 'no-store', label);
        assert.ok(!['HIT', 'REVALIDATED', 'STALE', 'UPDATING'].includes(result.response.cfCacheStatus),
          `${label} must avoid a cached response`);
        allowedError(result, ['403', '404', 'AccessDenied', 'NoSuchKey', 'Unauthorized'], `Fresh ${label} while deleting`);
      }
      const beforeRemove = success(await command(alice, 'finish_file_delete', id), 'Recheck existing object');
      assert.equal(beforeRemove.state, 'deleting');
      assert.equal(beforeRemove.charged_bytes, png.length);
      for (const [account, file] of deleting) {
        if (file.id === id || file.id === pdfFile.id) {
          account.dropReply = (url, method) => method === 'DELETE' && url.endsWith(`/object/${bucketName}`);
          const removed = await account.bucket.remove([file.object_key]);
          assert.ok(removed.error && account.dropReply === null, 'Lose the successful Storage deletion response');
          allowedError(await adminBucket.info(file.object_key), ['404', 'NoSuchKey'], 'Verify absent before release');
        }
        const tombstone = success(await command(account, 'finish_file_delete', file.id), 'Tombstone');
        assert.equal(tombstone.state, 'deleted');
        assert.equal(tombstone.charged_bytes, 0);
        if (file.id === id || file.id === pdfFile.id) await proxyRead(account, file.id, 404);
      }
      inFlight.finish();
      const fate = await inFlight.response;
      assert.ok(fate.error || [400, 401, 403, 404, 408, 409].includes(fate.status), 'Late upload must be rejected');
      allowedError(await adminBucket.upload(raceFile.object_key, blob, { upsert: false }),
        ['403', 'AccessDenied', 'Unauthorized', '42501'], 'Privileged late metadata write');
      allowedError(await adminBucket.info(raceFile.object_key), ['404', 'NoSuchKey'], 'No late Storage object');
      const recovered = success(await command(alice, 'finish_file_delete', id), 'Replay lost delete response');
      assert.equal(recovered.charged_bytes, 0);
      assert.equal(success(await reserve(alice, randomUUID()), 'Reserve with released quota').state, 'pending');
    } finally {
      inFlight.stop();
    }
  });
});
