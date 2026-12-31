import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from '../../locale/languageContext.js';

const steps = {
  intro: [null, 'Welcome to Mistake Book', 'Capture mistakes while they are fresh, analyse what went wrong, and review them later.', true],
  book: ['capture-entry record-back mistake-inbox workspace', 'Open Mistake Book', 'Choose Mistake Book in the workspace menu, then open Inbox to find Quick capture. Return to the list first if a record is open.', true],
  'capture-entry': ['capture-entry', 'Quick capture', 'Quick capture saves a question to your Inbox so you can diagnose the mistake later.', true],
  capture: ['capture', 'Save your mistake', 'Type or paste a question or describe a mistake of your own. Select Save to Inbox to create the record.'],
  inbox: ['captured-record mistake-inbox', 'Inbox', 'Your Inbox contains mistakes awaiting analysis. Open Inbox, then select the highlighted record you just saved.'],
  'add-instance': ['add-instance', 'Start a diagnosis', 'Choose Add mistake instance to describe what went wrong in this attempt.'],
  diagnosis: ['diagnosis-fields', 'Diagnose the mistake', 'Describe the first wrong step or belief, the evidence, the error category, the cause, and your corrected reasoning. Rule and record tags are optional.', true],
  evidence: ['original-work', 'Original Work', 'Add your original reasoning as text or attach an image. During review, use Show Original Work before you reveal the answer.', true],
  solution: ['correct-solution', 'Correct Solution', 'Add the correct answer as text or attach an image. Review shows it after you reveal the answer. Images are stored as separate attachments. Save draft to keep text changes.', true],
  pattern: ['primary-pattern', 'Link a Pattern', 'A Global Pattern groups instances that share a recurring error. Choose an existing Primary Pattern, create one with a title, or leave it unassigned.', true],
  'confirm-instance': ['confirm-instance', 'Confirm the mistake instance', 'Select Confirm mistake instance to save your diagnosis and any Pattern you chose.'],
  classify: ['mistake-classification', 'Choose a record type', 'Select a Type under Classification and save it. Tags are optional.'],
  'finish-record': ['finish-record', 'Finish the record', 'Select Finish to mark this diagnosis complete.'],
  review: ['mistake-review record-back', 'Review your mistakes', 'Open Review from the Mistake Book list. Review by Pattern practises recurring errors. Review by Course uses confirmed instances linked to a course. Rate your recall Familiar, Unfamiliar, or Forgotten. You can continue without starting a session.', true],
  cards: ['workspace card-editor', 'Open Flashcards', 'Flashcards help you practise recall. Choose Flashcards in the workspace menu and open Editor.', true],
  deck: ['deck-options deck', 'Choose a deck', 'Decks group related cards. Open the deck menu to select an existing deck or enter a name and create one. If a deck is already selected, you can continue.', true],
  'new-card': ['new-card', 'Create a card', 'Select New Card to start a fresh card in this deck.'],
  front: ['card-front', 'Write the front', 'Type the question or cue you want to see when reviewing.', true],
  back: ['card-back', 'Write the back', 'Type the answer or explanation. Try recalling it from the front before revealing the back.', true],
  organize: ['deck', 'Organise your cards', 'Use decks to group cards by topic. You can also add Markdown headings or keywords to the card text for context.', true],
  'save-card': ['save-card', 'Save your flashcard', 'Fill in both sides, then select Save card or press Ctrl+Enter (⌘+Enter on Mac).'],
  preview: ['card-preview', 'Preview your saved flashcard', 'The preview shows the front and back of the card you saved.', true],
  complete: [null, "You're ready to go!", 'Capture and analyse mistakes in Mistake Book, build and organise knowledge with Flashcards, and review both to reinforce learning.'],
};

const recordSteps = new Set(['add-instance', 'diagnosis', 'evidence', 'solution', 'pattern', 'confirm-instance', 'classify', 'finish-record']);
const controls = 'button, a, input, select, textarea, label, summary, [contenteditable], [role], [tabindex], [data-tour], video, audio';
const margin = 12;

function placePanel(box, panel) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const w = panel.offsetWidth;
  const h = panel.offsetHeight;
  if (!box) return { left: (width - w) / 2, top: (height - h) / 2 };
  const { left, top, right, bottom } = box;
  const clamp = (value, max) => Math.max(margin, Math.min(value, max));
  const horizontal = clamp(left, width - w - margin);
  const vertical = clamp(top, height - h - margin);
  if (width - right >= w + 2 * margin) return { left: right + margin, top: vertical };
  if (left >= w + 2 * margin) return { left: left - w - margin, top: vertical };
  if (height - bottom >= h + 2 * margin) return { left: horizontal, top: bottom + margin };
  if (top >= h + 2 * margin) return { left: horizontal, top: top - h - margin };
  return { left: horizontal, top: top > height - bottom ? margin : height - h - margin };
}

