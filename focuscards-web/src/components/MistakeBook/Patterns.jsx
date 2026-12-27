import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useRef, useState } from 'react';
import PatternEvidence from './PatternEvidence.jsx';
import ReviewHistory from './ReviewHistory.jsx';

const input = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-900';
const button = 'rounded-md border border-gray-300 px-3 py-1.5 disabled:opacity-50 dark:border-gray-600';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50';
const panel = 'rounded-xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-700 dark:bg-gray-800';

function PatternCounts({ pattern }) {
  const { t } = useTranslation();
  const status = pattern.direct_count >= 2 ? 'Recurring' : pattern.direct_count === 1 ? 'Provisional' : 'No direct mistakes';
  return <dl className="flex flex-wrap gap-x-5 gap-y-2">
    <div><dt className="text-gray-600 dark:text-gray-300">{t("Recurrence")}</dt><dd className="font-medium">{t(status)}</dd></div>
    <div><dt className="text-gray-600 dark:text-gray-300">{t("Direct mistakes")}</dt><dd className="font-medium">{pattern.direct_count}</dd></div>
  </dl>;
}

function PatternEditor({ pattern, busy, save, cancel }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(pattern.title ?? '');
  const canSave = !!title.trim();
  const mode = pattern.revision == null ? 'New Pattern' : 'Edit Pattern';
  return <form aria-label={t(mode)} className="space-y-3" onSubmit={event => {
    event.preventDefault();
    if (!canSave || busy) return;
    const form = new FormData(event.currentTarget);
    save({
      title, shared_cause: form.get('cause'), rule: form.get('rule'), retired_at: pattern.retired_at,
    });
  }}>
    <h2 className="font-semibold">{t(mode)}</h2>
    <fieldset disabled={busy} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>{t("Pattern title")}<input className={input} value={title} maxLength={180} required onChange={event => setTitle(event.target.value)} /></label>
        <label>{t("Shared cause")}<textarea className={input} name="cause" rows={2} maxLength={4000} defaultValue={pattern.shared_cause ?? ''} /></label>
        <label>{t("Rule")}<textarea className={input} name="rule" rows={2} maxLength={4000} defaultValue={pattern.rule ?? ''} /></label>
      </div>
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={!canSave}>{t("Save Pattern")}</button>
        <button type="button" className={button} onClick={cancel}>{t("Cancel")}</button>
      </div>
    </fieldset>
  </form>;
}

