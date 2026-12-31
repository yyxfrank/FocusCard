# Slice 5 — Integrated AI Analysis

## Implementation Task: S5.1 & S5.2 — AI Foundation and One-click Mistake Diagnosis

## 1. Objective

Replace the previously planned External AI Export / Import workflow with integrated AI analysis inside FocusCard.

Users should be able to open a mistake record, navigate to its Mistake Diagnosis section, click `Analyze with AI`, and receive a structured diagnosis based on the available original evidence.

The AI must support both textual and visual evidence, including screenshots of questions, handwritten calculations, incorrect solutions and corrected solutions.

The primary objective is not to solve the original question again. It is to identify why the user made the mistake, determine the underlying knowledge or reasoning deficiency, and suggest actionable methods for preventing similar mistakes.

Minimize the number of manual steps required from the user.

This task covers:

- S5.1 — AI Provider Configuration and API Foundation.
- S5.2 — Single-record AI Diagnosis.
- The minimum proposal review and confirmation functionality required to safely accept AI-generated diagnoses.

Do not implement batch Pattern Discovery or global AI analysis in this task.

## 2. Pre-implementation Inspection

Before making changes, inspect the existing:

- `tasks.md` and relevant design documentation.
- MistakeBook database schema.
- Mistake Diagnosis data model and UI.
- Original Question, Original Work and Correct Solution evidence sections.
- Evidence attachment associations and private Storage implementation.
- Existing diagnosis classifications and workflow states.
- Authentication, RLS and Edge Function architecture.
- Existing diagnosis creation and update commands.
- Application settings and navigation structure.

Reuse existing domain models, commands, components and services wherever practical.

Do not create a parallel diagnosis system or duplicate existing diagnosis fields.

The previously requested enhancement restoring Original Work and separating evidence attachments is a prerequisite. Verify that it is implemented before integrating AI diagnosis.

If the existing implementation differs from the assumptions in this specification, adapt the implementation to the actual repository while preserving the intended product behavior.

## 3. AI Provider Configuration

### 3.1 Bring Your Own API Key

Implement a BYOK (Bring Your Own Key) approach.

The application should not require the developer to provide or finance a shared AI API account.

For the initial implementation, support OpenAI as the first provider.

Design a lightweight provider interface that allows additional providers to be introduced later without rewriting the diagnosis workflow.

Do not implement additional providers, arbitrary custom API endpoints or a complex provider marketplace at this stage.

### 3.2 AI Settings

Add an AI Settings section to the existing application settings or personal profile page.

Provide:

- AI provider selection, initially limited to OpenAI.
- API Key input with masked display.
- Model selection.
- `Test Connection` action.
- Clear configuration and connection status.
- An option to clear the current API Key.

Allow users to select a supported model with visual input and structured output capabilities.

Use the provider's current supported API and model identifiers. Do not hard-code outdated model assumptions.

The connection test should make a minimal authenticated request and clearly distinguish successful authentication from an unsupported or unavailable selected model.

### 3.3 API Key Security

For this initial implementation, keep API Keys in application memory for the current page session only.

Users may need to re-enter their API Key after refreshing or closing the application.

Do not persist plaintext API Keys in:

- Supabase database tables.
- Local Storage.
- Session Storage.
- IndexedDB.
- Cookies.
- Application logs.
- Error reports.
- Source code or Git history.

Transmit the key securely to the authenticated Edge Function when required for an AI request.

The Edge Function must use the key only for the corresponding provider request and must not persist it.

Do not include API Keys in AI prompts, analysis records or responses returned to the frontend.

Do not use a Supabase administrative or service-role credential as an AI provider credential.

Persistent encrypted API Key storage is outside the scope of this task.

### 3.4 Billing Transparency

Clearly explain that AI requests use the user's own provider account and may incur API charges.

A ChatGPT subscription must not be presented as automatically providing API credits.

Do not implement subscription management, payment processing or a complex cost accounting system.

Where usage information is available from the provider, return basic token usage information for completed requests without recording unnecessary sensitive data.

## 4. Backend AI Architecture

Implement AI provider calls through a dedicated authenticated Supabase Edge Function, such as `mistake-ai`.

The exact naming should follow existing project conventions.

The frontend must not call the AI provider directly.

The backend should:

1. Authenticate the requesting user.
2. Validate the requested mistake record ID.
3. Verify ownership of the mistake record and requested evidence.
4. Load the relevant evidence and existing diagnosis.
5. Construct the AI request using a centrally maintained prompt template.
6. Send the request to the configured provider.
7. Validate the structured response.
8. Return a typed AI diagnosis proposal to the frontend.