export default function TutorialOverlay({ tour, workspace, editorOpen, hasDeck, onContinue, onExit }) {
  const { t } = useTranslation();
  const { step, recordId } = tour;
  const [targets, title, copy, instructional] = steps[step];
  const [layout, setLayout] = useState(null);
  const [missing, setMissing] = useState(false);
  const panel = useRef(null);
  const primary = useRef(null);
  const selectedTarget = layout?.target;
  const ready = instructional && (
    step === 'book' ? workspace === 'mistake-book' && selectedTarget === 'capture-entry'
      : step === 'cards' ? editorOpen
        : step === 'deck' ? hasDeck
          : step === 'diagnosis' ? selectedTarget === 'diagnosis-fields'
            : true
  );

  useLayoutEffect(() => {
    const tooltip = panel.current;
    const scope = tooltip.parentElement;
    const names = (step === 'cards' && editorOpen ? 'card-front' : targets)?.split(' ') ?? [];
    const recordScope = recordSteps.has(step) ? `[data-tour-record="${CSS.escape(recordId)}"] ` : '';
    let frame;
    let timer;
    let observed;
    const resize = new ResizeObserver(schedule);
    resize.observe(tooltip);

    function measure() {
      const target = names.map(name => scope.querySelector(`${recordScope}[data-tour="${name}"]`))
        .find(element => element?.getClientRects().length);
      if (target !== observed) {
        if (observed) resize.unobserve(observed);
        observed = target;
        if (target) {
          resize.observe(target);
          const rect = target.getBoundingClientRect();
          if (rect.top < 0 || rect.bottom > window.innerHeight || rect.left < 0 || rect.right > window.innerWidth) {
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }
      }

      if (target || !names.length) {
        clearTimeout(timer);
        timer = undefined;
        setMissing(false);
      } else {
        timer ??= window.setTimeout(() => setMissing(true), 1500);
      }

      const rect = target?.getBoundingClientRect();
      const box = rect && {
        top: Math.max(0, rect.top - 4), left: Math.max(0, rect.left - 4),
        bottom: Math.min(window.innerHeight, rect.bottom + 4),
        right: Math.min(window.innerWidth, rect.right + 4),
      };
      const visible = box && box.bottom > box.top && box.right > box.left ? box : null;
      const position = placePanel(visible, tooltip);
      if (!visible && names.length) {
        position.left = window.innerWidth - tooltip.offsetWidth - margin;
        position.top = window.innerHeight - tooltip.offsetHeight - margin;
      }
      const next = { target: target?.dataset.tour, box: visible, position };
      setLayout(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    const mutations = new MutationObserver(schedule);
    mutations.observe(scope, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-tour'] });
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    measure();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [step, targets, editorOpen, recordId]);

  useEffect(() => {
    if (step === 'intro' || step === 'complete') primary.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (!ready) return;
    const tooltip = panel.current;
    const scope = tooltip.parentElement;
    function backgroundClick(event) {
      if (event.defaultPrevented || event.button !== 0 || event.detail === 0 || tooltip.contains(event.target) ||
        event.target.closest?.(controls) || window.getSelection()?.toString()) return;
      const box = layout?.box;
      if (box && event.clientX >= box.left && event.clientX <= box.right &&
        event.clientY >= box.top && event.clientY <= box.bottom) return;
      onContinue();
    }
    scope.addEventListener('click', backgroundClick);
    return () => scope.removeEventListener('click', backgroundClick);
  }, [ready, layout, onContinue]);

  const box = layout?.box;
  return <>
    <div aria-hidden="true" className={box ? 'tutorial-shade' : 'tutorial-shade tutorial-shade-full'} style={box
      ? { top: box.top, left: box.left, width: box.right - box.left, height: box.bottom - box.top }
      : undefined} />
    <aside ref={panel} className="tutorial-panel" aria-labelledby="tutorial-title"
      style={layout?.position ?? { visibility: 'hidden' }}>
      <div aria-live="polite">
        <h2 id="tutorial-title">{t(title)}</h2>
        <p>{t(step === 'complete' && !tour.recordId
          ? 'Build and organise knowledge with Flashcards, and review your cards to reinforce learning.' : copy)}</p>
        {missing && <p>{t('This control is unavailable. Return to the relevant screen to continue, or exit the tutorial.')}</p>}
      </div>
      <footer>
        <button type="button" className="tutorial-exit" onClick={() => onExit()}>{t('Exit tutorial (Esc)')}</button>
        {ready && <button type="button" className="tutorial-primary" ref={primary} onClick={onContinue}>{t('Continue')}</button>}
        {step === 'complete' && <button type="button" className="tutorial-primary" ref={primary}
          onClick={() => onExit('completed')}>{t('Finish')}</button>}
      </footer>
    </aside>
  </>;
}
