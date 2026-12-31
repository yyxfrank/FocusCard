import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';

const version = 1;
const nextInstruction = {
  intro: 'book', book: 'capture-entry', 'capture-entry': 'capture', diagnosis: 'evidence',
  evidence: 'solution', solution: 'pattern', pattern: 'confirm-instance',
  review: 'cards', cards: 'deck', deck: 'new-card',
  front: 'back', back: 'organize', organize: 'save-card', preview: 'complete',
};

export function useTutorial(userId, bookEnabled) {
  const [tour, setTour] = useState(null);
  const started = useRef(false);
  const writes = useRef(Promise.resolve());
  const key = `focuscards.tutorial.${version}.${userId}`;
  const save = useCallback(status => {
    try { localStorage.setItem(key, status); } catch { /* Supabase remains available. */ }
    writes.current = writes.current.then(async () => {
      const { data, error } = await supabase.from('tutorial_progress').update({ status })
        .eq('user_id', userId).eq('tutorial_version', version).select('status').maybeSingle();
      if (error || !data) return;
      try {
        if (localStorage.getItem(key) === status) localStorage.removeItem(key);
      } catch { /* The server already saved progress. */ }
    }).catch(() => { /* Retry the pending local status on the next visit. */ });
  }, [key, userId]);

  const replay = useCallback(() => {
    started.current = true;
    setTour({ run: Symbol(), step: bookEnabled ? 'intro' : 'cards' });
  }, [bookEnabled]);

  useEffect(() => {
    let pending;
    try { pending = localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
    if (pending === 'completed' || pending === 'dismissed') {
      save(pending);
      return;
    }
    const controller = new AbortController();
    async function load() {
      const { data } = await supabase.from('tutorial_progress').select('status')
        .eq('user_id', userId).eq('tutorial_version', version)
        .abortSignal(controller.signal).maybeSingle();
      if (!controller.signal.aborted && !started.current && data?.status === 'not_started') replay();
    }
    void load();
    return () => controller.abort();
  }, [key, userId, replay, save]);

  const run = tour?.run;
  const signal = useCallback((event, value) => {
    if (!run) return;
    setTour(current => {
      if (current?.run !== run) return current;
      const { step, recordId } = current;
      if (event === 'capture' && ['capture-entry', 'capture'].includes(step)) {
        return { ...current, step: 'inbox', recordId: value };
      }
      if (event === 'open-record' && step === 'inbox' && value === recordId) {
        return { ...current, step: 'add-instance' };
      }
      if (event === 'open-diagnosis' && step === 'add-instance' && value === recordId) {
        return { ...current, step: 'diagnosis' };
      }
      if (event === 'confirm' && value.id === recordId &&
        ['diagnosis', 'evidence', 'solution', 'pattern', 'confirm-instance'].includes(step)) {
        return { ...current, step: value.kind ? 'finish-record' : 'classify' };
      }
      if (event === 'classify' && step === 'classify' && value.id === recordId && value.kind) {
        return { ...current, step: 'finish-record' };
      }
      if (event === 'finish-record' && value === recordId && ['classify', 'finish-record'].includes(step)) {
        return { ...current, step: 'review' };
      }
      if (event === 'deck' && step === 'deck') {
        return { ...current, step: 'new-card' };
      }
      if (event === 'new-card' && ['deck', 'new-card'].includes(step)) {
        return { ...current, step: 'front' };
      }
      if (event === 'save-card' && ['front', 'back', 'organize', 'save-card'].includes(step)) {
        return { ...current, step: 'preview', card: value };
      }
      if (event === 'continue' && value === step && nextInstruction[step]) {
        return { ...current, step: nextInstruction[step], card: undefined };
      }
      return current;
    });
  }, [run]);

  const exit = useCallback((status = 'dismissed') => {
    setTour(null);
    save(status);
  }, [save]);

  useEffect(() => {
    if (!run) return;
    function escape(event) {
      if (event.key === 'Escape') exit();
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [run, exit]);

  return { tour, replay, signal, exit };
}
