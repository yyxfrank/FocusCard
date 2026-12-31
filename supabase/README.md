# Database rollout

## Mistake Book database foundation (Slice 1.1)

After the four existing migrations through `202610130001_account_overview.sql`,
apply [the tables and policies](migrations/202612230001_mistake_book_foundation.sql)
followed by [the record commands](migrations/202612230002_mistake_book_record_commands.sql).
Use PostgreSQL 14 or later. The migration role needs permission to create a
restricted non-login role and transfer function ownership. Keep `mb_private`
outside the exposed API schemas. The writer needs execution of `auth.uid()`
but does not need access to the Auth schema. The SQL-standard function body
binds that reference during migration. Verify a signed-in capture after rollout
with the project's actual role grants.

All five tables use owner RLS with `auth.uid()`. Authenticated users can insert
names into `mb_subjects` and `mb_years`, and names with an owned parent ID into
`mb_topics` and `mb_courses`. Names are unique within each owner and parent
after trimming and case folding. A record's topic requires its matching subject.
Course selection is independent. Regular lists of `mb_records` should filter
on `published_at is not null and archived_at is null`.

| Authenticated RPC | Write boundary |
| --- | --- |
| `mb_create_record` | Supply a stable UUID, original text and optional note. Reusing the ID with the original input returns the current row. Changed input conflicts. |
| `mb_edit_record` | Replace note, observation time, question and source. After the [optional Rule migration](migrations/202612260014_mistake_book_optional_rules.sql), saving the first Error Occurrence moves the record from `inbox` to `analysing`. |
| `mb_classify_record` | Replace kind, capture reason, course, subject, topic and tags. Tags are trimmed, lowercased and deduplicated. Classification preserves workflow. |
| `mb_set_record_archived` | Set or clear the archive timestamp using a boolean. Evidence and workflow are preserved. |

Edits take the ID and expected integer revision. Send all fields in the
corresponding group, using null to clear optional values and an empty array
to clear tags. On a revision conflict, reload and compare before retrying.
`capture_note_digest` identifies the initial note for retries. `revision_xid`
keeps multiple record writes in one transaction on the same revision.
Both are server-maintained.

`captured_text` is nullable for unpublished rows. This slice can publish
only nonblank text and preserves it verbatim. Completion requires confirmed
occurrences in Slice 3, so no current command can set `complete`.

Run `node --test tests/mistake-database.test.mjs` at the repository root for
the PGlite checks. Before deploying, verify schema exposure, grants and
concurrent edits with independent sessions in Supabase staging.

## Mistake Profile counts (Slice 1.3)

For a local check, run `node --test tests/mistake-database.test.mjs`
from the repository root. It applies the migrations to a disposable
PGlite database and tests counts with two simulated accounts.

