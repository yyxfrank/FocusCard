# FocusCards Mistake Book --- `tasks.md`

> **Execution rule:** Codex implements one coherent task, verifies it,
> hands it back to the user, and stops. The user manually verifies and
> commits before Codex advances. A task should represent a complete,
> independently testable user-facing or security-critical
> increment---not an individual React component, database table or API
> endpoint.

## 1. Sources of truth

Before each task, read:

1.  `docs/mistake-book-technical-design.md`
2.  This `tasks.md`
3.  `AGENTS.md` and relevant repository instructions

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
-   `AWAITING USER VERIFICATION` --- implementation/checks complete;
    user review and commit pending.
-   `COMMIT CHECK REQUIRED` --- previously reported as implemented;
    verify its commit in Git before changing status.
-   `BLOCKED` --- a real dependency or unresolved decision prevents safe
    progress.

------------------------------------------------------------------------

## 3. Overall progress

  -----------------------------------------------------------------------
  Slice                   Outcome                 Status
  ----------------------- ----------------------- -----------------------
  1\. Core text workflow  Capture, Dashboard,     Done
                          editing,                
                          classification, archive 
                          and search              

  2\. Files and Course    Private files, image    Done
  Library                 capture, PDFs and       
                          source links            

  3\. Error Intelligence  Occurrences, Patterns,  Done
                          confirmed links and     
                          evidence search         

  4\. Review Engine       Tasks, criteria,        In progress
                          attempts, stages, due   
                          queue and reassessment  

  5\. External AI         Export, strict import,  Not started
  Exchange                comparison and atomic   
                          application             

  6\. Integration and     Staging acceptance,     Not started
  release                 compatibility,          
                          accessibility and       
                          rollback                
  -----------------------------------------------------------------------

### Previously implemented work

  ------------------------------------------------------------------------------
  Task                    Status                         Note
  ----------------------- ------------------------------ -----------------------
  S1.1 --- Database       `DONE`                         User verified.
  Foundation                                             Commit `2946137`.

  S1.2 --- Quick          `DONE`                         User verified.
  Capture + Inbox                                        Commit `2946137`.
  ------------------------------------------------------------------------------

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
review remains disabled. No additional SQL is needed.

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
-   Limit Home to **错误记录**, **闪卡创建**, **错题复习** (disabled)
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
Subject and topic creation uses the existing owned label tables. Conflict
recovery offers explicit reload with a discard confirmation. Drafts
remain available to copy before reloading. Finish remains disabled until
confirmed occurrences can be added. This change uses the existing
migrations.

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

The user asked to proceed after applying the S1.4 migration. S1.4 Web
code is committed in `43a57e9`. The staged S1.4 migration and test
changes were preserved.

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
-   Implement server-side search over available record fields: capture
    text, note, question description, reasoning, source text, date,
    subject, topic, type/reason and tags.
-   Combine filter groups with AND and alternatives within a filter with
    OR, following the Technical Design.
-   Use stable cursor pagination and compute counts before paging.
    Return one summary per record and expand for details.
-   Defer Pattern/Occurrence filters until Slice 3.
-   Do not assume archive pauses review; that remains a Slice 4 product
    decision.

**Accept:** batch changes affect only selected records; omitted fields
remain unchanged; stale rows are surfaced; archive is reversible;
Chinese/English literal search works; pagination has no gaps/duplicates;
archived evidence remains accessible through the intended view.

**Out of scope:** permanent erasure, Pattern/Occurrence search, OCR and
review scheduling.

### S1.6 --- Slice 1 integration and acceptance gate

**Status: DONE**

Marked done at the user's direction. The latest commit is `5fb6de9`.
The two follow-up migrations listed below are present in the working tree.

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
  access, import validation, idempotency and atomic writes where relevant.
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
Storage behavior still need verification. The branch awaits the user's
manual acceptance and commit.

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

Committed in `dce1611` (`Add course library`).

