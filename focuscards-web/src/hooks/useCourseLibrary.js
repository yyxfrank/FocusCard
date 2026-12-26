import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMistakeLibraryApi } from '../lib/mistakeBook/library.js';
import { createMistakeFilesApi } from '../lib/mistakeBook/files.js';
import { supabase } from '../lib/supabase.js';

function message(error, fallback) {
  if (error.code === '23503' && [
    'Unlink this document from all mistakes before deleting it.',
    'This PDF is cited in an occurrence or its diagnosis history. Archive it to keep the citation.',
  ].includes(error.message)) return error.message;
  if (error.code === '23503') return 'This item still has dependent folders, records, or source notes.';
  if (error.code === '23505') return 'An item with this name or locator already exists.';
  if (error.code === '54000') return 'File quota or pending upload limit reached.';
  if (error.code === '40001') return 'This item changed. Reload the panel and retry.';
  if (error.message === 'File reservation expired') return 'This upload expired. Cancel it and add the document again.';
  return error instanceof Error ? error.message : fallback;
}

export function useCourseLibrary(userId, recordId) {
  const api = useMemo(() => createMistakeLibraryApi(supabase, userId), [userId]);
  const files = useMemo(() => createMistakeFilesApi(supabase, userId), [userId]);
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(null);

  const load = useCallback(async (signal, reconcile) => {
    const [catalog, sources] = await Promise.all([api.catalog(signal), recordId ? api.sources(recordId, signal) : null]);
    let refresh = false;
    if (reconcile && !recordId) {
      for (const doc of catalog.documents.filter(item => item.state === 'pending' || item.state === 'deleting')) {
        try {
          const result = await files.recover(doc.file_id, signal);
          refresh ||= result.state !== doc.state;
        } catch { signal.throwIfAborted(); }
      }
    }
    const current = refresh ? await api.catalog(signal) : catalog;
    signal.throwIfAborted();
    setData({ catalog: current, sources });
  }, [api, files, recordId]);

  const run = useCallback(async (work, fallback = 'Could not save this change.') => {
    if (request.current) return false;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setBusy(true);
    setFailure(null);
    try {
      if (work) await work(signal);
      await load(signal, !work);
      return true;
    } catch (error) {
      if (!signal.aborted) {
        setFailure(message(error, fallback));
        if (work) try { await load(signal); } catch { /* Preserve the original error. */ }
      }
      return false;
    } finally {
      if (request.current === controller) request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }, [load]);

  const reload = useCallback(() => run(null, 'Could not load the course library.'), [run]);
  useEffect(() => {
    void reload();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [reload]);

  return { api, files, data, failure, busy, run, reload };
}
