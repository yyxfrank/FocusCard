import { useEffect, useId, useRef, useState } from 'react';
import PatternEvidence from './PatternEvidence.jsx';

const input = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-900';
const button = 'rounded-md border border-gray-300 px-3 py-1.5 disabled:opacity-50 dark:border-gray-600';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50';
const panel = 'rounded-xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-700 dark:bg-gray-800';

function scopeLabel(pattern, subjects) {
  return pattern.scope === 'global' ? 'Global' : `Domain · ${subjects.get(pattern.subject_id)}`;
}

function PatternCounts({ pattern }) {
  const status = pattern.direct_count >= 2 ? 'Recurring' : pattern.direct_count === 1 ? 'Provisional' : 'No confirmed occurrences';
  return <dl className="flex flex-wrap gap-x-5 gap-y-2">
    <div><dt className="text-gray-600 dark:text-gray-300">Recurrence</dt><dd className="font-medium">{status}</dd></div>
    <div><dt className="text-gray-600 dark:text-gray-300">Direct Confirmed Count</dt><dd className="font-medium">{pattern.direct_count}</dd></div>
    <div><dt className="text-gray-600 dark:text-gray-300">Linked Evidence Count</dt><dd className="font-medium">{pattern.linked_count}</dd></div>
  </dl>;
}

