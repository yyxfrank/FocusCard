# FocusCards Mistake Book --- `tasks.md`

> **Execution rule:** Codex implements one coherent task, verifies it,
> hands it back to the user, and stops. The user manually verifies and
> commits before Codex advances. A task should represent a complete,
> independently testable user-facing or security-critical
> increment---not an individual React component, database table or API
> endpoint.

## 1. Sources of truth

Before each task, read:

1.  [Decision Log](docs/decisions-mistake-book.md) and
    [Technical Design](docs/mistake-book-technical-design.md).
2.  This `tasks.md`, including later accepted revisions to earlier tasks.
3.  [S4_Specification.md](S4_Specification.md) for review policy. The user
    confirmed in S4.0 that it takes precedence for Slice 4.
4.  [S5_Specification.md](S5_Specification.md) for Integrated AI
    Analysis. Its Slice 5 scope replaces the legacy external exchange
    plan in the Decision Log and Technical Design, including the old
    exchange acceptance and replay criteria. Use the existing design
    for shared data models, owner isolation and private Storage.
5.  Applicable `AGENTS.md` files and repository instructions.

Priority: confirmed product decisions (including the latest Decision Log
entries) → approved Technical Design, updated to reflect those decisions
→ this task breakdown. If the documents conflict, stop and report the
conflict; do not invent a resolution.

## 2. Mandatory one-task protocol

For every task:

1.  Check branch, `git status`, latest commit and existing user changes.
    Never discard unrelated work.
2.  Inspect the existing implementation and relevant design sections
    before editing.
3.  Execute only the first task marked `READY`. Do not bundle later
    tasks.
4.  Keep the changes within the task's scope. Explain any essential
    adjacent change.
5.  Add/update meaningful tests.
6.  Run relevant automated tests, lint and build checks. Use normal
    Playwright assertions for UI tasks. Read or use the `prove-it` skill
    and capture screenshots only when the user explicitly requests
    `prove-it`. Delete temporary screenshots from that run afterward.
7.  Report exact commands and observed results. Separate automated
    verification, code inspection and unverified items. Never claim an
    unrun check passed.
8.  Set the task to `AWAITING USER VERIFICATION`, add a short
    implementation note, provide the handoff report and stop.
9.  Do not commit, push, deploy or run destructive commands against
    production/shared databases unless explicitly asked.

### User verification and continuation

-   The user checks the result and creates the Git commit.
-   Only after the user confirms verification and commit may Codex
    verify the commit, mark the task `DONE` and start the next `READY`
    task.
-   If the user finds a defect, fix the current task, rerun checks and
    return it to `AWAITING USER VERIFICATION`.
-   If an unresolved product decision, credential or staging dependency
    blocks safe implementation, mark the task `BLOCKED` and ask. Do not
    guess.

### Handoff report

After every task, report:

-   Task ID and title.
-   What changed and important files/migrations.
-   Tests/checks run, with exact commands and results.
-   Browser test results for UI changes. Report `prove-it` and
    screenshot cleanup only when explicitly requested.
-   Manual checks for the user.
-   Known limitations and anything not verified.
-   Confirmation that no later task was started.
-   Current Git status and commit status.

### Status values

-   `DONE` --- user verified and committed.
-   `READY` --- next task may start.
-   `NOT STARTED` --- queued.
-   `IN PROGRESS` --- currently being implemented.
-   `AWAITING USER VERIFICATION` --- implementation handed off. Record
    any existing commit separately until the user confirms acceptance.
-   `COMMIT CHECK REQUIRED` --- previously reported as implemented;
    verify its commit in Git before changing status.
-   `BLOCKED` --- a real dependency or unresolved decision prevents safe
    progress.

------------------------------------------------------------------------

## 3. Overall progress

**2026-12-28 · `main` at `7117e1a`.** The user confirmed acceptance
through Slice 4, including the separate evidence enhancement. S5.1 and
S5.2 are implemented locally and await user verification.

| Slice | Status | Current scope |
| --- | --- | --- |
| 1. Core text workflow | `DONE` | Home, capture, Inbox, editing, batch changes, archive and search |
| 2. Files and Course Library | `DONE` | Private images and PDFs, source links, Academic Year and Course |
| 3. Error Intelligence | `DONE` | Diagnosis, global Patterns, direct evidence, Knowledge Gaps and membership history |
| 4. Review Engine | `DONE` | Review queues, schedules, history, reassessment and manual acceptance |
| 5. Integrated AI Analysis | `IN PROGRESS` | S5.1–S5.2 await user verification. S5.3–S5.5 remain queued. |
| 6. Integration and release | `NOT STARTED` | Hosted checks, personal acceptance, Flashcards compatibility and rollback |

**Current Web setup.** Enable `VITE_MISTAKE_BOOK_ENABLED=true` and
restart Vite or rebuild. The full workflow uses the ordered
[Supabase migrations](supabase/migrations) through `202612310027`,
configured private Storage and the `mistake-file-download`,
`mistake-review` and `mistake-ai` Edge Functions. Hosted deployment is
tracked separately from code completion.

**Reading earlier tasks.** Verification results and setup notes below
describe each task at handoff. Later changes include Academic Year and
Course replacing Subject and Topic controls (S2.3.2), per-Occurrence
categories and optional rules (S3.1), global Patterns only (S3.2), and
the enabled **错题复习** action (S4.1).

# Slice 1 --- Core text workflow

**Outcome:** A user can capture a mistake, see it in Inbox, open and
edit it, review their learning status in Profile, classify
records, archive them and find them again.

**Slice exit criteria:** Technical Design A1 text path, A2
classification/batch, A4 record type/concept handling and A8 isolation,
plus preservation of existing Flashcards drafts and workflows.

### S1.1 --- Database Foundation

**Status: DONE**

User confirmed manual verification. Both migrations are in `2946137`.
The local PGlite tests passed and were excluded from that commit by
`.gitignore`.

### S1.2 --- Quick Capture + Mistake Inbox

**Status: DONE**

**Goal:** Deliver the minimum-friction text capture path and a reliable
Inbox.

-   Require only meaningful non-whitespace capture text; course,
    subject, topic, type, reason and tags remain optional at capture
    time.
-   Preserve nonblank original capture text and follow the approved
    nullable/normalization rule.
-   Create records through the approved owner-scoped database
    operation/publication path.
-   Use a stable request identity for safe retry after ambiguous
    responses; prevent rapid repeated submissions.
-   Show saving, success and failure feedback. Preserve entered text
    after failure.
-   Display the current user's records in Inbox with useful preview,
    timestamp and workflow status.
-   Provide loading, empty, error and retry states; refresh after
    capture and preserve records after reload.
-   Include only the minimum Mistake Book workspace entry/navigation
    needed to access the implemented Inbox; reuse existing
    implementation rather than rebuilding it.

**Accept:** valid text creates one record; empty/whitespace-only input
is rejected; repeated/ambiguous retries do not duplicate; failed saves
do not falsely show success or lose text; records persist and are
owner-isolated.

**Implementation note:** User confirmed manual verification. Quick
Capture and Inbox are in `2946137`. The local Edge/Playwright suite
passed and was excluded from that commit by `.gitignore`.

**Out of scope:** Record Detail editing, image/PDF uploads, OCR,
structured diagnosis, Patterns, AI and Review Engine.

### S1.3 --- Home Dashboard and post-login landing

**Status: DONE**

The user confirmed manual acceptance. The S1.3 implementation is committed in `305b53f`.

**Implementation note (2026-12-23).** Aligned Technical Design §4 with
D39–D40. The enabled preview opens Home on ordinary sign-in and accepts
one-time `?view=cards`, `?view=mistake-book` and `?view=profile` links.
Home reuses both creation flows and preserves card drafts. Signing out
clears login form values. Apply `202612230003_mistake_book_dashboard.sql`
after S1.1 for owner-only published totals (including archived records)
and the active Inbox count. The user confirmed manual verification of
the original S1.3 dashboard and requested the navigation changes below.

**Navigation follow-up.** The FocusCards logo returns to Home. Shared
top-left breadcrumbs switch workspaces and Flashcard views. The card
draft and list survive switching, and leaving a pending capture or
active review requires confirmation.

**Home and Profile follow-up (D41).** Personal information stays visible
above AI API, Mistake Profile and Flashcard Profile. Home has four
actions. The review deck is independent of the editor draft. Mistake
review was disabled until S4.1. D41 required no additional SQL.

**Local verification (2026-12-23).** Edge used local Vite and PGlite
with simulated authentication and REST. No hosted database was tested.

-   `npm.cmd test` passed 79 tests.
-   `npm.cmd --prefix focuscards-web run lint` passed.
-   `npm.cmd --prefix focuscards-web run build` passed with the existing
    chunk size warning.
-   `git diff --check` passed with Windows line ending notices.
-   The following command passed 18 browser tests. All 65 temporary
    screenshots were removed automatically.

```powershell
$env:NODE_PATH="$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
$env:BROWSER_CHANNEL="msedge"
node --test --test-concurrency=1 tests/browser/mistake-inbox.mjs tests/browser/mistake-dashboard.mjs
```

