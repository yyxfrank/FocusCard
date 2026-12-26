### S4.0 --- Review policy and dual review modes

**Status: USER DECISIONS CONFIRMED — READY FOR IMPLEMENTATION**

## Objective

Implement two complementary MistakeBook review modes using the existing Flashcards SRS engine.

The two modes have different review units and independent scheduling progress:

1. **Review by Pattern:** Review recurring error patterns across different questions and courses.
2. **Review by Subject:** Review specific confirmed Error Occurrences within a selected course.

Both modes must reuse the existing Flashcards SRS algorithm and rating system. Do not create a separate scheduling algorithm for MistakeBook.

---

## 1. Review modes

### A. Review by Pattern

**Review unit: Pattern**

Purpose: Help the user recognize, understand and prevent recurring mistakes.

- Show eligible Patterns across all courses.
- Each Pattern appears as one review item, regardless of how many Records or Occurrences are linked to it.
- Include both established Patterns and Provisional Patterns.
- Present the underlying error pattern, its diagnosis and relevant historical Occurrence examples.
- Where appropriate, show different linked Occurrences as examples across review sessions.
- A Pattern shared by multiple courses must not generate duplicate Pattern review items.

Each Pattern maintains its own independent SRS state.

### B. Review by Subject

**Review unit: Error Occurrence**

Purpose: Help the user revisit specific questions they previously got wrong and reconstruct the correct reasoning.

- Allow the user to select Academic Year and Subject/Course.
- Use the existing Course Library hierarchy and Record classification.
- Show eligible confirmed Error Occurrences belonging to Records assigned to the selected course.
- Include Occurrences linked to both established and Provisional Patterns.
- Display the original question/source, first wrong step, diagnosis, corrected reasoning and relevant evidence.
- Hide corrected reasoning initially to encourage active recall.
- Reveal the original diagnosis and correction after the user has attempted the question.

Each Occurrence maintains its own independent SRS state.

**Course association rule:**

Use the parent Record's Academic Year and Course assignment as the source of truth. Do not infer an Occurrence's course from its associated Pattern or citation.

Draft and voided Occurrences must not enter the normal Subject Review queue.

Multiple Occurrences associated with the same Pattern must remain separate review items in Subject Review.

---

## 2. Independent review progress

Pattern Review and Subject Review must maintain separate scheduling states.

| Operation | What gets updated |
|---|---|
| Review a Pattern | Only that Pattern's SRS state |
| Review an Occurrence | Only that Occurrence's SRS state |
| Display an Occurrence as a Pattern example | No Occurrence SRS update |
| Display a Pattern as Occurrence context | No Pattern SRS update |

For example, if three Control Occurrences share one Pattern:

- Pattern Review produces one review item.
- Control Subject Review produces three separate review items.
- Reviewing the Pattern does not mark those three Occurrences as reviewed.
- Reviewing one Occurrence does not update the other two Occurrences or the parent Pattern's SRS schedule.

Do not automatically synchronize scheduling progress between the two modes.

The same Occurrence may therefore appear as historical evidence in Pattern Review and as an independent review item in Subject Review.

---

## 3. Occurrences without an established Pattern

Follow the existing S3.1 requirement that every confirmed Occurrence has exactly one primary Pattern.

If no existing Pattern appropriately describes a new Occurrence:

- Allow creation of a Provisional Pattern.
- Associate the Occurrence with that Provisional Pattern.
- Include the Occurrence in Subject Review.
- Include the Provisional Pattern in Pattern Review.

Do not force the user to associate an Occurrence with an unrelated established Pattern simply to complete classification.

Do not introduce confirmed Occurrences without a primary Pattern.

---

## 4. Shared SRS engine

Reuse the existing Flashcards implementation, particularly:

`focuscards-web/src/utils/srsEngine.js`

Use the existing `calculateNextReview()` function as the canonical interval calculation.

The currently documented behavior is:

| Rating | Interval behavior | Ease behavior |
|---|---|---|
| Familiar | Current interval × Ease Factor | No change |
| Unfamiliar | Current interval × 1.2 | No change |
| Forgotten | Reset to 1 day | Decrease by 0.2, minimum 1.3 |

Preserve the existing initial Ease Factor, rounding, minimum interval and any limits actually implemented in the source.

Do not introduce separate MistakeBook parameters for:

- Initial Ease Factor.
- Partial retry interval.
- Applied-to-Retained delay.
- Interval growth multipliers.
- Maximum interval.
- Rounding behavior.

