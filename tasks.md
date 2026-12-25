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
  1\. Core text workflow  Capture, Dashboard,     In progress
                          editing,                
                          classification, archive 
                          and search              

  2\. Files and Course    Private files, image    Not started
  Library                 capture, PDFs and       
                          source links            

  3\. Error Intelligence  Occurrences, Patterns,  Not started
                          confirmed links and     
                          evidence search         

  4\. Review Engine       Tasks, criteria,        Not started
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

**Status: AWAITING USER VERIFICATION**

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
    as note, question description, original reasoning, source text,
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

**Status: AWAITING USER VERIFICATION**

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

**Outcome:** Users can attach images safely, recover interrupted
uploads, manage a Course Library, view/download PDFs and link reusable
sources to records.

**Slice exit criteria:** A1 image path, A2 evidence, A7 source handling
and A8 real Storage/security tests.

### S2.1 --- Private Storage foundation and file lifecycle

**Status: BLOCKED**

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

**Staging gate.** The follow-up has not been deployed. The staging
settings row is still empty and upload activation needs separate
approval. The authenticated upload, quota, TUS rejection and
deletion-race matrix in `tests/hosted/mistake-files.mjs` requires
that deployment and activation.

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

**Accept:** two-user and signed-out tests pass; concurrent reservations
cannot exceed quota; forged metadata cannot make a file ready; lost
acknowledgements recover; quota is released only after verified object
absence; existing Flashcards schema/RPCs remain untouched.

### S2.2 --- Image capture and evidence management

**Status: NOT STARTED**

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
-   Add ordered thumbnails, safe authenticated preview/download and
    attachment role/order management.
-   Validate type, signature, size and dimensions; use bounded/revocable
    Blob URLs. Do not render uploaded active HTML/SVG in the app origin.
-   Protect the last ready image of an image-only published record. Keep
    original bytes immutable; no OCR.

**Accept:** A1 image cases pass; empty capture is rejected; interrupted
uploads do not lose successful siblings/text; repeated saves do not
duplicate; owner-only preview/download works; account switching clears
private previews.

### S2.3 --- Course Library and source linking

**Status: NOT STARTED**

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

**Accept:** documents can be reused without duplicate bytes; rename/move
preserves identity; locators remain valid; cross-course selection is
explicit; PDF content cannot execute in the app origin; unlinking does
not delete the source.

### S2.4 --- Slice 2 integration and Storage acceptance gate

**Status: NOT STARTED**

Complete A1 image, A2 evidence, A7 source and A8 object tests. Test
quota races, interrupted uploads, missing objects, expiry, cleanup,
multiple attachments and concurrent last-image removal with two real
staging users and signed-out access. Run tests, lint/build
and Playwright for image capture, evidence viewer and Course Library.

**Exit:** no unresolved Critical/High security or data-integrity
findings; user verifies and commits before Slice 3.

------------------------------------------------------------------------

# Slice 3 --- Structured Error Intelligence

**Outcome:** Users can create structured Error Occurrences, assign one
primary Pattern to each confirmed occurrence, link Global and Domain
Patterns explicitly, and search direct/linked evidence correctly.

**Slice exit criteria:** A2--A4, including distinct counts, no duplicate
evidence, no recursive link traversal, and correct correction/void
behaviour.

### S3.1 --- Structured diagnosis and confirmed occurrences

**Status: NOT STARTED**

**Goal:** Turn a captured record into one or more distinct, reviewable
Error Occurrences.

-   Add occurrence drafts linked to a record; support multiple
    occurrences per record.
-   Capture first wrong step/belief, evidence, category, cause,
    correction and trigger/action/verification rule.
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

**Accept:** drafts do not count; confirmed occurrences have exactly one
primary Pattern; reanalysis does not duplicate; separate errors in one
record remain separate; foreign IDs/citations fail safely.

### S3.2 --- Patterns, confirmed links and evidence search

**Status: NOT STARTED**

**Goal:** Make recurring and cross-disciplinary errors visible without
merging independent knowledge.

-   Implement Global and Domain-specific Pattern
    creation/edit/detail/retirement.
-   Domain Pattern requires a subject; Global Pattern does not.
-   Derive recurrence only from distinct confirmed non-voided direct
    occurrences: one = Provisional; two or more = Recurring.
-   Implement explicit user-confirmed Global → Domain links only. No
    automatic links, merge or recursive traversal.
-   Show Direct Confirmed Count and Linked Evidence Count separately.
-   Implement owner-scoped evidence/search queries. Follow direct links
    only; deduplicate occurrence IDs before counts, ordering, pagination
    and joins.
