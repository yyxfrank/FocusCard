import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { createMistakeLibraryApi } from '../../lib/mistakeBook/library.js';
import { createMistakeReviewApi } from '../../lib/mistakeBook/review.js';
import { imageCaptureTitle } from '../../lib/mistakeBook/records.js';
import { evaluateSessionAction } from '../../utils/srsEngine.js';
import { CardContent } from '../Preview/PreviewPane.jsx';
import { LibrarySelect, libraryButton as button, libraryControl as control } from './CourseLibrary.jsx';
import { DiagnosisText } from './Occurrences.jsx';

const panel = 'space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-6 dark:border-gray-700 dark:bg-gray-800';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50';
const criteria = {
  diagnosed: 'Explain the cause, identify the trigger and state the verification check from memory.',
  understood: 'Apply the rule independently to a new problem and show the relevant working.',
  applied: 'Demonstrate the skill independently on a new transfer question and show the relevant working.',
  retained: 'Demonstrate the skill independently again on a new transfer question.',
};
const reviews = { pattern: 'Pattern Review', occurrence: 'Subject Review' };
const ratings = [['Forgotten', 'bg-red-700'], ['Unfamiliar', 'bg-amber-700'], ['Familiar', 'bg-green-700']];
const emptyQuestion = { prompt: '', reference: '', expected: '' };

function ExamDate({ course, save }) {
  const { t } = useTranslation();
  const [date, setDate] = useState(course.exam_date || '');
  return <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void save(course, date); }}>
    <label className="text-sm">{t("Exam date (optional)")}<input type="date" value={date} className={`${control} mt-1 block`} onChange={event => setDate(event.target.value)} />
    </label>
    <button type="submit" className={button} disabled={date === (course.exam_date || '')}>{t("Save exam date")}</button>
  </form>;
}

function ReviewImage({ blob, alt }) {
  const image = useRef(null);
  useEffect(() => {
    const element = image.current;
    const url = URL.createObjectURL(blob);
    element.src = url;
    return () => { element.removeAttribute('src'); URL.revokeObjectURL(url); };
  }, [blob]);
  return <img ref={image} alt={alt} className="max-h-[65dvh] max-w-full rounded-md object-contain" />;
}

function ReviewEvidence({ api, files, exampleId, section }) {
  const { t } = useTranslation();
  const [state, setState] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const evidence = await api.evidence(exampleId, section, signal);
        if (!signal.aborted) setState({ evidence });
      } catch {
        if (!signal.aborted) setState({ error: true });
      }
    }
    void load();
    return () => controller.abort();
  }, [api, exampleId, section, retry]);
  if (!state) return <p role="status" className="text-sm">{t("Loading evidence…")}</p>;
  if (state.error) return <p role="alert">{t("Could not load evidence.")} <button className="underline" onClick={() => { setState(null); setRetry(value => value + 1); }}>{t("Retry")}</button></p>;
  const evidence = state.evidence;
  const attachments = role => evidence?.files.filter(file => file.attachment_role === role)
    .map(file => <ImageEvidence key={file.id} file={file} files={files} />);
  if (section === 'question') return attachments('question');
  const images = attachments(section === 'attempt' ? 'attempt' : 'solution');
  const context = attachments('context');
  return <div className="space-y-2">
    {section === 'answer' && <h3 className="font-semibold">{t("Correct Solution")}</h3>}
    {evidence?.text && <CardContent content={evidence.text} />}
    {images}
    {!evidence?.text && !images?.length && <p>{t("No evidence saved in this section.")}</p>}
    {!!context?.length && <div className="space-y-2">
      <h3 className="font-semibold">{t("Other evidence")}</h3>
      {context}
    </div>}
  </div>;
}

function ImageEvidence({ file, files }) {
  const { t } = useTranslation();
  const [state, setState] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    files.readAttachment(file, signal).then(blob => { if (!signal.aborted) setState({ blob }); })
      .catch(() => { if (!signal.aborted) setState({ error: true }); });
    return () => controller.abort();
  }, [files, file, retry]);
  if (state?.error) return <p role="alert">{t("Could not load")} {file.original_filename}. <button className="underline" onClick={() => { setState(null); setRetry(value => value + 1); }}>{t("Retry")}</button></p>;
  return state?.blob ? <ReviewImage blob={state.blob} alt={file.original_filename} /> : <p role="status">{t("Loading image…")}</p>;
}

