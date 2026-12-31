# Feature: Interactive Onboarding & Help Center

## Objective

Implement an interactive onboarding tutorial for new FocusCard users, together with a persistent text-based Help Center accessible from the top-right `?` icon.

The goal is to guide first-time users through the actual workflows of:

1. Creating and diagnosing a mistake.
2. Creating a flashcard.

This should be a lightweight, practical onboarding experience. Users should interact with the real application rather than watch a series of screenshots or read a long introduction.

**Important:** This is a personal project. Keep implementation and testing proportionate. Avoid unnecessary abstractions, infrastructure, dependencies, and extensive test suites.

---

## 1. Interactive Onboarding

### 1.1 Trigger conditions

- Automatically start the tutorial when a genuinely new user enters FocusCard for the first time after registration.
- Existing users must NOT suddenly receive the tutorial after this feature is deployed.
- Once dismissed or completed, the tutorial must not automatically appear again.
- Users can manually replay it from the Help Center.
- Support all existing registration methods.

Use the existing user profile/preferences infrastructure if available. Do not introduce a new database table unnecessarily.

If persistent storage is required, store only:
- `user_id`
- `tutorial_version`
- `status` (`not_started`, `dismissed`, `completed`)
- `updated_at`

Initialize new accounts as `not_started` and mark existing accounts as already dismissed/completed during migration.

Use appropriate Supabase RLS policies so users can only access their own progress.

Do not store tutorial text in the database.

### 1.2 Interaction rules

Use a Spotlight Tutorial design:

- Dim the rest of the page.
- Highlight the currently relevant button, input, or UI element.
- Display a small explanatory tooltip near the highlighted element.
- Automatically scroll to the target element when necessary.
- Keep the actual application interactive.

Keyboard and mouse behaviour:

| Action | Behaviour |
|---|---|
| Left-click on an empty/non-interactive overlay area | Continue to the next instructional step |
| Click highlighted buttons | Execute their actual application action |
| Type into highlighted inputs | Allow normal input |
| Successfully save a required form | Automatically advance when appropriate |
| Press `ESC` | Immediately exit the tutorial |
| Click Replay Tutorial | Restart from the beginning |

Important implementation details:

- Do not implement a global click listener that blindly advances the tutorial on every click.
- Do not intercept clicks on buttons, links, form controls, dropdowns, or editable content.
- Do not prevent normal application events from firing.
- Tutorial steps requiring actual user actions should advance based on successful application events, not merely because the user clicked somewhere.
- ESC should be handled only while the tutorial is active.
- Closing the tutorial must not undo any successfully saved user data.

On dismissal:
- Remove all overlays and event listeners.
- Persist `dismissed`.
- Do not automatically restart on subsequent logins.

On completion:
- Persist `completed`.

### 1.3 Tutorial content: Part A — Mistake Book

Guide users through the actual existing Mistake Book workflow.

Use the following sequence, adapting labels and navigation to the current implementation:

**Step 1 — Introduction**
- Briefly explain what the Mistake Book does.
- Explain that users can capture mistakes, analyse their causes, and review them later.

**Step 2 — Open Mistake Book**
- Navigate to the existing Mistake Book section.
- Highlight the Quick Capture / New Mistake entry point.

**Step 3 — Quick Capture**
- Guide the user through creating a mistake record.
- Explain that the initial capture is intentionally simple.
- Let the user enter their own question or mistake.

**Step 4 — Inbox**
- Highlight the newly created record.
- Explain that Inbox contains captured mistakes awaiting further analysis.
- Guide the user to open the record.

**Step 5 — Diagnosis**
- Explain the purpose of structured diagnosis.
- Guide the user through the minimum required fields, including First Wrong Step and Error Category, according to the existing validation rules.
- Briefly explain optional fields such as Rule and Tags.
- Do not force the user to complete optional fields.

**Step 6 — Original Work & Correct Solution**
- Explain the difference between Original Work and Correct Solution.
- Demonstrate that both support text and image attachments.
- Explain that attachments are stored separately.
- Emphasise that during review, Original Work is shown before revealing the answer, while Correct Solution is revealed afterwards.

**Step 7 — Confirm Occurrence**
- Guide the user through confirming the diagnosis.
- Explain how an occurrence is associated with a Global Pattern.
- Allow the user to select an existing Pattern or create one if necessary.
- Follow the existing Pattern and confirmation rules. Do not invent new domain-specific concepts.

**Step 8 — Review Introduction**
- Explain that confirmed mistakes can enter the review workflow.
- Briefly introduce the two existing review modes:
  - Review by Pattern.
  - Review by Subject/Course.
- Explain the Familiar / Unfamiliar / Forgotten rating system.
- This step only needs to introduce the feature; do not force the user to complete a review session.

### 1.4 Tutorial content: Part B — Flashcards

Guide users through the actual existing Flashcard workflow.

**Step 1 — Open Flashcards**
- Navigate to the Flashcard section.
- Explain the purpose of flashcards.

**Step 2 — Deck**
- Explain the role of Decks.
- Guide the user to select an existing Deck or create one if necessary.

**Step 3 — Create Card**
- Highlight the card creation entry point.
- Guide the user through entering the Front content.

**Step 4 — Answer**
- Guide the user through entering the Back content.
- Briefly explain the Front/Back structure.

**Step 5 — Organisation**
- Introduce optional Tags and other existing organisation features.
- Do not require optional fields.

**Step 6 — Save & Preview**
- Guide the user through saving the card.
- Show the resulting card using the existing preview mechanism.

