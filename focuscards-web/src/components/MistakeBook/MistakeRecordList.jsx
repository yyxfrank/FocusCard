import { useTranslation } from "../../locale/languageContext.js";
import { memo, useEffect, useRef, useState } from 'react';
import AcademicContext from './AcademicContext.jsx';
import RecordClassification from './RecordClassification.jsx';
import { RecordSearch } from './RecordOrganization.jsx';
import { imageCaptureTitle } from '../../lib/mistakeBook/records.js';

const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const batchPanel = 'mb-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 text-sm';

const RecordList = memo(function RecordList({ rows, openRecord, busy, selecting, selected, toggleRecord, tutorialRecordId }) {
  return (
    <ol className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
      {rows.map(record => {
        const label = record.captured_text?.trim() || imageCaptureTitle(record);
        return (
          <li key={record.id} className="flex items-center">
            {selecting && <input type="checkbox" className="ml-4 size-4 shrink-0"
              aria-label={`Select ${label.slice(0, 60)}`}
              checked={selected.has(record.id)} onChange={() => toggleRecord(record)}
              disabled={busy || (!selected.has(record.id) && selected.size >= 50)} />}
            <button type="button" data-tour={record.id === tutorialRecordId ? 'captured-record' : undefined}
              onClick={() => openRecord(record.id)} disabled={busy}
              className="flex items-start gap-4 w-full p-4 sm:p-5 text-left rounded-lg hover:bg-blue-50 dark:hover:bg-gray-700">
              <div className="flex-1 min-w-0">
                <p dir="auto" className="line-clamp-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere">
                  {label}
                </p>
                <time className="block mt-2 text-xs text-gray-600 dark:text-gray-400" dateTime={record.captured_at}>
                  {timestamp.format(new Date(record.captured_at))}
                </time>
              </div>
              <span className="rounded-full px-2.5 py-1 bg-blue-50 text-blue-700 dark:bg-gray-700 dark:text-gray-300 text-xs capitalize">
                {record.workflow}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
});

export default function MistakeRecordList({ title, view, api, filters, onSearch, rows, count, hasMore, loading, error, refresh, retry, loadMore, openRecord, openEvidence, busy, onBatchBusy, tutorialRecordId }) {
  const { t } = useTranslation();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Map());
  const [outcomes, setOutcomes] = useState([]);
  const [batchError, setBatchError] = useState('');
  const [changes, setChanges] = useState({});
  const [saving, setSaving] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  function toggleRecord(record) {
    if (selected.size === 1 && selected.has(record.id)) setChanges({});
    setSelected(previous => {
      const next = new Map(previous);
      if (next.has(record.id)) next.delete(record.id);
      else if (next.size < 50 && Number.isInteger(record.revision)) next.set(record.id, record);
      return next;
    });
  }

  function search(next) {
    setSelected(new Map());
    setChanges({});
    setOutcomes([]);
    setBatchError('');
    onSearch(next);
  }

  async function save(action, changes) {
    if (request.current || busy || !selected.size) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    onBatchBusy(true);
    setBatchError('');
    setOutcomes([]);
    try {
      const records = [...selected.values()];
      const results = action === 'classification'
        ? await api.batchClassify(records, changes, controller.signal)
        : action === 'academic'
          ? await api.batchAcademicContext(records, changes, controller.signal)
          : await api.batchArchive(records, action === 'archive', controller.signal);
      const updatedLabel = { classification: 'Updated', academic: 'Academic context updated', archive: 'Archived', restore: 'Restored' }[action];
      const failedLabel = action === 'academic' ? 'Failed — check academic context values' : 'Failed — check classification values';
      if (controller.signal.aborted) return;
      setOutcomes(results.map(result => {
        const record = selected.get(result.id);
        return { ...result, updatedLabel, failedLabel, text: record.captured_text?.trim().slice(0, 80) || imageCaptureTitle(record) };
      }));
      setSelected(new Map());
      setChanges({});
      void refresh();
    } catch (failure) {
      if (controller.signal.aborted) return;
      setBatchError(failure.message === 'Some records are unavailable'
        ? 'Some selected records are unavailable. Refresh the list and select them again.'
        : 'Batch save could not be confirmed. Refresh and check the records before trying again.');
      setSelected(new Map());
      setChanges({});
      void refresh();
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { setSaving(false); onBatchBusy(false); }
    }
  }

  const locked = busy || saving;
  const searchable = view !== 'inbox';
  const filtered = Boolean(filters.text || filters.from || filters.until
    || [filters.kinds, filters.categories, filters.tags].some(values => values?.length));
  return (
    <section className="mt-4" aria-labelledby="mistake-list-title" aria-busy={loading}>
      <div className="flex items-center justify-between mb-3 text-sm">
        <div className="flex items-center gap-2">
          <h2 id="mistake-list-title" className="text-lg font-semibold tracking-tight">{t(title)}</h2>
          {count != null && <span className="rounded-md px-2 py-0.5 text-xs font-mono bg-gray-200 dark:bg-gray-700">{count}</span>}
        </div>
        <button className="flex items-center gap-1.5 py-2 text-gray-600 dark:text-gray-300 hover:underline disabled:opacity-60"
          onClick={refresh} disabled={loading} aria-label={t("Refresh {}", title)}>
          <svg aria-hidden="true" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 3v6h-6M3 21v-6h6M3.5 9a9 9 0 0 1 16-2l1.5 2M3 15l1.5 2a9 9 0 0 0 16-2" />
          </svg>
          {loading && rows.length ? t("Updating…") : t("Refresh")}
        </button>
      </div>
      {searchable && <RecordSearch filters={filters} onApply={search} disabled={locked} />}
      {view === 'all' && <button type="button" className="mb-3 text-sm underline disabled:opacity-50"
        disabled={locked} onClick={openEvidence}>{t("Search related mistakes")}</button>}
      {rows.length > 0 && <div className="mb-3 flex items-center gap-3 text-sm">
        <button type="button" className="underline disabled:opacity-50" disabled={locked}
          aria-pressed={selecting} onClick={() => { setSelecting(!selecting); setSelected(new Map()); setChanges({}); }}>{t("Select records")}</button>
        {selecting && <span>{selected.size} {t("/ 50 selected")}</span>}
      </div>}
      {selecting && selected.size > 0 && <>
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm"
          role="group" aria-label={t("Batch actions")}>
          <button type="button" className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-2 disabled:opacity-50"
            disabled={locked || loading} onClick={() => void save(view === 'archive' ? 'restore' : 'archive')}>
            {view === 'archive' ? t("Restore selected") : t("Archive selected")}
          </button>
          <span>{view === 'archive' ? t("Return selected records to active lists.") : t("Move selected records to Archive.")}</span>
        </div>
        <RecordClassification api={api} batchCount={selected.size} changes={changes} setChanges={setChanges}
          className={batchPanel}
          disabled={locked || loading} save={patch => save('classification', patch)} />
        <AcademicContext api={api} batchCount={selected.size} className={batchPanel}
          disabled={locked || loading} save={draft => save('academic', draft)} />
      </>}
      {batchError && <p role="alert" className="mb-3 text-sm">{t(batchError)}</p>}
      {outcomes.length > 0 && <div role="status" className="mb-3 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm">
        <p className="font-semibold">{t("Batch results")}</p>
        {outcomes.map(({ id, status, text, updatedLabel, failedLabel }) => <p className="mt-1 wrap-anywhere" key={id}>{text} · {
          { updated: updatedLabel, stale: 'Stale — select the refreshed record to retry', failed: failedLabel }[status]
        }</p>)}
      </div>}
      {error && <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-red-50 dark:bg-red-950 p-4 text-sm text-red-800 dark:text-red-200">
        {t(error)}
        <button onClick={retry} className="underline">{t("Retry")}</button>
      </div>}
      {!rows.length && !error && (
        <div role="status" className="text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 px-4 py-10 text-sm text-gray-600 dark:text-gray-400">
          {loading ? t("Loading {}…", title) : title === 'Inbox'
            ? t("Your Inbox is empty. Save a mistake above to see it here.")
            : filtered ? t("No matching records.") : view === 'archive'
              ? t("No archived records.") : t("No active records. Save a mistake above to get started.")}
        </div>
      )}
      {rows.length > 0 && <RecordList rows={rows} openRecord={openRecord} busy={locked} selecting={selecting}
        tutorialRecordId={tutorialRecordId}
        selected={selected} toggleRecord={toggleRecord} />}
      {hasMore && !error && <button className="block mx-auto mt-4 py-2 text-sm hover:underline disabled:opacity-50"
        onClick={loadMore} disabled={loading || locked}>{t("Load more")}</button>}
    </section>
  );
}
