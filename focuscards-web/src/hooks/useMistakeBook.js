import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMistakeCapture } from './useMistakeCapture.js';
import { createMistakeFilesApi } from '../lib/mistakeBook/files.js';
import { createMistakeRecordsApi } from '../lib/mistakeBook/records.js';
import { supabase } from '../lib/supabase.js';

function failureMessage(error, fallback) {
  if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(error?.code)) {
    return 'Mistake Book is unavailable. Ask the administrator to check the database migrations.';
  }
  return fallback;
}

const emptyPage = { rows: [], count: null, hasMore: false };

function useRecordList(api, view, visible, filters) {
  const [page, setPage] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(null);
  const request = useRef(null);

  const load = useCallback(async (cursor = null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailure(null);
    try {
      const next = view === 'inbox'
        ? await api.list(view, cursor, controller.signal)
        : await api.search(view, filters, cursor, controller.signal);
      if (controller.signal.aborted) return;
      setPage(previous => cursor
        ? { ...previous, rows: [...previous.rows, ...next.rows], hasMore: next.hasMore }
        : next);
    } catch (error) {
      if (!controller.signal.aborted) {
        const name = view === 'inbox' ? 'Inbox' : 'records';
        setFailure({ cursor, message: failureMessage(error, `Couldn’t load your ${name}. Check your connection and retry.`) });
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [api, view, filters]);

  useEffect(() => {
    if (!visible) return;
    const refresh = () => { void load(); };
    setPage(emptyPage);
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      request.current?.abort();
    };
  }, [load, visible]);

  function onSaved(record) {
    if (view !== 'inbox') { void load(); return; }
    // Keep the acknowledged row visible even if the follow-up read fails.
    setPage(previous => {
      if (previous.rows.some(row => row.id === record.id)) return previous;
      return { ...previous, rows: [record, ...previous.rows],
        count: previous.count == null ? null : previous.count + 1 };
    });
    void load();
  }

  return {
    ...page, loading, error: failure?.message, onSaved,
    refresh: () => load(), retry: () => load(failure?.cursor), loadMore: () => load(page.rows.at(-1)),
  };
}

export function useMistakeBook(userId, view, showingList, filters, onCaptured) {
  const api = useMemo(() => createMistakeRecordsApi(supabase, userId), [userId]);
  const inbox = useRecordList(api, 'inbox', showingList && view === 'inbox');
  const all = useRecordList(api, 'all', showingList && view === 'all', filters);
  const archive = useRecordList(api, 'archive', showingList && view === 'archive', filters);
  const list = view === 'inbox' ? inbox : view === 'archive' ? archive : all;
  const files = useMemo(() => createMistakeFilesApi(supabase, userId), [userId]);
  const capture = useMistakeCapture(api, files, list, onCaptured);
  return { api, files, list, capture };
}
