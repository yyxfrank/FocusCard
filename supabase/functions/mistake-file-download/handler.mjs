const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, range',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Disposition',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const extensions = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['application/pdf', 'pdf'],
]);

function empty(status, extra) {
  return new Response(null, { status, headers: { ...headers, ...extra } });
}

function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function servedFromCache(response) {
  return ['HIT', 'REVALIDATED', 'STALE', 'UPDATING'].includes(response.headers.get('cf-cache-status'))
    || Number(response.headers.get('age')) > 0;
}

export function createDownloadHandler({ url, publicKey, secretKey }, transport = fetch) {
  const storageOrigin = new URL(url);
  if (/^[a-z0-9]+\.supabase\.co$/.test(storageOrigin.hostname)) {
    storageOrigin.hostname = storageOrigin.hostname.replace('.supabase.co', '.storage.supabase.co');
  }
  return async function download(request) {
    if (request.method === 'OPTIONS') return empty(204);
    if (!['GET', 'HEAD'].includes(request.method)) return empty(405, { Allow: 'GET, HEAD, OPTIONS' });
    const authorization = request.headers.get('authorization');
    if (!/^Bearer \S+$/i.test(authorization)) return empty(401);
    const path = new URL(request.url).pathname;
    const id = path.match(/\/mistake-file-download\/([^/]+)$/)?.[1]?.toLowerCase();
    if (!id || !uuid.test(id)) return empty(400);

    const options = { redirect: 'error', cache: 'no-store', signal: request.signal };
    const caller = { apikey: publicKey, authorization };
    try {
      const auth = await transport(`${url}/auth/v1/user`, { ...options, headers: caller });
      if (!auth.ok) {
        await auth.body?.cancel();
        return empty(auth.status >= 500 ? 503 : 401);
      }
      const user = await auth.json();
      if (!uuid.test(user.id) || user.role !== 'authenticated') return empty(401);

      const lookup = await transport(`${url}/rest/v1/rpc/mb_resolve_file_download`, {
        ...options, method: 'POST', headers: { ...caller, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_id: id }),
      });
      if (!lookup.ok) {
        await lookup.body?.cancel();
        return empty(lookup.status === 401 ? 401 : 503);
      }
      const rows = await lookup.json();
      if (!Array.isArray(rows) || rows.length !== 1) return empty(404);
      const { object_key: key, media_type: type, expected_bytes: size } = rows[0];
      const extension = extensions.get(type);
      if (!extension || key !== `${user.id}/${id}/original.${extension}`
        || !Number.isSafeInteger(size) || size < 1) return empty(502);

      const metadata = {
        'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes',
        'Content-Disposition': `attachment; filename="original.${extension}"`,
      };
      if (request.method === 'HEAD') return empty(200, metadata);

      // Only the fixed Storage origin gets the server credential. Never forward
      // client-supplied paths, query strings, conditional headers or cookies.
      const upstream = { apikey: secretKey, 'Cache-Control': 'no-store', 'Accept-Encoding': 'identity' };
      if (!secretKey.startsWith('sb_secret_')) upstream.Authorization = `Bearer ${secretKey}`;
      const range = request.headers.get('range');
      if (range !== null) {
        const slice = byteRange(range, size);
        if (!slice) return empty(416, { 'Content-Range': `bytes */${size}` });
        upstream.Range = `bytes=${slice.start}-${slice.end}`;
        metadata['Content-Range'] = `bytes ${slice.start}-${slice.end}/${size}`;
        metadata['Content-Length'] = String(slice.end - slice.start + 1);
      }
      const source = new URL(`/storage/v1/object/authenticated/mistake-book/${key}`, storageOrigin);
      source.searchParams.set('cacheNonce', crypto.randomUUID());
      let response = await transport(source, { ...options, headers: upstream });
      if (servedFromCache(response) && storageOrigin.origin !== new URL(url).origin) {
        await response.body?.cancel();
        const retry = new URL(source.pathname, url);
        retry.searchParams.set('cacheNonce', crypto.randomUUID());
        retry.searchParams.set('download', `${crypto.randomUUID()}.${extension}`);
        response = await transport(retry, { ...options, headers: upstream });
      }
      const length = response.headers.get('content-length');
      if (response.status !== (range === null ? 200 : 206) || !response.body
        || (length !== null && length !== metadata['Content-Length'])
        || response.headers.get('content-range') !== (metadata['Content-Range'] ?? null)
        || servedFromCache(response)) {
        await response.body?.cancel();
        return empty([400, 404].includes(response.status) ? 404 : 502);
      }
      return new Response(response.body, { status: response.status, headers: { ...headers, ...metadata } });
    } catch {
      // Keep upstream errors and credentials out of client responses and logs.
      return empty(502);
    }
  };
}