export default function Patterns({ api, target, openPattern, openRecord, onBusyChange }) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState(null);
  const [editor, setEditor] = useState(null);
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [includeRetired, setIncludeRetired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const request = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadFailure(false);
    api.patternCatalog(controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailure(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, version]);

  useEffect(() => () => {
    request.current?.abort();
    onBusyChange(false);
  }, [onBusyChange]);

  async function mutate(task, message, onSaved) {
    if (request.current) return false;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    onBusyChange(true);
    setFeedback(null);
    try {
      await task(controller.signal);
      if (controller.signal.aborted) return false;
      setLoading(true);
      setVersion(value => value + 1);
      onSaved?.();
      setFeedback({ message });
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const message = error.code === '23505' ? 'A Pattern with this title already exists.'
        : error.code === 'P0001' ? 'This Pattern changed in another session. Cancel the edit and refresh before trying again.'
          : error.code === 'P0002' ? 'A selected Pattern is unavailable.'
            : 'Couldn’t save the Pattern change. Try again.';
      setFeedback({ error: true, message });
      return false;
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  function navigate(next) {
    setFeedback(null);
    openPattern(next);
  }

  const pattern = catalog?.patterns.find(item => item.id === target);
  const locked = busy || loading || loadFailure;
  const listing = target == null;
  const matches = catalog?.patterns.filter(item => (includeRetired || !item.retired_at)
    && item.title.toLowerCase().includes(query.trim().toLowerCase())) ?? [];

  return <section aria-label={t("Patterns")} className={`mt-4 space-y-4 ${panel}`}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      {listing ? <h2 className="font-semibold">{t("Patterns")}</h2>
        : <button type="button" className="underline" disabled={busy || !!editor}
          onClick={() => navigate(null)}>{t("Back to Patterns")}</button>}
      <div className="flex flex-wrap gap-2">
        {listing && <>
          <button type="button" className={button} disabled={locked || !!editor} onClick={() => navigate('evidence')}>{t("Search related mistakes")}</button>
          <button type="button" className={primary} disabled={locked || !!editor}
            onClick={() => { setFeedback(null); setEditor({ id: crypto.randomUUID() }); }}>{t("New Pattern")}</button>
        </>}
        <button type="button" className={button} disabled={loading || busy || !!editor} aria-label={t("Refresh Patterns")}
          onClick={() => setVersion(value => value + 1)}>{t("Refresh")}</button>
      </div>
    </header>
    {loading && <p role="status">{t("Loading Patterns…")}</p>}
    {loadFailure && <p role="alert">{t("Couldn’t load Patterns. Use Refresh to try again.")}</p>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{t(feedback.message)}</p>}
    {editor && <PatternEditor pattern={editor} busy={busy}
      cancel={() => { setFeedback(null); setEditor(null); }} save={draft => void mutate(
        signal => api.savePattern(editor.id, editor.revision, draft, signal), 'Pattern saved.', () => {
          setEditor(null);
          openPattern(editor.id);
        },
      )} />}
    {catalog && listing && !editor && <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1">{t("Find a Pattern")}<input type="search" className={input} value={query}
          onChange={event => setQuery(event.target.value)} /></label>
        <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={includeRetired}
          onChange={event => setIncludeRetired(event.target.checked)} /> {t("Include retired")}</label>
      </div>
      {matches.length ? <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {matches.map(item => <li key={item.id} className="space-y-1 py-2">
          <button type="button" className="text-left font-medium underline wrap-anywhere" onClick={() => navigate(item.id)}>{item.title}</button>
          {item.retired_at && <p>{t("Retired")}</p>}
          <PatternCounts pattern={item} />
        </li>)}
      </ul> : <p>{t("No matching Patterns.")}</p>}
    </>}
    {pattern && !editor && <>
      <div className="space-y-2">
        <h2 className="text-lg font-semibold wrap-anywhere">{pattern.title}</h2>
        {pattern.retired_at && <p>{t("Retired")}</p>}
        <PatternCounts pattern={pattern} />
        {pattern.shared_cause && <p className="whitespace-pre-wrap wrap-anywhere"><strong>{t("Shared cause")}</strong> · {pattern.shared_cause}</p>}
        {pattern.rule && <p className="whitespace-pre-wrap wrap-anywhere"><strong>{t("Rule")}</strong> · {pattern.rule}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={locked}
            onClick={() => { setFeedback(null); setEditor(pattern); }}>{t("Edit Pattern")}</button>
          <button type="button" className={button} disabled={locked} onClick={() => {
            if (!pattern.retired_at && !window.confirm(t("Retire “{}”?", pattern.title))) return;
            void mutate(signal => api.savePattern(pattern.id, pattern.revision,
              { ...pattern, retired_at: !pattern.retired_at }, signal), pattern.retired_at ? 'Pattern restored.' : 'Pattern retired.');
          }}>{pattern.retired_at ? t("Restore Pattern") : t("Retire Pattern")}</button>
        </div>
        <ReviewHistory key={pattern.id} api={api} kind="pattern" target={pattern.id} openRecord={openRecord} />
      </div>
    </>}
    {catalog && target === 'evidence' && <label className="block">{t("Search by Pattern")}<select value="" className={input} onChange={event => navigate(event.target.value)}>
        <option value="">{t("All Patterns")}</option>
        {catalog.patterns.map(item => <option key={item.id} value={item.id}>
          {item.title}{item.retired_at ? t(" · Retired") : ''}
        </option>)}
      </select>
    </label>}
    {catalog && !editor && (pattern || target === 'evidence') && <PatternEvidence key={pattern ? pattern.id : 'evidence'}
      api={api} catalog={catalog} pattern={pattern} version={version} openRecord={openRecord} openPattern={navigate} />}
    {!listing && target !== 'evidence' && !pattern && !loading && !loadFailure && <p>{t("Pattern unavailable.")}</p>}
  </section>;
}
