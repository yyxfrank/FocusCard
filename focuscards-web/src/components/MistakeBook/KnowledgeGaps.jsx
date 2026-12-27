import { useTranslation } from "../../locale/languageContext.js";
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { imageCaptureTitle, localBoundary } from '../../lib/mistakeBook/records.js';
import { errorCategories, recordTypes } from './classificationOptions.js';
import { DiagnosisText } from './Occurrences.jsx';

const input = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-900';
const button = 'rounded-md border border-gray-300 px-3 py-1.5 disabled:opacity-50 dark:border-gray-600';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50';
const panel = 'rounded-xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-700 dark:bg-gray-800';
const workflowNames = { inbox: 'Inbox', analysing: 'Analysing', complete: 'Complete' };
const emptyDraft = { text: '', start: '', end: '', year: '', course: '', tag: '', kind: '', category: '' };
const emptyPage = { rows: [], count: 0, hasMore: false };

function contextText(names, unassigned) {
  const values = [...names];
  if (unassigned) values.push('Unassigned');
  return values.length ? values.join(', ') : 'Unassigned';
}

function GapFilters({ catalog, draft, setDraft, showTag, onApply, onClear, disabled }) {
  const { t } = useTranslation();
  const id = useId();
  const [error, setError] = useState('');
  const courses = catalog.courses.filter(item => !draft.year || item.year_id === draft.year);
  const selects = [
    ['kind', 'Type', recordTypes], ['category', 'Error Category', errorCategories],
  ];

  function change(key, value) {
    setError('');
    setDraft(previous => {
      const next = { ...previous, [key]: value };
      if (key === 'year') {
        const selected = catalog.courses.find(item => item.id === previous.course);
        if (selected && selected.year_id !== value) next.course = '';
      }
      return next;
    });
  }

  function apply(event) {
    event.preventDefault();
    if (draft.start && draft.end && draft.start > draft.end) {
      setError('End date must be on or after the start date.');
      return;
    }
    setError('');
    onApply({
      text: draft.text.trim(), from: localBoundary(draft.start), until: localBoundary(draft.end, true),
      year: draft.year || null, course: draft.course || null, tag: showTag ? draft.tag || null : null,
      kind: draft.kind || null, category: draft.category || null,
    });
  }

  return <form onSubmit={apply} aria-label={t("Knowledge Gap filters")} className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="sm:col-span-2">{t("Search records")}<input type="search" className={input} value={draft.text} maxLength={300}
          onChange={event => change('text', event.target.value)} />
      </label>
    </div>
    <details>
      <summary className="cursor-pointer">{t("Filters")}</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label>{t("Start date")}<input type="date" className={input} value={draft.start}
          onChange={event => change('start', event.target.value)} /></label>
        <label>{t("End date")}<input type="date" className={input} value={draft.end}
          onChange={event => change('end', event.target.value)} /></label>
        <div>
          <label htmlFor={`${id}-year`}>{t("Academic Year")}</label>
          <select id={`${id}-year`} className={input} value={draft.year}
            onChange={event => change('year', event.target.value)}>
            <option value="">{t("Any")}</option>
            {catalog.years.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-course`}>{t("Course")}</label>
          <select id={`${id}-course`} className={input} value={draft.course}
            onChange={event => change('course', event.target.value)}>
            <option value="">{t("Any")}</option>
            {courses.map(item => <option key={item.id} value={item.id}>{item.year} / {item.name}</option>)}
          </select>
        </div>
        {showTag && <div>
          <label htmlFor={`${id}-tag`}>{t("Tag")}</label>
          <select id={`${id}-tag`} className={input} value={draft.tag}
            onChange={event => change('tag', event.target.value)}>
            <option value="">{t("Any")}</option>
            {catalog.tags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
          </select>
        </div>}
        {selects.map(([name, label, options]) => <div key={name}>
          <label htmlFor={`${id}-${name}`}>{t(label)}</label>
          <select id={`${id}-${name}`} className={input} value={draft[name]}
            onChange={event => change(name, event.target.value)}>
            <option value="">{t("Any")}</option>
            {options.map(item => <option key={item.id} value={item.id}>{t(item.name)}</option>)}
          </select>
        </div>)}
      </div>
    </details>
    <div className="flex gap-2">
      <button type="submit" className={primary} disabled={disabled}>{t("Search")}</button>
      <button type="button" className={button} disabled={disabled} onClick={() => { setError(''); onClear(); }}>{t("Clear search")}</button>
    </div>
    {error && <p role="alert">{t(error)}</p>}
  </form>;
}

function GapOverview({ api, openGap }) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState(null);
  const [filters, setFilters] = useState({});
  const [draft, setDraft] = useState(emptyDraft);
  const [includeSingle, setIncludeSingle] = useState(false);
  const [sort, setSort] = useState('count');
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailure(null);
    api.knowledgeGaps(filters, controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, filters, version]);

  const gaps = (catalog?.gaps ?? []).filter(gap => includeSingle || gap.status === 'repeated');
  const sorted = [...gaps].sort((left, right) => {
    if (sort === 'alpha') return left.tag.localeCompare(right.tag);
    if (sort === 'recent') {
      return new Date(right.latest_captured_at) - new Date(left.latest_captured_at)
        || left.tag.localeCompare(right.tag);
    }
    return right.record_count - left.record_count || left.tag.localeCompare(right.tag);
  });

  return <section aria-label={t("Knowledge Gaps")} className={`mt-4 space-y-4 ${panel}`}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{t("Knowledge Gaps")}</h2>
      <button type="button" className={button} disabled={loading} aria-label={t("Refresh Knowledge Gaps")}
        onClick={() => setVersion(value => value + 1)}>{t("Refresh")}</button>
    </header>
    {failure && <p role="alert">{t("Couldn’t load Knowledge Gaps.")} <button type="button" className="underline"
      onClick={() => setVersion(value => value + 1)}>{t("Retry")}</button></p>}
    {!catalog && loading && <p role="status">{t("Loading Knowledge Gaps…")}</p>}
    {catalog && <>
      <GapFilters catalog={catalog} draft={draft} setDraft={setDraft} showTag disabled={loading}
        onApply={setFilters} onClear={() => { setDraft(emptyDraft); setFilters({}); }} />
      <div className="flex flex-wrap items-end gap-4">
        <label>{t("Sort by")}<select className={`${input} min-w-40`} value={sort} onChange={event => setSort(event.target.value)}>
            <option value="count">{t("Highest record count")}</option>
            <option value="recent">{t("Most recently encountered")}</option>
            <option value="alpha">{t("Alphabetical")}</option>
          </select>
        </label>
        <label className="flex items-center gap-2 py-2">
          <input type="checkbox" checked={includeSingle} onChange={event => setIncludeSingle(event.target.checked)} />{t("Include single")}</label>
      </div>
      {loading && <p role="status">{t("Updating Knowledge Gaps…")}</p>}
      {!loading && sorted.length > 0 && <ul aria-label={t("Knowledge Gaps")} className="divide-y divide-gray-200 dark:divide-gray-700">
        {sorted.map(gap => <li key={gap.tag} className="space-y-1 py-2">
          <button type="button" className="text-left font-medium underline wrap-anywhere"
            onClick={() => openGap(gap.tag)}>{gap.tag}</button>
          <dl className="flex flex-wrap gap-x-5 gap-y-2">
            <div><dt className="text-gray-600 dark:text-gray-300">{t("Records")}</dt><dd className="font-medium">{gap.record_count}</dd></div>
            <div><dt className="text-gray-600 dark:text-gray-300">{t("Status")}</dt>
              <dd className="font-medium">{gap.status === 'repeated' ? t("Repeated") : t("Single")}</dd></div>
            <div><dt className="text-gray-600 dark:text-gray-300">{t("Most recent")}</dt>
              <dd><time dateTime={gap.latest_captured_at}>{new Date(gap.latest_captured_at).toLocaleDateString()}</time></dd></div>
            <div><dt className="text-gray-600 dark:text-gray-300">{t("Academic Years")}</dt>
              <dd>{contextText(gap.years, gap.has_unassigned_year)}</dd></div>
            <div><dt className="text-gray-600 dark:text-gray-300">{t("Courses")}</dt>
              <dd>{contextText(gap.courses, gap.has_unassigned_course)}</dd></div>
          </dl>
        </li>)}
      </ul>}
      {!loading && sorted.length === 0 && <p>{includeSingle
        ? t("No Knowledge Gaps match these filters.")
        : t("No repeated Knowledge Gaps match these filters.")}</p>}
    </>}
  </section>;
}

function GapDetail({ api, tag, openGap, openRecord }) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState(null);
  const [filters, setFilters] = useState({});
  const [draft, setDraft] = useState(emptyDraft);
  const [page, setPage] = useState(emptyPage);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(null);
  const [catalogFailure, setCatalogFailure] = useState(false);
  const request = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setCatalogFailure(false);
    api.knowledgeGaps({}, controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(() => {
      if (!controller.signal.aborted) setCatalogFailure(true);
    });
    return () => controller.abort();
  }, [api, version]);

  const load = useCallback(async (cursor = null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailure(null);
    try {
      const next = await api.searchKnowledgeGap(tag, filters, cursor, controller.signal);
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
  }, [api, tag, filters]);

  useEffect(() => {
    setPage(emptyPage);
    void load();
    return () => request.current?.abort();
  }, [load, version]);

  const countLabel = `${page.count} ${page.count === 1 ? 'record' : 'records'} affected${
    page.count >= 2 ? ' · Repeated' : page.count === 1 ? ' · Single' : ''}`;

  return <section aria-label={t("Knowledge Gaps")} className={`mt-4 space-y-4 ${panel}`}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="underline" onClick={() => openGap(null)}>{t("Back to Knowledge Gaps")}</button>
      <button type="button" className={button} disabled={loading} aria-label={t("Refresh Knowledge Gap")}
        onClick={() => setVersion(value => value + 1)}>{t("Refresh")}</button>
    </header>
    <h2 className="text-lg font-semibold wrap-anywhere">{tag}</h2>
    {catalogFailure && <p role="alert">{t("Couldn’t load Knowledge Gap filters.")} <button type="button" className="underline"
      onClick={() => setVersion(value => value + 1)}>{t("Retry")}</button></p>}
    {catalog && <GapFilters catalog={catalog} draft={draft} setDraft={setDraft} showTag={false} disabled={loading}
      onApply={setFilters} onClear={() => { setDraft(emptyDraft); setFilters({}); }} />}
    {failure ? <p role="alert">{t("Couldn’t load Knowledge Gap records.")} <button type="button" className="underline"
      onClick={() => void load(failure.cursor)}>{t("Retry")}</button></p>
      : <p role="status" aria-busy={loading}>{loading ? t("Loading Knowledge Gap records…") : t(countLabel)}</p>}
    {!!page.rows.length && <ul aria-label={t("Knowledge Gap records")} className="space-y-2">
      {page.rows.map(record => {
        const title = record.question_source || record.captured_text || imageCaptureTitle(record);
        const workflow = workflowNames[record.workflow] ?? record.workflow;
        return <li key={record.id} className="rounded-md border border-gray-200 p-3 dark:border-gray-700">
          <details>
            <summary className="cursor-pointer wrap-anywhere">
              <span className="font-medium">{title}</span>
              {record.archived_at && t(" · Archived")}
              {' · '}{t(workflow)}
              {' · '}{record.occurrences.length} {record.occurrences.length === 1 ? 'occurrence' : 'occurrences'}
            </summary>
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap gap-x-2 text-gray-600 dark:text-gray-300">
                <time dateTime={record.captured_at}>{t("Captured")} {new Date(record.captured_at).toLocaleDateString()}</time>
                <span>{t("Workflow ·")} {t(workflow)}</span>
                <span>{t("Academic Year ·")} {record.year ?? t("Unassigned")}</span>
                <span>{t("Course ·")} {record.course ?? t("Unassigned")}</span>
                {record.archived_at && <span>{t("Archived")}</span>}
              </div>
              {record.tags?.length > 0 && <p>{t("Tags ·")} {record.tags.join(', ')}</p>}
              {record.captured_text && <p className="whitespace-pre-wrap wrap-anywhere">{record.captured_text}</p>}
              {record.question_source && record.question_source !== record.captured_text
                && <p className="whitespace-pre-wrap wrap-anywhere"><strong>{t("Question source")}</strong> · {record.question_source}</p>}
              {record.source_text && <p className="whitespace-pre-wrap wrap-anywhere"><strong>{t("Source")}</strong> · {record.source_text}</p>}
              <button type="button" className="underline" onClick={() => openRecord(record.id)}>{t("Open original record")}</button>
              {record.occurrences.length > 0 ? <ul aria-label={t("Record occurrences")} className="space-y-2">
                {record.occurrences.map(occurrence => <li key={occurrence.id}
                  className="space-y-2 rounded-md border border-gray-200 p-2 dark:border-gray-700">
                  <div className="flex flex-wrap items-center gap-2 text-gray-600 dark:text-gray-300">
                    {occurrence.pattern_title && <span>{t("Primary Pattern:")} {occurrence.pattern_title}</span>}
                    {occurrence.matches_filter && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700 dark:bg-gray-700 dark:text-gray-300">{t("Matched filter")}</span>}
                  </div>
                  <DiagnosisText item={occurrence} />
                </li>)}
              </ul> : <p>{t("No occurrences yet.")}</p>}
            </div>
          </details>
        </li>;
      })}
    </ul>}
    {page.hasMore && <button type="button" className={button} disabled={loading}
      onClick={() => void load(page.rows.at(-1))}>{t("Load more records")}</button>}
  </section>;
}

export default function KnowledgeGaps({ api, target, openGap, openRecord }) {
  return target
    ? <GapDetail key={target} api={api} tag={target} openGap={openGap} openRecord={openRecord} />
    : <GapOverview api={api} openGap={openGap} />;
}