For a persistent test project, confirm the Web client's
`VITE_SUPABASE_URL` points to that project's URL. Open the project's
[SQL Editor](https://supabase.com/docs/guides/database/functions) and
choose **New query**. Check that the two foundation migrations above
have already been applied.

After both foundation migrations, apply [the dashboard query](migrations/202612230003_mistake_book_dashboard.sql).
Paste the whole file, including `begin` and `commit`, and click **Run**.
In a separate query, check the registration with
`select to_regprocedure('public.mb_dashboard_counts()');`.
Expect a function name. To verify the counts, sign in to the Web app
with a test account and open **Profile → Mistake Profile**. Calling the function without a signed-in identity
raises `Sign in to view your dashboard`.

The read-only `mb_dashboard_counts()` RPC takes no arguments and runs with
the authenticated caller's privileges and RLS. It counts all published
records, including archived ones, and the unarchived published `inbox`
subset in a single statement. No content or other users' counts are returned.
If the RPC is missing, Mistake Profile shows a retryable error. Home
still works independently. The migration creates no new tables.

## Mistake Book private files (Slice 2.1)

The [private file migration](migrations/202612250001_mistake_book_private_files.sql)
adds owner-scoped file reservations and Storage policies after the batch archive
migration. The [write lock migration](migrations/202612250002_mistake_book_file_write_lock.sql)
follows it and synchronizes upload commits with deletion. File reservations
and uploads stay disabled until an operator configures the environment's file
limits. The current web UI has no file picker.

### Stage the bucket and limits

1. In the staging dashboard, record the global per-object upload limit and
   current project Storage usage and headroom. Separately choose a cumulative
   per-user quota that can accommodate at least one full bucket-sized hold.
   Record the Storage release and verify that buckets and objects use RLS.
2. Create `mistake-book` through the dashboard or Storage API. Set it to
   private with versioning disabled, set a measured per-object limit of at
   most 30 MiB, and allow only `image/png`, `image/jpeg`, `image/webp` and
   `application/pdf`. Keep the bucket limit at or below the project's upload
   limit. The app also caps images at 10 MiB and PDFs at 30 MiB.
3. Inspect the configuration, policies, grants, and object trigger with the
   read-only checks below.
4. After approval, set the single `mb_private.file_settings` row in staging.
   Supply `quota_bytes` and `max_pending` (1–50). Use a separate verified
   configuration for each deployment.
   A pending file holds the entire bucket limit until Storage verifies its
   exact byte count. The `deleting` state retains the existing charge.

```sql
select id, public, file_size_limit, allowed_mime_types,
       to_jsonb(b)->>'versioning_status' as versioning_status
from storage.buckets b where id = 'mistake-book';

select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'storage' and c.relname in ('buckets', 'objects');

select tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname = 'storage' and tablename in ('buckets', 'objects');

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'storage' and table_name in ('buckets', 'objects');

select tgname, tgenabled, pg_get_triggerdef(oid)
from pg_trigger where tgrelid = 'storage.objects'::regclass
  and tgname = 'mb_lock_file_for_storage_write';
```

### Exercise the lifecycle on staging

- With two separate signed-in clients, race enough reservations for one user
  to exceed quota. The combined accepted holds must fit. Retry a reservation
  with the same file UUID and again with changed size. Expect the first to
  return the same row and the changed input to fail.
- Upload using the user's JWT and standard non-upsert upload to the exact
  returned key. Try a small raster image, an allowed PDF above 6 MiB if the
  environment allows it, an over-limit file, and a nonmatching MIME or size.
  Try both JWT-based standard and TUS routes. The current policies allow the
  standard upload operation and must reject TUS. Keep TUS off until its
  authorization, expiry, resume and deletion race are verified.
- Drop the upload and finalization responses independently, then recover by
  file ID. Verify one ready object or a pending reservation if bytes never
  committed. Exercise the proxy as owner, another user and signed out. For
  each ready PNG and PDF verify byte equality, HEAD and byte ranges. Replay
  those same URLs and tokens while deleting, before removal. Require denial.
  Check direct Storage access separately, including REST metadata, downloads,
  listing, signing, public URLs, replace, copy and direct deletion.
- Slow or interrupt an upload, call `mb_begin_file_delete`, and race a
  completion against tombstoning. Check that the exact key cannot reappear
  and that `mb_finish_file_delete` retains the charge whenever its Storage
  row remains. Repeat with a lost delete response and a recoverable
  transfer error. Compare Storage usage separately if the service queued
  cleanup of uncommitted bytes.

### Recover interrupted work

Use the original file UUID. `mb_finalize_file` reads Storage metadata and
returns `pending` if there is no object. A metadata mismatch retains the
hold and needs inspection. Once `mb_begin_file_delete` commits, remove
the exact key through the Storage API, then call `mb_finish_file_delete`.
That RPC independently checks Storage metadata for absence before
releasing quota. Use the same operations on retry.

Uploads and deletion lock the same file row during their database
transactions. The trigger runs on the final Storage metadata write.
If the upload commits first, deletion sees the object and keeps the charge
until Storage removes it. If deletion marks the file first, Storage rejects
the metadata write. A transfer may still be unwinding in the backend.
Supabase handles cleanup of uncommitted bytes. [Supabase upload FAQ](https://supabase.com/docs/guides/storage/uploads/faq)

Operators can inspect expired pending files, deleting files,
missing ready objects and orphan keys using an admin SQL
session. Compare `public.mb_files.object_key` with `storage.objects.name`
in the `mistake-book` bucket. Use the Storage API for cleanup and keep valid
ready evidence. Before removing an Auth account, stop new uploads and
complete the deletion lifecycle for its files. Treat Storage metadata
as read-only.
[Supabase Storage schema guidance](https://supabase.com/docs/guides/storage/schema/design)

Run `node --test tests/mistake-files.test.mjs` for local SQL and client tests.
The Storage fixture simulates metadata and operation names. The staging
checks above exercise the hosted transfer, limits, and independent sessions.

To exercise the real commit path locally, use a fresh PostgreSQL database
named `focuscard_storage_test` and a local Supabase Storage server with its
own schema initialized. Set `FOCUSCARD_STORAGE_TEST_DB` and
`FOCUSCARD_STORAGE_TEST_URL` to loopback endpoints, and
`FOCUSCARD_STORAGE_TEST_JWT_SECRET` to the local server's test secret. Set
`FOCUSCARD_STORAGE_TEST_PSQL` if `psql` is outside the path.
`node --test tests/local-storage/mistake-files-race.mjs` installs the
app migrations into that disposable database and runs standard HTTP uploads
against the deletion RPC. It pauses the actual Storage transaction before
and after the row lock to verify both race orderings.

The staging harness runs with
`node --test tests/hosted/mistake-files.mjs`. It accepts only the explicit
`FOCUSCARD_HOSTED_TEST_PROJECT=tbyyaudfhsrsiqulzuvb` target and reads
`FOCUSCARD_STAGING_PUBLISHABLE_KEY` and `FOCUSCARD_STAGING_ADMIN_KEY`
from its process environment. It creates two disposable Auth users
and removes their exact test keys before deleting the accounts.
Its default preflight expects the write lock migration and zero settings
rows. After configuration is approved and inserted, set
`FOCUSCARD_STAGING_VERIFICATION=enabled`
and pass the approved `FOCUSCARD_STAGING_QUOTA_BYTES` and
`FOCUSCARD_STAGING_MAX_PENDING` to run the authenticated suite.

### Download revocation after deletion begins

Use `GET /functions/v1/mistake-file-download/{file_uuid}` with the caller's
bearer JWT and project publishable key in `apikey`. Use `HEAD` for metadata.
Read the binary response with `fetch` and `cache: 'no-store'`. Exclude these
responses from service-worker caches. Single byte ranges return 206 and
invalid or multiple ranges return 416. Missing credentials return 401.
Foreign, pending, deleting and deleted files return 404.

The [Edge Function](functions/mistake-file-download/index.ts) validates
every token with Auth and POSTs to `mb_resolve_file_download` with that
same JWT. The RPC checks the current owner's ready row against Storage
ownership, path, size and media type in one database statement. Only then
can the function stream a fresh server-authenticated Storage read for the
canonical object. The server credential stays inside the function. Responses
carry `Cache-Control: private, no-store`. An already authorized transfer may
finish. Every new request after `mb_begin_file_delete` commits must fail,
including subsequent ranges. Previously delivered copies remain local.

### Staging cutover after approval

1. Before the policy change, warm both old REST URL forms on disposable
   files. Retain the original URLs and sessions privately for replay.
   The previous staging run returned `200 HIT` on the old authenticated
   URL while a fresh request returned `400 NoSuchKey`.
2. Deploy the function with the project configuration and verify the
   runtime has the default publishable and secret keys or their legacy
   equivalents. Apply the [forward migration](migrations/202612250004_mistake_book_file_download_proxy.sql)
   after `202612250003`. It creates the RPC and denies direct user REST
   and S3 reads together. The deleting-state `delete_many` branch remains.
3. Purge the old bucket cache after origin denial is active. Allow up to
   60 seconds for propagation. If purge is unavailable, wait until every
   previously eligible JWT has expired. Keep rollout gated until the old
   warmed URLs and fresh variants are denied. Test the original JWTs
   during their validity where possible and confirm denial with new JWTs.
   [Authenticated CDN behavior](https://supabase.com/docs/guides/storage/cdn/smart-cdn#authenticated-urls-and-cdn-caching) · [Purge support](https://supabase.com/docs/guides/storage/cdn/purge-cdn-cache)
4. Run the enabled hosted lifecycle suite with the new function and
   migration together. Verify the deployment's maximum PDF size and
   check the cache and range headers through the hosted gateway.
   [Edge Function limits](https://supabase.com/docs/guides/functions/limits)

## Web AI assistant (bring your own API key)

Deploy the new authenticated Edge Function from the linked project root:

```sh
npx supabase functions deploy ai-answer
```

If this checkout is not linked, pass `--project-ref YOUR_PROJECT_REF` or link
the intended Supabase project first. `supabase/config.toml` disables gateway
JWT verification for this function because it supports current signing keys;
the handler itself requires a Bearer token and validates it with
`auth.getUser` **before** reading a supplied API key or contacting a provider.
Do not replace this with an anonymous or service-role-only handler.
The standard Edge Function `SUPABASE_URL` and `SUPABASE_ANON_KEY` environment
variables are sufficient. Never log request bodies or add API keys to VITE_* variables.

Apply [the account AI settings migration](migrations/202612310029_account_ai_settings.sql)
in Staging before deploying the updated Web app. It uses Supabase Vault for
encrypted key storage and limits both settings RPCs to the authenticated account.
Keep the Vault and `ai_private` schemas private. [Supabase Vault](https://supabase.com/docs/guides/database/vault)

Under **Profile → AI API**, choose a service and model, then paste a key to save
and activate that configuration. **Save and enable** also works for typed keys.
Flashcards and Mistake Book each retain their own service selection, model and
keys. The signed-in Web app loads these settings into memory. **Clear Key**
removes the selected credential from the account. Each generation forwards the
chosen key and question through the existing Edge Function to the provider.
Calls are billed to that user's provider account.

Verify on Staging with disposable keys and two accounts. Paste a key in each AI
form, sign out and sign back in, then check both forms and their selected
models. Sign in as the other user and check that the settings are separate.
Clear a key and reload to confirm the removal.

With a deck selected, write a question on the front and check AI回答 above the
back editor to generate once. When checked before writing the question, fill
the question and click 生成回答. Subsequent front edits require an explicit
regeneration rather than a paid request on every keystroke. Replacing an
existing answer requires confirmation. Answers remain editable and unsaved
until the normal card-save action. Code-mode front examples are converted to
fenced Markdown before sending; hidden editor metadata is not sent.

Cancellation, draft edits and navigation invalidate in-flight responses;
late results cannot overwrite another card or manual edits. Generation is
single-flight, has a 60-second upstream timeout, and reports authentication,
quota, model, network and incomplete-answer errors without clearing the draft.
Cancelling cannot guarantee a provider stops processing or waives its charge.
Only the three fixed official API hosts are allowed; custom URLs are not accepted.
Provider error bodies and reasoning text are never shown in the editor.

Adapters follow the official [OpenAI Responses text-generation docs](https://developers.openai.com/api/docs/guides/text),
[Gemini generateContent reference](https://ai.google.dev/api/generate-content),
and [DeepSeek Chat Completions example](https://api-docs.deepseek.com/api_samples/chat_curl/).
Default models are `gpt-4.1-mini`, `gemini-3.8-flash`, and `deepseek-flash`;
users can edit model IDs according to their account access. OpenAI requests
set `store: false`. This disables stored response retrieval, not every form
of provider retention; the provider's own data policies still apply.
Tests mock provider responses and do not spend real API credits.

## Web account overview

Apply `migrations/202610130001_account_overview.sql` after the ownership and
username migrations to enable the web account page. Choose **Profile** in
the top-left workspace menu. Deck names open their card list. Right-click a deck
or use its ⋯ button to browse cards, add a card, or review that deck.

The read-only `get_account_overview` RPC aggregates all owned decks and cards
in PostgreSQL, including libraries larger than the API's row limit. It uses
the caller's authentication and existing RLS; it does not expose other accounts.
Tomorrow's count includes all cards due before the end of the next local
calendar day, including overdue cards, without applying daily review limits.
It reflects the current schedule and changes after reviews. Registration days
use local calendar dates and count the registration date as day 1. Check-in
streaks use the same local-date rules as the mobile app.

The page refreshes on entry, on database changes, when returning to the tab,
every minute while visible, and through the refresh button. No migration is
run automatically; a missing RPC produces an actionable error on the page.

## Username login

The updated clients sign in with username/password and register with
username/email/password. Follow [USERNAME_LOGIN.md](USERNAME_LOGIN.md) to apply
the username migration, deploy its Edge Function, enable Confirm Email, and
assign a readable username to existing accounts. The Email provider stays enabled.
Existing account passwords and card ownership are unchanged.

Use the [Web account verification checklist](ACCOUNT_AUTH.md) to configure
account email links and verify the signup, email change and password flows.

## Initial administrator

Choose the owner email locally. Create this account using
the app's Create account button and confirm its email, then run
a copy of `assign_administrator.example.sql` with `owner@example.com` replaced by the owner email in the Supabase SQL Editor after the main migration.
It marks the account as administrator and assigns all unassigned legacy decks
and one legacy check-in per date to it. Existing assigned decks and duplicate
legacy check-ins are preserved. The role is a trusted metadata label; current
RLS still restricts this account to its own decks. There is no cross-user admin
dashboard or automatic bypass of user isolation.

Alternatively, administrators with a service-role key can run
`node --env-file=.env.admin supabase/create_administrator.mjs` from the project
root. The ignored `.env.admin` needs `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` and `ADMIN_EMAIL`; optionally set `SUPABASE_INVITE_REDIRECT_URL` to
an allowed password-setup page. This invites the account if it does not exist
and sets its role without changing existing passwords. Run the assignment SQL
afterward. The current app has no invitation password-setup page, so registering
through Create account is the simplest available path. Never share the key in
chat or place it in VITE_* / EXPO_PUBLIC_* variables.

## Migration

The clients now require Supabase email/password authentication and the migration
`migrations/202610080001_user_isolation_and_reviews.sql`. Apply that file in the
Supabase SQL editor before using the updated clients. Enable the Email provider
in Authentication; if confirmation is enabled, confirm the email before signing
in. Use the same account in both apps.

The migration enables RLS and replaces existing policies on decks, cards,
check_ins and review_events. Users can access only their decks, their decks'
cards, and their own check-ins/review history. Anonymous access is revoked.
Review history can only be written through record_review. The RPC checks
ownership, locks the deck, enforces the daily limit, and commits the SRS update
and history entry together. Each distinct card counts once per UTC day; the
intraday requeue does not consume another slot. Changing the configured limit
changes today's allowance too. Daily quotas reset at 00:00 UTC on every device.
Check-in streaks and local completion badges use the device's calendar date.

Existing rows are preserved with a null user_id and therefore hidden from
clients. An administrator must assign them deliberately after the owner creates
an account. Do not automatically assign shared data to the first person who
signs in. For a single previous owner, review the rows and run:

```sql
-- Replace OWNER-UUID with the intended auth.users.id. Run only after reviewing
-- all unassigned rows; this assigns every legacy deck to that single owner.
begin;
update public.decks set user_id = 'OWNER-UUID' where user_id is null;
update public.check_ins c set user_id = 'OWNER-UUID'
where c.id in (
  select distinct on (legacy.check_in_date) legacy.id
  from public.check_ins legacy
  where legacy.user_id is null and not exists (
    select 1 from public.check_ins owned
    where owned.user_id = 'OWNER-UUID' and owned.check_in_date = legacy.check_in_date
  )
  order by legacy.check_in_date, legacy.id
);
commit;
-- Duplicate legacy check-ins remain unassigned and preserved.
```

The migration adds decks/cards/check_ins to supabase_realtime when that
publication exists. Verify Realtime is enabled for those tables in Supabase.
The clients subscribe to changes and release subscriptions when unmounted.
Dashboard counts are aggregated in PostgreSQL by get_due_counts, so fetching
more than 200 or 1000 due cards does not truncate the badge counts.
Check-ins are upserted by user and date, allowing multiple completed decks in
one day without duplicate errors.

No migration is executed automatically by the app. The migration assumes UUID
deck/card IDs and the column names already used by the clients; inspect your
existing schema before applying it. Keep service_role keys out of both clients.
Local regression tests exercise the migration against a temporary PostgreSQL
engine with two simulated authenticated users; they do not validate your cloud
project or its Auth/Realtime configuration.

Run `npm install` at the repository root and in both client directories, then
`npm test` at the root for database, SRS, session-failure and math-parser tests.
Native math renders locally with KaTeX MathML inside WebView; it does not fetch
rendering scripts or fonts from a CDN. Test the final presentation on Android
and iOS devices after rebuilding the native app with the new dependencies.