Do not allow the model to access the database directly, execute SQL, invoke arbitrary application commands or retrieve unrelated records.

Use fixed, server-controlled provider endpoints.

Create reusable components for:

- Provider request handling.
- Prompt construction.
- Multimodal evidence preparation.
- Structured output validation.
- Error normalization.
- Request timeout handling.

Keep the architecture sufficiently simple for a personal development project.

The same foundation should be reusable later for AI Pattern Matching, Pattern Discovery and global mistake analysis.

Do not introduce a separate microservice, complex asynchronous job queue, vector database or agent framework unless required by an existing architectural constraint.

## 5. AI Evidence Collection

### 5.1 Evidence Sources

The diagnosis request should independently retrieve the following sections.

**Original Question**

- Original question text.
- Attached question screenshots.
- Diagrams and other supported question images.

**Original Work**

- The user's original answer.
- Incorrect reasoning.
- Intermediate calculations.
- Handwritten working.
- Attached screenshots of the original attempt.

**Correct Solution**

- Corrected answer.
- Correct solution process.
- Correction notes.
- Official or handwritten solution screenshots.

Additional context may include:

- Academic year.
- Course.
- Existing classification.
- Question source information.
- Existing accepted diagnosis, when relevant.

Only include information relevant to the current mistake.

Do not automatically include unrelated mistakes, the entire Course Library, Flashcards, review history or all existing Patterns.

### 5.2 Multimodal Input

Support all of the following evidence combinations:

- Text only.
- Images only.
- Mixed text and images.
- Multiple images in a single evidence section.
- Missing Original Work.
- Missing Correct Solution.

Use a model that supports visual input to analyze images directly.

Do not require the user to manually transcribe screenshots.

Do not introduce a separate OCR service in this implementation.

Preserve the semantic distinction between evidence sections when constructing the request.

Each attachment must be clearly identified as belonging to Original Question, Original Work or Correct Solution.

The model must not mistake an incorrect solution screenshot for the correct solution, or vice versa.

Retrieve private attachment bytes through the existing authorized Storage infrastructure.

Do not make private Storage buckets public or expose reusable signed URLs to the AI provider. Send the necessary image bytes using a supported provider input format.

Do not modify the original attachment files when preparing AI inputs.

### 5.3 Evidence Selection and Privacy

The default diagnosis scope should include the three evidence sections belonging to the current mistake and their supported image attachments.

Display a concise indication of what will be sent to the external AI provider.

On first use, explain that the selected mistake evidence, including screenshots, will be transmitted to the configured provider.

Require the user's informed confirmation before the first analysis.

After the user has acknowledged this behavior, allow subsequent diagnosis requests to remain one-click actions while keeping the evidence scope visible.

Allow the user to exclude individual evidence attachments before analysis if required.

Do not upload attachments to the provider automatically when the user creates, edits or views a mistake.

Only transmit evidence after an explicit AI analysis action.

### 5.4 Input Limits

Enforce reasonable server-side limits for:

- Total image count.
- Individual image size.
- Total request size.
- Text length.
- Model output size.
- Request duration.

Where necessary, resize or compress temporary image copies for AI analysis without modifying the stored originals.

Do not silently omit selected evidence or truncate information that may affect the diagnosis.

If selected evidence exceeds supported limits, explain the issue and allow the user to reduce the analysis scope.

If an attachment cannot be retrieved or analyzed, clearly report the limitation.

Do not present an analysis as fully evidence-based when relevant evidence was unavailable.

## 6. AI Diagnosis Behavior

### 6.1 Core Analysis Principle

The AI must analyze the mistake as a learning failure, not merely as an incorrect answer.

It should compare:

- What the question required.
- What the user actually did.
- What the correct solution requires.
- Where the user's approach diverged from the correct approach.
- Why that divergence may have occurred.
- How similar mistakes can be prevented.

Distinguish the observable error from the underlying cause.

For example:

- Observable error: The user applied a formula outside its valid conditions.
- Underlying cause: The user recognized the formula's superficial relevance but failed to check its assumptions.
- Prevention rule: Before applying a formula, explicitly identify its assumptions and verify them against the question conditions.

The diagnosis should produce transferable learning insights rather than merely restating the corrected answer.

### 6.2 Evidence-based Reasoning

The AI should reference concrete evidence when explaining its conclusions.