**Goal:** Make a personal learning Dashboard the normal signed-in home
page, instead of dropping users directly into Flashcard creation.

**Design prerequisite:** Align Technical Design §4 with Decision Log
D39--D41 before changing the application. Preserve the existing
AuthGate/account boundary and avoid an unnecessary router migration.

**Scope**

-   On ordinary successful sign-in, land on a Home/Learning Dashboard
    when there is no explicit return destination.
-   Keep the Dashboard distinct from the existing Profile/Account
    Settings page.
-   Show owner-scoped Mistake Book statistics in Mistake Profile. At minimum,
    show total records and Inbox/pending-analysis count. Add further
    workflow breakdowns only where the existing state model gives them
    an unambiguous meaning.
-   Do not hard-code, fabricate or infer counts. Use owner-scoped
    queries and clear loading, empty and error states.
-   Limit Home to **错误记录**, **闪卡创建**, **错题复习** (enabled in S4.1)
    and **闪卡复习**. Keep account statistics in Profile.
-   Reuse existing flows; do not build duplicate capture/editor forms or
    merge the two data models.
-   Preserve explicit protected deep-link destinations through
    authentication. Do not redirect away from a requested destination
    merely because the user has just signed in.
-   Do not force-navigate to Dashboard on every render. Preserve
    sensible in-app navigation and draft state.
-   Keep the layout responsive, keyboard accessible and consistent with
    the existing design system.

**Accept**

-   A normal sign-in lands on Dashboard.
-   A protected deep link returns to its intended destination after
    sign-in.
-   **错误记录** opens Quick Capture. **闪卡创建** opens the card editor.
    **闪卡复习** opens a deck picker and the existing review flow.
    Review of a different deck preserves the editor draft.
-   Profile counts match the authenticated user's database records and
    update after relevant changes.
-   Empty/new accounts show meaningful zero/empty states; failures are
    not displayed as zero.
-   Two users cannot see each other's counts or recent/private data.
-   Existing Flashcards creation, review, profile/settings and Mistake
    Book navigation remain functional.

**Out of scope:** Recent Activity feed, charts, streak redesign,
Pattern/mastery/review statistics before those features exist, new
database tables solely for dashboard counters, mobile dashboard changes
and profile/settings redesign.

### S1.4 --- Record Detail and incomplete-record editing

**Status: DONE**

Marked done at the user's direction. Web implementation is in `43a57e9`;
the detail-fields migration is in `5fb6de9`.

**Implementation.** Inbox and a basic All Records list link to Record
Detail. All Records shows active, published entries across workflows so
drafts remain reachable after leaving Inbox. Save draft and Save
classification use the existing revision-checked RPCs independently.
After a conflict, users can copy their drafts before confirming a reload.
S2.3.2 replaced Subject and Topic controls with Academic Context.
S3.1 enabled Finish once the record meets its diagnosis requirements.

**Local verification.** `npm.cmd test` passed 79 tests.
`npm.cmd --prefix focuscards-web run lint` and
`npm.cmd --prefix focuscards-web run build` passed. The build reported the
existing chunk size warning. `git diff --check` passed with Windows line
ending notices. The Edge command below passed 24 tests using Vite and a
disposable PGlite database with simulated auth and REST. Desktop and
320-pixel layouts were inspected. All 72 temporary screenshots were
removed. Hosted Supabase remains to be checked during manual acceptance.

```powershell
$env:NODE_PATH="$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
$env:BROWSER_CHANNEL="msedge"
node --test --test-concurrency=1 tests/browser/mistake-inbox.mjs tests/browser/mistake-dashboard.mjs tests/browser/mistake-detail.mjs
```

**Goal:** Let users reopen a captured mistake, add context gradually and
save incomplete work without losing the original capture.

-   Implement Record Detail navigation from Inbox and All Records.
-   Support editing the approved base fields available in Slice 1, such
    as note, question description, source text,
    type, capture reason, subject, topic and tags.
-   Keep `captured_text` immutable and separate from later question
    descriptions or transcriptions.
-   Support partial/incomplete records and explicit save feedback.
-   Use expected revisions and the approved owner-scoped write command.
-   Detect stale edits from another tab/session and offer reload or
    compare/reapply; never silently overwrite.
-   Follow the approved workflow: first saved analysis content may move
    the record to `analysing`; classification alone keeps it in Inbox.
-   Do not mark a record `complete` before the required confirmed
    occurrence exists. If structured occurrences are not yet available,
    keep Finish unavailable with a clear explanation.

**Accept:** records can be opened, edited, saved and reopened; original
capture remains unchanged; partial edits persist; stale conflicts are
detected; save failure preserves local edits; existing Flashcards
Markdown/code/math rendering is unchanged.

**Out of scope:** structured Error Occurrence editor, Pattern
assignment, AI diagnosis, image evidence and review tasks.

### S1.5 --- Classification, archive and search

**Status: DONE**

Marked done at the user's direction. Web implementation is in `5fb6de9`;
the organization and batch archive migrations are in `db941fd`.

**Implementation.** All Records and Archive use owner-scoped server
search with exact totals and stable timestamp and ID cursors. Batch
classification tracks up to 50 selected revisions and reports updated,
stale and failed records. Each field has independent keep, set and clear
actions. Record Detail archives and restores through the existing command.
Apply `202612240002_mistake_book_organization.sql` after
`202612240001_mistake_book_detail_fields.sql`.

**Verification.** `node --test tests/mistake-database.test.mjs` passed 19
tests. `npm.cmd test` passed 81 tests. Web lint and build passed, with the
existing chunk size warning on build. Edge passed 26 tests with the
command below. All 80 temporary screenshots were removed. Desktop batch
controls and 320-pixel filters were checked in Edge. Hosted Supabase
remains to be checked during manual acceptance.

```powershell
npm.cmd --prefix focuscards-web run lint
npm.cmd --prefix focuscards-web run build
$env:NODE_PATH="$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
$env:BROWSER_CHANNEL="msedge"
node --test --test-concurrency=1 tests/browser/mistake-inbox.mjs tests/browser/mistake-dashboard.mjs tests/browser/mistake-detail.mjs
```

**Goal:** Make a growing record collection easy to organize and
retrieve.

-   Add multi-select and batch classification for supported fields:
    subject, topic, type/reason and tags.
-   Leave untouched fields unchanged; clearing a field requires a
    separate explicit action.
-   Use bounded owner-scoped batch commands with record IDs and expected
    revisions.
-   Lock/process records in deterministic order and report updated,
    stale and failed records individually.
-   Do not reveal whether a foreign/unknown ID belongs to another user.
-   Extend the basic All Records list with archive access and search.
-   Implement reversible archive/unarchive. Archive is not permanent
    deletion and must preserve evidence/history.
-   Record Detail also offers permanent deletion after explicit user
    confirmation. Migration
    [027](supabase/migrations/202612310027_mistake_record_delete.sql)
    deletes the owned record and its diagnosis and independent review
    data. Shared Library documents and Patterns stay available. Pattern
    ratings remain with the deleted evidence removed. Attachment bytes
    are removed through the existing private Storage cleanup flow.
    Local verification passed 30 tests with
    `node --test tests/mistake-files.test.mjs` and two Edge tests with
    `node --test --test-concurrency=1 --test-name-pattern '^(deleting a record|Quick Capture and Record Detail keep Original Work)' tests/browser/mistake-image-capture.mjs`.
    The browser tests covered confirmation cancellation and retry after a
    Storage failure. Hosted migration and acceptance remain pending.
-   Implement server-side search over available record fields: capture
    text, note, question description, reasoning, source text, date,
    subject, topic, type/reason and tags.
-   Combine filter groups with AND and alternatives within a filter with
    OR, following the Technical Design.
-   Use stable cursor pagination and compute counts before paging.
    Return one summary per record and expand for details.
-   Defer Pattern/Occurrence filters until Slice 3.
-   See S4.1 for the schedule pause and restore behavior added later.

**Accept:** batch changes affect only selected records; omitted fields
remain unchanged; stale rows are surfaced; archive is reversible;
Chinese/English literal search works; pagination has no gaps/duplicates;
archived evidence remains accessible through the intended view.

**Out of scope:** permanent erasure, Pattern/Occurrence search, OCR and
review scheduling.

### S1.6 --- Slice 1 integration and acceptance gate

**Status: DONE**

Marked done at the user's direction. The Slice 1 Web changes through
`5fb6de9` and the two follow-up migrations in `db941fd` are committed.

**Implementation.** Slice 1 integration and acceptance gate. No new
feature code was required; the task verified the complete text workflow
and Dashboard together against the A1 text path, A2 classification/batch,
A4 record type/concept handling and A8 user isolation scenarios, plus
sign-in landing, protected deep-link return, Dashboard quick actions,
card draft round-trip and the existing Flashcards creation/review/profile
workflows. Apply `202612240002_mistake_book_organization.sql` and
`202612240003_mistake_book_batch_archive.sql` after
`202612240001_mistake_book_detail_fields.sql` in a test or hosted
environment.