**Implementation.** Course Library manages academic years, courses,
resource types and PDF documents with stable IDs. Folder deletion is
limited to empty, unreferenced nodes. Documents use the existing private
file lifecycle and can be archived while their citations stay usable.
The PDF viewer renders pages to canvas inside an opaque-origin sandbox.
Record Detail can assign a course, link reusable PDFs with page,
question and note locators, and save conflict notes citing two links.
The picker starts within the record's course and requires explicit
selection to browse another. Linking does not select PDF bytes for an
export. Apply `202612260005_mistake_book_course_library.sql` and then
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
Storage behavior have not been verified. The changes await manual
acceptance and a user commit.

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
-   Separate linking a document from selecting its bytes for export.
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
passed. The target database migration was not run.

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

Manually verify image capture, preview/download and PDF source linking.
Run only tests for changed file/security logic, plus lint/build.

**Exit:** the main workflow works with no known Critical/High security
or data-integrity issue; user verifies and commits before Slice 3.

------------------------------------------------------------------------

# Slice 3 --- Structured Error Intelligence

**Outcome:** Users can create structured Error Occurrences, assign one
primary Pattern to each confirmed occurrence, link Global and Domain
Patterns explicitly, and search direct/linked evidence correctly.

**Slice exit criteria:** A2--A4, including distinct counts, no duplicate
evidence, no recursive link traversal, and correct correction/void
behaviour.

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

S3.2 covers Pattern relationships and recurrence display. S3.3 covers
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

**Accept:** drafts do not count; each confirmed occurrence has exactly
one primary Pattern; reanalysis does not duplicate; separate errors in
one record remain separate; foreign IDs/citations fail safely.


### S3.2 --- Patterns, confirmed links and evidence search

**Status: DONE**

Accepted by the user. Revision A (single global Pattern type, links removed) is committed in `cee31cf`. The original S3.2 migrations remain `202612260015_mistake_book_patterns.sql` and `202612260016_mistake_book_pattern_evidence.sql`; apply `202612260017_mistake_book_global_patterns.sql` after them. The original notes below describe the superseded Domain/link design.

**Implementation.** The Patterns tab supports creating, editing, retiring
and restoring Global and Domain Patterns. Existing Patterns become Global.
Domain Patterns use the owner's Subject and optional Topic independently
of Course. A Global Pattern can confirm or remove links to Domain
Patterns. Retiring a Pattern keeps its evidence and existing links
available and blocks new assignments.

Open a Pattern or choose **Search related mistakes** from All Records.
Search by Pattern and **Mistake source**, then combine date, course,
category, kind, tags and text. The result summary groups matching
mistake instances under each original record, including
archived records. Direct and linked totals are separate and stay visible
while filters are applied. Recurrence uses only live direct confirmations.
The search follows one link and pages distinct occurrence IDs.

Apply `202612260015_mistake_book_patterns.sql`, then
`202612260016_mistake_book_pattern_evidence.sql`.

**Local verification.** `npm test` passed 113 tests. The database test
exercised tied-date pagination, multiple occurrences from one record,
separate counts, one-hop links, retirement and account isolation.
The Edge Patterns test passed at 414 pixels. Web lint, build and
`git diff --check` passed. Hosted migrations and user acceptance are pending.

**User verification.** In Mistake Book → Patterns, create a Global and a
Domain Pattern, confirm a link, and compare **Direct mistakes** and
**Related-pattern mistakes**.
Expand a matched record to inspect its diagnosis, then remove the link
and check that the evidence remains in the Domain Pattern.

**Goal:** Make recurring and cross-disciplinary errors visible without
merging independent knowledge.

-   Implement Global and Domain-specific Pattern
    creation/edit/detail/retirement.
-   Domain Pattern requires a subject; Global Pattern does not.
-   Derive recurrence only from distinct confirmed non-voided direct
    occurrences: one = Provisional; two or more = Recurring.
-   Implement explicit user-confirmed Global → Domain links only. No
    automatic links, merge or recursive traversal.
-   Show **Direct mistakes** and **Related-pattern mistakes** counts
    separately.
-   Implement owner-scoped evidence/search queries. Follow direct links
    only; deduplicate occurrence IDs before counts, ordering, pagination
    and joins.
-   Show original record, primary Pattern, domain, course, date,
    evidence and accepted diagnosis.
