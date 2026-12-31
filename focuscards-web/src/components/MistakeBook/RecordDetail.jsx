import { useTranslation } from "../../locale/languageContext.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import WorkspaceLayout from '../WorkspaceLayout.jsx';
import { imageCaptureTitle } from '../../lib/mistakeBook/records.js';
import RecordClassification from './RecordClassification.jsx';
import Attachments from './Attachments.jsx';
import RecordSources from './RecordSources.jsx';
import AcademicContext from './AcademicContext.jsx';
import Occurrences from './Occurrences.jsx';
import { supabase } from '../../lib/supabase.js';
import { requestMistakeAI } from '../../lib/mistakeBook/ai.js';

const contentFields = [
  ['question_source', 'Question source', 'e.g. Structure EP1 · Q3'],
  ['question_md', 'Question description', 'Describe the original question, given conditions and what you were asked to find...'],
  ['original_work_md', 'Original Work', 'Your original answer, reasoning or working. Paste screenshots directly here.'],
  ['corrected_solution_md', 'Correct Solution', 'Correct answer or solution. Paste screenshots directly here.'],
];
const contentOf = record => Object.fromEntries(contentFields.map(([key]) => [key, record[key] ?? '']));
const classificationOf = record => ({
  kind: record.kind ?? '',
  subject_id: record.subject_id ?? '', topic_id: record.topic_id ?? '', tags: record.tags,
});
const discardMessage = 'Discard your unsaved changes to this record?';
const panel = 'min-w-0 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 sm:p-5';
const primary = 'rounded-md bg-blue-600 text-white px-4 py-2 disabled:opacity-50';
const control = 'block w-full mt-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900';

function DraftField({ field, value, readOnly, onChange }) {
  const { t } = useTranslation();
  const [key, label, placeholder] = field;
  const props = { id: `record-${key}`, value, placeholder: t(placeholder), readOnly, onChange, dir: 'auto' };
  return <div>
    <label htmlFor={props.id}>{t(label)}</label>
    {key === 'question_source'
      ? <input {...props} type="text" className={`${control} px-2 py-1.5`} />
      : <textarea {...props} rows={2} className={`${control} min-h-16 p-2 resize-y`} />}
  </div>;
}

function Feedback({ value }) {
  const { t } = useTranslation();
  if (!value) return null;
  return <p role={value.error ? 'alert' : 'status'}
    className={`mt-3 text-sm ${value.error ? 'text-red-700 dark:text-red-300' : 'text-green-700 dark:text-green-300'}`}>
    {t(value.message)}
  </p>;
}