function ReviewItem({ item, mode, api, files, busy, pending, save }) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [showWork, setShowWork] = useState(false);
  const [question, setQuestion] = useState(emptyQuestion);
  const [ready, setReady] = useState(false);
  const [evidence, setEvidence] = useState('');
  const [met, setMet] = useState(false);
  const formalPattern = mode === 'scheduled' && item.kind === 'pattern' && item.attempt === 1;
  const transfer = formalPattern && item.mastery !== 'diagnosed';
  const first = item.attempt === 1;
  const historical = item.question_md || item.captured_text || item.question_source;

  function rate(rating) {
    const assessment = { ...question, new_question: transfer && ready, evidence,
      met: rating === 'Familiar' && formalPattern && met };
    void save(rating, answer, assessment);
  }

  return <>
    <section className={panel} aria-label={t("Review question")}>
      <h2 className="text-lg font-semibold">{item.kind === 'pattern' ? t("Pattern recall") : t("Original question")}</h2>
      {mode === 'practice' && <p>{t("Early practice")}</p>}
      {mode === 'scheduled' && first && item.reassessment_pending && <p role="status">{t("Due for reassessment after a new mistake.")}</p>}
      {!first && <p role="status">{t("Retry · attempt")} {item.attempt}</p>}
      {formalPattern && <p>{t(criteria[item.mastery])}</p>}
      {transfer && !ready && !revealed && <details className="rounded-md border border-gray-200 p-3 dark:border-gray-600">
        <summary className="cursor-pointer font-medium">{t("Use a new transfer question")}</summary>
        <div className="mt-3 grid gap-3">
          {[['prompt', 'New question', 8000], ['reference', 'Source and locator', 400], ['expected', 'Expected answer or rubric', 4000]].map(([key, label, max]) => (
            <label key={key}>{t(label)}<textarea className={`${control} mt-1`} maxLength={max} value={question[key]}
              onChange={event => setQuestion(previous => ({ ...previous, [key]: event.target.value }))} /></label>
          ))}
          <button type="button" className={button} disabled={!Object.values(question).every(value => value.trim())}
            onClick={() => { setReady(true); setAnswer(''); }}>{t("Confirm new question")}</button>
        </div>
      </details>}
      <div className="prose prose-sm max-w-none break-words dark:prose-invert">
        <CardContent content={ready ? question.prompt : historical || imageCaptureTitle(item)} />
      </div>
      {!ready && <ReviewEvidence api={api} files={files} exampleId={item.example_id} section="question" />}
      {item.question_source && !ready && <p className="text-sm wrap-anywhere">{item.question_source}</p>}
      {ready && <p className="text-sm wrap-anywhere">{question.reference}</p>}
      {(!ready || revealed) && <details open={showWork || revealed} onToggle={event => {
        if (!revealed) setShowWork(event.currentTarget.open);
      }}>
        <summary className="cursor-pointer font-medium">{revealed ? t("Original Work") : t("Show Original Work")}</summary>
        {(showWork || revealed) && <ReviewEvidence api={api} files={files} exampleId={item.example_id} section="attempt" />}
      </details>}
      <label className="block">{t("Your answer")}<textarea className={`${control} mt-1`} rows={4} maxLength={8000} value={answer} disabled={revealed}
          onChange={event => setAnswer(event.target.value)} />
      </label>
      {!revealed && <button type="button" className={primary} disabled={!answer.trim()} onClick={() => setRevealed(true)}>{t("Reveal answer")}</button>}
      {ready && revealed && <div className="space-y-2">
        <h3 className="font-semibold">{t("Original Question")}</h3>
        <CardContent content={historical || imageCaptureTitle(item)} />
        <ReviewEvidence api={api} files={files} exampleId={item.example_id} section="question" />
      </div>}
    </section>
    {revealed && <section className={panel} aria-label={t("Review answer")}>
      <h2 className="text-lg font-semibold">{item.kind === 'pattern' ? item.title : t("Diagnosis and correction")}</h2>
      {item.shared_cause && <p className="whitespace-pre-wrap wrap-anywhere">{item.shared_cause}</p>}
      {item.rule && <p className="whitespace-pre-wrap wrap-anywhere">{item.rule}</p>}
      {ready && <CardContent content={question.expected} />}
      {item.diagnosis && <DiagnosisText item={item.diagnosis} />}
      <ReviewEvidence api={api} files={files} exampleId={item.example_id} section="answer" />
      {item.sources?.length > 0 && <ul aria-label={t("Evidence sources")} className="text-sm">
        {item.sources.map((source, index) => <li key={index}>{[source.title, source.page && `Page ${source.page}`,
          source.question && `Question ${source.question}`].filter(Boolean).join(' · ')}</li>)}
      </ul>}
      <fieldset disabled={busy || !!pending} className="space-y-3">
        {formalPattern && (!transfer || ready) && <>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={met}
            onChange={event => setMet(event.target.checked)} />{t("I met the evidence criterion independently.")}</label>
          {met && <label className="block">{t("Supporting evidence")}<textarea className={`${control} mt-1`} value={evidence} maxLength={4000} onChange={event => setEvidence(event.target.value)} />
          </label>}
        </>}
        <div className="flex flex-wrap gap-2" aria-label={t("Rate your review")}>
          {ratings.map(([rating, color]) => <button key={rating} type="button" className={`${color} rounded-md px-3 py-2 text-white disabled:opacity-50`}
            disabled={rating === 'Familiar' && met && !evidence.trim()} onClick={() => rate(rating)}>{t(rating)}</button>)}
        </div>
      </fieldset>
      {pending && (busy ? <p role="status">{t("Saving rating…")}</p>
        : <button type="button" className={button} onClick={() => void save()}>{t("Retry saving rating")}</button>)}
    </section>}
  </>;
}

