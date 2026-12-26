import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { imageCaptureTitle, localBoundary, splitTags } from '../../lib/mistakeBook/records.js';
import { errorCategories, recordTypes } from './classificationOptions.js';
import { DiagnosisText } from './Occurrences.jsx';

const input = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-900';
const button = 'rounded-md border border-gray-300 px-3 py-1.5 disabled:opacity-50 dark:border-gray-600';
const emptyPage = { rows: [], count: 0, hasMore: false };

function EvidenceFilters({ catalog, allowLinked, onApply }) {
  const id = useId();
  const [subject, setSubject] = useState('');
  const [error, setError] = useState('');
  const topics = catalog.topics.filter(topic => !subject || topic.subject_id === subject);
  const selects = [
    ['course', 'Course', catalog.courses.map(course => ({ id: course.id, name: `${course.year} / ${course.name}` }))],
    ['topic', 'Topic', topics], ['category', 'Error category', errorCategories], ['kind', 'Type', recordTypes],
  ];

  function apply(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const start = form.get('start');
    const end = form.get('end');
    if (start && end && start > end) {
      setError('End date must be on or after the start date.');
      return;
    }
    setError('');
    onApply({
      group: form.get('group') ?? 'all',
      filters: {
        text: form.get('text').trim(), from: localBoundary(start), until: localBoundary(end, true),
        subject: subject || null, topic: form.get('topic') || null, course: form.get('course') || null,
        category: form.get('category') || null, kind: form.get('kind') || null, tags: splitTags(form.get('tags')),
      },
    });
  }

  return <form onSubmit={apply} aria-label="Evidence search" className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="sm:col-span-2">Search evidence
        <input type="search" className={input} name="text" maxLength={300} />
      </label>
      {allowLinked && <div>
        <label htmlFor={`${id}-group`}>Evidence type</label>
        <select id={`${id}-group`} className={input} name="group">
          <option value="all">Direct and linked</option><option value="direct">Direct</option><option value="linked">Linked</option>
        </select>
      </div>}
    </div>
    <details>
      <summary className="cursor-pointer">Evidence filters</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label>Occurrence start date<input type="date" className={input} name="start" /></label>
        <label>Occurrence end date<input type="date" className={input} name="end" /></label>
        <div>
          <label htmlFor={`${id}-subject`}>Subject</label>
          <select id={`${id}-subject`} className={input} value={subject} onChange={event => setSubject(event.target.value)}>
            <option value="">Any subject</option>
            {catalog.subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        {selects.map(([name, label, options]) => <div key={name === 'topic' ? `topic/${subject}` : name}>
          <label htmlFor={`${id}-${name}`}>{label}</label>
          <select id={`${id}-${name}`} name={name} className={input}>
            <option value="">Any</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>)}
        <label>Tags (one per line)<textarea className={input} name="tags" rows={2} /></label>
      </div>
    </details>
    <div className="flex gap-2">
      <button type="submit" className="rounded-md bg-blue-600 px-3 py-1.5 text-white">Search</button>
      <button type="reset" className={button} onClick={() => { setSubject(''); setError(''); onApply({ group: 'all', filters: {} }); }}>
        Clear search
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function EvidenceResults({ rows, openRecord, openPattern }) {
  const records = new Map();
  for (const row of rows) {
    if (!records.has(row.record_id)) records.set(row.record_id, []);
    records.get(row.record_id).push(row);
  }

  return <ul aria-label="Evidence records" className="space-y-2">
    {[...records].map(([id, occurrences]) => {
      const [record] = occurrences;
      const title = record.question_source || record.captured_text || imageCaptureTitle(record);
      return <li key={id} className="rounded-md border border-gray-200 p-3 dark:border-gray-700">
        <details>
          <summary className="cursor-pointer wrap-anywhere">
            <span className="font-medium">{title}</span>
            {record.archived_at && ' · Archived'}
            {' · '}{occurrences.length} {occurrences.length === 1 ? 'occurrence' : 'occurrences'}
          </summary>
          <div className="mt-2 space-y-2">
            <p className="whitespace-pre-wrap wrap-anywhere">{record.captured_text}</p>
            <button type="button" className="underline" onClick={() => openRecord(id)}>Open original record</button>
            <ul aria-label="Matching occurrences" className="space-y-2">
              {occurrences.map(row => <li key={row.id} className="space-y-2 rounded-md border border-gray-200 p-2 dark:border-gray-700">
                <div className="flex flex-wrap gap-x-2 text-gray-600 dark:text-gray-300">
                  <span>{row.linked ? 'Linked' : 'Direct'}</span>
                  <time dateTime={row.observed_at}>{new Date(row.observed_at).toLocaleDateString()}</time>
                  {row.domain && <span>Domain · {row.domain}</span>}
                  {row.record_subject && row.record_subject !== row.domain && <span>Subject · {row.record_subject}</span>}
                  {row.course && <span>Course · {row.course}</span>}
                </div>
                <p>Primary Pattern: <button type="button" className="underline" onClick={() => openPattern(row.pattern_id)}>{row.pattern_title}</button></p>
                <DiagnosisText item={row} />
              </li>)}
            </ul>
          </div>
        </details>
      </li>;
    })}
  </ul>;
}

export default function PatternEvidence({ api, pattern, catalog, version, openRecord, openPattern }) {
  const [search, setSearch] = useState({ group: 'all', filters: {} });
  const [page, setPage] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(null);
  const request = useRef(null);
  const patternId = pattern?.id ?? null;

  const load = useCallback(async (cursor = null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailure(null);
    try {
      const next = await api.searchPatternEvidence(patternId, search.group, search.filters, cursor, controller.signal);
      if (controller.signal.aborted) return;
      setPage(previous => {
        if (!cursor) return next;
        const loaded = new Set(previous.rows.map(row => row.id));
        return { ...next, rows: [...previous.rows, ...next.rows.filter(row => !loaded.has(row.id))] };
      });
    } catch {
      if (!controller.signal.aborted) setFailure({ cursor });
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [api, patternId, search]);

  useEffect(() => {
    setPage(emptyPage);
    void load();
    return () => request.current?.abort();
  }, [load, version]);

  return <section aria-label="Pattern evidence" aria-busy={loading} className="space-y-3">
    <h2 className="font-semibold">{pattern ? 'Evidence' : 'Search confirmed evidence'}</h2>
    <EvidenceFilters catalog={catalog} allowLinked={pattern?.scope === 'global'} onApply={setSearch} />
    {failure && <p role="alert">Couldn’t load evidence. <button type="button" className="underline"
      onClick={() => void load(failure.cursor)}>Retry</button></p>}
    {loading ? <p role="status">Loading evidence…</p>
      : !failure && <p role="status">{page.count} matching {page.count === 1 ? 'occurrence' : 'occurrences'}</p>}
    {!!page.rows.length && <EvidenceResults rows={page.rows} openRecord={openRecord} openPattern={openPattern} />}
    {page.hasMore && <button type="button" className={button} disabled={loading}
      onClick={() => void load(page.rows.at(-1))}>Load more evidence</button>}
  </section>;
}
