# S2.1 immediate file access revocation

Review draft. A new read received after `mb_begin_file_delete` commits must
be denied, including replay of a previously used URL. Bytes already delivered
to the client are outside this requirement. An earlier staging run proved this
cannot be enforced by the current REST origin policy alone. The original URL
returned `200 HIT` while fresh download and metadata requests were denied.

## Staging feasibility

- The dashboard shows `eu-west-1` and
  `https://tbyyaudfhsrsiqulzuvb.storage.supabase.co/storage/v1/s3`. An unsigned
  request reached the S3 endpoint and returned `403 AccessDenied` with
  `Missing signature`. The dashboard lists a legacy `anon` key.
- The application uses `@supabase/supabase-js` and `@supabase/storage-js`
  2.110.1 for REST and has no S3 client dependency. This PoC uses the AWS SDK
  for JavaScript v3 (`@aws-sdk/client-s3` 3.1197.0), with `forcePathStyle: true`.
  The project reference is the access key ID, the legacy `anon` key is the
  signing input, and the user's JWT is the session token. The admin key in
  this Node runner is limited to managing disposable fixtures. The S3 client
  uses the same user authentication and RLS scope intended for the browser.
  [Supabase S3 session tokens](https://supabase.com/docs/guides/storage/s3/authentication#session-token) · [AWS SDK S3 client](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/s3/)
- Preflight requests from `http://localhost:5173` returned HTTP 200 for `GET`
  and `HEAD`, with `Access-Control-Allow-Origin: *`. All requested signing
  and SDK headers were allowed, including `authorization`, `x-amz-date`,
  `x-amz-content-sha256`, `x-amz-security-token`, SDK tracing headers and
  `range`. Final browser verification should use the application's actual
  origin and confirm access to any response headers it needs, such as
  `Content-Range` and `ETag`. CORS preflight success alone grants no object
  access. [AWS browser CORS requirements](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/cors.html)
- The hosted authentication guide still specifies legacy `anon` and says
  the publishable key is unsupported for S3 signing. Supabase's migration
  guide puts legacy-key deprecation in early 2027. The matching Storage
  source describes project-reference signing as another JWT-session mode.
  Obtain hosted support and a staging test for that mode before depending on
  it in production. [Legacy-key migration guide](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) · [Storage S3 session verification](https://github.com/supabase/storage/blob/v1.112.1/src/http/plugins/signature-v4.ts#L306)

## Isolated staging probe

From the repository root in the same PowerShell session as the hosted
lifecycle test, keep the existing staging project reference, publishable key
and admin fixture key. Add the staging legacy `anon` key to that session.

```powershell
npm.cmd ci --prefix tests/hosted/s3-revocation --ignore-scripts --no-audit --no-fund
$env:FOCUSCARD_STAGING_LEGACY_ANON_KEY = Read-Host 'Staging legacy anon key'
npm.cmd --prefix tests/hosted/s3-revocation test
```

The probe creates two disposable accounts and one PNG. It checks owner REST
access as a ready-state control, then issues signed S3 `GET` and `HEAD`, a
foreign-user `GET`, and an unsigned `GET`. It repeats the owner's full and
range S3 reads after the deletion transition while the Storage object still
exists. It records status, S3 error codes, request IDs, `cf-cache-status`
and `Age`. To pass, the ready S3 `GET` must return the original bytes and
the ready REST `GET` must be denied. With the existing guard, the ready REST
control succeeds and the ready S3 `GET` is expected to fail. Proving S3
revocation requires first demonstrating a successful ready S3 read.

The same Storage release (`v1.112.1-node-26.15.1`) logged the following on a
disposable loopback instance with the existing policy. Signed staging log
correlation remains an acceptance step. Use the emitted request IDs or fixture
path in the dashboard's Storage log filter.

| AWS command | Storage operation logged locally | Current guard |
| --- | --- | --- |
| `GetObject` | `storage.s3.object.get` | Owner while ready, foreign while ready, and owner while deleting all returned 404 `NoSuchKey` |
| `HeadObject` | `storage.s3.object.info` | Owner while ready returned 404 `NotFound` |

[Versioned operation definitions](https://github.com/supabase/storage/blob/v1.112.1/src/http/routes/operations.ts#L57)

## Forward-only policy proposal after `202612250003`

Review SQL only. `GetObject` supplies the response metadata needed for the
download. The app can use its existing file row for display metadata, so the
draft leaves `HeadObject` denied. The restrictive policy protects the
`mistake-book` bucket even in the presence of broader permissive policies.
Other buckets retain their own rules. The S3 signing limitation below must
be resolved before approving this draft.

```sql
begin;

alter policy mb_objects_select_guard on storage.objects
  using (bucket_id <> 'mistake-book' or (
    owner_id = (select auth.uid()::text) and exists (
      select 1 from public.mb_files f
      where f.object_key = storage.objects.name and f.user_id = (select auth.uid())
        and (
          (f.state = 'ready' and storage.allow_only_operation('storage.s3.object.get'))
          or (f.state = 'deleting' and storage.allow_only_operation('object.delete_many'))
        )
    )
  ));

commit;
```

Both REST read operations leave the ready branch. The guard continues to
block REST URL signing, listing, public URLs, copy, replace and direct
deletion. The `delete_many` branch and the separate DELETE guard continue
to authorize only the approved deletion lifecycle. Verify both legacy REST
download URLs and REST `info()` with the owner JWT, even while a file is
still `ready`.

Supabase S3 also supports query-presigned requests. In Storage v1.112.1,
query signing accepts a session token and resolves to the same `GetObject`
operation as a header-signed request. A guard that checks only the operation
cannot enforce header-only authentication. A session-presigned GET is still
subject to RLS on a fresh origin request, but allowing these URLs would
conflict with a requirement to keep download signing blocked. Direct S3
therefore needs a supported, enforced header-only mode before adoption.
[S3 compatibility](https://supabase.com/docs/guides/storage/s3/compatibility) ·
[S3 authentication routing](https://github.com/supabase/storage/blob/v1.112.1/src/http/plugins/signature-v4.ts) ·
[S3 operation routing](https://github.com/supabase/storage/blob/v1.112.1/src/http/routes/s3/index.ts)

## REST cache cutover

1. Before the cutover, warm representative legacy REST URLs with disposable
   owners and retain the same JWTs for replay. Gate rollout until the old
   endpoint can no longer serve cached data. A client feature flag cannot
   cut off direct requests to Supabase.
2. Apply the approved REST denial at the origin before purging, so prior URLs
   cannot refill the cache. Queue an exact-object or `mistake-book` bucket
   purge from a trusted operator process. Manual purge requires a privileged
   server credential and is documented for Pro and above. Confirm plan
   support first. If unavailable, keep the strict-revocation cutover gated
   until the old authenticated cache entries expire and replay checks pass.
   [Supabase CDN purge](https://supabase.com/docs/guides/storage/cdn/purge-cdn-cache)
3. Allow for propagation and replay the warmed URLs with the original JWTs
   and URL variants, without nonces. Gate release on denial at representative
   locations and fresh denial at the origin. A purge can take up to 60 seconds
   and cannot invalidate browser caches. New application reads should avoid
   persistent browser or service-worker caching and use `private, no-store`
   response cache control where supported. Existing local bytes and browser
   cache copies are outside server-side revocation. [Supabase authenticated caching](https://supabase.com/docs/guides/storage/cdn/smart-cdn#authenticated-urls-and-cdn-caching)
4. Reissue the same S3 `GET`, including a range read, after deletion begins.
   Require denial before the object is removed, as well as exact owner bytes
   before deletion and the existing lifecycle and quota regressions. A request
   authorized before the transition can finish streaming. A request starting
   after commit must be checked against current state.

## Architecture recommendation

Recommend an Edge Function proxy for the requirements as written. Remove
the ready branch of the user Storage guard entirely and retain the deleting
`delete_many` branch. Verify the caller JWT for every request and query the
primary database for the owner's current `ready` record. Resolve the object
key from that record. Stream from an uncached backend using server-side
credentials with access limited to the intended bucket and key in the
handler. Support valid byte ranges with `206` and invalid ranges with `416`.
Check current state on every range request. Return `Cache-Control: private,
no-store` on all responses. Test maximum-size PDFs, timeouts, cancellation
and concurrent deletion. Previously authorized streams can finish. The
same REST cache retirement is required before the proxy is the sole read
path.
[Edge Function authentication](https://supabase.com/docs/guides/functions/auth) · [Edge Function runtime limits](https://supabase.com/docs/guides/functions/limits)

Direct S3 would avoid a proxy hop and keep read authorization in Storage
RLS. Revisit it if Supabase confirms a supported non-legacy session mode
and an enforced way to block query-presigned reads. Verify the approved
configuration in Staging, including CORS, exact bytes and denial on replay.
[Supabase cache guidance](https://supabase.com/kb/troubleshooting/storage-private-bucket-files-still-accessible-after-remove-access-or-logout)
