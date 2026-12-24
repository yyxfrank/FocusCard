import { memo } from 'react';

const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const RecordList = memo(function RecordList({ rows, openRecord, busy }) {
  return (
    <ol className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
      {rows.map(record => (
        <li key={record.id}>
          <button type="button" onClick={() => openRecord(record.id)} disabled={busy}
            className="flex items-start gap-4 w-full p-4 sm:p-5 text-left rounded-lg hover:bg-blue-50 dark:hover:bg-gray-700">
            <div className="flex-1 min-w-0">
              <p dir="auto" className="line-clamp-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere">
                {record.captured_text?.trim() || 'Image capture'}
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
      ))}
    </ol>
  );
});

export default function MistakeRecordList({ title, rows, count, hasMore, loading, error, refresh, retry, loadMore, openRecord, busy }) {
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
      {error && <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-red-50 dark:bg-red-950 p-4 text-sm text-red-800 dark:text-red-200">
        {error}
        <button onClick={retry} className="underline">Retry</button>
      </div>}
      {!rows.length && !error && (
        <div role="status" className="text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 px-4 py-10 text-sm text-gray-600 dark:text-gray-400">
          {loading ? `Loading ${title}…` : title === 'Inbox'
            ? 'Your Inbox is empty. Save a mistake above to see it here.'
            : 'No active records. Save a mistake above to get started.'}
        </div>
      )}
      {rows.length > 0 && <RecordList rows={rows} openRecord={openRecord} busy={busy} />}
      {hasMore && !error && <button className="block mx-auto mt-4 py-2 text-sm hover:underline disabled:opacity-50"
        onClick={loadMore} disabled={loading}>Load more</button>}
    </section>
  );
}