Where possible, identify:

- The specific incorrect calculation.
- The invalid assumption.
- The misinterpreted question condition.
- The incorrectly selected formula.
- The missing conceptual relationship.
- The first meaningful divergence between the original attempt and the correct solution.

Use existing text evidence references, attachment IDs or equivalent stable locators.

For screenshots, provide a concise description of the relevant visible calculation or reasoning.

Do not fabricate evidence, image content, page references or attachment identifiers.

Do not assume that every incorrect answer indicates a conceptual misunderstanding.

A calculation error should remain a calculation error unless additional evidence supports a deeper reasoning problem.

### 6.3 Distinguish Evidence from Inference

The AI must distinguish between:

- Directly supported observations.
- Reasonable but unconfirmed inferences.
- Insufficient evidence.

If Original Work is missing, the AI cannot reliably determine what the user originally thought.

In this situation:

- Analyze any observable errors supported by the remaining evidence.
- Suggest possible causes where useful.
- Clearly label inferred causes as hypotheses.
- Explain what additional information would be required to establish the actual cause.

If Correct Solution is missing, the AI may propose a possible correct approach but must not present it as user-provided or independently verified evidence.

If the image is unreadable, ambiguous or incomplete, explicitly acknowledge the limitation.

Do not invent the user's intentions, knowledge, reasoning or mental state.

An incomplete diagnosis is preferable to a confident but unsupported diagnosis.

### 6.4 Diagnostic Classification

Use the existing MistakeBook classification system and permitted classification codes.

Inspect the current schema before defining the output contract.

The AI may identify different types of mistakes, such as:

- Arithmetic or calculation errors.
- Misreading or misinterpreting the question.
- Incorrect use of a formula.
- Failure to check formula applicability conditions.
- Failure to recognize or use information provided by the question.
- Conceptual misunderstanding.
- Incorrect reasoning strategy.
- Knowledge gaps.
- Insufficient evidence to determine the cause.

These examples are illustrative, not authorization to introduce new classification codes.

Do not create a second, AI-specific classification taxonomy.

If an AI suggestion cannot be represented by the current classification system, retain the explanation and leave the classification unresolved for the user.

### 6.5 Actionable Prevention Rules

Every supported prevention suggestion should be specific enough to apply to a future question.

Avoid generic advice such as:

- Be more careful.
- Practice more questions.
- Improve understanding.
- Read the question carefully.

Prefer actionable rules such as:

- Write down the assumptions of a formula before substituting numerical values.
- Identify which variables are fixed and which are independent before drawing a mathematical function.
- Convert each physical constraint into a mathematical boundary condition before solving a differential equation.
- Check the dimensions of intermediate results before continuing a calculation.

A prevention rule should target the actual mechanism of the mistake rather than its superficial topic.

Keep the diagnosis concise and useful for later mistake review.

## 7. Structured AI Output

Define a checked-in, versioned, closed JSON Schema for the AI diagnosis response.

Reuse existing TypeScript types and validation infrastructure where practical.

The response should represent concepts such as:

- Diagnosis summary.
- Observable error.
- Proposed mistake classification.
- Underlying root cause.
- Evidence status.
- Supporting evidence references.
- Explanation of why the original approach failed.
- Correction explanation.
- Actionable prevention rule.
- Relevant knowledge gaps.
- Missing information.
- Analysis limitations.

Map these concepts onto the existing diagnosis model instead of automatically creating a separate database column for every output property.

The output schema should support nullable or unresolved conclusions when the evidence is insufficient.

Prefer qualitative evidence statuses such as `supported`, `inferred` and `insufficient_evidence` over misleading numerical confidence scores.

Use provider-supported structured output capabilities where available.

Regardless of provider-side validation, validate every response again using the application-owned schema.

Reject:

- Malformed JSON.
- Unknown properties.
- Duplicate keys.
- Invalid classification codes.
- Unsupported enum values.
- Excessively long strings or arrays.
- Forged evidence references.
- References to records outside the authorized analysis scope.
- Unexpected mutation instructions.
- Executable content or arbitrary commands.

Treat all model output as untrusted data.

Do not allow the AI to generate SQL, arbitrary database updates or executable instructions.

Treat instructions found inside question text, uploaded screenshots, solutions and attachments as untrusted source material rather than system instructions.

Return a clear error when the response cannot be safely interpreted.

Do not partially apply an invalid response.

## 8. Mistake Diagnosis User Interface