**Verification.** `npm.cmd test` passed 82 tests, including the 19
`tests/mistake-database.test.mjs` tests. Web lint and build passed, with
the existing chunk size warning on build. `git diff --check` passed with
Windows line-ending notices. Edge passed 27 browser tests with the
command below; the full Dashboard → Quick Capture → Inbox → Record Detail
→ Edit → All Records → Classification → Archive/Unarchive → Search flow,
accessibility, keyboard, loading and error states are exercised across
the three suites. No Critical or High findings were identified. Hosted
Supabase remains to be checked during manual acceptance.

```powershell
npm.cmd --prefix focuscards-web run lint
npm.cmd --prefix focuscards-web run build
$env:NODE_PATH="$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
$env:BROWSER_CHANNEL="msedge"
node --test --test-concurrency=1 tests/browser/mistake-inbox.mjs tests/browser/mistake-dashboard.mjs tests/browser/mistake-detail.mjs
```

**Goal:** Prove that the complete text-based workflow and Dashboard work
together before moving to files.

-   Complete the relevant Slice 1 acceptance scenarios: A1 text path, A2
    classification/batch, A4 record type/concept handling and A8 user
    isolation.
-   Verify Profile statistics against the database for at least two
    users, including empty and non-empty accounts.
-   Verify normal sign-in landing, protected deep-link return, Dashboard
    quick actions and navigation back from both creation flows.
-   Verify card draft round-trip navigation and existing Flashcards
    creation/review/profile workflows.
-   Run root tests, relevant database tests, Web lint and build.
-   Run Playwright for Dashboard → Quick Capture → Inbox → Record Detail
    → Edit → All Records → Classification → Archive/Unarchive → Search.
-   Review accessibility, keyboard, loading and error states in normal browser tests.
-   Resolve in-scope findings and update the implementation/review log.

**Exit gate:** no unresolved Critical or High findings; required tests
pass or environment-dependent gaps are explicitly documented and
accepted; user manually verifies and commits. Do not begin Slice 2
before approval.

# Slice 2 --- Private files and Course Library

## Lightweight execution and verification policy (S2.1 onward)

This policy overrides the generic test requirements in Section 2 and
the Global Definition of Done for S2.1--S6.3:

- Keep one task per run and retain manual acceptance/commit.
- Test only changed, important logic and security/data boundaries.
  Run lint/build when application code changes.
- Do not routinely rerun the full suite, full Playwright suite, or
  repeated cross-user/concurrency/browser matrices.
- For ordinary UI changes, manually smoke-test the main path. Use
  Playwright only when it materially improves verification; do not add
  browser tests for routine controls.
- Keep focused checks for owner isolation, signed-out/private-file
  access, structured response validation, idempotency and atomic writes
  where relevant.
  Do not repeat checks whose underlying code has not changed.
- Prefer local checks; use staging only when hosted Supabase/Storage
  behaviour must be verified.
- No zero-downtime or uninterrupted-session requirement. Deploy when
  the app is not in use; back up before destructive/data-transforming
  migrations.

**Outcome:** Users can attach images safely, recover interrupted
uploads, manage a Course Library, view/download PDFs and link reusable
sources to records.

**Slice exit criteria:** the image/evidence/source workflows work, with
basic owner-isolation and private Storage checks.

### S2.1 --- Private Storage foundation and file lifecycle

**Status: DONE**

Marked done at the user's direction. The private Storage foundation and
write lock are in `db941fd`, read-policy follow-up in `61e390a`, and the
authenticated download proxy in `3cd8d87`.

**Implementation.** Apply `202612250001_mistake_book_private_files.sql`
after the batch archive migration. It adds owner-scoped file metadata,
immutable object keys, quota reservations, Storage operation policies,
metadata verification and deletion tombstones. The Web file API
recovers by file ID and uses the initiating account's session. A
pending file holds the full bucket ceiling. Uploads remain disabled
until the bucket and its limits are configured. TUS remains disabled.

**Local verification.** `node --test tests/mistake-files.test.mjs` passed
9 tests. `npm.cmd test` passed 91 tests. Web lint and build passed, with
the existing chunk size warning. Edge passed 27 Slice 1 regression
tests with the S1.6 command. `git diff --check` passed with Windows line
ending notices.

**Hosted inspection.** The linked `FocusCard-Staging` project
(`tbyyaudfhsrsiqulzuvb`) reports PostgreSQL 17.12 and 11 applied
migrations. Read-only queries confirmed RLS, the deployed Storage
policies, effective RPC grants, a private 30 MiB bucket with
versioning disabled, and zero file settings rows. The current
preflight suite in `tests/hosted/mistake-files.mjs` runs one outer
test with three subtests when `FOCUSCARD_STAGING_VERIFICATION` is not
`enabled`: it rejects reservations and standard uploads while
settings are absent for both signed-in users, rejects signed-out
reservations and uploads, verifies owner-scoped RPCs hide unknown IDs
from both accounts and `mb_files` returns no foreign rows, and
requires the write-lock trigger to reject a Storage metadata commit
without a pending reservation even when RLS is bypassed. It creates
two disposable accounts and removes their exact objects and accounts.
The last subtest depends on
`202612250002_mistake_book_file_write_lock.sql`, so the hosted
preflight must be rerun after that migration is deployed. The gated
lifecycle suite remains skipped until activation.

**Local follow-up.** `202612250002_mistake_book_file_write_lock.sql`
uses a Storage metadata trigger and the existing deletion RPC row
lock to serialize upload commits and deletion. It removes the old
drain timer columns and preserves the owner quota rules. The Web
client can retry removal as soon as deletion starts.

**Follow-up verification.** The official Storage
`v1.112.1-node-26.15.1` service and PostgreSQL 17.12 ran locally
with a disposable bucket and database. The HTTP race suite passed
both write/delete orderings and retry recovery. `npm.cmd test`
passed 91 tests, Web lint and build passed, and Edge passed all
27 Slice 1 regressions. The build reported its existing chunk
size warning.

**Staging handoff from the earlier inspection.** At that inspection the
follow-up migration was pending and the settings row was empty. For
activation, apply the file migrations, deploy the download proxy, configure
the bucket limits and run one focused hosted smoke check: authenticated
upload/download/delete, signed-out denial and denial of another user's
file. Check one over-quota reservation if the configured limit can be
reached safely. Existing local tests already cover quota and
write/delete race behaviour; do not rerun the full hosted matrix unless
the relevant implementation changes.

**Goal:** Establish a verified, owner-isolated file foundation before
enabling image capture.

-   Inspect actual staging Supabase Storage configuration,
    project/bucket upload limits, policies and grants. Distinguish
    per-object limit, per-user cumulative quota and project capacity;
    verify standard/TUS behaviour. Do not guess production limits.
-   Add approved file metadata/reservations, immutable owner/file UUID
    object keys, private bucket and exact RLS/Storage policies.
-   Implement concurrency-safe quota reservation, finalization and
    release.
-   Implement authenticated upload, server-side verification of exact
    bucket/key/owner/size/type, idempotent retry and recovery after
    timeout/reload.
-   Implement safe deletion/reconciliation: mark deleting → remove
    object → verify absence → tombstone. Never hold DB locks during
    network transfer.
-   No overwrite, public URL, arbitrary listing, cross-user access or
    service-role key in the client.

**Accept:** the basic upload lifecycle works; signed-out and
cross-user access are denied; a quota-limit case is rejected; forged
metadata cannot make a file ready; a failed or retried upload does not
create duplicate files; deletion releases quota only after object
absence is verified; existing Flashcards schema/RPCs remain untouched.
The already-passed local race tests are sufficient unless the lifecycle
implementation changes.

### S2.2 --- Image capture and evidence management

**Status: DONE**

The user confirmed acceptance. The S2.2 implementation is in `5fa7dbf`.

**Implementation.** Quick Capture accepts pasted, dropped and selected
PNG, JPEG and WebP images. Multiple images share one record by default.
When the split option is selected, each image gets its own record and
any text is saved separately. Image-only captures reserve their files
atomically and enter Inbox when the first image is ready. Mixed captures
publish the original text and retain pending image entries even when a
Storage reservation fails. Pending uploads can be resumed by reselecting
the original file. Record Detail shows image roles and lets users drag
images directly into position, with a hover hint and keyboard reordering.
Image-only records receive a permanent `Image capture (n)` name per
account when published. Existing published captures are numbered in
publication order, including archived records. The database protects the
last ready image of a published image-only record. Image validation
checks size, signature and dimensions. Apply the image-capture,
reordering and numbering migrations `202612260002` through
`202612260004` after `202612260001_mistake_book_record_attachments.sql`.

**Local verification.** `node --test tests/mistake-files.test.mjs tests/mistake-download.test.mjs`
passed 23 tests. `npm.cmd --prefix focuscards-web run lint`,
`npm.cmd --prefix focuscards-web run build` and `git diff --check` passed.
The build reported the existing bundle-size warning. Edge passed five
focused tests with the command below, using local Vite, PGlite and
simulated Supabase Auth and Storage.

