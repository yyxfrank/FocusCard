import { useCallback, useEffect, useRef, useState } from 'react';
import { validateAttachment } from '../lib/mistakeBook/files.js';
import { createImageThumbnail, isImage } from '../lib/mistakeBook/images.js';

function fileFailure(error) {
  if (error?.code === '54000') return 'File quota or pending upload limit reached';
  if (error?.message === 'Image upload was cancelled') return 'Upload cancelled in another view';
  return 'Upload unconfirmed';
}

export function useMistakeCapture(api, files, { onSaved, refresh }, onCaptured) {
  const [text, setText] = useState('');
  const [evidence, setEvidence] = useState({ attempt: '', solution: '' });
  const [images, setImages] = useState([]);
  const [separate, setSeparate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [recoveryVersion, setRecoveryVersion] = useState(0);
  const pending = useRef(null);
  const request = useRef(null);
  // Include NEXT LINE along with JS whitespace, as the database does.
  const hasText = /[^\s\u0085]/u.test(text);
  const hasEvidence = Object.values(evidence).some(value => value.trim()) || images.some(image => image.role !== 'question');
  const hasDraft = hasText || hasEvidence || images.length > 0 || jobs.length > 0;
  const recovered = useCallback((ids = []) => {
    if (ids.length) setJobs(previous => previous.filter(job => !ids.includes(job.id)));
    void refresh();
    setRecoveryVersion(version => version + 1);
  }, [refresh]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!hasDraft) return;
    function warn(event) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDraft]);

  async function addImages(selected, role = 'question') {
    if (!selected.length || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    const additions = [];
    const errors = [];
    try {
      for (const file of selected) {
        if (images.length + additions.length >= 50) {
          errors.push('Save this batch before adding more than 50 images.');
          break;
        }
        try {
          if (!isImage(file.type)) throw new Error('Choose a PNG, JPEG, or WebP image.');
          const validation = validateAttachment(file);
          if (validation) throw new Error(validation);
          const thumbnail = await createImageThumbnail(file);
          if (controller.signal.aborted) return;
          additions.push({ id: crypto.randomUUID(), separateId: crypto.randomUUID(), file, thumbnail, role });
        } catch (error) {
          if (controller.signal.aborted) return;
          errors.push(`${file.name}: ${error.message}`);
        }
      }
      setImages(previous => [...previous, ...additions]);
      setFeedback(errors.length ? { error: true, message: errors.join(' ') } : null);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  function clearDraft() {
    pending.current = null;
    setText('');
    setEvidence({ attempt: '', solution: '' });
    setImages([]);
    setSeparate(false);
  }

  async function run(work) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setFeedback(null);
    try {
      await work(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error?.code === '54000'
        ? 'File quota or pending upload limit reached. Try fewer images or clear pending uploads, then retry.'
        : ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error?.code)
          ? 'Mistake Book is unavailable. Ask the administrator to check the database migrations.'
          : 'Couldn’t confirm the save. Retry without changing your capture to avoid duplicates.';
      setFeedback({ error: true, message });
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        setSaving(false);
        setRecoveryVersion(version => version + 1);
      }
    }
  }

  async function upload(batch, signal) {
    let failed = 0;
    let firstSavedId;
    for (const job of batch) {
      const phase = (value, error = false) => setJobs(current => current.map(item => item.id === job.id
        ? { ...item, phase: value, error } : item));
      try {
        if (job.separate) {
          phase('Reserving');
          await api.createImageCapture(job.recordId, null, [job], signal);
        }
        const result = await files.upload({ id: job.id, recordId: job.recordId, blob: job.file,
          attachmentRole: job.role === 'question' ? undefined : job.role, onPhase: phase }, signal);
        if (result.state !== 'ready') throw new Error('Image no longer available');
        firstSavedId ??= job.recordId;
        setJobs(previous => previous.filter(item => item.id !== job.id));
      } catch (error) {
        if (signal.aborted) return;
        failed++;
        phase(fileFailure(error), true);
      }
    }
    if (signal.aborted) return;
    setFeedback(failed ? { error: true, uploadFailure: true, message: 'Some images still need attention. Retry the individual uploads below.' }
      : { uploadSuccess: true, message: 'Saved to Inbox' });
    void refresh();
    return firstSavedId;
  }

  function save() {
    if (!hasText && !images.length) return;
    return run(async signal => {
      const split = !hasEvidence && separate && images.length > 1;
      const initialEvidence = hasEvidence ? {
        attempt: evidence.attempt.trim() ? evidence.attempt : null,
        solution: evidence.solution.trim() ? evidence.solution : null,
      } : undefined;
      const input = JSON.stringify([hasText ? text : null, images.map(image => image.id), split, initialEvidence]);
      if (pending.current?.input !== input) pending.current = { id: crypto.randomUUID(), input };
      const recordId = pending.current.id;
      let savedText;
      if (hasText) {
        const record = !split && (images.length || initialEvidence)
          ? await api.createImageCapture(recordId, text, images, signal, initialEvidence)
          : await api.capture({ id: recordId, text }, signal);
        if (signal.aborted) return;
        if (record.workflow === 'inbox' && !record.archived_at) {
          savedText = record.id;
          onSaved(record);
        }
        else void refresh();
        if (!images.length) {
          clearDraft();
          setFeedback({ message: record.workflow === 'inbox' && !record.archived_at
            ? 'Saved to Inbox' : 'Already saved and moved out of the Inbox.' });
          if (savedText) onCaptured?.(savedText);
          return;
        }
      } else if (!split) {
        await api.createImageCapture(recordId, null, images, signal, initialEvidence);
      }

      const batch = images.map(image => ({ ...image, separate: split, phase: 'Waiting',
        recordId: split ? image.separateId : recordId }));
      clearDraft();
      setJobs(previous => [...previous, ...batch]);
      const savedImage = await upload(batch, signal);
      if (!signal.aborted && (savedText || savedImage)) onCaptured?.(savedText || savedImage);
    });
  }

  const visibleFeedback = feedback?.uploadFailure && !jobs.length ? null : feedback?.uploadSuccess && jobs.length
    ? { message: 'Image saved. Other uploads are pending.' } : feedback;

  return {
    text, images, evidence, hasEvidence, separate, setSeparate, hasText, hasDraft, saving, checking, jobs, feedback: visibleFeedback,
    recoveryVersion, save, addImages,
    change(value) { setText(value); setFeedback(null); },
    changeEvidence(role, value) { setEvidence(previous => ({ ...previous, [role]: value })); },
    removeImage(id) { setImages(previous => previous.filter(image => image.id !== id)); },
    retry(job) { return run(async signal => {
      const id = await upload([job], signal);
      if (id && !signal.aborted) onCaptured?.(id);
    }); },
    dismiss(id) { setJobs(previous => previous.filter(job => job.id !== id)); },
    recovered,
  };
}
