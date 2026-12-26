import { memo, useEffect, useRef, useState } from 'react';
import RecordClassification from './RecordClassification.jsx';
import { RecordSearch } from './RecordOrganization.jsx';
import { imageCaptureTitle } from '../../lib/mistakeBook/records.js';

function useRecordLabels(api, enabled) {
  const [labels, setLabels] = useState(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    api.taxonomy(controller.signal).then(value => {
      if (!controller.signal.aborted) setLabels(value);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [api, enabled, retry]);
  return { labels, error, retry: () => { setError(false); setRetry(value => value + 1); } };
}

const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const RecordList = memo(function RecordList({ rows, openRecord, busy, selecting, selected, toggleRecord }) {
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
            <button type="button" onClick={() => openRecord(record.id)} disabled={busy}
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

export default function MistakeRecordList({ title, view, api, filters, onSearch, rows, count, hasMore, loading, error, refresh, retry, loadMore, openRecord, busy, onBatchBusy }) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Map());
  const [outcomes, setOutcomes] = useState([]);
  const [batchError, setBatchError] = useState('');
  const [changes, setChanges] = useState({});
  const [saving, setSaving] = useState(false);
  const request = useRef(null);
  const taxonomy = useRecordLabels(api, view !== 'inbox');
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
        : await api.batchArchive(records, action === 'archive', controller.signal);
      const updatedLabel = { classification: 'Updated', archive: 'Archived', restore: 'Restored' }[action];
      if (controller.signal.aborted) return;
      setOutcomes(results.map(result => {
        const record = selected.get(result.id);
        return { ...result, updatedLabel, text: record.captured_text?.trim().slice(0, 80) || imageCaptureTitle(record) };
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

  async function createLabel(name, subjectId) {
    if (request.current || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    onBatchBusy(true);
    setBatchError('');
    try {
      const label = await api.createLabel(name, subjectId, controller.signal);
      if (!controller.signal.aborted) {
        if (view !== 'inbox') taxonomy.retry();
        return label;
      }
    } catch (error) {
      if (!controller.signal.aborted) setBatchError(error.code === '23505'
        ? 'A label with this name already exists.' : 'Couldn’t create the label. Try again.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { setSaving(false); onBatchBusy(false); }
    }
  }

  const locked = busy || saving;
  const searchable = view !== 'inbox';
  const filtered = Boolean(filters.text || filters.from || filters.until
    || [filters.subjects, filters.topics, filters.kinds, filters.errorTypes, filters.tags].some(values => values?.length));
  return (
    <section className="mt-4" aria-labelledby="mistake-list-title" aria-busy={loading}>
      <div className="flex items-center justify-between mb-3 text-sm">
        <div className="flex items-center gap-2">
          <h2 id="mistake-list-title" className="text-lg font-semibold tracking-tight">{title}</h2>
          {count != null && <span className="rounded-md px-2 py-0.5 text-xs font-mono bg-gray-200 dark:bg-gray-700">{count}</span>}
        </div>
        <button className="flex items-center gap-1.5 py-2 text-gray-600 dark:text-gray-300 hover:underline disabled:opacity-60"
          onClick={refresh} disabled={loading} aria-label={`Refresh ${title}`}>
          <svg aria-hidden="true" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 3v6h-6M3 21v-6h6M3.5 9a9 9 0 0 1 16-2l1.5 2M3 15l1.5 2a9 9 0 0 0 16-2" />
          </svg>
          {loading && rows.length ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      {searchable && <RecordSearch filters={filters} onApply={search} taxonomy={taxonomy} disabled={locked} />}
      {rows.length > 0 && <div className="mb-3 flex items-center gap-3 text-sm">
        <button type="button" className="underline disabled:opacity-50" disabled={locked}
          aria-pressed={selecting} onClick={() => { setSelecting(!selecting); setSelected(new Map()); setChanges({}); }}>
          Select records
        </button>
        {selecting && <span>{selected.size} / 50 selected</span>}
      </div>}
      {selecting && selected.size > 0 && <>
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm"
          role="group" aria-label="Batch actions">
          <button type="button" className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-2 disabled:opacity-50"
            disabled={locked || loading} onClick={() => void save(view === 'archive' ? 'restore' : 'archive')}>
            {view === 'archive' ? 'Restore selected' : 'Archive selected'}
          </button>
          <span>{view === 'archive' ? 'Return selected records to active lists.' : 'Move selected records to Archive.'}</span>
        </div>
        <RecordClassification api={api} batchCount={selected.size} changes={changes} setChanges={setChanges}
          createLabel={createLabel} className="mb-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 text-sm"
          disabled={locked || loading} save={patch => save('classification', patch)} />
      </>}
      {batchError && <p role="alert" className="mb-3 text-sm">{batchError}</p>}
      {outcomes.length > 0 && <div role="status" className="mb-3 rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-sm">
        <p className="font-semibold">Batch results</p>
        {outcomes.map(({ id, status, text, updatedLabel }) => <p className="mt-1 wrap-anywhere" key={id}>{text} · {
          { updated: updatedLabel, stale: 'Stale — select the refreshed record to retry', failed: 'Failed — check classification values and subject/topic pairing' }[status]
        }</p>)}
      </div>}
      {error && <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-red-50 dark:bg-red-950 p-4 text-sm text-red-800 dark:text-red-200">
        {error}
        <button onClick={retry} className="underline">Retry</button>
      </div>}
      {!rows.length && !error && (
        <div role="status" className="text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 px-4 py-10 text-sm text-gray-600 dark:text-gray-400">
          {loading ? `Loading ${title}…` : title === 'Inbox'
            ? 'Your Inbox is empty. Save a mistake above to see it here.'
            : filtered ? 'No matching records.' : view === 'archive'
              ? 'No archived records.' : 'No active records. Save a mistake above to get started.'}
        </div>
      )}
      {rows.length > 0 && <RecordList rows={rows} openRecord={openRecord} busy={locked} selecting={selecting}
        selected={selected} toggleRecord={toggleRecord} />}
      {hasMore && !error && <button className="block mx-auto mt-4 py-2 text-sm hover:underline disabled:opacity-50"
        onClick={loadMore} disabled={loading || locked}>Load more</button>}
    </section>
  );
}