-   Support **Mistake source** and date, course, category, kind, tag and
    text filters. One record summary may expand to multiple mistake
    instances.

**Accept:** direct and linked counts remain separate; the same
occurrence is never double-counted; linked evidence does not create
recurrence; removing a link hides linked evidence but does not delete or
reassign it; basic filters return only matching evidence.


### S3.3 --- Membership correction and Slice 3 acceptance gate

**Status: DONE**

The user confirmed manual verification. The implementation is committed in `47073c0`.

**Implementation.** Explicit Pattern membership correction is implemented without requiring a reason. `mb_reassign_occurrence_pattern` moves a confirmed, non-voided mistake instance to another active owned Pattern; `mb_void_occurrence_pattern` voids only the Pattern membership while keeping the occurrence, diagnosis, confirmation state and occurrence history intact. Reassignment from a voided membership is also supported. `mb_occurrences.membership_voided_at` marks inactive memberships and `mb_pattern_membership_history` records action, previous Pattern, new Pattern and timestamp. Pattern direct counts, recurrence, Pattern evidence and Knowledge Gap assigned-Pattern display exclude voided memberships; `mb_record_diagnosis` returns `membership_history`.

Record Detail's Mistake instances section now offers **Reassign Pattern** (active non-retired Patterns; current active Pattern excluded), **Void Pattern membership** with confirmation, and Pattern membership history. Voided memberships display as **Primary Pattern: Unassigned (membership voided; previously ...)**. Apply `202612260019_mistake_book_pattern_membership.sql` after `202612260018_mistake_book_knowledge_gaps.sql`, then `202612260020_mistake_book_reassign_new_pattern.sql` after `202612260019`. Reassign Pattern also offers **Create new Pattern**, which atomically creates a Pattern from the entered title and assigns it to the occurrence via `mb_create_and_reassign_occurrence_pattern`.

**Local verification.** `node --test tests/mistake-files.test.mjs` passed 26 tests, including reassignment, membership void, idempotent void, history, excluded counts/evidence, validation, owner isolation and preserved occurrence data. `tests/browser/mistake-patterns.mjs` passed 2 tests; structured diagnosis and Knowledge Gaps browser regressions passed. Web lint, build and `git diff --check` passed.

**User verification.** Open a finished record with a confirmed mistake instance. Use **Reassign Pattern** to move it to another active Pattern, confirming the Pattern counts and recurrence update. Use **Void Pattern membership**, confirm the dialog, and check that the occurrence, diagnosis and Correct/Void actions remain while Pattern counts and evidence exclude it. Expand **Pattern membership history** to inspect recorded changes. Reassign a voided membership to restore an active Pattern.

**Implementation.**

Implement explicit Pattern membership reassignment and void operations.

- Allow the user to reassign a confirmed Occurrence from its current primary Pattern to another existing Pattern.
- Allow the user to void an incorrect Pattern membership without deleting the Occurrence itself.
- Do not require a reason or additional explanation for either operation. Use a simple confirmation step where appropriate.
- Preserve a minimal membership change history, recording the operation type, previous Pattern, new Pattern (if applicable), and timestamp.
- Preserve the Occurrence's identity, diagnosis and existing learning history.
- Recompute affected direct counts, recurrence and target eligibility after membership changes. Ensure displayed statistics reflect the current valid memberships.
- Ensure voided memberships are excluded from active Pattern counts and recurrence calculations.
- Relationship edits affect evidence visibility only. They must not implicitly change Occurrence membership or learning progress.
- Do not resolve the open historical-discovery-after-mastery policy without Slice 4 confirmation.

**Verification.**

- Manually verify reassignment from one Pattern to another.
- Manually verify membership void and confirm that the Occurrence itself remains intact.
- Check that membership history correctly records each operation.
- Verify affected Pattern direct counts and recurrence after reassignment and void.
- Verify that existing learning history and progress are preserved.
- Run only affected logic tests, plus lint, build and `git diff --check`.

**Acceptance criteria.**

- Membership can be reassigned or voided without mandatory reason input.
- Each active confirmed Occurrence has exactly one primary Pattern.
- Voided memberships do not contribute to active Pattern statistics.
- Historical membership changes remain traceable.
- Pattern counts, recurrence and target eligibility remain consistent after changes.
- Existing Occurrence data and learning progress are not unintentionally lost.
- No unrelated Slice 4 policy or functionality is introduced.