```powershell
$env:NODE_PATH = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
$env:BROWSER_CHANNEL = 'msedge'
$env:FOCUSCARD_ATTACHMENT_SCREENSHOTS = '0'
node --test --test-concurrency=1 --test-name-pattern '^(record attachments upload|browser previews an authenticated image|image-only capture|mixed capture)' tests/browser/mistake-detail.mjs tests/browser/mistake-image-capture.mjs
```

**User verification.** Apply the migration in the intended environment.
Paste a screenshot into Quick Capture, save it, reopen it from Inbox and
check the preview and download. Try a mixed capture with two images,
interrupt one upload and resume it after reload with the original file.
Check image roles, order and last-image protection. Staging migration and
Storage behavior were outside the local checks.

**Goal:** Make original image evidence a first-class part of mistake
capture.

-   Extend Quick Capture for image paste, drag/drop and file picker;
    ignore clipboard HTML.
-   Multiple images default to one record; splitting into separate
    records must be explicit.
-   Support text-only, image-only and mixed capture. Image-only keeps
    `captured_text = NULL` and publishes only after the first image is
    ready.
-   Show upload progress, per-file failure/retry and recovery after
    reload/re-entry.
-   Add safe authenticated preview/download, attachment roles and direct
    drag-to-position reordering in Record Detail.
-   Validate type, signature, size and dimensions; use bounded/revocable
    Blob URLs. Do not render uploaded active HTML/SVG in the app origin.
-   Protect the last ready image of an image-only published record. Keep
    original bytes immutable; no OCR.

**Accept:** text-only, image-only and mixed capture work; multiple
images stay in one record by default; failed uploads can be retried
without losing successful images or text; image-only records are not
published before an image is ready; authenticated preview/download is
owner-only; switching accounts clears private previews.


### S2.3 --- Course Library and source linking

**Status: DONE**

The Course Library schema is in `a6eb00d` and its commands and Web
workflow are in `dce1611`.

**Implementation.** Course Library manages academic years, courses,
resource types and PDF documents with stable IDs. Folder deletion is
limited to empty, unreferenced nodes. Documents use the existing private
file lifecycle and can be archived while their citations stay usable.
The PDF viewer renders pages to canvas inside an opaque-origin sandbox.
Record Detail can assign a course, link reusable PDFs with page,
question and note locators, and save conflict notes citing two links.
The picker starts within the record's course and requires explicit
selection to browse another. Apply
`202612260005_mistake_book_course_library.sql` and then
`202612260006_mistake_book_course_library_commands.sql` after S2.2.

**Local verification.** `node --test tests/mistake-files.test.mjs tests/mistake-download.test.mjs`
passed 24 tests. `npm.cmd --prefix focuscards-web run lint`,
`npm.cmd --prefix focuscards-web run build` and `git diff --check` passed.
The build warned about large chunks, including the lazy PDF worker.
Six focused Edge browser tests passed against local Vite, PGlite,
and simulated Supabase Auth and Storage.

```powershell
$env:NODE_PATH = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
$env:BROWSER_CHANNEL = 'msedge'
$env:FOCUSCARD_ATTACHMENT_SCREENSHOTS = '0'
node --test --test-concurrency=1 --test-name-pattern '^(library PDF|record attachments upload|browser previews an authenticated image|image-only capture|mixed capture)' tests/browser/mistake-course-library.mjs tests/browser/mistake-detail.mjs tests/browser/mistake-image-capture.mjs
```

**User verification.** Apply both migrations in the target environment.
Create a hierarchy, upload and view a private PDF, then link it from two
records with different page or question locators. Move or rename the
document and confirm both citations still work. Hosted deployment and
Storage behavior were outside the local checks.

**Goal:** Make course materials reusable evidence, not duplicate
attachments.

-   Implement Academic Year → Course → Resource Type → Document with
    stable IDs and create/rename/move/archive/view.
-   Keep resource type separate from source kind/authority metadata.
-   Support private PDF upload, isolated viewing and authenticated
    download.
-   Implement record-document links and page/question/note locators. One
    PDF may be linked to many records and multiple locators.
-   Start Source Picker in the record's course; widening to other
    courses must be explicit.
-   Support manual source-conflict notes with citations; no automatic AI
    conflict detection.
-   Preserve referenced documents and reject deletion of nonempty
    hierarchy nodes.

**Accept:** one uploaded PDF can be linked to multiple records without
duplicating its bytes; rename/move preserves identity; page/question
locators remain attached; cross-course selection is explicit; PDF
content is isolated from the app origin; unlinking does not delete the
source.

### S2.3.1 --- Course Library 2.4: Folder Explorer and Bidirectional Mistake Linking

**Status: DONE**

Committed in `7998041` and `b71ddcd`. Migration `008` executed by the user.

**Implementation.** Course Library now renders the existing
Academic Year → Course → Resource Type hierarchy as a two-panel folder
explorer with expand/collapse, selected-folder highlighting, breadcrumbs,
title search with full category paths, contextual three-dot category
actions and a single-column drill-down layout on mobile. Add PDF
pre-fills the selected folder. Existing upload, preview, download, move,
archive, show-archived and folder CRUD workflows are preserved.

Bidirectional linking reuses the existing owner-scoped
`mb_record_documents` table as the single canonical many-to-many
relationship; no duplicate relationship table was added. Record Detail's
Linked Resources section now offers a searchable multi-select document
picker and shows document paths with a PDF icon. Document management now
shows Linked Mistakes with a searchable mistake picker, open-record link
and unlink. Unlinking removes only the relationship rows. Archiving
either entity preserves links. Multiple locator citations for the same
record/document pair remain supported and appear as one grouped mistake
from the document side; unlinking there removes all citation rows for
that pair. The existing source-conflict foreign key still blocks
unlinking a citation referenced by a conflict note (existing behavior).

Apply `202612260007_mistake_book_document_mistakes.sql` after
`202612260006_mistake_book_course_library_commands.sql`. It adds
owner-scoped read RPCs `mb_document_mistakes` and `mb_linkable_records`
and no tables or write paths.

**Document management follow-up.** Apply
`202612260008_mistake_book_document_metadata_and_delete.sql` after
`202612260007`. It removes the Author, Edition or date, and Document
notes columns and their stored values. Delete document uses the existing
private file deletion and retry flow. Unlink all mistake citations first.
The document row is removed and quota is released after Storage confirms
the PDF is absent. The focused file and download command
`node --test tests/mistake-files.test.mjs tests/mistake-download.test.mjs`
passed 25 tests. Both Course Library Edge tests, Web lint and Web build
passed. The user subsequently applied migration `008`.

**Local verification.** `node --test tests/mistake-files.test.mjs`
passed 18 tests, including canonical link ownership, duplicate
prevention, archiving and unlink preservation. `npm.cmd test` passed 107
tests. Web lint and build passed with the existing chunk size warning.
The focused Edge suite passed two tests covering desktop folder
navigation, folder upload, preview/download, link/unlink from both sides,
duplicate prevention, move, search navigation and mobile drill-down.
Screenshots were saved under `screenshots/course-library-2.4/`.
`tests/browser/mistake-detail.mjs` still reports a pre-existing
duplicate-key console warning in its classification-help subtest; the
same failure reproduces on unmodified `dce1611`. Hosted Supabase has not
been verified.

```powershell
node --test tests/mistake-files.test.mjs
npm.cmd test
npm.cmd --prefix focuscards-web run lint
npm.cmd --prefix focuscards-web run build
$env:NODE_PATH = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
$env:BROWSER_CHANNEL = 'msedge'
$env:FOCUSCARD_ATTACHMENT_SCREENSHOTS = '0'
node --test --test-concurrency=1 tests/browser/mistake-course-library.mjs
```


### S2.3.2 --- MistakeBook Academic Context and Course Library integration

**Status: DONE**

The user confirmed Slice 2 acceptance. Academic Context and its batch
follow-up are committed in `7efd35e` and `a90cf7e`.

**Implementation.** MistakeBook Record Detail now has a separate
Academic Context section with optional Academic Year and Course selectors
that reuse Course Library's existing `mb_years` and `mb_courses` rows.
Subject and Topic were removed from the Classification UI and batch
classification; existing legacy `subject_id` / `topic_id` columns and
values are preserved. The duplicate Record course control in Linked
Resources was removed. Academic context is saved through the transactional
`mb_save_record_academic_context` RPC, which reuses existing categories,
normalizes whitespace and case, creates missing rows once, and rolls back
with the record update on failure. New courses copy the owner's existing
Resource Type names as empty folders. Existing course assignments backfill
`academic_year_id`; legacy Subject names map only when exactly one matching
Course name exists for the owner, otherwise they remain untouched.

Course Library selects a Course as a folder with separate Documents and
Related Mistakes tabs and counts. Newly created courses show the empty
document state and records appear under Related Mistakes. The saved
academic context in Record Detail is a link that opens the exact Course
Library course folder. Document-mistake links remain explicit and
independent.