function PatternEditor({ pattern, catalog, busy, save, cancel }) {
  const id = useId();
  const [scope, setScope] = useState(pattern.scope ?? 'global');
  const [subject, setSubject] = useState(pattern.subject_id ?? '');
  const [title, setTitle] = useState(pattern.title ?? '');
  const [newSubject, setNewSubject] = useState('');
  const canSave = title.trim() && (scope === 'global' || (subject && (subject !== 'new' || newSubject.trim())));
  const topics = catalog.topics.filter(topic => topic.subject_id === subject);
  const mode = pattern.revision == null ? 'New Pattern' : 'Edit Pattern';
  return <form aria-label={mode} className="space-y-3" onSubmit={event => {
    event.preventDefault();
    if (!canSave || busy) return;
    const form = new FormData(event.currentTarget);
    save({
      title, scope, subject_id: scope === 'domain' && subject !== 'new' ? subject : null,
      subject_name: scope === 'domain' && subject === 'new' ? newSubject : null,
      topic_id: scope === 'domain' ? form.get('topic') : null, shared_cause: form.get('cause'),
      rule: form.get('rule'), retired_at: pattern.retired_at,
    });
  }}>
    <h2 className="font-semibold">{mode}</h2>
    <fieldset disabled={busy} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Pattern title<input className={input} value={title} maxLength={180} required onChange={event => setTitle(event.target.value)} /></label>
        <div>
          <label htmlFor={`${id}-scope`}>Scope</label>
          <select id={`${id}-scope`} value={scope} className={input} onChange={event => setScope(event.target.value)}>
            <option value="global">Global</option><option value="domain">Domain</option>
          </select>
        </div>
        {scope === 'domain' && <>
          <div>
            <label htmlFor={`${id}-subject`}>Subject</label>
            <select id={`${id}-subject`} className={input} value={subject} required onChange={event => setSubject(event.target.value)}>
              <option value="">Choose a subject</option>
              {catalog.subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              <option value="new">Add new subject…</option>
            </select>
          </div>
          {subject === 'new' && <label>New subject name<input className={input} value={newSubject} maxLength={120}
            required onChange={event => setNewSubject(event.target.value)} /></label>}
          {!!topics.length && <label key={subject}>Topic
            <select name="topic" className={input} defaultValue={subject === pattern.subject_id ? pattern.topic_id ?? '' : ''}>
              <option value="">No topic</option>
              {topics.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
        </>}
        <label>Shared cause<textarea className={input} name="cause" rows={2} maxLength={4000} defaultValue={pattern.shared_cause ?? ''} /></label>
        <label>Rule<textarea className={input} name="rule" rows={2} maxLength={4000} defaultValue={pattern.rule ?? ''} /></label>
      </div>
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={!canSave}>Save Pattern</button>
        <button type="button" className={button} onClick={cancel}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function PatternLinks({ pattern, catalog, subjects, busy, openPattern, setLink }) {
  const id = useId();
  const isGlobal = pattern.scope === 'global';
  const [domain, setDomain] = useState('');
  const [explanation, setExplanation] = useState('');
  const links = catalog.links.filter(link => (isGlobal ? link.global_pattern_id : link.domain_pattern_id) === pattern.id);
  const patterns = new Map(catalog.patterns.map(item => [item.id, item]));
  const linkedDomains = new Set(links.map(link => link.domain_pattern_id));
  const candidates = catalog.patterns.filter(item => item.scope === 'domain' && !item.retired_at && !linkedDomains.has(item.id));

  return <section aria-label="Pattern links" className="space-y-2">
    <h3 className="font-semibold">{isGlobal ? 'Linked Domain Patterns' : 'Linked Global Patterns'}</h3>
    {links.length ? <ul className="space-y-2">
      {links.map(link => {
        const otherId = isGlobal ? link.domain_pattern_id : link.global_pattern_id;
        const other = patterns.get(otherId);
        return <li key={otherId} className="rounded-md border border-gray-200 p-2 dark:border-gray-700">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="wrap-anywhere">
              <button type="button" className="underline" disabled={busy} onClick={() => openPattern(otherId)}>{other.title}</button>
              {isGlobal && ` · ${scopeLabel(other, subjects)}`}{other.retired_at && ' · Retired'}
            </div>
            {isGlobal && <button type="button" className="underline disabled:opacity-50" disabled={busy}
              aria-label={`Remove link to ${other.title}`} onClick={() => {
                if (window.confirm(`Remove the link to “${other.title}”?`)) void setLink(otherId, false);
              }}>Remove link</button>}
          </div>
          {link.explanation && <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{link.explanation}</p>}
        </li>;
      })}
    </ul> : <p>No confirmed links.</p>}
    {isGlobal && !pattern.retired_at && !!candidates.length && <form aria-label="Confirm Pattern link" onSubmit={async event => {
      event.preventDefault();
      if (!domain || busy) return;
      if (await setLink(domain, true, explanation)) { setDomain(''); setExplanation(''); }
    }}>
      <fieldset disabled={busy} className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor={id}>Domain Pattern</label>
            <select id={id} className={input} value={domain} onChange={event => setDomain(event.target.value)}>
              <option value="">Choose a Domain Pattern</option>
              {candidates.map(item => <option key={item.id} value={item.id}>{item.title} · {subjects.get(item.subject_id)}</option>)}
            </select>
          </div>
          <label>Link explanation<textarea className={input} value={explanation} rows={2} maxLength={1000}
            onChange={event => setExplanation(event.target.value)} /></label>
        </div>
        <button type="submit" className={button} disabled={!domain}>Confirm link</button>
      </fieldset>
    </form>}
  </section>;
}

export default function Patterns({ api, target, openPattern, openRecord, onBusyChange }) {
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
      const message = error.code === '23505' ? 'A Pattern with this title already exists in this scope.'
        : error.code === 'P0001' ? 'This Pattern changed in another session. Cancel the edit and refresh before trying again.'
          : error.code === '22023' && error.message === 'Remove existing Pattern links before changing scope' ? error.message
            : error.code === 'P0002' ? 'A selected Pattern, subject or topic is unavailable.'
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
  const subjects = new Map(catalog?.subjects.map(item => [item.id, item.name]));
  const locked = busy || loading || loadFailure;
  const listing = target == null;
  const matches = catalog?.patterns.filter(item => (includeRetired || !item.retired_at)
    && item.title.toLowerCase().includes(query.trim().toLowerCase())) ?? [];

  return <section aria-label="Patterns" className={`mt-4 space-y-4 ${panel}`}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      {listing ? <h2 className="font-semibold">Patterns</h2>
        : <button type="button" className="underline" disabled={busy || !!editor}
          onClick={() => navigate(null)}>Back to Patterns</button>}
      <div className="flex flex-wrap gap-2">
        {listing && <>
          <button type="button" className={button} disabled={locked || !!editor} onClick={() => navigate('evidence')}>Search evidence</button>
          <button type="button" className={primary} disabled={locked || !!editor}
            onClick={() => { setFeedback(null); setEditor({ id: crypto.randomUUID() }); }}>New Pattern</button>
        </>}
        <button type="button" className={button} disabled={loading || busy || !!editor} aria-label="Refresh Patterns"
          onClick={() => setVersion(value => value + 1)}>Refresh</button>
      </div>
    </header>
    {loading && <p role="status">Loading Patterns…</p>}
    {loadFailure && <p role="alert">Couldn’t load Patterns. Use Refresh to try again.</p>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    {editor && <PatternEditor pattern={editor} catalog={catalog} busy={busy}
      cancel={() => { setFeedback(null); setEditor(null); }} save={draft => void mutate(
        signal => api.savePattern(editor.id, editor.revision, draft, signal), 'Pattern saved.', () => {
          setEditor(null);
          openPattern(editor.id);
        },
      )} />}
    {catalog && listing && !editor && <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1">Find a Pattern<input type="search" className={input} value={query}
          onChange={event => setQuery(event.target.value)} /></label>
        <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={includeRetired}
          onChange={event => setIncludeRetired(event.target.checked)} /> Include retired</label>
      </div>
      {matches.length ? <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {matches.map(item => <li key={item.id} className="space-y-1 py-2">
          <button type="button" className="text-left font-medium underline wrap-anywhere" onClick={() => navigate(item.id)}>{item.title}</button>
          <p>{scopeLabel(item, subjects)}{item.retired_at && ' · Retired'}</p>
          <PatternCounts pattern={item} />
        </li>)}
      </ul> : <p>No matching Patterns.</p>}
    </>}
    {pattern && !editor && <>
      <div className="space-y-2">
        <h2 className="text-lg font-semibold wrap-anywhere">{pattern.title}</h2>
        <p>{scopeLabel(pattern, subjects)}{pattern.topic_id && ` / ${catalog.topics.find(topic => topic.id === pattern.topic_id)?.name}`}
          {pattern.retired_at && ' · Retired'}</p>
        <PatternCounts pattern={pattern} />
        {pattern.shared_cause && <p className="whitespace-pre-wrap wrap-anywhere"><strong>Shared cause</strong> · {pattern.shared_cause}</p>}
        {pattern.rule && <p className="whitespace-pre-wrap wrap-anywhere"><strong>Rule</strong> · {pattern.rule}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={locked}
            onClick={() => { setFeedback(null); setEditor(pattern); }}>Edit Pattern</button>
          <button type="button" className={button} disabled={locked} onClick={() => {
            if (!pattern.retired_at && !window.confirm(`Retire “${pattern.title}”?`)) return;
            void mutate(signal => api.savePattern(pattern.id, pattern.revision,
              { ...pattern, retired_at: !pattern.retired_at }, signal), pattern.retired_at ? 'Pattern restored.' : 'Pattern retired.');
          }}>{pattern.retired_at ? 'Restore Pattern' : 'Retire Pattern'}</button>
        </div>
      </div>
      <PatternLinks key={pattern.id} pattern={pattern} catalog={catalog} subjects={subjects} busy={locked}
        openPattern={navigate} setLink={(domain, linked, explanation) => mutate(
          signal => api.setPatternLink(pattern.id, domain, linked, explanation, signal),
          linked ? 'Pattern link confirmed.' : 'Pattern link removed.',
        )} />
    </>}
    {catalog && target === 'evidence' && <label className="block">Search by Pattern
      <select value="" className={input} onChange={event => navigate(event.target.value)}>
        <option value="">All Patterns</option>
        {catalog.patterns.map(item => <option key={item.id} value={item.id}>
          {item.title} · {scopeLabel(item, subjects)}{item.retired_at ? ' · Retired' : ''}
        </option>)}
      </select>
    </label>}
    {catalog && !editor && (pattern || target === 'evidence') && <PatternEvidence key={pattern ? `${pattern.id}/${pattern.scope}` : 'evidence'}
      api={api} catalog={catalog} pattern={pattern} version={version} openRecord={openRecord} openPattern={navigate} />}
    {!listing && target !== 'evidence' && !pattern && !loading && !loadFailure && <p>Pattern unavailable.</p>}
  </section>;
}