In particular, remove the previously proposed fixed 7-day Applied-to-Retained delay.

Both Pattern and Occurrence scheduling must call the same SRS calculation logic while maintaining independent interval and Ease Factor values.

Inspect the existing implementation before integration. If its actual behavior differs from the documented behavior, report the discrepancy rather than silently introducing a different formula.

---

## 5. Review session and retry behavior

Apply the same review interaction to both Pattern Review and Subject Review.

Use the existing three ratings:

- **Familiar:** The user can independently recall and correctly apply the relevant knowledge.
- **Unfamiliar:** The user has some familiarity but cannot fully explain or apply it.
- **Forgotten:** The user cannot recall the relevant knowledge or repeats the underlying mistake.

### Same-session retry

A review item should remain in the current session until it receives Familiar.

- Familiar: Complete the current item's session review.
- Unfamiliar: Add the item to the retry queue.
- Forgotten: Add the item to the retry queue.
- Continue presenting retry items until they become Familiar.
- Avoid immediately showing the same item again; use a retry queue to provide some separation.

Allow the user to pause or leave a session without being forced to finish every item.

### Durable scheduling versus practice attempts

The first rating submitted for each review target in a session is its authoritative SRS result.

- Persist the first rating.
- Call `calculateNextReview()` exactly once for that target.
- Update the target's interval, Ease Factor and next review time.
- Subsequent same-session attempts are practice attempts only.
- Subsequent attempts must not overwrite the original rating or change the durable SRS schedule.

For example:

1. First attempt: Forgotten.
2. Second attempt: Unfamiliar.
3. Third attempt: Familiar.

The session item is completed, but its durable SRS result remains Forgotten.

Its next scheduled review must reflect the first Forgotten rating.

Apply this rule independently to Pattern and Occurrence review targets.

If a session is abandoned before an item becomes Familiar, preserve its first rating and resulting next review date.

Do not reuse Flashcards' card-specific persistence wrapper wholesale if it cannot support MistakeBook's separate review targets and evidence requirements.

---

## 6. Pattern Mastery progression

Keep Pattern Mastery separate from SRS scheduling.

SRS determines when the Pattern should be reviewed. Mastery describes the user's demonstrated understanding and ability to apply the underlying error-prevention rule.

Retain the existing evidence-based mastery stages:

| Current stage | Required evidence | Next stage |
|---|---|---|
| Diagnosed | Explain the cause, identify the trigger and state the relevant check without revealing the rule | Understood |
| Understood | Independently apply the rule to a suitable new problem, with relevant working shown | Applied |
| Applied | Demonstrate the same skill independently on a suitable transfer question at or after the scheduled review date | Retained |
| Retained | Successfully demonstrate the skill again at a due maintenance review | Retained |

Additional rules:

- Familiar alone must not automatically advance a Pattern's mastery stage.
- The relevant evidence criteria must also be satisfied.
- One formal assessment can advance a Pattern by at most one stage.
- Unfamiliar does not advance the mastery stage.
- Forgotten returns the Pattern to Diagnosed and clears `applied_at`.
- A Forgotten rating alone must not automatically create a new Error Occurrence. If a genuinely new mistake occurred, require explicit capture and linking.

Same-session retries do not independently advance mastery.

**Subject Review does not change Pattern Mastery.** It only updates the reviewed Occurrence's own SRS state.

A successful review of one historical Occurrence must not automatically mark its parent Pattern as mastered.

For formal application and retention assessments, require an appropriate new question or transfer task. Repeating an old question or practising the same historical example does not establish new transfer evidence.

---

## 7. Historical mistakes discovered after mastery

A historical mistake discovered after a Pattern has reached Retained must not reopen the Pattern.

When a previously existing mistake is discovered or linked late:

- Add the historical Occurrence.
- Update relevant historical counts and recurrence information.
- Preserve the Pattern's existing mastery stage.
- Preserve its SRS interval and Ease Factor.
- Preserve its previous review history.
- Do not reset learning progress.

Distinguish historical discoveries from genuinely new mistakes occurring after mastery.

A genuinely new post-mastery Occurrence must make the affected Pattern due immediately for reassessment.

However:

- Preserve its previous mastery and review history.
- Do not delete or overwrite previous SRS events.
- Do not automatically create an additional review item for the same Pattern.
- Let the user reassess it through Pattern Review.