-   Show original record, primary Pattern, domain, course, date,
    evidence and accepted diagnosis.
-   Support Direct/Linked filters and approved
    date/subject/course/topic/category/kind/tag/text search; one record
    summary may expand to multiple occurrences.

**Accept:** the design example shows 1 direct and 3 linked while the
Global Pattern remains Provisional; same occurrence is never
double-counted; linked evidence does not cause recurrence; removing a
link hides linked evidence but does not delete or reassign it; filters
do not cross-match unrelated errors.

### S3.3 --- Membership correction and Slice 3 acceptance gate

**Status: NOT STARTED**

Implement explicit reassignment/void with audit reason and recompute
affected direct counts, recurrence and target eligibility. Preserve
history/progress as specified. Relationship edits affect evidence
visibility only. Do not resolve the open
historical-discovery-after-mastery policy without Slice 4 confirmation.

Complete A2--A4 and cross-disciplinary tests: same-record multiple
occurrences, same-question new attempts, drafts/voids, direct/linked
counts, deduplication, filters, pagination, no recursion, correction and
removal. Run tests, lint/build and Playwright. User verifies
and commits before Slice 4.

------------------------------------------------------------------------

# Slice 4 --- Review Engine and validation

**Outcome:** Users can explain a rule, apply it to a new question,
demonstrate delayed retention and inspect independent review histories.

**Slice exit criteria:** A5--A6, correct timing, per-target outcomes,
idempotency and no cross-Pattern progress leakage.

### S4.0 --- Review policy decision checkpoint

**Status: BLOCKED UNTIL USER CONFIRMATION**

Before implementing scheduling, resolve and record: - Whether a
historical mistake discovered after later mastery reopens the Pattern or
allows reaffirmation of newer evidence. - Whether archive pauses review
or only changes list visibility. - Whether to adopt/adjust proposed
defaults: 7-day Applied→Retained delay, 1-day Partial retry, initial
ease 2.5, 365-day ceiling, Pass/Partial/Fail mappings and rounding. -
How exam timing and early practice should behave.

Do not encode unconfirmed policy assumptions.

### S4.1 --- Complete manual review workflow

**Status: NOT STARTED**

**Goal:** Deliver the user-facing review loop from task selection to
scheduled progression.

-   Implement explanation/application/retention/practice tasks with
    source, prompt, expected answer/rubric, locator and provenance.
-   Link tasks to one or more targets through specific success criteria;
    require at least one criterion.
-   Freeze used tasks; material edits create successors. Generated tasks
    require learner verification before progression.
-   Implement stable Occurrence and Pattern targets and approved
    Diagnosed → Understood → Applied → Retained transitions.
-   Use server UTC time and only the policy approved in S4.0; preserve
    independent Pattern schedules.
-   Build Task Editor, mixed due queue and Review Session. Show one row
    per target/criterion; answer before reveal.
-   Support Pass/Partial/Fail/Unassessed per target and capture
    unrelated mistakes without penalizing the current target.
-   If no eligible task exists, offer question selection or rule recall.

**Accept:** due queue has one entry per eligible target; per-target
outcomes are independent; early practice cannot count as delayed
retention; unverified generated tasks cannot progress; linked evidence
never creates/suppresses/advances a Global target.

### S4.2 --- Atomic attempts, history and reassessment

**Status: NOT STARTED**

**Goal:** Make review submissions auditable, retry-safe and consistent
under concurrency.

-   Implement typed `mb_submit_attempt` with request UUID, task/version,
    target IDs, expected revisions, response/evidence and one outcome
    per criterion.
-   Validate ownership, exact rubric set, eligibility, due time and
    revisions.
-   Insert attempt, per-target events and schedule changes atomically
    with deterministic lock order.
-   Identical retry is idempotent; changed payload with the same request
    UUID fails.
-   Preserve immutable task/rubric/input snapshots.
-   Implement only the recurrence/reassessment policy approved in S4.0.
    Preserve prior history and never let Domain recurrence or
    relationship edits change linked Global progress.

**Accept:** lost acknowledgement retry produces one result; stale tabs
cannot overwrite; late transaction failure leaves no partial writes;
reassessment is auditable and isolated to the correct target.

### S4.3 --- Slice 4 review acceptance gate

**Status: NOT STARTED**

Complete A5--A6 and review-isolation tests: early/exact/late retention,
mixed queue, per-target outcomes, generated-task verification, retries,
stale revisions, concurrency, UTC/DST boundaries and no cross-Pattern
leakage. Run tests, lint/build and Playwright for
explanation → application → retention.

**Exit:** no premature progression or cross-Pattern leakage; user
verifies a complete manual review cycle and commits before Slice 5.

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