**User acceptance.** The user manually verifies the correction/void workflows and resulting Pattern statistics, then commits the changes before proceeding to Slice 4.

------------------------------------------------------------------------

# Slice 4 --- Review Engine and validation

**Outcome:** Users can explain a rule, apply it to a new question,
demonstrate delayed retention and inspect independent review histories.

**Slice exit criteria:** A5--A6, correct timing, per-target outcomes,
idempotency and no cross-Pattern progress leakage.

### S4.0 --- Review policy decision checkpoint

**Status: DONE**

The user confirmed that `S4_Specification.md` governs all conflicts.
Use separate Pattern and Subject queues, the Flashcards SRS calculation
and reassessment that preserves mastery, SRS parameters and prior history.

**Engine inspection.** `calculateNextReview` matches the specification's
rating multipliers, rounds intervals and enforces a one-day minimum. The
engine has no interval ceiling. Its `nextReview` uses local calendar
arithmetic, while Technical Design §5 calls for elapsed time in UTC.
`evaluateSessionAction` matches the requested retry behavior.

**Schema proposal.** Add one owner-scoped review-target table with separate
unique Pattern and Occurrence references and a check requiring exactly one
reference per row. Store interval, ease, due time, and pause state per target;
store mastery and application time for Pattern targets only. Use a separate
attempt log to distinguish formal first ratings, session retries and early
practice. Existing Occurrence observation times can distinguish historical
discoveries from later mistakes. Add nullable `exam_date` to the existing
Course table.

### S4.1 --- Complete manual review workflow

**Status: DONE**

The user confirmed manual acceptance. The implementation is committed in `fefca22`.

**Implementation.** Home's mistake review action opens Pattern Review and
Subject Review. Pattern review deduplicates all directly evidenced Patterns,
including provisional ones. Subject review selects Academic Year and Course
and schedules each eligible Occurrence independently. The first rating is
saved with the shared Flashcards calculation. Later attempts and early
practice are recorded separately. Pattern Mastery requires learner evidence,
with a new transfer question for application and due retention. Archive and
restore preserve each target's remaining time. Course exam date is optional.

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
appropriate evidence; linked evidence has no effect on progress.


### S4.2 --- Atomic attempts, history and reassessment

**Status: AWAITING USER VERIFICATION**

**Implementation.** Pattern Detail and each confirmed mistake instance
show their own review history. New attempts retain the reviewed material,
submitted answer, evidence and SRS values at the time of review. Attempts
from S4.1 retain their existing answers and schedules. Confirmation records
the mistake's observation time. A direct mistake occurring after the
Pattern reached Retained creates one reassessment event and makes the
existing target due while preserving mastery, ease and interval. An earlier
observation or a membership correction preserves the existing schedule.

**Setup for manual verification.** Apply
`202612260022_mistake_book_review_history.sql` after `202612260021`.
Open **Review history** on a Pattern and on a confirmed mistake instance.
For a retained Pattern, confirm an older mistake with its actual observation
time, then confirm a genuinely new mistake. Check the new reassessment entry,
the Pattern's due review and the new Occurrence's independent Subject Review.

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
Hosted migration and concurrent hosted submissions remain unverified.
S4.3 has not started.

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

**Status: NOT STARTED**

Manually complete one review cycle through delayed retention. Run
tests for changed scheduling/submission logic, plus lint/build.

**Exit:** no known premature progression or cross-Pattern leakage; user
verifies and commits before Slice 5.

------------------------------------------------------------------------

# Slice 5 --- External AI Export / Import

**Outcome:** Users can select records, Patterns, source documents and
files; export a portable package; inspect external AI's JSON proposals;
and apply only explicitly approved changes atomically. No provider API
key is required.

**Slice exit criteria:** A3 replay, A7 exchange and A8
malicious/mismatched input tests. Pattern links are outbound read-only
context.

### S5.1 --- Export contract, selection and package

**Status: NOT STARTED**

