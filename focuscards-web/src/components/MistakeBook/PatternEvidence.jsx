import { useTranslation } from "../../locale/languageContext.js";
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { imageCaptureTitle, localBoundary, splitTags } from '../../lib/mistakeBook/records.js';
import { errorCategories, recordTypes } from './classificationOptions.js';
import { DiagnosisText } from './Occurrences.jsx';

const input = 'mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-900';
const button = 'rounded-md border border-gray-300 px-3 py-1.5 disabled:opacity-50 dark:border-gray-600';
const emptyPage = { rows: [], count: 0, total: 0, hasMore: false };

function EvidenceFilters({ catalog, onApply }) {
  const { t } = useTranslation();
  const id = useId();
  const [year, setYear] = useState('');
  const [course, setCourse] = useState('');
  const [error, setError] = useState('');
  const courses = catalog.courses.filter(item => !year || item.year_id === year);
  const selects = [
    ['category', 'Error category', errorCategories], ['kind', 'Type', recordTypes],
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
      text: form.get('text').trim(), from: localBoundary(start), until: localBoundary(end, true),
      year: year || null, course: course || null,
      category: form.get('category') || null, kind: form.get('kind') || null, tags: splitTags(form.get('tags')),
    });
  }

  return <form onSubmit={apply} aria-label={t("Mistake search")} className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="sm:col-span-2">{t("Search mistakes")}<input type="search" className={input} name="text" maxLength={300} />
      </label>
    </div>
    <details>
      <summary className="cursor-pointer">{t("Filters")}</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label>{t("Start date")}<input type="date" className={input} name="start" /></label>
        <label>{t("End date")}<input type="date" className={input} name="end" /></label>
        <div>
          <label htmlFor={`${id}-year`}>{t("Academic Year")}</label>
          <select id={`${id}-year`} name="year" className={input} value={year} onChange={event => {
            const next = event.target.value;
            setYear(next);
            if (course && catalog.courses.find(item => item.id === course)?.year_id !== next) setCourse('');
          }}>
            <option value="">{t("Any")}</option>
            {catalog.years.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-course`}>{t("Course")}</label>
          <select id={`${id}-course`} name="course" className={input} value={course} onChange={event => setCourse(event.target.value)}>
            <option value="">{t("Any")}</option>
            {courses.map(item => <option key={item.id} value={item.id}>{item.year} / {item.name}</option>)}
          </select>
        </div>
        {selects.map(([name, label, options]) => <div key={name}>
          <label htmlFor={`${id}-${name}`}>{t(label)}</label>
          <select id={`${id}-${name}`} name={name} className={input}>
            <option value="">{t("Any")}</option>
            {options.map(item => <option key={item.id} value={item.id}>{t(item.name)}</option>)}
          </select>
        </div>)}
        <label>{t("Tags (one per line)")}<textarea className={input} name="tags" rows={2} /></label>
      </div>
    </details>
    <div className="flex gap-2">
      <button type="submit" className="rounded-md bg-blue-600 px-3 py-1.5 text-white">{t("Search")}</button>
      <button type="reset" className={button} onClick={() => { setYear(''); setCourse(''); setError(''); onApply({}); }}>{t("Clear search")}</button>
    </div>
    {error && <p role="alert">{t(error)}</p>}
  </form>;
}

function EvidenceResults({ rows, openRecord, openPattern }) {
  const { t } = useTranslation();
  const records = new Map();
  for (const row of rows) {
    if (!records.has(row.record_id)) records.set(row.record_id, []);
    records.get(row.record_id).push(row);
  }

  return <ul aria-label={t("Matching records")} className="space-y-2">
    {[...records].map(([id, occurrences]) => {
      const [record] = occurrences;
      const title = record.question_source || record.captured_text || imageCaptureTitle(record);
      return <li key={id} className="rounded-md border border-gray-200 p-3 dark:border-gray-700">
        <details>
          <summary className="cursor-pointer wrap-anywhere">
            <span className="font-medium">{title}</span>
            {record.archived_at && t(" · Archived")}
            {' · '}{occurrences.length} {occurrences.length === 1 ? t("mistake instance") : t("mistake instances")}
          </summary>
          <div className="mt-2 space-y-2">
            <p className="whitespace-pre-wrap wrap-anywhere">{record.captured_text}</p>
            <button type="button" className="underline" onClick={() => openRecord(id)}>{t("Open original record")}</button>
            <ul aria-label={t("Matching mistake instances")} className="space-y-2">
              {occurrences.map(row => <li key={row.id} className="space-y-2 rounded-md border border-gray-200 p-2 dark:border-gray-700">
                <div className="flex flex-wrap gap-x-2 text-gray-600 dark:text-gray-300">
                  <time dateTime={row.observed_at}>{new Date(row.observed_at).toLocaleDateString()}</time>
                  {row.year && <span>{t("Academic Year ·")} {row.year}</span>}
                  {row.course && <span>{t("Course ·")} {row.course}</span>}
                </div>
                <p>{t("Primary Pattern:")} <button type="button" className="underline" onClick={() => openPattern(row.pattern_id)}>{row.pattern_title}</button></p>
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
  const { t } = useTranslation();
  const [search, setSearch] = useState({});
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
      const next = await api.searchPatternEvidence(patternId, search, cursor, controller.signal);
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

  return <section aria-label={t("Related mistakes")} aria-busy={loading} className="space-y-3">
    <h2 className="font-semibold">{pattern ? t("Related mistakes") : t("Search related mistakes")}</h2>
    <EvidenceFilters catalog={catalog} onApply={setSearch} />
    {failure && <p role="alert">{t("Couldn’t load related mistakes.")} <button type="button" className="underline"
      onClick={() => void load(failure.cursor)}>{t("Retry")}</button></p>}
    {loading ? <p role="status">{t("Loading related mistakes…")}</p>
      : !failure && <p role="status">{t(page.total === 1 ? "{} confirmed direct mistake" : "{} confirmed direct mistakes", page.total)}
        {' · '}{t(page.count === 1 ? "{} matching mistake instance" : "{} matching mistake instances", page.count)}</p>}
    {!!page.rows.length && <EvidenceResults rows={page.rows} openRecord={openRecord} openPattern={openPattern} />}
    {page.hasMore && <button type="button" className={button} disabled={loading}
      onClick={() => void load(page.rows.at(-1))}>{t("Load more mistakes")}</button>}
  </section>;
}
