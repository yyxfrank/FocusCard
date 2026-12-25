import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { png } from '../../local-storage/file-fixtures.mjs';

const { createClient } = createRequire(new URL('../../../focuscards-web/package.json', import.meta.url))('@supabase/supabase-js');
const project = 'tbyyaudfhsrsiqulzuvb';
const endpoint = `https://${project}.storage.supabase.co/storage/v1/s3`;
const region = 'eu-west-1';
const bucket = 'mistake-book';
const { FOCUSCARD_STAGING_PUBLISHABLE_KEY: publishableKey,
  FOCUSCARD_STAGING_ADMIN_KEY: adminKey, FOCUSCARD_STAGING_LEGACY_ANON_KEY: anonKey } = process.env;

assert.ok(process.env.FOCUSCARD_HOSTED_TEST_PROJECT === project && publishableKey && adminKey && anonKey,
  'Set the staging project ref, publishable key, admin fixture key, and legacy anon key in this process');
let claims;
try { claims = JSON.parse(Buffer.from(anonKey.split('.')[1], 'base64url').toString()); } catch { /* Invalid JWT structure. */ }
assert.ok(claims?.ref === project && claims.role === 'anon', 'The S3 signing key must be the staging legacy anon JWT');

function client(key) {
  return createClient(`https://${project}.supabase.co`, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

function data(result, label) {
  assert.ok(!result.error, `${label} failed (${result.error?.status ?? 'unknown status'})`);
  return result.data;
}

function report(status, headers) {
  return { status, requestId: headers.get('sb-request-id'), s3RequestId: headers.get('x-amz-request-id'),
    cfCacheStatus: headers.get('cf-cache-status'), age: headers.get('age') };
}

async function request(s3, command, label, t) {
  let result;
  try {
    result = await s3.send(command, { abortSignal: AbortSignal.timeout(20_000) });
  } catch (error) {
    const status = error.$metadata?.httpStatusCode;
    const headers = new Headers(error.$response?.headers);
    const code = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(error.name) ? error.name : 'UnknownError';
    const details = { ...report(status, headers), code };
    t.diagnostic(`${label} ${JSON.stringify(details)}`);
    return { ...details, ok: false };
  }
  t.diagnostic(`${label} ${JSON.stringify(result.transport)}`);
  return { ...result.transport, ok: true, data: result };
}

function s3For(token, t) {
  const s3 = new S3Client({ endpoint, region, forcePathStyle: true, maxAttempts: 1,
    credentials: { accessKeyId: project, secretAccessKey: anonKey, sessionToken: token },
  });
  s3.middlewareStack.add(next => async args => {
    const result = await next(args);
    result.output.transport = report(result.response.statusCode, new Headers(result.response.headers));
    return result;
  }, { step: 'deserialize', priority: 'high', name: 'captureS3ResponseHeaders' });
  t.after(() => s3.destroy());
  return s3;
}

function denied(result, label) {
  assert.ok(!result.ok && (result.status === 404 || (result.status === 403 && result.code === 'AccessDenied')),
    `${label} must be denied by Storage (${result.status ?? 'no HTTP status'}, ${result.code ?? 'no error code'})`);
  checkCache(result, label);
}

function checkCache(result, label) {
  assert.ok(!['HIT', 'STALE', 'UPDATING', 'REVALIDATED'].includes(result.cfCacheStatus),
    `${label} returned a cached response`);
  assert.ok(!(Number(result.age) > 0), `${label} returned a positive cache age`);
}

test('Staging S3 user session token and Mistake Book revocation', { timeout: 150_000 }, async t => {
  const admin = client(adminKey);
  const accounts = [];
  let key;
  t.after(async () => {
    const failures = [];
    if (key) {
      assert.ok(key.startsWith(accounts[0].id + '/'), 'Cleanup is restricted to the disposable owner key');
      const result = await admin.storage.from(bucket).remove([key]);
      if (result.error) failures.push('fixture object');
      const absent = await admin.storage.from(bucket).info(key);
      if (!absent.error || !['NoSuchKey', '404'].includes(String(absent.error.code ?? absent.error.statusCode))) {
        failures.push('fixture absence verification');
      }
    }
    for (const user of accounts) {
      if ((await admin.auth.admin.deleteUser(user.id)).error) failures.push('fixture account');
    }
    assert.deepEqual(failures, [], 'Fixture cleanup failures');
  });

  for (const label of ['owner', 'foreign']) {
    const email = `s21-s3-${label}-${randomUUID()}@example.com`;
    const password = randomBytes(24).toString('base64url') + '!Aa1';
    const { user } = data(await admin.auth.admin.createUser({ email, password, email_confirm: true,
      user_metadata: { username: `s21_s3_${label}_${randomBytes(6).toString('hex')}` },
      app_metadata: { focuscard_fixture: 's2.1-staging' },
    }), 'Create disposable account');
    const account = { id: user.id, api: client(publishableKey) };
    accounts.push(account);
    const { session } = data(await account.api.auth.signInWithPassword({ email, password }), 'Sign in');
    assert.equal(session.user.id, user.id);
    account.s3 = s3For(session.access_token, t);
  }
  const [owner, foreign] = accounts;
  const id = randomUUID();
  const reserved = data(await owner.api.rpc('mb_reserve_file', {
    p_id: id, p_purpose: 'record_image', p_media_type: 'image/png', p_expected_bytes: png.length,
  }).single(), 'Reserve fixture');
  assert.equal(reserved.object_key, `${owner.id}/${id}/original.png`);
  key = reserved.object_key;
  t.diagnostic(`Disposable Storage object ${bucket}/${key}`);
  const rest = owner.api.storage.from(bucket);
  data(await rest.upload(key, new Blob([png], { type: 'image/png' }), { upsert: false, cacheControl: '0' }), 'Upload fixture');
  const transition = async operation => data(await owner.api.rpc(`mb_${operation}`, { p_id: id }).single(), operation);
  assert.equal((await transition('finalize_file')).state, 'ready');
  const readyRest = await rest.download(key, { cacheNonce: randomUUID() }, { cache: 'no-store' });
  if (!readyRest.error) {
    assert.deepEqual(Buffer.from(await readyRest.data.arrayBuffer()), png);
  }

  const object = { Bucket: bucket, Key: key };
  const readyGet = await request(owner.s3, new GetObjectCommand(object), 'Owner GetObject while ready', t);
  if (readyGet.ok) {
    assert.deepEqual(Buffer.from(await readyGet.data.Body.transformToByteArray()), png);
    checkCache(readyGet, 'Ready GetObject');
  }
  const range = { ...object, Range: 'bytes=0-7' };
  if (readyGet.ok) {
    const readyRange = await request(owner.s3, new GetObjectCommand(range), 'Owner range while ready', t);
    assert.ok(readyRange.ok && readyRange.status === 206, 'Ready range must return HTTP 206');
    assert.deepEqual(Buffer.from(await readyRange.data.Body.transformToByteArray()), png.subarray(0, 8));
    checkCache(readyRange, 'Ready range');
  }
  const readyHead = await request(owner.s3, new HeadObjectCommand(object), 'Owner HeadObject while ready', t);
  const foreignGet = await request(foreign.s3, new GetObjectCommand(object), 'Foreign GetObject while ready', t);
  if (foreignGet.ok) foreignGet.data.Body.destroy();
  const unsigned = await fetch(`${endpoint}/${bucket}/${key}`, { signal: AbortSignal.timeout(20_000) });
  t.diagnostic(`Unsigned GET ${JSON.stringify(report(unsigned.status, unsigned.headers))}`);
  await unsigned.body?.cancel();

  assert.equal((await transition('begin_file_delete')).state, 'deleting');
  const deletingGet = await request(owner.s3, new GetObjectCommand(object), 'Owner GetObject while deleting', t);
  if (deletingGet.ok) deletingGet.data.Body.destroy();
  const deletingRange = await request(owner.s3, new GetObjectCommand(range), 'Owner range while deleting', t);
  if (deletingRange.ok) deletingRange.data.Body.destroy();
  const deletingHead = await request(owner.s3, new HeadObjectCommand(object), 'Owner HeadObject while deleting', t);
  assert.equal((await transition('finish_file_delete')).state, 'deleting', 'Object still exists during the denied reads');
  data(await rest.remove([key]), 'Owner deletes fixture using the authorized lifecycle');
  assert.equal((await transition('finish_file_delete')).state, 'deleted');

  denied(foreignGet, 'Foreign GetObject');
  assert.ok([401, 403].includes(unsigned.status), 'Unsigned GetObject must be denied');
  denied(deletingGet, 'Deleting GetObject');
  denied(deletingRange, 'Deleting range');
  denied(readyHead, 'Ready HeadObject');
  denied(deletingHead, 'Deleting HeadObject');
  if (!readyGet.ok) data(readyRest, 'Ready REST control');
  assert.ok(readyGet.ok, `Ready owner GetObject failed (${readyGet.status ?? 'no HTTP status'}, ${readyGet.code ?? 'no error code'}). Check the Storage log for the request ID.`);
  assert.ok(['404', 'NoSuchKey'].includes(String(readyRest.error?.code ?? readyRest.error?.statusCode)),
    'Ready REST download must be denied once the S3 read policy is active');
});