-   Add checked-in closed JSON Schemas and typed fixtures for v1.
-   Outbound manifest may include `patternLinks[]` only when both
    confirmed endpoints are already selected. Inbound result schema
    excludes `patternLinks` entirely.
-   Build explicit selection for records, Patterns, documents and files;
    start with no files selected.
-   Show locators, included bytes, totals, missing files and privacy
    warnings. A document link does not automatically include its bytes.
-   Create immutable owner-bound export snapshot/allowlist and recheck
    ownership/revisions.
-   Generate README, manifest, per-record Markdown, result schema and
    selected original file bytes. Deduplicate files by stable ID.
-   Label accepted versus draft analysis; include source/provenance
    instructions. No unrelated data, credentials, signed URLs or
    unselected entities.
-   Enforce package size budgets with visible split guidance; never
    silently truncate or omit selected files.

**Accept:** one export package validates and can be inspected; selected
file bytes match the originals; unselected records/files are excluded;
only eligible confirmed links are included; credentials and signed URLs
are absent.


### S5.2 --- Strict import validation and comparison UI

**Status: NOT STARTED**

-   Accept pasted JSON or a JSON file only. No inbound ZIP, HTML, remote
    fetch or executable content.
-   Use duplicate-aware parsing and the app-owned closed schema; enforce
    size/depth/string/array/proposal bounds.
-   Reject unknown/duplicate/unsupported fields, forged IDs, invalid
    codes, broken references, cycles and any `patternLinks` field or
    relationship mutation at any depth.
-   Perform no writes during parsing.
-   Resolve proposals against the current user's immutable export
    snapshot. Compare base and live revisions.
-   Show original evidence read-only, accepted values, proposals,
    provenance, additions, no-ops, missing information, conflicts and
    stale changes.
-   Support accept/edit/reject/map-to-existing/declare-distinct. Default
    to keep existing; no default bulk acceptance.
-   Require explicit confirmation for changed conclusions, primary
    assignments, shared rules and generated tasks. Block stale
    dependencies. Cancelling preview writes nothing.

**Accept:** invalid input cannot write or close an exchange; accepted
values are not silently overwritten; foreign references are treated as
unknown; Pattern links cannot be changed by import; preview/cancel makes
no database changes.


### S5.3 --- Atomic application, receipts and Slice 5 acceptance gate

**Status: NOT STARTED**

Implement `mb_apply_exchange` using only approved typed changes,
explicit decisions and expected revisions. Repeat
ownership/version/schema checks server-side. Apply through normal
commands and write the receipt atomically. Exclude Pattern-link writes,
raw SQL, arbitrary column maps, original-evidence replacement/deletion,
imported review results, mastery overrides and card writes. One final
confirmation closes an export; lost acknowledgement reloads the original
receipt; another analysis requires a fresh export.

Manually complete one export/import round trip. Run tests for
server-side validation and atomic application, plus lint/build.

**Exit:** import cannot alter Pattern links, review outcomes, original
evidence or Flashcards; user verifies and commits before Slice 6.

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

-   Apply migrations in order to the intended environment. Take a
    database backup before destructive or data-transforming migrations.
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
    review and one AI export/import round trip.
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

Enable the workspace when the core manual checks pass; a staged cohort
or monitoring programme is unnecessary for a personal project. Keep a
simple way to disable the feature if a serious defect appears. Do not
delete Mistake Book data when disabling it, and do not use destructive
down migrations after real learning history exists.

**Exit:** the user confirms the main workflow works and existing
Flashcards remain available.

------------------------------------------------------------------------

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

Examples: - `feat(mistake-book): add text capture workflow` -
`feat(mistake-book): add record organisation and search` -
`feat(mistake-book): add private image evidence` -
`feat(mistake-book): add course library` -
`feat(mistake-book): add structured patterns` -
`feat(mistake-book): add review workflow` -
`feat(mistake-book): add AI exchange`

Adapt to the actual scope. Never claim a task is committed unless the
commit exists.

## 6. Start/continue prompt for Codex

> Read `tasks.md`, the approved Technical Design, the Decision Log and
> `AGENTS.md`. Check Git status and find the first task marked `READY`.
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