export default function MistakeReview({ userId, files, onBusy, onActive }) {
  const { t } = useTranslation();
  const api = useMemo(() => createMistakeReviewApi(supabase, userId), [userId]);
  const library = useMemo(() => createMistakeLibraryApi(supabase, userId), [userId]);
  const [kind, setKind] = useState('pattern');
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [year, setYear] = useState('');
  const [courseId, setCourseId] = useState('');
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState(null);
  const [session, setSession] = useState(null);
  const [paused, setPaused] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (kind !== 'occurrence' || catalog) return;
    const controller = new AbortController();
    const { signal } = controller;
    library.catalog(signal).then(value => { if (!signal.aborted) setCatalog(value); })
      .catch(() => { if (!signal.aborted) setCatalogError(true); });
    return () => controller.abort();
  }, [catalog, catalogAttempt, kind, library]);

  const courses = catalog?.courses.filter(row => row.year_id === year && !row.archived_at) ?? [];
  const course = courses.find(row => row.id === courseId);
  const item = session?.queue[0];

  async function run(work) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); onBusy(true); setError(''); setNotice('');
    try { await work(AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])); }
    catch (failure) { if (!controller.signal.aborted) setError(failure.message || 'Could not complete the review action.'); }
    finally {
      request.current = null;
      if (!controller.signal.aborted) { setBusy(false); onBusy(false); }
    }
  }

  function reset() {
    setSelection(null); setSession(null); setPaused(false); setPending(null); setError(''); setNotice(''); onActive(false);
  }

  function start(practice, append = false) {
    const id = append ? selection.id : crypto.randomUUID();
    const after = append ? selection.after : null;
    if (!append) setSelection(null);
    return run(async signal => {
      const rows = await api.queue({ kind, course: kind === 'occurrence' ? course?.id : null,
        practice, sessionId: id, text: practice ? search : '', after }, signal);
      if (practice && (append || rows.length)) {
        const prior = append ? selection.rows : [];
        const seen = new Set(prior.map(row => row.target_id));
        const page = rows.slice(0, 50);
        setSelection({ id, rows: [...prior, ...page.filter(row => !seen.has(row.target_id))],
          after: page.at(-1), hasMore: rows.length > 50 });
        return;
      }
      if (!rows.length) { setNotice(practice ? 'No matching review targets.' : 'No scheduled reviews are due.'); return; }
      setSession({ id, mode: 'scheduled', total: rows.length, queue: rows.map(row => ({ ...row, attempt: 1 })) });
      onActive(true);
    });
  }

  function practise(row) {
    setSession({ id: selection.id, mode: 'practice', total: 1, queue: [{ ...row, attempt: 1 }] });
    setSelection(null); setNotice(''); setError(''); onActive(true);
  }

  function save(rating, answer, assessment) {
    if (request.current) return;
    const body = pending ?? {
      request_id: crypto.randomUUID(), session_id: session.id, target_id: item.target_id,
      kind, course_id: item.course_id, mode: session.mode, attempt_no: item.attempt,
      content_revision: item.content_revision, example_id: item.example_id, example_revision: item.example_revision,
      example_record_revision: item.example_record_revision, schedule_revision: item.schedule_revision, rating, answer, assessment,
    };
    setPending(body);
    return run(async signal => {
      let saved;
      try { saved = await api.rate(body, signal); }
      catch (failure) { if (failure.rejected) setPending(null); throw failure; }
      const { requeue } = evaluateSessionAction(saved.rating);
      const queue = session.queue.slice(1);
      if (requeue) queue.push({ ...item, attempt: item.attempt + 1 });
      setSession({ ...session, queue }); setPending(null);
      if (!queue.length) onActive(false);
      if (saved.mode === 'scheduled') {
        const date = new Date(saved.due_at).toLocaleString();
        setNotice(`Rating saved. Next review ${date}.${saved.mastery ? ` Mastery: ${saved.mastery}.` : ''}`);
      }
    });
  }

  return <div className="mt-6 space-y-4 text-sm">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{t("Mistake Review")}</h1>
      {item && <div className="flex gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => setPaused(value => !value)}>{paused ? t("Resume") : t("Pause")}</button>
        <button type="button" className={button} disabled={busy} onClick={() => {
          if (window.confirm(t("End this session? Saved ratings will be kept."))) reset();
        }}>{t("End session")}</button>
      </div>}
    </header>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-100">{t(error)}</p>}
    {notice && <p role="status">{t(notice)}</p>}
    {session ? <>
      {item ? <>
        <p>{t(reviews[kind])} · {t("{} of {} completed", session.total - session.queue.length, session.total)}</p>
        {paused && <p role="status">{t("Session paused.")}</p>}
        <div hidden={paused} className="space-y-4">
          <ReviewItem key={`${item.target_id}-${item.attempt}`} item={item} mode={session.mode}
            api={api} files={files} busy={busy} pending={pending} save={save} />
        </div>
      </> : <section className={panel}>
        <h2 className="text-lg font-semibold">{t("Session complete")}</h2>
        <p>{t(session.total === 1 ? "You completed {} item." : "You completed {} items.", session.total)}</p>
        <button type="button" className={primary} onClick={reset}>{t("Back to review setup")}</button>
      </section>}
    </> : <>
      <fieldset className={panel} disabled={busy}>
        <legend className="sr-only">{t("Review setup")}</legend>
        <div role="group" aria-label={t("Review mode")} className="flex flex-wrap gap-2">
          {Object.entries(reviews).map(([key, label]) => (
            <button key={key} type="button" className={`${button} aria-pressed:bg-blue-100 dark:aria-pressed:bg-gray-700`}
              aria-pressed={kind === key} onClick={() => { reset(); setKind(key); }}>{t(label)}</button>
          ))}
        </div>
        {kind === 'occurrence' && (catalogError ? <p role="alert">{t("Could not load courses.")} <button type="button" className="underline" onClick={() => { setCatalogError(false); setCatalogAttempt(value => value + 1); }}>{t("Retry")}</button></p>
          : !catalog ? <p role="status">{t("Loading courses…")}</p> : <>
            <div className="grid gap-3 sm:grid-cols-2">
              <LibrarySelect label={t("Academic Year")} value={year} onChange={value => { reset(); setYear(value); setCourseId(''); }}
                entries={catalog.years.filter(row => !row.archived_at)} empty={t("Select an academic year")} />
              <LibrarySelect label={t("Course")} value={courseId} onChange={value => { reset(); setCourseId(value); }}
                entries={courses} empty={t("Select a course")} disabled={!year} />
            </div>
            {course && <ExamDate key={`${course.id}-${course.revision}`} course={course} save={(row, date) => run(async signal => {
              const changed = await api.examDate(row, date, signal);
              setCatalog(value => ({ ...value, courses: value.courses.map(entry => entry.id === changed.id ? changed : entry) }));
              setNotice('Exam date saved.');
            })} />}
          </>)}
        <button type="button" className={primary} disabled={kind === 'occurrence' && !course} onClick={() => void start(false)}>{t("Start scheduled review")}</button>
      </fieldset>
      <section className={panel} aria-label={t("Early practice")}>
        <h2 className="font-semibold">{t("Early practice")}</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void start(true); }}>
          <label className="flex-1">{t("Find a")} {kind === 'pattern' ? t("Pattern") : 'mistake'}
            <input className={`${control} mt-1 block`} type="search" value={search} maxLength={300} disabled={busy}
              onChange={event => { setSearch(event.target.value); setSelection(null); }} />
          </label>
          <button className={button} disabled={busy || (kind === 'occurrence' && !course)}>{t("Find practice items")}</button>
        </form>
        {selection && <ul aria-label={t("Practice items")} className="grid gap-2">
          {selection.rows.map(row => <li key={row.target_id}>
            <button type="button" className={`${button} text-left wrap-anywhere`} disabled={busy} onClick={() => practise(row)}>
              {row.title || (row.question_md || row.captured_text || row.question_source || imageCaptureTitle(row)).slice(0, 160)}
            </button>
          </li>)}
        </ul>}
        {selection?.hasMore && <button type="button" className={button} disabled={busy} onClick={() => void start(true, true)}>{t("Show more practice items")}</button>}
      </section>
    </>}
  </div>;
}
