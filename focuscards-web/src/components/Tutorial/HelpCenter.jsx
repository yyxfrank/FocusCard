import { useId, useRef } from 'react';
import { useTranslation } from '../../locale/languageContext.js';

const articles = [
  ['Creating Mistakes', [
    'In Mistake Book, enter a question or add an image in Quick capture and select Save to Inbox.',
    'Open a captured record in Inbox to add evidence, set its type, or tag it. Use All Records to find saved mistakes and Archive to hide records you no longer need in regular views.',
  ]],
  ['Diagnosing Mistakes', [
    'In a record, select Add mistake instance. Describe the first wrong step or belief, then add evidence, an error category, the cause, and corrected reasoning. Rule and tags are optional.',
    'Add text or images under Original Work and Correct Solution. During review, you can open Original Work before revealing the answer. Correct Solution appears after you reveal it.',
    'Confirm the mistake instance. You can leave its Primary Pattern blank, select an existing Pattern, or create one. Save a record type and select Finish to complete the diagnosis.',
  ]],
  ['Reviewing Mistakes', [
    'In Mistake Book, open Review. Choose Pattern review for recurring errors or Course review for confirmed instances linked to a course in Academic context.',
    'Answer before revealing the evidence, then rate your recall. Use Familiar when you recalled it, Unfamiliar when you only partly recalled it, and Forgotten when you could not recall it.',
    'Scheduled ratings set the next due date. Familiar generally lengthens the interval, while Forgotten brings the item back sooner. Early practice keeps the scheduled due date.',
  ]],
  ['Creating Flashcards', [
    'In Flashcards → Editor, select or create a deck, then choose New Card. Write the prompt on the front and the answer on the back.',
    'Group cards by topic with decks. Use Markdown headings or keywords in the card text when you want more context.',
    'Press Ctrl+Enter (⌘+Enter on Mac) to save. Open Cards to manage saved cards or Review to practise recall in that deck.',
  ]],
];

export default function HelpCenter({ bookEnabled, replay }) {
  const { t } = useTranslation();
  const dialog = useRef(null);
  const heading = useId();

  return <>
    <button type="button" className="workspace-help" aria-label={t('Help Center')}
      title={t('Help Center')} aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>?</button>
    <dialog ref={dialog} className="workspace-help-dialog" aria-labelledby={heading}>
      <header>
        <h2 id={heading}>{t('Help Center')}</h2>
        <form method="dialog"><button type="submit" className="workspace-help" aria-label={t('Close')}>×</button></form>
      </header>
      <div className="workspace-help-content">
        <section className="workspace-help-replay">
          <h3>{t('Interactive Tutorial')}</h3>
          <p>{t('Want to go through the setup again?')}</p>
          <button type="button" className="tutorial-primary" onClick={() => {
            dialog.current.close();
            replay();
          }}>{t('Replay Tutorial')}</button>
        </section>
        {(bookEnabled ? articles : articles.slice(-1)).map(([title, paragraphs]) => (
          <details key={title}>
            <summary>{t(title)}</summary>
            {paragraphs.map(paragraph => <p key={paragraph}>{t(paragraph)}</p>)}
          </details>
        ))}
      </div>
    </dialog>
  </>;
}