The new Occurrence must also have its own independent Subject Review schedule.

---

## 8. Archive behavior

Archiving a review target pauses that target's own review schedule.

- Remove archived targets from their normal due-review queues.
- Do not generate review reminders while archived.
- Preserve the remaining time until the next scheduled review.
- On unarchive, restore the remaining interval.
- If the target was already due when archived, make it due immediately after unarchiving.
- Preserve its SRS parameters, mastery state and review history.

Archive must not delete or reset learning progress.

Because Pattern and Occurrence are independent review targets, archiving one must not silently modify the other's SRS state.

Apply this behavior to existing archive operations. Do not introduce unrelated archive functionality as part of S4.0.

---

## 9. Exam timing and early practice

### Exam Date

Support an optional Exam Date at the Course level.

- Exam dates must not automatically shorten or recalculate Pattern or Occurrence review intervals.
- Due items remain visible in their respective review queues.
- Items that are not yet due must not be forced into the scheduled queue just because an exam is approaching.
- Users can manually practise relevant Patterns or Occurrences before the exam.
- Do not automatically reset SRS or mastery progress after an exam.

Do not implement a separate Exam Review Mode in this scope.

### Early practice

Allow users to practise any Pattern or Occurrence before its scheduled review date.

Early practice must be independent of formal scheduled review:

- It must not update the target's SRS interval.
- It must not update its Ease Factor or next review date.
- It must not advance Pattern Mastery.
- It must not postpone an already scheduled review.
- Record early practice separately from formal scheduled assessments.

Formal scheduled reviews continue to update the relevant target's SRS state using the first submitted rating.

---

## 10. Implementation boundaries

- Reuse the existing Flashcards `calculateNextReview()` implementation.
- Reuse compatible pure review-session helpers where appropriate.
- Do not duplicate the SRS formula.
- Do not change existing Flashcards behavior.
- Do not reuse Card IDs, Deck statistics or card-specific persistence logic.
- Maintain separate Pattern and Occurrence SRS states.
- Ensure a review submission cannot update the wrong target or update a target twice in the same session.
- Keep Pattern Mastery and SRS scheduling as separate state dimensions.
- Use the existing Academic Year → Course organization for Subject Review.
- Do not introduce unrelated features or redesign the existing Course Library.

Inspect the current SRS engine, session helpers, Pattern data model and Occurrence data model before implementation.

If the existing database cannot support independent SRS state for both target types, propose the smallest necessary schema change before implementing it.

---

## Acceptance criteria

1. Users can start Pattern Review across all eligible courses.
2. Users can start Subject Review by selecting Academic Year and Course.
3. Pattern Review uses Pattern as its unique review unit.
4. Subject Review uses individual confirmed Error Occurrences as its review units.
5. Provisional Patterns and their linked Occurrences are eligible for both relevant review modes.
6. Pattern and Occurrence maintain independent SRS states.
7. Both review modes use the exact existing Flashcards SRS calculation and rating semantics.
8. Unfamiliar and Forgotten items enter the same-session retry queue until Familiar.
9. Only the first rating in a session affects durable SRS scheduling.
10. Same-session retries do not overwrite the original scheduling result.
11. Pattern Mastery remains evidence-based and independent of SRS interval calculations.
12. Subject Review does not automatically change Pattern Mastery or Pattern scheduling.
13. Historical mistakes discovered after mastery do not reopen Patterns or reset their progress.
14. Genuine new post-mastery Occurrences trigger reassessment without deleting previous history.
15. Archive pauses the relevant review target's schedule and restores it correctly.
16. Exam dates and early practice do not distort formal SRS scheduling.
17. Existing Flashcards review behavior remains unchanged.

---

**Delivery and verification**

Before implementation:

1. Inspect the current Flashcards SRS engine and review-session helpers.
2. Inspect existing Pattern and Occurrence data structures.
3. Confirm the smallest required database changes for independent SRS state.
4. Report any discrepancy between the current implementation and this specification.

After implementation:

- Run affected SRS and MistakeBook logic tests.
- Verify independent Pattern and Occurrence scheduling.
- Verify both review modes and their retry queues.
- Verify same-session retries do not overwrite the first rating.
- Verify existing Flashcards behavior remains unchanged.
- Run lint, build and `git diff --check`.

Avoid unrelated regression suites or excessive testing infrastructure. The user will manually verify the two review modes and commit the changes before proceeding to the next development slice.