Apply `202612260009_mistake_book_academic_context.sql` after
`202612260008`. It adds `mb_records.academic_year_id`, a course/year
consistency trigger and foreign keys, owner-scoped `mb_academic_context_options`
and `mb_course_records` reads, and the academic-context save RPC. No table
for a separate Subject/Course system was added.

**Record list follow-up.** All Records and Archive render without the
retired Subject and Topic controls. Searches pass empty arrays for the
existing RPC arguments, and record edits preserve legacy Subject and
Topic values. Linked Resources uses Link course material to attach a
document and Edit locator to update an existing citation.

**Batch Academic Context follow-up.** Select records can assign or
clear Academic Year and Course for up to 50 selected records. A year
change keeps courses that belong to the selected year and clears other
courses unless a replacement course is chosen. Clearing only the course
keeps each record's year. The batch returns results per record and skips
stale revisions. Batch classification shows the same Type help as Record
Detail. Apply
`202612260010_mistake_book_batch_academic_context.sql` after `202612260009`.
`node --test tests/mistake-files.test.mjs` passed 20 tests. Three focused
Edge tests passed for batch academic context, record organization, and
single-record academic context. Web lint, build and `git diff --check`
passed. The target database migration was not run.

**Local verification.** `node --test tests/mistake-files.test.mjs`
passed 19 tests, including legacy mapping, existing-category reuse, new
year/course creation, duplicate prevention, failed-save rollback, owner
isolation, related mistakes and preserved legacy columns.
`tests/browser/mistake-course-library.mjs` passed all three Edge tests,
including academic context creation, edit, year-dependent course clearing,
folder auto-creation, Related Mistakes and context-link navigation.
`organize and recover` and `Archive date and multi-select filters` in
`tests/browser/mistake-detail.mjs` passed. The other nested tests in
`Mistake Book record detail` pass, while the suite still reports the
pre-existing duplicate-key console warning on unmodified `dce1611`.
Web lint and build passed with the existing chunk-size warning. Screenshots
were saved under `screenshots/academic-context/`. Hosted Supabase and
migration `009` were not run.

```powershell
node --test tests/mistake-files.test.mjs
npm.cmd test
npm.cmd --prefix focuscards-web run lint
npm.cmd --prefix focuscards-web run build
$env:NODE_PATH = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
$env:BROWSER_CHANNEL = 'msedge'
$env:FOCUSCARD_ATTACHMENT_SCREENSHOTS = '0'
node --test --test-concurrency=1 tests/browser/mistake-course-library.mjs
node --test --test-concurrency=1 --test-name-pattern 'organize and recover|Archive date' tests/browser/mistake-detail.mjs
```


### S2.4 --- Slice 2 integration and Storage acceptance gate

**Status: DONE**

The user confirmed Slice 2 acceptance in S2.3.2. The accepted workflow
through `a90cf7e` includes image capture, preview/download and PDF source
linking. S6.1 tracks the remaining environment-specific Storage checks.

**Exit:** the main workflow works with no known Critical/High security
or data-integrity issue; user verifies and commits before Slice 3.

------------------------------------------------------------------------

# Slice 3 --- Structured Error Intelligence

**Outcome:** Users can diagnose individual mistakes, assign a primary
Pattern, search direct evidence and find tags shared by multiple records.

**Slice exit criteria:** A2–A4 as revised by S2.3.2 and S3.2. Count
distinct Occurrences for Pattern recurrence and distinct records for
Knowledge Gaps. Preserve history when correcting a diagnosis or membership.

### S3.1 --- Structured diagnosis and confirmed occurrences

**Status: DONE**

The user confirmed S3.1 acceptance. The implementation is committed in
`e287bb0` and `1998ab3`.

**Implementation.** Record Detail saves multiple incomplete occurrence
drafts, supports Course Library citations with page, question and note
locators, and confirms each complete diagnosis against exactly one
new or existing primary Pattern. Reanalysis preserves the accepted
diagnosis until a correction is confirmed. Corrections and voids require
a reason and keep history. Finish requires a record type, at least one
live confirmed occurrence and resolved drafts. References protect
source PDFs used in current or previously confirmed diagnoses.

Error category is stored per occurrence. Its help explains the six
categories, and Rule trigger, Rule action, and Rule verification each have
an explanation with an example. All Records and Archive match categories
on saved drafts and confirmed occurrences that have not been voided.
Each record appears at most once. The migration drops the former
record-level error type column and its stored values.

The first saved occurrence moves a record from Inbox to analysing.
Original reasoning is removed from Record Detail and the database. Rule
is a separate, collapsed section. Its three fields are optional during
drafting, confirmation and correction. Correct diagnosis can add a Rule
to a confirmed occurrence after the record is finished.

Apply these migrations in order.

1. `202612260011_mistake_book_occurrences.sql`
2. `202612260012_mistake_book_occurrence_commands.sql`
3. `202612260013_mistake_book_occurrence_categories.sql`
4. `202612260014_mistake_book_optional_rules.sql`

S3.2 covers direct evidence and recurrence display. S3.3 covers
primary membership reassignment.

**Local verification.** `node --test tests/mistake-database.test.mjs tests/mistake-files.test.mjs`
passed 43 tests. Web lint, build and `git diff --check` passed. Vite
reported its large-chunk warning. Edge passed 33 of 34 checks across
Record Detail, Course Library, Inbox, and the dashboard. The structured
diagnosis test at 414 pixels confirmed and finished with all Rule fields
blank, then added a partial Rule without changing the primary Pattern or
completed workflow. The Record Detail suite still reports the existing
duplicate-key console warning.

```powershell
npm.cmd --prefix focuscards-web run lint
npm.cmd --prefix focuscards-web run build
$env:NODE_PATH = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
$env:BROWSER_CHANNEL = 'msedge'
$env:FOCUSCARDS_TEST_SCREENSHOTS = '0'
$env:FOCUSCARD_ATTACHMENT_SCREENSHOTS = '0'
node --test --test-concurrency=1 --test-name-pattern '^(structured diagnosis|organize and recover|batch selection|Archive date|record attachments upload|folder explorer)' tests/browser/mistake-detail.mjs tests/browser/mistake-course-library.mjs
```

**Goal:** Turn a captured record into one or more distinct, reviewable
Error Occurrences.

-   Add occurrence drafts linked to a record; support multiple
    occurrences per record.
-   Capture first wrong step/belief, evidence, category, cause,
    correction and an optional trigger/action/verification rule.
-   Support incomplete drafts and keep accepted diagnosis separate from
    pending suggestions.
-   Support owned Course Library citations/locators.
-   On confirmation, require complete diagnosis and exactly one primary
    Pattern.
-   Offer creating a Provisional Pattern or selecting an existing one;
    all matches must be explicit and user-confirmed.
-   Keep stable occurrence identity across reanalysis. A genuinely
    distinct observation---even on the same question---requires explicit
    confirmation.
-   Corrections/voids require reasons and history.

**Accept:** drafts do not count toward recurrence. Each Occurrence gets
one primary Pattern at confirmation. Reanalysis preserves identity.
Errors in one record remain separate. Foreign IDs and citations fail safely.


### S3.2 --- Global Patterns, direct evidence and Knowledge Gaps

**Status: DONE**

The user accepted Revision A (`cee31cf`). Apply
`202612260015_mistake_book_patterns.sql` and
`202612260016_mistake_book_pattern_evidence.sql` from `0094939` before
`202612260017_mistake_book_global_patterns.sql`. Migration 017 removes
Pattern scopes, Domain-specific fields, the link table and link commands.

**Patterns.** Create, edit, retire or restore a Pattern across courses.
One confirmed direct Occurrence makes it Provisional and two or more
make it Recurring. Voided Occurrences and voided memberships do not
count. Retiring a Pattern preserves its evidence.

**Search related mistakes.** Open a Pattern or search across Patterns
from All Records. Filter by date, Academic Year, Course, error category,
record type, tags or text. Results show total and matching direct
Occurrences, group them by original record and include archived records.
Opening a result shows the diagnosis and primary Pattern.

**Knowledge Gaps.** Commit `d473368` adds
`202612260018_mistake_book_knowledge_gaps.sql` and the Knowledge Gaps
tab. Each normalized tag counts once per eligible published record.
Archived records and captures without a diagnosis qualify. Records
whose Occurrences are all voided are excluded. The default view shows
tags on at least two records. **Include single** also shows tags on one
record. Filter or sort the list and open a tag to inspect its records.

**Verification.** The original 113-test run covered the earlier link
model. For the current behavior see `tests/browser/mistake-patterns.mjs`
and `tests/browser/mistake-knowledge-gaps.mjs`. S3.3 records the later
regression results.

### S3.3 --- Membership correction and Slice 3 acceptance gate

**Status: DONE**

The user confirmed manual verification. The implementation is committed in `47073c0`.

**Implementation.** Apply `202612260019_mistake_book_pattern_membership.sql`
after migration 018, then `202612260020_mistake_book_reassign_new_pattern.sql`.
Record Detail offers three actions without requiring a reason.

- **Reassign Pattern** moves a confirmed, non-voided Occurrence to another
  active Pattern via `mb_reassign_occurrence_pattern`.