**Accept:** package validates and can be inspected independently; file
bytes match originals; scope exactly matches user selection; only
eligible confirmed links are included.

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

**Accept:** malformed or malicious data cannot write or close an
exchange; existing accepted values are not silently overwritten; foreign
references are indistinguishable from unknown ones; Pattern links cannot
be changed by import.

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

Complete A3 replay, A7 exchange and A8 malicious/mismatched tests,
including selected files, links, citations, stale revisions, rejected
proposals, task references, cancellation, duplicate import and lost
acknowledgement. Run tests, lint/build and Playwright for
export → inspect → import → compare → approve → receipt.

**Exit:** no import path can alter Pattern links, review outcomes,
original evidence or Flashcards; user verifies one full round trip and
commits before Slice 6.

------------------------------------------------------------------------

# Slice 6 --- Integration, staging acceptance and release

**Outcome:** The complete manual Mistake Book loop works in staging,
existing Web/Mobile Flashcards remain compatible, and rollout can be
disabled safely.

**Slice exit criteria:** All A1--A8 pass in staging, old-client
regression passes and rollback is rehearsed.

### S6.1 --- Upgrade, recovery and real Supabase security audit

**Status: NOT STARTED**

-   Replay migrations in order in a disposable environment and rehearse
    upgrade from a populated snapshot.
-   Compare existing card counts, ownership, schedules, check-ins and
    profiles before/after. Verify database restore and separate object
    recovery.
-   Test two users, signed-out client and labelled admin. Exercise
    direct REST/RPC, foreign IDs, object keys, link endpoints, cursors
    and forged imports.
-   Test upload/download/list/replace/sign/delete/cleanup permissions,
    quota races, concurrent finalization and last-image removal.
-   Check Auth, PostgREST, Storage, grants, policies and privileged
    function configuration. Confirm no service-role key is in client
    bundles.
-   Never use destructive production/shared DB operations.

**Accept:** existing data unchanged; no cross-user content/count/file
access; direct unauthorized calls fail; quota and file lifecycle
invariants hold; recovery steps are rehearsed.

### S6.2 --- Full staging acceptance, compatibility and quality

**Status: NOT STARTED**

-   Execute all A1--A8 with realistic
    text/image/multi-error/library/Pattern/review/exchange data,
    including malicious imports, stale revisions, replay, account
    switching and interrupted uploads.
-   Verify direct/linked counts and independent mastery/history. The
    workflow must work with AI/API disabled.
-   Test existing Web and installed Mobile Flashcards: card CRUD, deck
    limits, login/profile, code/math, review, Realtime, streaks,
    check-ins and shared quota/time boundaries.
-   Verify workspace switching preserves drafts and return paths.
-   Test keyboard/focus/labels/status announcements/contrast,
    light/dark, narrow viewports, \>1,000 records, pagination, multiple
    attachments and configured large PDFs.
-   Measure query/ZIP memory; check Blob URL cleanup and stale request
    cancellation.
-   Run automated checks and Playwright. Record existing
    warnings separately from regressions.

**Accept:** all A1--A8 pass; no blocking accessibility or compatibility
issue; realistic workloads fail safely and remain recoverable.

### S6.3 --- Feature-flagged rollout and rollback

**Status: NOT STARTED**

Keep the workspace default-off until staging acceptance passes. Enable a
small cohort only after approval. Monitor safe
status/duration/count/error codes without content or credentials.
Document pending-upload/delete/receipt reconciliation and incident
response. Rehearse disabling the feature flag and revoking affected
entry points/policies. Prefer forward repair after user data exists;
never discard learning history with destructive down migrations.

**Exit:** user approves the staging report and release; disabling
Mistake Book does not delete its data and existing Flashcards remain
available.

------------------------------------------------------------------------

## 4. Global definition of done

A task is `DONE` only when:

-   [ ] Its scope is implemented without bundling later tasks.
-   [ ] Relevant automated tests pass.
-   [ ] Relevant lint/build checks pass.
-   [ ] UI tasks have relevant browser test results.
-   [ ] No unresolved Critical/High finding remains.
-   [ ] Design compliance and security impact are reviewed.
-   [ ] The user manually verifies the task.
-   [ ] The user creates a Git commit.
-   [ ] The commit hash is recorded in the task note or implementation
    log.

Do not downgrade a failure or missing environment to a pass to advance
the queue.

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
> Execute exactly one coherent task. Follow the protocol in `tasks.md`
> and use normal automated tests. Do not bundle later tasks. After
> implementation and verification, set the task to
> `AWAITING USER VERIFICATION`, provide the required handoff report and
> stop.
