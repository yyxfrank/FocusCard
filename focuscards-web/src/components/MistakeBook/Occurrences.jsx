import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { createMistakeFilesApi } from '../../lib/mistakeBook/files.js';
import { createMistakeLibraryApi, documentPath } from '../../lib/mistakeBook/library.js';
import { errorCategories } from './classificationOptions.js';
import ClassificationHelp from './ClassificationHelp.jsx';
import { LibraryPdfActions } from './LibraryPdf.jsx';
import ReviewHistory from './ReviewHistory.jsx';
import AIDiagnosis from './AIDiagnosis.jsx';

const control = 'mt-1 block w-full rounded-md border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900';
const button = 'rounded-md border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-gray-600';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50';
const diagnosisFields = [
  ['wrong_step', 'First wrong step or belief'], ['evidence', 'Evidence'], ['category', 'Error category'],
  ['cause', 'Cause'], ['correction', 'Corrected reasoning'],
];
const ruleFields = [
  ['rule_trigger', 'Rule trigger'],
  ['rule_action', 'Rule action'], ['rule_verification', 'Rule verification'],
];
const categoryNames = Object.fromEntries(errorCategories.map(({ id, name }) => [id, name]));
const fieldHelp = {
  category: 'Choose the category that best describes the first wrong step or belief in this mistake instance. You can leave it blank while drafting.',
  rule_trigger: 'Describe the cue that should remind you to use the rule. For example, when you are about to apply a theorem with a domain restriction.',
  rule_action: 'Describe the concrete step to take when you notice the cue. For example, write down the theorem’s domain restriction before substituting.',
  rule_verification: 'Describe how you will check that the action worked. For example, compare each proposed input with the domain restriction before accepting the result.',
};
const actionNames = { confirm: 'Confirmed', correct: 'Corrected', void: 'Voided' };
const initialFields = item => Object.fromEntries([...diagnosisFields, ...ruleFields].map(([key]) => [key, item?.[key] ?? '']));