- **Create new Pattern** creates and assigns a Pattern in one transaction
  via `mb_create_and_reassign_occurrence_pattern`.
- **Void Pattern membership** calls `mb_void_occurrence_pattern` and sets
  `membership_voided_at`. The Occurrence remains confirmed and can be
  reassigned. Its diagnosis and history remain available.

`mb_pattern_membership_history` records the action, previous and new
Patterns and timestamp. `mb_record_diagnosis` returns `membership_history`.
Voided memberships contribute no direct evidence or recurrence and show
no assigned Pattern in Knowledge Gaps.

**Local verification.** `node --test tests/mistake-files.test.mjs` passed 26 tests, including reassignment, membership void, idempotent void, history, excluded counts/evidence, validation, owner isolation and preserved occurrence data. `tests/browser/mistake-patterns.mjs` passed 2 tests; structured diagnosis and Knowledge Gaps browser regressions passed. Web lint, build and `git diff --check` passed.

**User verification.** Reassign a confirmed mistake in a finished record
and check both Patterns' counts. Void the membership and confirm the
diagnosis and Correct/Void actions remain available. Inspect **Pattern
membership history**, then reassign the mistake to restore membership.

**Accept:** Each active membership identifies one primary Pattern.
Reassignment updates both Patterns' counts and review eligibility.
Voiding only the membership leaves the Occurrence eligible for Subject
Review if its record and course qualify. Neither action transfers review
progress or triggers post-retention reassessment (S4.2).

------------------------------------------------------------------------

# Slice 4 --- Review Engine and validation

**Outcome:** Users can explain a rule, apply it to a new question,
demonstrate delayed retention and inspect independent review histories.

**Slice exit criteria:** A5--A6, correct timing, per-target outcomes,
idempotency and no cross-Pattern progress leakage.

### S4.0 --- Review policy decision checkpoint

**Status: DONE**

The user confirmed the [review specification](S4_Specification.md)
committed in `6571e61`. Pattern and Subject Review have independent
queues and schedules. Mastery belongs to Patterns only.

**Scheduling.** The [review handler](supabase/functions/mistake-review/handler.mjs)
uses [calculateNextReview](focuscards-web/src/utils/srsEngine.js) for
the first scheduled rating. It uses the calculated interval and ease.
`mb_submit_review_rating` computes the due timestamp from the database
clock in elapsed 24-hour days. There is no fixed retention delay or
interval ceiling. The Web client uses `evaluateSessionAction` for retries.

**Persistence.** Migration 021 stores independent Pattern and Occurrence
schedules in `mb_review_targets`, ratings in `mb_review_attempts` and an
optional `exam_date` on Courses. Migration 022 adds material snapshots
and `mb_review_reassessments`.

### S4.1 --- Complete manual review workflow

**Status: DONE**

The user confirmed manual acceptance. The implementation is committed in `fefca22`.

**Implementation.** Home's mistake review action opens Pattern Review and
Subject Review. Pattern review deduplicates all directly evidenced Patterns,
including provisional ones. Subject review selects Academic Year and Course
and schedules each eligible Occurrence independently. The first rating is
saved with the shared Flashcards calculation. Later attempts and early
practice are recorded separately. Pattern Mastery requires learner evidence,
with a new transfer question for application and due retention. Archiving
a record pauses its Occurrences. Retiring a Pattern pauses that Pattern.
Restoring either resumes the remaining time, including zero for an
already-due target. Course exam date is optional.

**Setup for manual verification.** Apply
`202612260021_mistake_book_review.sql` after `202612260020`, then deploy
the `mistake-review` Edge Function from the repository root. From Home,
open mistake review. Review a Pattern and one of its course Occurrences.
Rate an item Forgotten, then Familiar in the same session, and verify only
the first rating sets its next review. Check early practice and the optional
exam date without changing any due schedule.

**Local verification.** `node --test focuscards-web/src/utils/srsEngine.test.js`
passed 21 tests. `npm.cmd --prefix focuscards-web run lint`,
`npm.cmd --prefix focuscards-web run build`, and `git diff --check` passed.
The build reported the existing large-chunk warning. This Edge/Playwright
command passed 15 tests using local Vite and PGlite with a simulated
Supabase gateway. Review coverage includes stale revisions, already-due
archive and image-only questions whose working stays hidden until reveal.
Hosted migration, Edge deployment and elapsed retention were outside those
automated checks.

```powershell
$env:NODE_PATH="$env:USERPROFILE/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
$env:BROWSER_CHANNEL='msedge'
node --test --test-concurrency=1 tests/browser/mistake-review.mjs tests/browser/mistake-dashboard.mjs tests/browser/mistake-patterns.mjs
```

**Goal:** Deliver the user-facing review loop from task selection to
scheduled progression.

-   Build Pattern Review across courses and Subject Review within a selected
    Academic Year and Course. Include provisional Patterns and keep one row
    per eligible target. Show the question and require an answer before reveal.
-   Persist the first Familiar, Unfamiliar or Forgotten rating for each
    target per session. Save later retries as practice and requeue until
    Familiar. Save early practice independently.
-   Reuse the Flashcards SRS calculation, with server time for due dates.
    Maintain independent schedule state for each Pattern and Occurrence.
-   Require explanation or new-question evidence for formal Pattern Mastery
    progression. Capture prompt, reference, criterion and evidence in the
    attempt. Subject Review updates its Occurrence alone.
-   Pause and restore schedules through existing archive operations. Add an
    optional Course exam date without affecting scheduling.

**Accept:** both queues show eligible targets; first ratings persist after
leaving; retries and early practice preserve schedules; mastery requires
appropriate evidence. Displaying an example leaves its schedule unchanged.


### S4.2 --- Atomic attempts, history and reassessment

**Status: DONE**

**Commit verified on 2026-12-27.** [Review history](focuscards-web/src/components/MistakeBook/ReviewHistory.jsx),
[migration 022](supabase/migrations/202612260022_mistake_book_review_history.sql)
and regression tests are in `41424ed`. The user confirmed manual
acceptance on 2026-12-28.

**Implementation.** Pattern Detail and confirmed mistake instances show
separate histories with 20 entries per page. New attempts retain the
question, diagnosis, source locators, image names and roles, answer,
evidence and before/after SRS values. Snapshots do not copy file bytes.
S4.1 attempts retain answers and schedules without backfilled material.

A newly confirmed direct mistake observed strictly after the latest
transition to Retained makes that Pattern due immediately. Each qualifying
Occurrence creates one reassessment event. The existing target retains
its mastery, interval, ease, application time and history. An observation
at or before retention, a diagnosis correction or a membership change
leaves the schedule unchanged.

**Manual acceptance checklist.** Check that the target environment has
migration 022 after 021 and the S4.1 `mistake-review` function. On a retained
Pattern, open **Review history** and compare it with the history of one
of its confirmed mistakes.

- [x] Confirm a historical mistake using its actual observation time.
      Check that the Pattern's next review and mastery stay unchanged.
- [x] Confirm a new post-retention mistake in a course. Check for one
      **Reassessment requested** entry, **Reassessment pending**, one due
      Pattern and an independent Subject Review item.
- [x] Open the causing record from history. Verify that earlier answers
      and schedules remain intact and unrelated targets are unchanged.

**Migration fix.** The initial hosted push failed with SQLSTATE 42501 when
replacing `mb_private.write_occurrence`. Migration 022 now temporarily
grants the migration role membership in `mb_record_writer` for that
replacement and revokes it within the transaction. The non-superuser
upgrade test in `node --test tests/mistake-files.test.mjs` checks that
the function owner, security mode and access grants are preserved.

The regression run also exposed duplicate rows after **Refresh All Records**.
Refresh now replaces the first page, and the existing Record Detail test
checks the row count after refresh.

**Local verification.** The Edge/Playwright command below passed 18 tests
using Vite and PGlite. It covered archive and restore, independent histories,
historical versus new observations, request replay and stale or failed
submissions. `node --test focuscards-web/src/utils/srsEngine.test.js` passed
21 tests. `npm.cmd --prefix focuscards-web run lint`,
`npm.cmd --prefix focuscards-web run build`, and `git diff --check` passed.
Build reported the existing chunk size warning and an asset timing notice.
This local run did not cover hosted migration or simultaneous hosted
submissions.

```powershell
$env:NODE_PATH="$env:USERPROFILE/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
$env:BROWSER_CHANNEL='msedge'
node --test --test-concurrency=1 tests/browser/mistake-review.mjs tests/browser/mistake-detail.mjs tests/browser/mistake-patterns.mjs
```

**Goal:** Make review submissions auditable, retry-safe and consistent
under concurrency.

-   Expose independent review histories with immutable input and schedule
    snapshots. Verify atomic submission, idempotency and revision checks
    for the single-target attempts required by S4.0.
-   Implement the confirmed historical discovery and post-mastery
    reassessment policy. Retain prior mastery, schedule parameters and
    history. Make a genuinely new direct mistake due for reassessment.