export default function RecordDetail({ api, id, userId, navigation, captureWarning, listTitle, onBack, openLibrary, openPattern, ai, tutorialSignal }) {
  const { t } = useTranslation();
  const [record, setRecord] = useState(null);
  const [content, setContent] = useState(null);
  const [classification, setClassification] = useState({});
  const [taxonomyVersion, setTaxonomyVersion] = useState(0);
  const [pending, setPending] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [occurrenceDirty, setOccurrenceDirty] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [attachmentVersion, setAttachmentVersion] = useState(0);
  const [pendingAttachments, setPendingAttachments] = useState({});
  const request = useRef(null);
  const attachmentRefresh = useRef(null);
  const conflictHeading = useRef(null);
  const contentDirty = record && JSON.stringify(content) !== JSON.stringify(contentOf(record));
  const classificationDirty = Object.keys(classification).length > 0;
  const dirty = contentDirty || classificationDirty || occurrenceDirty;
  const busy = pending !== null;
  const attachmentPending = Object.values(pendingAttachments).some(Boolean);
  const onPendingAttachmentChange = useCallback((role, value) => {
    setPendingAttachments(previous => Boolean(previous[role]) === value ? previous : { ...previous, [role]: value });
  }, []);

  const perform = useCallback(async (action, callback) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(action);
    setFeedback(null);
    try {
      return await callback(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (action === 'load') {
        setLoadFailed(true);
      } else if (error?.code === 'P0001' && ['Record revision conflict', 'Occurrence revision conflict'].includes(error.message)) {
        setConflict(true);
      } else {
        const message = action === 'delete'
          ? 'Couldn’t confirm record deletion. Try again.'
          : action === 'archive'
          ? 'Couldn’t confirm this archive change. Reload the record or try again.'
          : action === 'academic'
          ? 'Couldn’t save the academic context. Your selection is still here. Try saving again.'
          : action === 'ai-diagnosis'
          ? error.message
          : ['occurrence', 'finish'].includes(action)
          ? error.code === '23505' ? 'This Pattern title or citation already exists. Choose an existing Pattern or revise the citation.'
            : error.code === 'P0002' ? 'A selected Pattern or citation is unavailable.'
              : ['22007', '22008'].includes(error.code) || error.message === 'Enter an observation time that has already occurred'
              ? 'Enter a valid date and time for the original mistake.'
              : 'Couldn’t save the diagnosis. Check the fields and try again.'
          : 'Couldn’t confirm the save. Your edits are still here. Try saving again.';
        const section = action === 'delete' ? 'delete'
          : ['occurrence', 'finish', 'ai-diagnosis'].includes(action) ? 'diagnosis'
          : action === 'academic' ? 'academic' : ['content', 'archive'].includes(action) ? 'content' : 'classification';
        setFeedback({ section, error: true, message });
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }, []);

  const load = useCallback(() => perform('load', async signal => {
    setLoadFailed(false);
    const next = await api.detail(id, signal);
    if (signal.aborted) return;
    setRecord(next);
    setContent(contentOf(next));
    setClassification({});
    setTaxonomyVersion(value => value + 1);
    setConflict(false);
  }), [api, id, perform]);

  useEffect(() => {
    void load();
    return () => {
      request.current?.abort();
      attachmentRefresh.current?.abort();
      request.current = null;
    };
  }, [load]);

  useEffect(() => {
    if (conflict) conflictHeading.current?.focus();
  }, [conflict]);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = event => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  function save(section) {
    if (conflict || (section === 'content' ? !contentDirty : !classificationDirty)) return;
    return perform(section, async signal => {
      const next = section === 'content'
        ? await api.edit(record, content, signal)
        : await api.classify(record, { ...classificationOf(record), ...classification }, signal);
      if (signal.aborted) return;
      setRecord(next);
      if (section === 'content') setContent(contentOf(next));
      else {
        setClassification({});
        tutorialSignal('classify', next);
      }
      const message = section === 'content' ? 'Draft saved.' : 'Classification saved.';
      setFeedback({ section, message });
    });
  }

  function saveAcademic(draft) {
    return perform('academic', async signal => {
      const next = await api.saveAcademicContext(record, draft, signal);
      if (signal.aborted) return null;
      setRecord(next);
      setFeedback({ section: 'academic', message: 'Academic context saved.' });
      return next;
    });
  }

  function changeArchive() {
    const archived = !record.archived_at;
    return perform('archive', async signal => {
      const next = await api.archive(record, archived, signal);
      if (signal.aborted) return;
      setRecord(next);
      setFeedback({ section: 'content', message: archived ? 'Record archived.' : 'Record restored.' });
    });
  }

  function deleteRecord() {
    if (busy || conflict || attachmentPending) return;
    if (!window.confirm(t('Permanently delete this mistake, its attachments, diagnosis and individual review history? This cannot be undone.'))) return;
    return perform('delete', async signal => {
      await api.deleteRecord(record, signal);
      if (!signal.aborted) onBack();
    });
  }

  function saveOccurrence(draft) {
    return perform('occurrence', async signal => {
      const next = await api.writeOccurrence(record, draft, signal);
      if (signal.aborted) return false;
      setRecord(previous => next.revision >= previous.revision ? { ...previous, revision: next.revision, workflow: next.workflow } : previous);
      const message = { draft: 'Mistake instance draft saved.', confirm: 'Mistake instance confirmed.',
        correct: 'Diagnosis corrected.', void: 'Mistake instance voided.' }[draft.action];
      setFeedback({ section: 'diagnosis', message });
      if (draft.action === 'confirm') tutorialSignal('confirm', record);
      return true;
    });
  }

  function finishDiagnosis() {
    return perform('finish', async signal => {
      const next = await api.finishRecord(record, signal);
      if (signal.aborted) return;
      setRecord(next);
      setFeedback({ section: 'diagnosis', message: 'Record finished.' });
      tutorialSignal('finish-record', record.id);
    });
  }

  function saveAIDiagnosis(input) {
    return perform('ai-diagnosis', async signal => {
      const next = await requestMistakeAI(supabase, input, signal);
      if (signal.aborted) return false;
      if (next?.id !== record.id || next.user_id !== userId || !Number.isInteger(next.revision)) {
        throw new Error('Could not confirm the diagnosis save. Retry to check its result.');
      }
      setRecord(previous => next.revision >= previous.revision ? { ...previous, revision: next.revision, workflow: next.workflow } : previous);
      setFeedback({ section: 'diagnosis', message: 'Approved AI diagnosis saved.' });
      return next;
    });
  }

  async function refreshAttachmentRevision() {
    setAttachmentVersion(value => value + 1);
    attachmentRefresh.current?.abort();
    const controller = new AbortController();
    attachmentRefresh.current = controller;
    try {
      const next = await api.detail(id, controller.signal);
      if (controller.signal.aborted) return;
      // Advance our edit base only if every record field still matches.
      setRecord(previous => previous && next.revision > previous.revision && Object.keys(previous).every(key =>
        key === 'revision' || JSON.stringify(previous[key]) === JSON.stringify(next[key])) ? next : previous);
    } catch {
      // Record writes still check the revision and offer explicit conflict recovery.
    }
  }

  const writing = busy && pending !== 'load';
  const leaveMessage = dirty && captureWarning
    ? 'Discard the unsaved capture and record changes and leave Mistake Book?'
    : dirty ? discardMessage : captureWarning;

  return <WorkspaceLayout navigation={navigation} busy={writing} bookPage={t("Record Detail")} leaveMessage={leaveMessage}>
    <main data-tour-record={id} className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 sm:py-5">
        <button type="button" data-tour="record-back" className="underline underline-offset-4 text-sm disabled:opacity-50"
          autoFocus disabled={writing} onClick={() => { if (!dirty || window.confirm(t(discardMessage))) onBack(); }}>{t("Back to {}", t(listTitle))}
        </button>
        <header className="my-3 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">{t("Record Detail")}</h1>
          {record && <span className="rounded-md bg-blue-50 dark:bg-gray-800 px-2 py-1 text-xs capitalize">{record.archived_at ? t("Archived") : t(record.workflow)}</span>}
          {record && <button type="button" className="ml-auto text-sm underline disabled:opacity-50"
            onClick={changeArchive} disabled={busy || conflict}>
            {record.archived_at ? t("Restore record") : t("Archive record")}
          </button>}
          {record && <button type="button" className="text-sm text-red-700 underline disabled:opacity-50 dark:text-red-300"
            onClick={deleteRecord} disabled={busy || conflict || attachmentPending}>{t("Delete record")}</button>}
        </header>
        <Feedback value={feedback?.section === 'delete' ? feedback : null} />

        {(conflict || loadFailed) && <div className={`${panel} mb-4`}>
          {conflict && <p ref={conflictHeading} tabIndex={-1} role="alert">{t("This record changed since you opened it. Your edits are still below. Copy any changes you want to keep, then reload the saved version.")}</p>}
          {loadFailed && <p role="alert">{t("Couldn’t load the saved record. It may no longer be available.")}</p>}
          <button type="button" className="mt-2 underline disabled:opacity-50" disabled={busy}
            onClick={() => { if (!dirty || window.confirm(t(discardMessage))) void load(); }}>{t("Reload saved version")}</button>
        </div>}

        {!record && !loadFailed && <p role="status">{t("Loading record…")}</p>}
        {record && <div className="grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-4">
          <div className="min-w-0 space-y-3 text-sm">
            <section aria-labelledby="capture-evidence-title" className={panel}>
              <h2 id="capture-evidence-title" className="font-semibold">{t("Original capture")}</h2>
              <time className="block text-xs mt-1 text-gray-600 dark:text-gray-400" dateTime={record.captured_at}>
                {new Date(record.captured_at).toLocaleString()}
              </time>
              <p dir="auto" className="mt-2 max-h-24 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere select-text">{record.captured_text ?? imageCaptureTitle(record)}</p>
            </section>
            <section data-tour="mistake-classification" className={panel}>
              <RecordClassification key={`classification/${taxonomyVersion}`} api={api} record={record} changes={classification} setChanges={setClassification}
                disabled={busy || conflict} save={() => save('classification')} />
              <Feedback value={feedback?.section === 'classification' ? feedback : null} />
            </section>
            <section className={panel} aria-labelledby="academic-context-title">
              <AcademicContext key={`academic/${taxonomyVersion}`} api={api} record={record} disabled={busy || conflict}
                save={saveAcademic} openLibrary={openLibrary}
                clearFeedback={() => setFeedback(previous => previous?.section === 'academic' ? null : previous)} />
              <Feedback value={feedback?.section === 'academic' ? feedback : null} />
            </section>
            <details className={panel} onToggle={event => setSourcesOpen(event.currentTarget.open)}>
              <summary className="cursor-pointer font-semibold">{t("Linked Resources")}</summary>
              {sourcesOpen && <RecordSources userId={userId} record={record} disabled={busy || conflict} />}
            </details>
          </div>

          <div className="space-y-4 text-sm">
            <section className={panel}>
              <form onSubmit={event => { event.preventDefault(); void save('content'); }}>
                <fieldset disabled={busy} className="space-y-3 min-w-0">
                  <legend className="mb-3 font-semibold">{t("Evidence")}</legend>
                  {[['question', 'Original Question', contentFields.slice(0, 2)],
                    ['attempt', 'Original Work', [contentFields[2]]],
                    ['solution', 'Correct Solution', [contentFields[3]]],
                    ['context', 'Other evidence', []]].map(([role, heading, fields]) =>
                    <div key={role} data-tour={role === 'attempt' ? 'original-work' : role === 'solution' ? 'correct-solution' : undefined}>
                      {fields.length > 0 && <h2 className="mb-1 font-semibold">{t(heading)}</h2>}
                      <Attachments userId={userId} recordId={record.id} role={role} version={attachmentVersion}
                        imageOnly={record.captured_text === null} onChanged={refreshAttachmentRevision}
                        onPendingChange={role === 'context' ? undefined : onPendingAttachmentChange}>
                        <div className="space-y-2">
                          {fields.map(field => {
                            const [key] = field;
                            return <DraftField key={key} field={field} value={content[key]} readOnly={conflict}
                              onChange={event => setContent(previous => ({ ...previous, [key]: event.target.value }))} />;
                          })}
                        </div>
                      </Attachments>
                    </div>)}
                  <button type="submit" className={primary} disabled={!contentDirty || conflict}>{t("Save draft")}</button>
                </fieldset>
              </form>
              <Feedback value={feedback?.section === 'content' ? feedback : null} />
            </section>

            <Occurrences key={`occurrences/${taxonomyVersion}`} api={api} userId={userId} record={record} className={panel}
              disabled={busy || conflict} save={saveOccurrence} finish={finishDiagnosis} onDirtyChange={setOccurrenceDirty}
              onOpenDiagnosis={() => tutorialSignal('open-diagnosis', record.id)}
              ai={ai && { ...ai, openSettings: () => {
                if (!leaveMessage || window.confirm(t(leaveMessage))) ai.openSettings();
              } }} saveAI={saveAIDiagnosis} needsEvidenceSave={contentDirty || classificationDirty || attachmentPending}
              attachmentVersion={attachmentVersion}
              openPattern={pattern => { if (!dirty || window.confirm(t(discardMessage))) openPattern(pattern); }}
              feedback={feedback?.section === 'diagnosis' ? feedback : null} />
          </div>
        </div>}
      </div>
    </main>
  </WorkspaceLayout>;
}