### 1.5 Completion screen

After both sections are completed, display a simple completion message:

"You're ready to go!"

Briefly summarise:
- Capture and analyse mistakes with Mistake Book.
- Build and organise knowledge with Flashcards.
- Review mistakes and flashcards to reinforce learning.

Provide a button or clickable area to finish and return to the normal application.

Do not generate hidden sample records or fake user data. Tutorial-created records must be genuine records created through the existing application workflow.

---

## 2. Persistent Help Center

Add a `?` icon to the top-right area of the authenticated application layout.

Clicking it opens a compact Help Center, preferably using the existing modal, popover, or drawer components.

The Help Center should contain the following text-based guides:

1. **Creating Mistakes**
   - Quick Capture.
   - Inbox.
   - Creating and managing mistake records.

2. **Diagnosing Mistakes**
   - First Wrong Step.
   - Error Categories.
   - Original Work and Correct Solution.
   - Confirming Occurrences and linking Patterns.

3. **Reviewing Mistakes**
   - Review by Pattern.
   - Review by Subject/Course.
   - Familiar / Unfamiliar / Forgotten.
   - How review scheduling works.

4. **Creating Flashcards**
   - Decks.
   - Front and Back.
   - Tags and organisation.
   - Saving and reviewing cards.

Each article should provide concise, practical instructions rather than lengthy explanations.

### Interactive tutorial replay

Include a clearly visible section:

**Interactive Tutorial**

"Want to go through the setup again?"

Provide a `Replay Tutorial` action.

This must work regardless of whether the user previously completed or dismissed the tutorial.

Replaying must not create duplicate records automatically.

---

## 3. Technical Implementation

### 3.1 Architecture

First inspect the existing repository structure and identify:

- Application routing.
- Authenticated application layout.
- User profile/preferences storage.
- Mistake Book routes and creation workflow.
- Flashcard routes and creation workflow.
- Existing modal, popover, and tooltip components.
- Existing internationalisation mechanism.

Implement the feature using the existing architecture and design system.

Suggested logical components (adapt to the actual project structure):

- TutorialProvider / TutorialController: tutorial state and navigation.
- TutorialOverlay: spotlight and background overlay.
- TutorialPopover: instructional content.
- tutorialSteps: ordered step definitions.
- HelpCenter: persistent text-based guides.

Do not create these exact components if equivalent functionality already exists.

### 3.2 Element targeting

Use stable attributes such as:

`data-tour="mistake-create"`

Avoid selectors based on:
- `nth-child`
- Fragile CSS class names.
- DOM nesting assumptions.

Ensure targets remain discoverable after navigation and dynamic rendering.

If a target does not exist:
- Wait briefly for the page or component to load.
- Attempt to scroll into view.
- If still unavailable, provide a graceful fallback rather than leaving the tutorial stuck.

Do not introduce a large third-party dependency just for this feature. Reuse an existing library if one is already installed; otherwise implement a lightweight solution.

### 3.3 Internationalisation

FocusCard already supports Chinese and English.

All new UI text, tooltips, tutorial instructions, and Help Center articles must use the existing internationalisation mechanism.

Provide both Chinese and English translations.

Do not hardcode the tutorial language independently of the user's current application language.

### 3.4 UI consistency

- Follow existing FocusCard visual conventions.
- Support existing light and dark themes.
- Ensure the overlay and tooltip work on different screen sizes.
- Avoid obstructing important controls.
- Keep animations subtle.
- Make the ESC exit instruction visible during the tutorial.
- Do not redesign existing Mistake Book or Flashcard pages.

---

## 4. Scope Restrictions

Keep this implementation focused.

Do NOT:
- Redesign existing application workflows.
- Modify the existing mistake diagnosis or flashcard data models unless absolutely necessary.
- Create a separate tutorial database containing instructional content.
- Generate fake sample records.
- Add user onboarding analytics or tracking systems.
- Introduce a complex Help Center search engine.
- Add unnecessary third-party dependencies.
- Build a generic tutorial framework intended for unrelated future products.
- Modify previously completed features outside the scope of this implementation.

Prefer reusing existing components and business logic.

---

## 5. Testing & Acceptance

This is a single-developer personal project. Keep testing minimal.

Do not create an extensive automated test suite, introduce new testing infrastructure, or add unnecessary edge-case tests.

Perform the following checks:

1. Run existing lint/type checks and production build.
2. Manually register a new test account and verify that onboarding starts automatically.
3. Walk through the Mistake Book workflow and verify that the record and diagnosis are actually saved.
4. Walk through the Flashcard workflow and verify that the card is actually saved.
5. Verify left-click progression and ESC dismissal.
6. Log in again and verify that the dismissed/completed tutorial does not automatically reappear.
7. Open Help Center and verify all four articles and Replay Tutorial.
8. Verify that an existing account does not unexpectedly receive the onboarding tutorial.
9. Switch Chinese/English and verify that the new content follows the selected language.

No need for extensive E2E testing or a new testing framework.

Fix any issues found during these checks.

---

## 6. Deliverables

After implementation:

1. Summarise the components and files changed.
2. List any database migration required and the commands needed to apply it.
3. Explain how new-user detection and tutorial persistence work.
4. Confirm the Chinese/English translations are implemented.
5. Report the lint/build results.
6. Provide a concise manual acceptance checklist.

Update `tasks.md` with this feature's implementation status, without modifying unrelated completed sections.

**Final priority: A reliable, lightweight first-time user experience that works with FocusCard's actual existing workflows. Avoid overengineering.**