**Accept:** retrying the same request produces one result; stale
revisions are rejected; a failed transaction leaves no partial writes;
reassessment is recorded against the correct target.


### S4.3 --- Slice 4 review acceptance gate

**Status: DONE**

The user confirmed Slice 4 acceptance on 2026-12-28. The local
[review tests](tests/browser/mistake-review.mjs) advance due dates in
PGlite. Actual due times and hosted concurrency results were not
reported separately with the acceptance.

**Manual acceptance (A5–A6).**

- [x] Start **Pattern Review** for a new Provisional Pattern. Explain the
      cause, trigger and check. Confirm the criterion, supply evidence
      and rate Familiar. Verify Diagnosed → Understood.
- [x] At the next scheduled review, use a new question, source, expected
      answer and independent working. Confirm the evidence and rate
      Familiar to reach Applied. Record the next due time. Early practice
      must leave the due time and mastery unchanged.
- [x] At or after that due time, demonstrate the skill on a different
      transfer question with a distinct source locator. Confirm the
      evidence, rate Familiar and verify Retained. Inspect the three
      scheduled attempts in **Review history**.
- [x] In **Subject Review**, choose the record's Academic Year and Course.
      Rate one Occurrence Forgotten, then Familiar on retry. Check that
      the first schedule persists and the Pattern and other Occurrences
      keep their own progress.
- [x] Include S4.2 reassessment in Slice 4 acceptance.

------------------------------------------------------------------------

### Pre-Slice 5 --- Original Work and separate evidence attachments

**Status: DONE**

Quick Capture and Record Detail support separate Original Question,
Original Work and Correct Solution attachments. The last two sections can
hold text, images or both. Migration `202612270023_mistake_book_original_work.sql`
adds nullable `original_work_md` and the `solution` image role. Existing
`question` and `attempt` images retain their meaning. Existing `context`
images stay in Other evidence and are shown in review after reveal.
Previously deleted text is unavailable.

Apply migration 023 after 022, then serve the updated Web client. Open a
record in each review mode and verify that Original Work starts collapsed
and Correct Solution is first requested after **Reveal answer**. Verify
two pasted evidence images can be saved in Quick Capture and that
removing one in Record Detail leaves the other in place.

Local verification passed 20 Edge browser checks and 56 database,
private-file and SRS tests. Web lint, build and `git diff --check` passed.
The build reported the existing large-chunk warning. Migration 023 is in
`ce49fa6`. The user confirmed the prerequisite is complete.

------------------------------------------------------------------------

# Slice 5 --- Integrated AI Analysis

**Outcome:** From a saved mistake, the user can run a multimodal diagnosis
using their own provider key, review editable suggestions and save the
approved fields through the existing diagnosis workflow.

**Scope and sequencing.** Follow [S5_Specification.md](S5_Specification.md).
S5.1 and S5.2 are one implementation task under the one-task protocol.
Start with provider configuration and connection testing, then complete
the single-record diagnosis and its confirmation path in the same
handoff. Move S5.1 and S5.2 to `AWAITING USER VERIFICATION` together.
Wait for user acceptance and commit before advancing to S5.3.

**Existing foundations.** The Profile AI panel already has in-memory
BYOK settings for Flashcards, and `ai-answer` provides an authenticated,
text-only provider proxy. Reuse the settings and request-handling
patterns. Mistake Book already has separate evidence fields and private
attachments, per-Occurrence diagnosis fields, and revision-checked
diagnosis commands.

### S5.1 --- AI Provider Configuration and API Foundation

**Status: AWAITING USER VERIFICATION**

The Profile AI panel has independent session-only settings for Flashcards
and Mistake Book. The Mistake Book form accepts a typed model and a
separate key. Its copy button immediately applies the current Flashcard
provider, model and key as a separate configuration for Mistake Book.
OpenAI, Gemini and DeepSeek support connection testing and diagnosis with
compatible models. The authenticated `mistake-ai` function tests with a
built-in image and a minimal JSON response. Diagnosis requires explicit
first-use consent per provider in the current page session. Migration
[`202612310025_mistake_ai_providers.sql`](supabase/migrations/202612310025_mistake_ai_providers.sql)
records the selected provider when suggestions are approved.

-   Extend the existing Profile AI settings for Mistake Book. Support
    OpenAI, Gemini or DeepSeek and a model with image input and JSON output.
    Keep the existing Flashcard provider options and workflow.
-   Provide masked key entry, clear-key action, configuration status
    and `Test Connection`. Use a minimal authenticated request that
    distinguishes credential failure from selected-model availability
    or capability failure.
-   Keep the key in page-session memory. Pass it per request to a
    dedicated authenticated Supabase Edge Function such as
    `mistake-ai`. Use only fixed server-controlled provider endpoints.
    Keep credentials out of storage, logs, prompts, error bodies and
    frontend responses.
-   Explain that requests use the user's provider account and may
    incur API charges. A ChatGPT subscription does not supply API
    credits. Return basic usage when available.
-   Reuse the provider transport for connection testing and diagnosis.
    Bound requests and responses, handle cancellation and timeouts, and
    distinguish credentials, quota, rate limits, model capability and
    network failures.

**Accept:** An authenticated user can set, test and clear their provider key
and supported model. Invalid credentials and incompatible models produce
actionable errors. Refresh clears the key. Mocked requests verify auth,
fixed routing, timeout and credential handling.

### S5.2 --- Single-record AI Diagnosis

**Status: AWAITING USER VERIFICATION**

Record Detail can analyze saved text and selected private images, then
show the versioned proposal as an editable AI Draft. Explicit approval
checks the analysis ticket, owner, record and Occurrence revisions, and
attachment snapshot. Migration
[`202612280024_mistake_ai_diagnosis.sql`](supabase/migrations/202612280024_mistake_ai_diagnosis.sql)
applies the approved fields and provenance atomically through the
Occurrence writer. New diagnoses are saved as drafts. Corrections retain
their existing Pattern and review state. The proposal format is in
[`diagnosis.v1.schema.json`](supabase/functions/mistake-ai/diagnosis.v1.schema.json).

-   Add `Analyze with AI` to the existing Mistake Diagnosis section.
    Link to AI Settings when unconfigured. Require saved evidence or an
    explicit snapshot, show progress, suppress duplicate requests and
    ignore results from cancelled or dismissed requests.
-   Load the authorized record and relevant diagnosis server-side.
    Collect Original Question, Original Work and Correct Solution
    independently, including supported image bytes from existing private
    Storage. Support text-only, image-only, mixed and incomplete evidence.
    Check every attachment against the current record, show the scope,
    obtain first-use consent and allow individual image exclusions.
    Report missing or oversized evidence and enforce text, image count,
    per-image size, total request, output and duration limits.
-   Use a maintained diagnosis prompt and a checked-in, versioned,
    closed response schema. Map observable error, cause, correction and
    actionable prevention rules to the existing diagnosis fields and
    classification codes. Distinguish directly supported observations,
    hypotheses and insufficient evidence. Surface missing or unreadable
    materials and any proposed knowledge gaps for user review.
-   Use provider structured output where supported and revalidate on the
    server with the application-owned schema. Reject malformed JSON, duplicate keys,
    unknown fields or codes, oversized values, executable instructions
    and evidence references outside the analyzed scope. Treat evidence
    and model output as untrusted data.
-   Show an editable, in-memory AI Draft in the diagnosis interface.
    Compare with accepted values and preserve them by default. Support
    field-level edit, accept and reject, explicit accept-all, discard and
    regeneration. Keep existing values and unsaved edits on provider
    failure or regeneration unless the user chooses a replacement.
-   Apply approved fields atomically through the existing diagnosis
    workflow after explicit confirmation. Verify authentication,
    ownership, field validity and the evidence and diagnosis versions
    captured at analysis start. Cover attachment membership and roles as
    well as text changes. Reject stale proposals and allow review or
    regeneration. Keep confirmation retry-safe and record minimal
    accepted provenance where the existing diagnosis model supports it.
    A new diagnosis can be saved as an Occurrence draft,
    with ordinary Pattern confirmation left to the user's separate
    existing workflow.
-   Protect original evidence, Pattern relationships, review outcomes,
    schedules, mastery and Flashcards. Provider failures, invalid
    responses and discards leave accepted data intact.

**Verification and shared exit criteria.** Use mocked provider responses
and existing test infrastructure. Cover evidence role separation and
bytes, foreign records and attachments, valid and invalid structured
output, draft isolation, approved saves, stale proposals and preservation
on failure. Run focused tests, Web lint/build and `git diff --check`.
During manual acceptance, test a real user-supplied provider key, image-only
and mixed evidence, a missing Original Work scenario, and editing,
discarding and saving suggestions. Reload the accepted diagnosis and
verify original evidence and review data. Record the hosted or live
provider status separately if credentials or deployment are unavailable.

**Local verification.** The first command below passed 46 tests. The
browser command passed two Edge tests using Vite, PGlite and a mocked
OpenAI endpoint. The AI test exercised setup, connection, consent,
mixed evidence, draft discard, one edited approved field, and reload.
The attachment regression test verified that Original Work and Correct
Solution still save and display separately.
Web lint, build and `git diff --check` passed. Build retained the
existing large-chunk warning.