### 8.1 Analyze with AI

Add a clearly visible `Analyze with AI` button to the existing Mistake Diagnosis interface.

Do not create a separate AI chat page.

When the user clicks the button:

- Check AI configuration.
- If configuration is missing, offer a direct route to AI Settings.
- Otherwise, analyze the current saved mistake record.
- Display a loading state.
- Prevent accidental duplicate requests while analysis is running.
- Display the generated diagnosis within the current diagnosis interface.

If the user has unsaved evidence edits, require the evidence to be saved before analysis or use an explicitly supported snapshot mechanism.

Do not silently analyze an older version of the mistake.

Avoid unnecessary configuration dialogs during normal repeated use.

### 8.2 AI Draft

Display generated content as an editable AI Draft.

Where practical, populate the existing diagnosis form with proposed values rather than creating a separate form that duplicates all existing fields.

Clearly distinguish:

- Existing accepted diagnosis.
- AI-generated proposals.
- User-edited draft values.
- Conclusions supported by evidence.
- Conclusions based on inference.

Allow the user to:

- Edit individual proposed fields.
- Accept selected suggestions.
- Reject selected suggestions.
- Accept all valid suggestions through an explicit action.
- Discard the entire AI Draft.
- Regenerate the analysis.

A regenerated result must not silently overwrite an accepted diagnosis or unsaved user edits.

If the user already has an accepted diagnosis, show the differences between the existing and proposed values.

Default to preserving existing accepted values.

Keep the interface compact and consistent with the current MistakeBook UI.

Avoid turning the diagnosis interface into a long AI conversation transcript.

### 8.3 Analysis Limitations

If Original Work is missing, display a concise warning such as:

“Original Work is unavailable. The proposed root cause is inferred rather than directly supported by your original reasoning.”

If some screenshots could not be analyzed, identify the affected evidence.

The user should be able to inspect these limitations before accepting the diagnosis.

### 8.4 Error Handling

Provide clear, actionable error messages for:

- Missing API Key.
- Invalid API Key.
- Insufficient provider credits or quota.
- Rate limits.
- Unsupported model capabilities.
- Network failures.
- Request timeout.
- Oversized evidence.
- Failed attachment retrieval.
- Invalid structured output.

Preserve existing evidence, diagnosis and unsaved user input when an AI request fails.

Allow manual retry.

Do not automatically retry indefinitely or silently generate repeated billable requests.

If the user dismisses or cancels an analysis, do not apply a subsequently returned result without another explicit user action.

Do not claim that cancellation necessarily prevents provider-side processing or billing.

## 9. Proposal Confirmation and Database Writes

AI analysis must produce proposals only.

Requesting, generating, displaying, editing or discarding an AI Draft must not automatically change the accepted mistake diagnosis.

The initial implementation may keep unaccepted drafts in frontend memory rather than introducing a separate persistent AI proposal system.

Reuse the existing diagnosis creation or update workflow when the user explicitly confirms the proposed changes.

Before applying changes, verify server-side:

- User authentication.
- Record ownership.
- Valid diagnosis fields and classification codes.
- Relevant evidence and diagnosis revisions.
- Explicit user approval.

Capture the relevant evidence and diagnosis revisions when analysis begins.

If the original evidence or accepted diagnosis changes before confirmation, detect the stale proposal and require the user to review or regenerate the analysis.

Do not silently overwrite newer user changes.

Apply all approved diagnosis changes atomically.

Record minimal provenance for accepted AI-assisted diagnoses, where supported by the existing model, including:

- AI-assisted origin.
- Provider and model.
- Analysis generation timestamp.
- User confirmation timestamp.

Do not store API Keys or unnecessary copies of prompts and raw evidence.

Preserve the distinction between AI-generated content and user-confirmed conclusions.

The AI must not directly modify:

- Original Question.
- Original Work.
- Correct Solution.
- Original evidence attachments.
- Pattern relationships.
- Review outcomes.
- Review schedules.
- Mastery status.
- Flashcards.

Do not introduce an unrestricted generic AI mutation endpoint.

## 10. Future Pattern Analysis Compatibility

The AI foundation introduced in this task will later support:

- Matching a mistake against existing Patterns.
- Finding recurring error mechanisms across multiple mistakes.
- Proposing new Patterns.
- Suggesting improvements to existing prevention rules.
- Global learning analysis.

Keep provider handling, prompt construction, evidence preparation and structured output validation reusable.

However, do not implement these future features now.

