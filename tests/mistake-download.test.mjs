import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createDownloadHandler } from '../supabase/functions/mistake-file-download/handler.mjs';
import { createMistakeFilesApi } from '../focuscards-web/src/lib/mistakeBook/files.js';
import { png } from './local-storage/file-fixtures.mjs';

const owner = randomUUID();
const id = randomUUID();
const url = 'https://example.invalid';
const route = `${url}/functions/v1/mistake-file-download/${id}`;
const file = { object_key: `${owner}/${id}/original.png`, expected_bytes: png.length, media_type: 'image/png' };
const config = { url, publicKey: 'public', secretKey: 'sb_secret_fixture' };

function fixture(projectUrl = url) {
  const state = { rows: [file], lookups: 0, reads: [], authStatus: 200 };
  const handler = createDownloadHandler({ ...config, url: projectUrl }, async (target, options) => {
    const endpoint = new URL(target);
    const headers = new Headers(options.headers);
    if (endpoint.pathname.startsWith('/storage/')) {
      state.reads.push({ endpoint, options, headers });
      if (state.upstream) return state.upstream();
      const range = headers.get('range');
      if (!range) return new Response(png);
      const [start, end] = range.slice(6).split('-').map(Number);
      return new Response(png.subarray(start, end + 1), {
        status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${png.length}` },
      });
    }
    assert.equal(headers.get('authorization'), 'Bearer user');
    assert.equal(headers.get('apikey'), config.publicKey);
    if (endpoint.pathname === '/auth/v1/user') {
      return Response.json({ id: owner, role: 'authenticated' }, { status: state.authStatus });
    }
    assert.equal(endpoint.pathname, '/rest/v1/rpc/mb_resolve_file_download');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { p_id: id });
    state.lookups++;
    return Response.json(state.rows);
  });
  state.read = (headers = {}, method = 'GET') => handler(new Request(route, {
    headers: { Authorization: 'Bearer user', ...headers }, method,
  }));
  return state;
}

test('the proxy verifies the JWT and canonical owner path before any privileged request', async () => {
  const state = fixture();
  assert.equal((await state.read({}, 'OPTIONS')).status, 204);
  assert.equal((await state.read({}, 'POST')).status, 405);
  assert.equal((await state.read({ Authorization: '' })).status, 401);
  state.authStatus = 401;
  assert.equal((await state.read()).status, 401);
  assert.equal(state.lookups, 0);
  state.authStatus = 200;
  state.rows = [{ ...file, object_key: `${randomUUID()}/${id}/original.png` }];
  assert.equal((await state.read()).status, 502);
  state.rows = [];
  assert.equal((await state.read()).status, 404);
  assert.equal(state.reads.length, 0);
});

test('each replay and range rechecks permission, including during an earlier stream', async () => {
  const state = fixture();
  const before = await state.read({ Cookie: 'ignored', 'If-None-Match': '*' });
  assert.equal(before.status, 200);
  assert.equal(before.headers.get('cache-control'), 'private, no-store');
  assert.equal((await state.read({}, 'HEAD')).status, 200);
  const range = await state.read({ Range: 'bytes=-8' });
  assert.equal(range.status, 206);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), png.subarray(-8));
  const [first, second] = state.reads;
  assert.equal(first.endpoint.pathname, `/storage/v1/object/authenticated/mistake-book/${file.object_key}`);
  assert.equal(first.headers.get('apikey'), config.secretKey);
  assert.equal(first.headers.get('authorization'), null);
  assert.equal(first.headers.get('cookie'), null);
  assert.equal(first.headers.get('if-none-match'), null);
  assert.equal(first.options.redirect, 'error');
  assert.equal(first.options.cache, 'no-store');
  assert.ok(first.endpoint.searchParams.get('cacheNonce'));
  assert.notEqual(first.endpoint.searchParams.get('cacheNonce'), second.endpoint.searchParams.get('cacheNonce'));
  state.rows = [];
  for (const response of await Promise.all([state.read(), state.read({}, 'HEAD'), state.read({ Range: 'bytes=-8' })])) {
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-range'), null);
    assert.equal(response.body, null);
  }
  assert.equal(state.lookups, 6);
  assert.equal(state.reads.length, 2);
  assert.deepEqual(Buffer.from(await before.arrayBuffer()), png);
});

test('ranges are bounded and invalid or ignored ranges never return the whole file', async () => {
  const state = fixture();
  for (const Range of ['bytes=-', 'bytes=-0', 'bytes=5-2', 'bytes=0-1,3-4', `bytes=${png.length}-`]) {
    const response = await state.read({ Range });
    assert.equal(response.status, 416);
    assert.equal(response.headers.get('content-range'), `bytes */${png.length}`);
  }
  assert.equal(state.reads.length, 0);
  for (const Range of ['bytes=8-', 'bytes=8-9999']) {
    const response = await state.read({ Range });
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png.subarray(8));
  }
  state.upstream = () => new Response(png);
  assert.equal((await state.read({ Range: 'bytes=1-2' })).status, 502);
});

test('cached or failed upstream responses cannot expose bytes, secrets or redirects', async () => {
  const state = fixture();
  for (const init of [{ headers: { 'cf-cache-status': 'HIT' } }, { headers: { Age: '30' } },
    { status: 302, headers: { Location: url } }, { status: 500 }]) {
    state.upstream = () => new Response(config.secretKey, init);
    const result = await state.read();
    assert.equal(result.status, 502);
    assert.equal(result.headers.get('location'), null);
    assert.equal(result.body, null);
  }
});

test('hosted Storage cache hits retry once with a fresh URL and require an uncached response', async () => {
  const state = fixture('https://fixture.supabase.co');
  state.upstream = () => new Response(png, {
    headers: { 'cf-cache-status': state.reads.length === 1 ? 'HIT' : 'MISS' },
  });
  const response = await state.read();
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  const [first, retry] = state.reads;
  assert.equal(first.endpoint.hostname, 'fixture.storage.supabase.co');
  assert.equal(retry.endpoint.hostname, 'fixture.supabase.co');
  assert.equal(retry.endpoint.pathname, first.endpoint.pathname);
  assert.notEqual(retry.endpoint.searchParams.get('cacheNonce'), first.endpoint.searchParams.get('cacheNonce'));
  assert.ok(retry.endpoint.searchParams.get('download'));

  state.upstream = () => new Response(png, { headers: { 'cf-cache-status': 'HIT' } });
  assert.equal((await state.read()).status, 502);
  assert.equal(state.reads.length, 4);
});

test('the file client uses only the proxy and preserves metadata, bytes and cancellation', async t => {
  const state = fixture();
  const session = { user: { id: owner }, access_token: 'user' };
  const api = createMistakeFilesApi({ auth: {
    getSession: async () => ({ data: { session } }),
  } }, owner, { projectUrl: url, publishableKey: config.publicKey });
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', (endpoint, options) => {
    assert.equal(endpoint.href, route);
    assert.equal(options.headers.apikey, config.publicKey);
    assert.equal(options.signal, signal);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return state.read(options.headers, options.method);
  });
  const head = await api.head(id, { signal });
  assert.equal(head.status, 200);
  assert.equal(head.blob, null);
  const full = await api.download(id, { signal });
  for (const result of [head, full]) {
    assert.equal(result.headers.get('content-type'), 'image/png');
    assert.equal(result.headers.get('content-disposition'), 'attachment; filename="original.png"');
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
  }
  assert.deepEqual(Buffer.from(await full.blob.arrayBuffer()), png);
  const part = await api.download(id, { signal, range: 'bytes=0-7' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-7/${png.length}`);
  assert.deepEqual(Buffer.from(await part.blob.arrayBuffer()), png.subarray(0, 8));
  await assert.rejects(api.download(id, { signal, range: 'bytes=-0' }), { status: 416 });
  state.upstream = () => new Response(png.subarray(1, 9), {
    status: 206, headers: { 'content-range': `bytes 1-8/${png.length}` },
  });
  await assert.rejects(api.download(id, { signal, range: 'bytes=0-7' }), { status: 502 });
  state.upstream = undefined;
  state.rows = [];
  await assert.rejects(api.download(id, { signal }), { status: 404 });
  await assert.rejects(api.download('another-user/object.png', { signal }), /Invalid file ID/);
  const cancelled = AbortSignal.abort();
  await assert.rejects(api.download(id, { signal: cancelled }), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 6);
});

test('the file client handles expired credentials and account changes without a Storage fallback', async t => {
  let session = null;
  let refreshed = 0;
  const auth = {
    getSession: async () => ({ data: { session } }),
    refreshSession: async () => {
      refreshed++;
      session = { ...session, access_token: 'renewed' };
      return { data: { session } };
    },
  };
  const api = createMistakeFilesApi({ auth }, owner, { projectUrl: url, publishableKey: config.publicKey });
  let rejectRenewed = false;
  let changeAccount = false;
  const fetch = t.mock.method(globalThis, 'fetch', (endpoint, options) => {
    assert.equal(endpoint.href, route);
    if (options.headers.Authorization === 'Bearer expired' || rejectRenewed) return new Response(null, { status: 401 });
    assert.equal(options.headers.Authorization, 'Bearer renewed');
    if (changeAccount) session = { user: { id: randomUUID() }, access_token: 'foreign' };
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  });
  await assert.rejects(api.download(id), { status: 401 });
  session = { user: { id: owner }, access_token: 'expired' };
  assert.deepEqual(Buffer.from(await (await api.download(id)).blob.arrayBuffer()), png);
  assert.equal(refreshed, 1);
  rejectRenewed = true;
  await assert.rejects(api.download(id), { status: 401 });
  assert.equal(refreshed, 2);
  rejectRenewed = false;
  changeAccount = true;
  await assert.rejects(api.download(id), { status: 401 });
  await assert.rejects(api.download(id), { status: 401 });
  assert.equal(fetch.mock.callCount(), 5);
});