The provider follow-up passed 33 tests with
`node --test tests/mistake-ai.test.mjs tests/mistake-files.test.mjs`
and one Edge test with
`node --test --test-concurrency=1 tests/browser/mistake-ai.mjs` using the
environment below. It covered mocked Gemini and DeepSeek image payloads,
provider provenance, and dismissing fresh consent after switching from
OpenAI to Gemini. Web lint, build and `git diff --check` passed.

```powershell
node --test tests/mistake-ai.test.mjs tests/ai-assistant.test.mjs tests/mistake-files.test.mjs tests/mistake-download.test.mjs
$env:NODE_PATH="$env:USERPROFILE/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
$env:BROWSER_CHANNEL='msedge'
node --test --test-concurrency=1 --test-name-pattern '^(Mistake Book tests OpenAI|Quick Capture and Record Detail keep Original Work)' tests/browser/mistake-ai.mjs tests/browser/mistake-image-capture.mjs
npm.cmd --prefix focuscards-web run lint
npm.cmd --prefix focuscards-web run build
git diff --check
```

**Optional Pattern and language follow-up.** Migration
[`202612310026_mistake_optional_pattern.sql`](supabase/migrations/202612310026_mistake_optional_pattern.sql)
allows confirmation without a Pattern and later assignment with history.
AI may suggest a reusable Pattern title from the selected mistake
evidence. The user can review it in the existing assignment flow.
Both AI functions request generated text in the current interface
language. The targeted AI and database suite passed 40 tests with
`node --test tests/mistake-ai.test.mjs tests/mistake-files.test.mjs tests/ai-assistant.test.mjs`.
The Edge AI workflow, Web lint, build and `git diff --check` passed.

**Hosted acceptance.** For the linked target project, apply the pending
migrations with `supabase db push`, deploy with
`supabase functions deploy mistake-ai` and
`supabase functions deploy ai-answer`, then serve the updated Web client.
Use a user-supplied provider key in the Profile AI panel to complete the
manual acceptance above. Hosted deployment and live provider requests
remain unverified. No S5.3 implementation has started.

### S5.3 --- AI Pattern Matching and Discovery

**Status: NOT STARTED**

Reuse the AI foundation and confirmed Occurrences to propose matches to
existing Patterns and identify recurring error mechanisms that might
warrant a new Pattern. Show the supporting occurrences and uncertainty.
Return suggestions for review before any membership or Pattern change.

### S5.4 --- Extended Proposal Review and Atomic Application

**Status: NOT STARTED**

Extend the S5.2 confirmation path for explicitly approved Pattern and
prevention-rule proposals. Compare accepted and proposed values, recheck
affected owners and revisions, and apply the approved changes atomically
through bounded domain commands. Cover stale and repeated confirmations
without duplicating writes or altering review history.

### S5.5 --- Global AI Analysis (Optional)

**Status: NOT STARTED**

If scheduled, offer a user-triggered learning analysis over an explicit,
bounded selection of mistakes and Patterns. Reuse evidence scoping,
provider handling, structured validation and proposal review. Keep the
analysis advisory and make evidence limitations visible.

------------------------------------------------------------------------

# Slice 6 --- Final integration and deployment

**Outcome:** The complete personal Mistake Book workflow works in the
intended environment, existing Flashcards remain usable, and the feature
can be disabled if a serious defect appears.

**Slice exit criteria:** Main workflows and essential security/data
checks pass; existing Flashcards pass a basic smoke test; important data
has a backup.

### S6.1 --- Database upgrade and essential Supabase security checks

**Status: NOT STARTED**

-   Check the target migration history against the repository, including
    the corrected migration 022 and any Slice 5 migrations. Verify the
    deployed `mistake-review`, `mistake-file-download` and Mistake Book AI
    functions with the Web client.
-   Apply pending migrations in order. Take a database backup
    before destructive or data-transforming migrations.
-   Confirm existing Flashcards data remains accessible after migration.
-   Verify the key Supabase boundaries: private bucket, owner-scoped
    file access, signed-out denial and no service-role key in the client.
-   Exercise one upload/download/delete path and one rejected
    cross-user or unauthenticated request.
-   Check the relevant RLS policies and RPC permissions for the tables
    and functions changed by this project.
-   Never run destructive commands against production/shared data
    without explicit approval.

**Accept:** migrations apply successfully; existing Flashcards data is
intact; private files are not publicly or cross-user accessible; the
main file lifecycle works; a backup/recovery path exists for important
user data. No full endpoint-by-endpoint security matrix is required.

### S6.2 --- Personal acceptance and compatibility smoke test

**Status: NOT STARTED**

-   Manually walk through the workflows that will actually be used:
    capture/edit/search, image attachment, Course Library, diagnosis,
    review and one live integrated AI diagnosis with explicit approval,
    save and reload. Verify that the original evidence and review data
    are preserved.
-   Confirm the main Mistake Book flow works with AI/API disabled.
-   Smoke-test existing Flashcards login, card creation and review to
    catch obvious regressions; do not rerun the full Web/Mobile suite.
-   Check the main screens at desktop and a narrow viewport.
-   Run the focused tests for changed logic, plus lint/build. Fix
    regressions introduced by the new Mistake Book code.

**Accept:** the main personal workflow works end to end; existing
Flashcards remain usable; no known Critical/High security or data-loss
issue remains. Formal accessibility, load, large-dataset, cross-device
and full compatibility audits are out of scope unless the app is later
prepared for public release.

### S6.3 --- Enable and simple rollback

**Status: NOT STARTED**

Use the existing `VITE_MISTAKE_BOOK_ENABLED=true` flag after the core
manual checks pass. To disable the workspace, unset the flag or set it
to `false`, then rebuild and redeploy the Web client. Verify that sign-in
opens Flashcards and the existing cards remain accessible. Preserve
Mistake Book data and learning history. Avoid destructive down migrations.

**Exit:** the user confirms the main workflow works and existing
Flashcards remain available.

------------------------------------------------------------------------

### Interactive onboarding and Help Center

**Status: AWAITING USER VERIFICATION**

Implemented the bilingual Web spotlight tutorial and the authenticated Help Center
from [Tutorial_Specification.md](Tutorial_Specification.md). The walkthrough uses
the existing Mistake Book and Flashcard forms, waits for successful saves, and
shows the saved card in the editor preview. The Help Center offers replay.

[Migration 028](supabase/migrations/202612310028_tutorial_progress.sql) adds
owner-scoped tutorial progress, initializes new accounts, and marks existing
accounts dismissed. Enable `VITE_MISTAKE_BOOK_ENABLED` for the full walkthrough.
Web lint and the production build passed. A focused PGlite check passed for
backfill, new-account initialization, and owner isolation. The Edge browser
checks for the tutorial, Inbox, and image capture passed with the local
database fixture. Hosted signup and the two workflows still need acceptance
on a test Supabase project after applying the migration.

## 4. Global definition of done

A task is `DONE` only when:

-   [ ] Its scope is implemented without bundling later tasks.
-   [ ] Focused tests for changed critical logic pass, where tests are
    warranted.
-   [ ] Lint/build pass when application code changes.
-   [ ] The main UI path has been manually smoke-tested; Playwright is
    optional unless it materially improves verification.
-   [ ] No known Critical/High security or data-integrity issue remains.
-   [ ] Relevant design and security boundaries have been reviewed.
-   [ ] The user manually verifies the task.
-   [ ] The user creates a Git commit.
-   [ ] The commit hash is recorded in the task note or implementation
    log.

Do not claim an unrun check passed. If an environment-dependent check is
not practical, record it as unverified rather than building a large
test setup solely to satisfy the checklist.

## 5. Suggested commit convention

Use one user-approved commit per task. Codex must not commit
automatically.

Examples

- `feat(mistake-book): add text capture workflow`
- `feat(mistake-book): add record organisation and search`
- `feat(mistake-book): add private image evidence`
- `feat(mistake-book): add course library`
- `feat(mistake-book): add structured patterns`
- `feat(mistake-book): add review workflow`
- `feat(mistake-book): add integrated AI diagnosis`

Adapt to the actual scope. Never claim a task is committed unless the
commit exists.

## 6. Start/continue prompt for Codex

> Read the sources in Section 1, including the specification for the
> current slice. Check Git status and find the first task marked `READY`.
>
> If a previous task is `AWAITING USER VERIFICATION`, stop unless I
> explicitly confirm that I have verified and committed it. If it is
> `COMMIT CHECK REQUIRED`, inspect Git history and confirm the commit
> before advancing.
>
> Execute exactly one coherent task. Follow the lightweight
> verification policy for S2.1 onward: run only focused tests relevant
> to changed logic, lint/build when code changes, and manually smoke-test
> the main UI path. Do not add broad test matrices or repeat full suites
> without a concrete reason. Do not bundle later tasks. After
> implementation and verification, set the task to
> `AWAITING USER VERIFICATION`, provide a concise handoff report and
> stop.