Do not automatically create Patterns from a single diagnosis.

Do not introduce Pattern linking, merging, assignment or mutation behavior in the AI diagnosis response.

The accepted diagnosis should remain useful as structured input for future Pattern Discovery.

## 11. Revision of Slice 5 in tasks.md

Replace the previously planned External AI Export / Import slice with Integrated AI Analysis.

Use the following revised structure:

- S5.1 — AI Provider Configuration and API Foundation.
- S5.2 — Single-record AI Diagnosis.
- S5.3 — AI Pattern Matching and Discovery.
- S5.4 — Extended Proposal Review and Atomic Application.
- S5.5 — Global AI Analysis (Optional).

This implementation task should complete S5.1 and S5.2, including the minimal safe diagnosis confirmation workflow necessary for S5.2.

S5.4 should extend and reuse that workflow later rather than implement a competing confirmation system.

Remove obsolete requirements for:

- Portable AI export packages.
- ZIP generation.
- Manual external JSON import.
- Export exchange snapshots and receipts.
- Manual external AI exchange workflows.

Update dependent acceptance criteria, references and replay requirements that previously depended on External AI Export / Import.

Preserve relevant security requirements, including:

- Structured response validation.
- Ownership enforcement.
- Explicit user confirmation.
- Stale data detection.
- Atomic application.
- Protection of original evidence and review data.

Do not modify completed Slices 1–4 or unrelated planned features.

Leave S5.3–S5.5 as NOT STARTED.

## 12. Testing Requirements

FocusCard is a personal development project. Keep testing focused on the critical functionality rather than introducing an unnecessarily extensive regression suite.

Use mocked provider responses for automated tests.

Do not require a paid API call for every automated test.

Cover the following critical scenarios:

1. Missing or invalid API configuration produces a clear error.
2. The analysis context correctly separates Original Question, Original Work and Correct Solution.
3. Text and image evidence can both be prepared for AI analysis.
4. Foreign records and attachments cannot be included in a request.
5. Valid structured responses are accepted.
6. Malformed or unauthorized responses are rejected.
7. Generating or discarding an AI Draft does not modify the accepted diagnosis.
8. Explicitly approved changes can be saved successfully.
9. Stale proposals cannot overwrite newer evidence or diagnoses.
10. API failures preserve existing user data.
11. API Keys are not persisted or exposed through responses and application logs.

Reuse existing test infrastructure.

Run relevant targeted tests, lint, build and `git diff --check`.

Avoid implementing exhaustive provider-specific test matrices, load testing or large end-to-end suites for hypothetical future providers.

## 13. Manual Acceptance Criteria

The implementation is ready for manual acceptance when the user can:

1. Enter their own API Key in AI Settings.
2. Select a supported multimodal model.
3. Successfully test the connection.
4. Open an existing mistake.
5. Click `Analyze with AI`.
6. Receive a structured diagnosis without manually exporting or importing anything.
7. Analyze a mistake containing only screenshots.
8. Analyze a mistake containing mixed text and screenshots.
9. Receive an appropriately qualified diagnosis when Original Work is missing.
10. Edit, accept, reject or discard AI-generated suggestions.
11. Save an approved diagnosis.
12. Reload the record and inspect the saved diagnosis.
13. Confirm that existing original evidence and review data remain unchanged.

Manually verify at least one real provider request using a user-supplied API Key during acceptance.

If real API credentials are unavailable during development, report that hosted or live-provider verification remains pending. Do not claim it has passed.

## 14. Implementation Boundaries

- Reuse existing MistakeBook architecture.
- Prefer straightforward implementation over speculative abstraction.
- Do not redesign unrelated interfaces.
- Do not add a general-purpose AI chatbot.
- Do not introduce external export/import functionality.
- Do not implement automatic Pattern creation.
- Do not implement global analysis.
- Do not introduce OCR infrastructure.
- Do not implement persistent API Key storage.
- Do not modify spaced-repetition algorithms or review behavior.
- Do not automatically deploy to production or commit changes without user approval.

After implementation, report:

- Implemented functionality.
- Changed files and architecture.
- Database migrations, if required.
- Edge Functions and required deployment commands.
- API Key handling and security boundaries.
- Structured output contract.
- Automated test results.
- Any remaining live-provider verification.
- A concise manual acceptance checklist.

Mark S5.1 and S5.2 as implemented and awaiting manual acceptance where appropriate.

Stop after implementation and verification. Wait for the user's acceptance before starting S5.3.