function localObservationTime(value) {
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return '';
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function RuleSection({ children, optional }) {
  const { t } = useTranslation();
  return <details className="rounded border border-gray-200 p-2 dark:border-gray-700">
    <summary className="cursor-pointer font-medium">{t("Rule")}{optional && ' (optional)'}</summary>
    <div className="mt-2">{children}</div>
  </details>;
}

function DiagnosisFields({ item, fields }) {
  const { t } = useTranslation();
  return <dl className="grid gap-2 sm:grid-cols-2">
    {fields.map(([key, label]) => item?.[key] && <div key={key} className="min-w-0">
      <dt className="font-medium">{t(label)}</dt>
      <dd className="whitespace-pre-wrap wrap-anywhere">{key === 'category' ? t(categoryNames[item[key]]) : item[key]}</dd>
    </div>)}
  </dl>;
}

export function DiagnosisText({ item, showWrongStep = true }) {
  return <>
    <DiagnosisFields item={item} fields={showWrongStep ? diagnosisFields : diagnosisFields.slice(1)} />
    {ruleFields.some(([key]) => item[key]) && <RuleSection>
      <DiagnosisFields item={item} fields={ruleFields} />
    </RuleSection>}
  </>;
}

function CitationList({ sources, documents, files }) {
  const { t } = useTranslation();
  if (!sources?.length) return null;
  return <ul aria-label={t("Mistake instance citations")} className="space-y-2">
    {sources.map((source, index) => {
      const doc = documents.get(source.document_id);
      const locator = [source.page && `Page ${source.page}`, source.question && `Question ${source.question}`].filter(Boolean).join(' · ');
      return <li className="flex flex-wrap items-start gap-x-2 rounded border border-gray-200 p-2 dark:border-gray-700" key={index}>
        <div className="min-w-0 flex-1 wrap-anywhere">
          <p className="font-medium">{doc?.title ?? t("Library document")}</p>
          {locator && <p>{locator}</p>}
          {source.note && <p className="whitespace-pre-wrap">{source.note}</p>}
        </div>
        {doc?.state === 'ready' && <LibraryPdfActions files={files} doc={doc} page={source.page} />}
      </li>;
    })}
  </ul>;
}

function DiagnosisHistory({ entries, documents, files }) {
  const { t } = useTranslation();
  if (!entries.length) return null;
  return <details>
    <summary className="cursor-pointer">{t("Diagnosis history")}</summary>
    <ul className="mt-2 space-y-2">
      {entries.map(entry => <li key={entry.id} className="rounded border border-gray-200 p-2 dark:border-gray-700">
        <p>{t(actionNames[entry.action])} · <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time></p>
        {entry.reason && <p className="whitespace-pre-wrap wrap-anywhere">{entry.reason}</p>}
        <details className="mt-2">
          <summary className="cursor-pointer">{t("Diagnosis at this change")}</summary>
          <DiagnosisText item={entry.after} />
          <CitationList sources={entry.after.sources} documents={documents} files={files} />
        </details>
      </li>)}
    </ul>
  </details>;
}

function MembershipHistory({ entries }) {
  const { t } = useTranslation();
  if (!entries?.length) return null;
  return <details>
    <summary className="cursor-pointer">{t("Pattern membership history")}</summary>
    <ul className="mt-2 space-y-1">
      {entries.map(entry => <li key={entry.id}>
        <p>{entry.action === 'reassign'
          ? entry.previous_pattern_id
            ? t("Reassigned from {} to {}", entry.previous_pattern_title ?? 'Unavailable Pattern', entry.new_pattern_title ?? 'Unavailable Pattern')
            : t("Assigned to {}", entry.new_pattern_title ?? 'Unavailable Pattern')
          : t("Membership voided (previously {})", entry.previous_pattern_title ?? 'Unavailable Pattern')}
          {' · '}<time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time></p>
      </li>)}
    </ul>
  </details>;
}

function CitationEditor({ citations, catalog, courseId, failure, setCitations }) {
  const { t } = useTranslation();
  const id = useId();
  const [crossCourse, setCrossCourse] = useState(false);
  const ready = catalog?.documents.filter(doc => doc.state === 'ready') ?? [];
  const matchingTypes = new Set(catalog?.types.filter(type => type.course_id === courseId).map(type => type.id));
  const visible = courseId && !crossCourse ? ready.filter(doc => matchingTypes.has(doc.resource_type_id)) : ready;
  function update(index, change) {
    setCitations(previous => previous.map((row, position) => position === index ? { ...row, ...change } : row));
  }
  return <fieldset className="space-y-2">
    <legend className="font-medium">{t("Course Library citations")}</legend>
    {failure && <p role="alert">{t("Could not load Course Library documents.")}</p>}
    {!catalog && !failure && <p role="status">{t("Loading documents…")}</p>}
    {catalog && courseId && <label className="flex items-center gap-2">
      <input type="checkbox" checked={crossCourse} onChange={event => setCrossCourse(event.target.checked)} /> {t("Browse other courses")}</label>}
    {catalog && !visible.length && <p>{t("No ready documents in this selection.")}</p>}
    {citations.map((source, index) => <div key={source.key} className="space-y-2 rounded border border-gray-200 p-2 dark:border-gray-700">
      <div>
        <label htmlFor={`${id}-${source.key}`} className="block">{t("Citation")} {index + 1} {t("document")}</label>
        <select id={`${id}-${source.key}`} className={control} value={source.document_id} onChange={event => update(index, { document_id: event.target.value })}>
          <option value="">{t("Choose a document")}</option>
          {source.document_id && !visible.some(doc => doc.id === source.document_id) && <option value={source.document_id}>
            {ready.find(doc => doc.id === source.document_id)?.title ?? t("Existing document")}
          </option>}
          {visible.map(doc => <option key={doc.id} value={doc.id}>{documentPath(catalog, doc)} / {doc.title}</option>)}
        </select>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>{t("Page number")}<input className={control} type="number" min={1} max={2147483647} value={source.page ?? ''}
          onChange={event => update(index, { page: event.target.value })} /></label>
        <label>{t("Question locator")}<input className={control} maxLength={120} value={source.question ?? ''}
          onChange={event => update(index, { question: event.target.value })} /></label>
      </div>
      <label className="block">{t("Citation note")}<input className={control} maxLength={1000} value={source.note ?? ''}
        onChange={event => update(index, { note: event.target.value })} /></label>
      <button type="button" className="underline" onClick={() => setCitations(previous => previous.filter((_, position) => position !== index))}>{t("Remove citation")} {index + 1}
      </button>
    </div>)}
    <button type="button" className={button} disabled={!visible.length || citations.length >= 20}
      onClick={() => setCitations(previous => [...previous, { key: crypto.randomUUID(), document_id: '' }])}>{t("Add citation")}</button>
  </fieldset>;
}

function OccurrenceEditor({ editor, recordRevision, patterns, catalog, courseId, catalogError, busy, save, close, onDirtyChange }) {
  const { t } = useTranslation();
  const item = editor.item;
  const storedTime = item?.observed_at ? localObservationTime(item.observed_at) : '';
  const [observed, setObserved] = useState(storedTime);
  const [draft, setDraft] = useState(() => initialFields(item));
  const [citations, setCitations] = useState(() => (item?.sources ?? []).map(source => ({ ...source, key: crypto.randomUUID() })));
  const [pattern, setPattern] = useState(editor.pattern ?? '');
  const [title, setTitle] = useState(editor.patternTitle ?? '');
  const [reason, setReason] = useState('');
  const request = useRef(null);
  const heading = useId();
  const sources = citations.map(({ document_id, page, question, note }) => ({
    document_id, page: page ? Number(page) : null, question: question ?? null, note: note ?? null,
  }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialFields(item))
    || observed !== storedTime
    || JSON.stringify(sources) !== JSON.stringify((item?.sources ?? []).map(({ document_id, page, question, note }) => ({ document_id, page, question, note })))
    || !!(pattern || title || reason);

  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const voiding = editor.mode === 'void';
  const correcting = editor.mode === 'correct';
  const validCitations = sources.every(source => source.document_id);
  const complete = diagnosisFields.every(([key]) => draft[key].trim()) && validCitations;
  const canConfirm = correcting ? complete && !!reason.trim() : complete && (pattern !== 'new' || !!title.trim());

  function send(action) {
    const fields = { ...draft };
    if ((action === 'draft' || action === 'confirm') && observed !== storedTime) {
      fields.observed_at = observed ? new Date(observed).toISOString() : null;
    }
    const payload = { id: editor.id, revision: item?.revision, action, fields: voiding ? {} : fields,
      sources: voiding ? [] : sources, patternId: action === 'confirm' && pattern !== 'new' ? pattern : null,
      patternTitle: action === 'confirm' && pattern === 'new' ? title.trim() : null, reason: reason.trim() || null };
    const input = JSON.stringify(payload);
    if (request.current?.input !== input) request.current = { input, id: crypto.randomUUID(), recordRevision };
    void save({ ...payload, requestId: request.current.id, recordRevision: request.current.recordRevision });
  }

  function renderField([key, label]) {
    const id = `${heading}-${key}`;
    const onChange = event => setDraft({ ...draft, [key]: event.target.value });
    return <div key={key}>
      <div className="flex min-h-6 items-center gap-2">
        <label htmlFor={id}>{t(label)}</label>
        {fieldHelp[key] && <ClassificationHelp label={t(label)} intro={fieldHelp[key]}
          options={key === 'category' ? errorCategories : []} />}
      </div>
      {key === 'category' ? <select id={id} className={control} value={draft[key]} onChange={onChange}>
        <option value="">{t("Choose a category")}</option>
        {errorCategories.map(({ id, name }) => <option key={id} value={id}>{t(name)}</option>)}
      </select> : <textarea id={id} className={control} rows={2} maxLength={4000} value={draft[key]} onChange={onChange} />}
    </div>;
  }

  return <form aria-labelledby={heading} className="rounded-md border border-gray-200 p-3 dark:border-gray-700" onSubmit={event => {
    event.preventDefault();
    const action = event.nativeEvent.submitter?.value;
    if (busy) return;
    if (action === 'draft' && validCitations) send('draft');
    if (action === 'confirm' && canConfirm) send(correcting ? 'correct' : 'confirm');
    if (action === 'void' && reason.trim()) send('void');
  }}>
    <fieldset disabled={busy} className="space-y-3">
      <legend id={heading} className="font-semibold">{voiding ? t("Void mistake instance") : correcting ? t("Correct diagnosis") : t("Mistake instance draft")}</legend>
      {!voiding && <>
        <div data-tour="diagnosis-fields" className="grid gap-3 sm:grid-cols-2">
          {diagnosisFields.map(renderField)}
        </div>
        <RuleSection optional>
          <div className="grid gap-3 sm:grid-cols-2">{ruleFields.map(renderField)}</div>
        </RuleSection>
        <CitationEditor citations={citations} catalog={catalog} courseId={courseId} failure={catalogError} setCitations={setCitations} />
        {!correcting && <>
          <label className="block">{t("When the mistake happened")}<input className={control} type="datetime-local" value={observed} max={localObservationTime(Date.now())}
              onChange={event => setObserved(event.target.value)} />
            <span className="mt-1 block text-xs text-gray-600 dark:text-gray-400">{t("For a historical mistake, enter its original date and time. An empty field uses the record date.")}</span>
          </label>
          <div data-tour="primary-pattern"><label htmlFor={`${heading}-pattern`} className="block">{t("Primary Pattern")}</label>
          <select id={`${heading}-pattern`} className={control} value={pattern} onChange={event => {
            setPattern(event.target.value);
            if (event.target.value === 'new' && !title) setTitle(draft.wrong_step.trim().slice(0, 180));
          }}>
            <option value="">{t("No Pattern (optional)")}</option>
            <option value="new">{t("Create Pattern")}</option>
            {patterns.filter(existing => !existing.retired_at).map(existing => <option key={existing.id} value={existing.id}>
              {existing.title}
            </option>)}
          </select></div>
          {pattern === 'new' && <label className="block">{t("Pattern title")}<input className={control} maxLength={180}
            value={title} onChange={event => setTitle(event.target.value)} /></label>}
        </>}
        {!complete && <p className="text-xs text-gray-600 dark:text-gray-400">{t("Complete the diagnosis fields and select a document for each citation before confirming.")}</p>}
      </>}
      {(voiding || correcting) && <label className="block">{voiding ? t("Reason for voiding") : t("Reason for correction")}
        <textarea className={control} rows={2} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
      </label>}
      <div className="flex flex-wrap gap-2">
        {voiding ? <button type="submit" className={primary} value="void" disabled={!reason.trim()}>{t("Confirm void")}</button> : <>
          {!correcting && <button type="submit" className={button} value="draft" disabled={!validCitations}>{t("Save mistake instance draft")}</button>}
          <button type="submit" data-tour={!correcting ? 'confirm-instance' : undefined}
            className={primary} value="confirm" disabled={!canConfirm}>
            {correcting ? t("Confirm correction") : t("Confirm mistake instance")}
          </button>
        </>}
        <button type="button" className={button} onClick={close}>{t("Cancel")}</button>
      </div>
    </fieldset>
  </form>;
}

export default function Occurrences({ api, userId, record, disabled, save, finish, feedback, onDirtyChange, openPattern, className,
  ai, saveAI, needsEvidenceSave, attachmentVersion, onOpenDiagnosis }) {
  const { t } = useTranslation();
  const library = useMemo(() => createMistakeLibraryApi(supabase, userId), [userId]);
  const files = useMemo(() => createMistakeFilesApi(supabase, userId), [userId]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState(false);
  const [editor, setEditor] = useState(null);
  const [aiPattern, setAIPattern] = useState(null);
  const [membershipEditor, setMembershipEditor] = useState(null);
  const [membershipPattern, setMembershipPattern] = useState('');
  const [membershipNewTitle, setMembershipNewTitle] = useState('');
  const [membershipBusy, setMembershipBusy] = useState(false);
  const [membershipFeedback, setMembershipFeedback] = useState(null);
  const membershipRequest = useRef(null);
  const [retry, setRetry] = useState(0);
  const { id, revision } = record;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailure(false);
    api.diagnosis(id, controller.signal).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure(true);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, id, revision, retry]);

  const needsCatalog = !!editor || !!data?.occurrences.some(item => item.sources.length || item.history.some(entry => entry.after.sources.length));
  useEffect(() => {
    if (!needsCatalog) return;
    const controller = new AbortController();
    setCatalogError(false);
    library.catalog(controller.signal).then(value => {
      if (!controller.signal.aborted) setCatalog(value);
    }).catch(() => {
      if (!controller.signal.aborted) setCatalogError(true);
    });
    return () => controller.abort();
  }, [library, needsCatalog, retry]);

  useEffect(() => () => membershipRequest.current?.abort(), []);

  const items = data?.occurrences ?? [];
  const documents = new Map(catalog?.documents.map(doc => [doc.id, doc]));
  const patterns = new Map(data?.patterns.map(pattern => [pattern.id, pattern.title]));
  const hasConfirmed = items.some(item => item.confirmed_at && !item.voided_at);
  const hasDrafts = items.some(item => !item.confirmed_at && !item.voided_at);
  const canFinish = record.workflow !== 'complete' && !!record.kind && hasConfirmed && !hasDrafts;
  const locked = disabled || loading || failure || membershipBusy;

  function reviewSuggestedPattern(id, title) {
    const item = items.find(candidate => candidate.id === id && !candidate.voided_at);
    if (!item || locked || editor || membershipEditor) return;
    const match = data.patterns.find(candidate => !candidate.retired_at &&
      candidate.title.toLowerCase() === title.trim().toLowerCase());
    if (match && match.id === item.pattern_id && !item.membership_voided_at) {
      setMembershipFeedback({ message: 'This Pattern is already assigned.' });
      return;
    }
    const pattern = match?.id ?? 'new';
    const patternTitle = match ? '' : title.trim();
    if (item.confirmed_at) {
      setMembershipFeedback(null);
      setMembershipPattern(pattern);
      setMembershipNewTitle(patternTitle);
      setMembershipEditor(id);
    } else {
      setEditor({ id, item, mode: 'draft', pattern, patternTitle });
    }
  }

  async function changeMembership(task, message) {
    if (locked) return;
    const controller = new AbortController();
    membershipRequest.current = controller;
    setMembershipBusy(true);
    setMembershipFeedback(null);
    try {
      await task(controller.signal);
      if (controller.signal.aborted) return;
      setMembershipEditor(null);
      setMembershipPattern('');
      setMembershipNewTitle('');
      setMembershipFeedback({ message });
      setRetry(value => value + 1);
    } catch (error) {
      if (controller.signal.aborted) return;
      const text = error.code === 'P0001' ? 'This mistake instance changed in another session. Refresh before trying again.'
        : error.code === '23505' ? 'A Pattern with this title already exists.'
        : error.code === 'P0002' ? 'That Pattern is unavailable or retired. Choose another active Pattern.'
          : error.code === '22023' ? error.message : 'Couldn’t update Pattern membership. Try again.';
      setMembershipFeedback({ error: true, message: text });
    } finally {
      membershipRequest.current = null;
      if (!controller.signal.aborted) setMembershipBusy(false);
    }
  }

  return <section className={`${className} space-y-3`} aria-labelledby="error-occurrences-heading">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="error-occurrences-heading" className="font-semibold">{t("Mistake instances")}</h2>
      <button type="button" data-tour="add-instance" className={button} disabled={locked || !!editor || !!membershipEditor} onClick={() => {
        if (items.length && !window.confirm(t("Add a separate mistake instance? Use Correct diagnosis to edit an existing one."))) return;
        setEditor({ id: crypto.randomUUID(), mode: 'draft' });
        onOpenDiagnosis?.();
      }}>{items.length ? t("Add separate mistake instance") : t("Add mistake instance")}</button>
    </header>
    {ai && <AIDiagnosis key={record.id} record={record} items={items} ai={ai} fieldLabels={[...diagnosisFields, ...ruleFields]}
      locked={locked || !!editor || !!membershipEditor} needsSave={needsEvidenceSave}
      attachmentVersion={attachmentVersion} onReviewPattern={reviewSuggestedPattern} save={async (input, patternTitle) => {
        const saved = await saveAI(input);
        if (!saved) return false;
        if (patternTitle && saved.occurrence_id) setAIPattern({ id: saved.occurrence_id, title: patternTitle });
        setRetry(value => value + 1);
        return true;
      }} />}
    {failure ? <p role="alert">{t("Could not load diagnoses.")} <button type="button" className="underline"
      onClick={() => setRetry(value => value + 1)}>{t("Retry diagnoses")}</button></p>
      : loading ? <p role="status">{t("Loading diagnoses…")}</p> : null}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{t(feedback.message)}</p>}
    {membershipFeedback && <p role={membershipFeedback.error ? 'alert' : 'status'}>{t(membershipFeedback.message)}</p>}
    {!!items.length && <ul className="space-y-3" aria-label={t("Mistake instances")}>
      {items.map(item => <li key={item.id} className="space-y-2 rounded-md border border-gray-200 p-3 dark:border-gray-700">
        <p className="flex flex-wrap justify-between gap-2 font-medium">
          <span className="wrap-anywhere">{item.wrong_step || t("Incomplete mistake instance")}</span>
          <span>{item.voided_at ? t("Voided") : item.confirmed_at ? t("Confirmed") : t("Draft")}</span>
        </p>
        {item.pattern_id && !item.membership_voided_at && <p>{t("Primary Pattern:")} <button type="button" className="underline disabled:opacity-50"
          disabled={disabled} onClick={() => openPattern(item.pattern_id)}>{patterns.get(item.pattern_id)}</button></p>}
        {item.pattern_id && item.membership_voided_at && <p>{t("Primary Pattern: Unassigned (membership voided; previously")} {patterns.get(item.pattern_id)})</p>}
        {item.confirmed_at && !item.pattern_id && <p>{t("No Pattern assigned")}</p>}
        {aiPattern?.id === item.id && !item.voided_at && <p>
          <button type="button" className="underline" disabled={locked || !!editor || !!membershipEditor}
            onClick={() => reviewSuggestedPattern(item.id, aiPattern.title)}>{t("Review suggested Pattern")}</button>
          {' · '}{aiPattern.title}
        </p>}
        <DiagnosisText item={item} showWrongStep={false} />
        <CitationList sources={item.sources} documents={documents} files={files} />
        <DiagnosisHistory entries={item.history} documents={documents} files={files} />
        <MembershipHistory entries={item.membership_history} />
        {item.confirmed_at && <ReviewHistory api={api} kind="occurrence" target={item.id} />}
        {membershipEditor === item.id && <form aria-label={t("Reassign Pattern")} className="space-y-2 rounded border border-gray-200 p-2 dark:border-gray-700"
          onSubmit={event => {
            event.preventDefault();
            if (!membershipPattern || (membershipPattern === 'new' && !membershipNewTitle.trim())) return;
            void changeMembership(signal => membershipPattern === 'new'
              ? api.createAndReassignOccurrencePattern(item.id, item.revision, membershipNewTitle.trim(), signal)
              : api.reassignOccurrencePattern(item.id, item.revision, membershipPattern, signal),
            'Pattern membership updated.');
          }}>
          <label className="block">{t("New Primary Pattern")}<select className={control} value={membershipPattern} disabled={membershipBusy}
              onChange={event => {
                const value = event.target.value;
                setMembershipPattern(value);
                if (value === 'new' && !membershipNewTitle) {
                  setMembershipNewTitle((item.wrong_step ?? '').trim().slice(0, 180));
                }
              }}>
              <option value="">{t("Choose a Pattern")}</option>
              {(data?.patterns ?? []).filter(pattern => !pattern.retired_at
                && (item.membership_voided_at || pattern.id !== item.pattern_id)).map(pattern => <option key={pattern.id} value={pattern.id}>
                {pattern.title}
              </option>)}
              <option value="new">{t("Create new Pattern")}</option>
            </select>
          </label>
          {membershipPattern === 'new' && <label className="block">{t("New Pattern title")}<input className={control} value={membershipNewTitle} maxLength={180} disabled={membershipBusy}
              onChange={event => setMembershipNewTitle(event.target.value)} />
          </label>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary}
              disabled={!membershipPattern || (membershipPattern === 'new' && !membershipNewTitle.trim()) || membershipBusy}>{t("Confirm reassignment")}</button>
            <button type="button" className={button} disabled={membershipBusy}
              onClick={() => { setMembershipEditor(null); setMembershipPattern(''); setMembershipNewTitle(''); }}>{t("Cancel")}</button>
          </div>
        </form>}
        {!item.voided_at && <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={locked || !!editor} onClick={() => {
            setEditor({ id: item.id, item, mode: item.confirmed_at ? 'correct' : 'draft' });
            if (!item.confirmed_at) onOpenDiagnosis?.();
          }}>{item.confirmed_at ? t("Correct diagnosis") : t("Edit mistake instance draft")}</button>
          <button type="button" className={button} disabled={locked || !!editor}
            onClick={() => setEditor({ id: item.id, item, mode: 'void' })}>{item.confirmed_at ? t("Void mistake instance") : t("Discard draft")}</button>
          {item.confirmed_at && <button type="button" className={button}
            disabled={locked || !!editor || !!membershipEditor} onClick={() => {
              setMembershipFeedback(null);
              setMembershipPattern('');
              setMembershipNewTitle('');
              setMembershipEditor(membershipEditor === item.id ? null : item.id);
            }}>{t(item.pattern_id ? "Reassign Pattern" : "Assign Pattern")}</button>}
          {item.confirmed_at && item.pattern_id && !item.membership_voided_at && <button type="button" className={button}
            disabled={locked || !!editor || !!membershipEditor} onClick={() => {
              if (!window.confirm(t("Void the Pattern membership for “{}”? The mistake instance and its diagnosis will remain.", item.wrong_step || 'this mistake instance'))) return;
              void changeMembership(signal => api.voidOccurrencePattern(item.id, item.revision, signal),
                'Pattern membership voided.');
            }}>{t("Void Pattern membership")}</button>}
        </div>}
      </li>)}
    </ul>}
    {editor && <OccurrenceEditor key={`${editor.id}/${editor.mode}`} editor={editor} recordRevision={revision} patterns={data?.patterns ?? []}
      catalog={catalog} courseId={record.course_id} catalogError={catalogError} busy={locked} onDirtyChange={onDirtyChange}
      close={() => setEditor(null)} save={async draft => {
        if (await save(draft)) {
          if (draft.action === 'confirm') setAIPattern(previous => previous?.id === draft.id ? null : previous);
          setEditor(null); setRetry(value => value + 1);
        }
      }} />}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" data-tour="finish-record" className={primary}
        disabled={locked || !!editor || !canFinish} onClick={() => void finish()}>{t("Finish")}</button>
      {!hasConfirmed ? <p>{t("Confirm a mistake instance to finish this record.")}</p>
        : !record.kind ? <p>{t("Choose a record type before finishing.")}</p>
          : hasDrafts ? <p>{t("Confirm or discard the remaining drafts before finishing.")}</p>
            : record.workflow === 'complete' ? <p>{t("Diagnosis complete.")}</p> : null}
    </div>
  </section>;
}
