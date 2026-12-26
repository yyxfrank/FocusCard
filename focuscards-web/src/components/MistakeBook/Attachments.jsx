import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { attachmentTypes, createMistakeFilesApi, matchesAttachment, needsUpload, validateAttachment } from '../../lib/mistakeBook/files.js';
import { imageFormats, isImage } from '../../lib/mistakeBook/images.js';
import { supabase } from '../../lib/supabase.js';
import { useImageReorder } from '../../hooks/useImageReorder.js';

const formats = Object.keys(attachmentTypes).join(',');
const button = 'rounded-md border border-gray-300 dark:border-gray-600 px-2.5 py-1.5 text-sm disabled:opacity-50';
const muted = 'text-xs text-gray-600 dark:text-gray-400';
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const size = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1048576
  ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(1)} MiB`;

function saveAttachment(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Give the browser time to open the Blob before revoking its URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function Preview({ api, file, close }) {
  const dialog = useRef(null);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const pdf = file.media_type === 'application/pdf';

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let url;
    api.readAttachment(file, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ url });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ error: error.status ? error.message : 'Could not load this attachment.' });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, file, attempt]);

  return <dialog ref={dialog} aria-labelledby="attachment-preview-title"
    onCancel={event => { event.preventDefault(); close(); }}
    className="m-auto w-[calc(100%-2rem)] max-w-3xl max-h-[90dvh] rounded-xl border border-gray-200 bg-white p-4 text-gray-900 shadow-xl backdrop:bg-black/60 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
    <header className="mb-4 flex items-start justify-between gap-3">
      <h3 id="attachment-preview-title" className="min-w-0 wrap-anywhere font-semibold">{file.original_filename}</h3>
      <button type="button" className={button} autoFocus onClick={close}>Close preview</button>
    </header>
    {!result && <p role="status">Loading attachment…</p>}
    {result?.error && <div className="space-y-2">
      <p role="alert">{result.error}</p>
      <button type="button" className={button} onClick={() => { setResult(null); setAttempt(value => value + 1); }}>Retry preview</button>
    </div>}
    {result?.url && (pdf
      ? <iframe title={`PDF preview of ${file.original_filename}`} src={result.url}
          className="h-[60dvh] w-full rounded border border-gray-200 dark:border-gray-700" />
      : <img alt={file.original_filename} src={result.url} className="mx-auto h-auto max-h-[65dvh] max-w-full object-contain"
          onError={() => setResult({ error: 'This image could not be displayed.' })} />)}
    {result?.url && pdf && <a className={`${button} mt-3 inline-block`} href={result.url}
      download={file.original_filename}>Download PDF</a>}
  </dialog>;
}

export default function Attachments({ userId, recordId, recovery = false, imageOnly = false, onChanged }) {
  const api = useMemo(() => createMistakeFilesApi(supabase, userId), [userId]);
  const [files, setFiles] = useState(null);
  const [queue, setQueue] = useState([]);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [listError, setListError] = useState(false);
  const [preview, setPreview] = useState(null);
  const [downloads, setDownloads] = useState({});
  const request = useRef(null);
  const downloadRequests = useRef(new Map());
  const previewId = useRef(null);
  const picker = useRef(null);

  const refresh = useCallback(async signal => {
    try {
      const current = await api.listAttachments(recordId, signal);
      setFiles(current);
      setQueue(previous => previous.filter(job => !current.some(file => file.id === job.id && file.state === 'ready')));
      setListError(false);
    } catch {
      if (!signal.aborted) setListError(true);
    }
  }, [api, recordId]);

  const run = useCallback(async (action, work) => {
    if (request.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = { controller, action };
    setBusy(action);
    setNotice(null);
    try {
      await work(signal);
    } catch (error) {
      if (!signal.aborted) {
        const message = error.code === '23514' ? 'Keep at least one ready image on an image-only record.'
          : error.code === '54000' ? 'Your file quota or pending upload limit was reached.'
          : 'Could not confirm the attachment change. Try again.';
        setNotice({ error: true, message });
      }
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setBusy(null);
      }
    }
  }, []);

  useEffect(() => {
    void run('loading', refresh);
    return () => {
      request.current?.controller.abort();
      request.current = null;
    };
  }, [run, refresh]);

  useEffect(() => {
    const active = downloadRequests.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, []);

  function openPreview(file) {
    if (request.current || previewId.current || downloadRequests.current.has(file.id)) return;
    previewId.current = file.id;
    setPreview(file);
  }

  function closePreview() {
    previewId.current = null;
    setPreview(null);
  }

  async function download(file) {
    const active = downloadRequests.current;
    if (active.has(file.id) || previewId.current === file.id || request.current?.action === file.id) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.set(file.id, controller);
    const update = value => setDownloads(previous => ({ ...previous, [file.id]: value }));
    update({ loading: true });
    let failure;
    try {
      const blob = await api.readAttachment(file, signal);
      if (!signal.aborted) saveAttachment(blob, file.original_filename);
    } catch (error) {
      failure = { error: error.status ? error.message : 'Could not download this attachment. Try again.' };
    } finally {
      if (active.get(file.id) === controller) active.delete(file.id);
      if (!signal.aborted) update(failure);
    }
  }

  function upload(jobs) {
    void run('upload', async signal => {
      const added = [];
      for (const job of jobs) {
        const update = phase => setQueue(previous => previous.map(item => item.id === job.id ? { ...item, phase } : item));
        try {
          const file = await api.upload({ id: job.id, recordId, blob: job.file, onPhase: update }, signal);
          if (file.state !== 'ready') throw new Error('File is no longer pending');
          setFiles(previous => [...(previous ?? []).filter(item => item.id !== file.id), file]);
          setQueue(previous => previous.filter(item => item.id !== file.id));
          added.push(file.id);
        } catch (error) {
          if (signal.aborted) return;
          update(error.name === 'ImageValidationError' ? error.message
            : error.code === '54000' ? 'Quota or pending limit reached' : 'Upload unconfirmed');
        }
      }
      if (added.length) setNotice({ message: added.length === 1 ? 'Attachment added.' : `${added.length} attachments added.` });
      await refresh(signal);
      if (added.length && !signal.aborted) onChanged?.(added);
    });
  }

  function select(selected, pending) {
    if (request.current) return;
    const jobs = [];
    let error;
    for (const file of selected) {
      const validation = validateAttachment(file);
      if (validation) { error = validation; continue; }
      const matches = item => matchesAttachment(file, item);
      if (pending && !matches(pending)) { error = 'Choose the original file to resume this upload.'; continue; }
      if ([...queue, ...jobs].some(job => job.file.name === file.name && job.file.type === file.type && job.file.size === file.size)) {
        error = 'Use Retry upload for the file already in the queue.';
        continue;
      }
      const existing = pending ?? files?.find(item => needsUpload(item) && matches(item));
      jobs.push({ id: existing?.id ?? crypto.randomUUID(), file, phase: 'Selected' });
    }
    if (jobs.length) {
      setQueue(previous => [...previous, ...jobs]);
      upload(jobs);
    }
    if (error) setNotice({ error: true, message: error });
  }

  function remove(file) {
    if (request.current || previewId.current === file.id || downloadRequests.current.has(file.id)) return;
    if (file.state !== 'deleting' && !window.confirm(needsUpload(file)
      ? `Cancel the upload for “${file.original_filename}”?` : `Delete “${file.original_filename}”?`)) return;
    void run(file.id, async signal => {
      try {
        const removed = file.state === 'awaiting_reservation' ? await api.cancelImageIntent(file.id, signal)
          : (await api.remove(file.id, signal)).state === 'deleted';
        if (!removed) throw new Error('Deletion unconfirmed');
        setFiles(previous => previous.filter(item => item.id !== file.id));
        setQueue(previous => previous.filter(item => item.id !== file.id));
        setNotice({ message: needsUpload(file) ? 'Upload cancelled.' : 'Attachment deleted.' });
        onChanged?.([file.id]);
      } finally {
        if (!signal.aborted) await refresh(signal);
      }
    });
  }

  function updateImage(change, message) {
    void run('edit-image', async signal => {
      try {
        await change(signal);
        if (message) setNotice({ message });
      } finally {
        if (!signal.aborted) await refresh(signal);
      }
    });
  }

  const readyImages = useMemo(() => files?.filter(file => file.state === 'ready' && isImage(file.media_type)) ?? [], [files]);
  const { list, drag, handleProps } = useImageReorder(readyImages, (id, destination) =>
    updateImage(signal => api.moveImage(id, destination, signal), 'Image order updated.'));
  const attached = files?.filter(file => !needsUpload(file)) ?? [];
  const pending = files?.filter(file => needsUpload(file) && !queue.some(job => job.id === file.id)) ?? [];
  const titleId = `attachments-${recordId}`;
  return <section aria-labelledby={titleId}
    className="min-w-0 rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800">
    <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 id={titleId} className="font-semibold">Attachments {files && <span className={muted}>({attached.length})</span>}</h2>
      {!recovery && <button type="button" className={button} disabled={!!busy || !files || listError}
        onClick={() => picker.current.click()}>Add attachment</button>}
      <input ref={picker} type="file" multiple accept={formats} aria-label="Choose attachments" hidden
        onChange={event => { select([...event.target.files]); event.target.value = ''; }} />
    </header>
    {!recovery && <p className={muted}>PNG, JPEG and WebP up to 10 MiB. PDF up to 30 MiB.</p>}
    {readyImages.length > 1 && <p id={`${titleId}-reorder`} className={`${muted} mt-2`}>
      Drag the handles to reorder images.
      <span className="sr-only"> With a handle focused, press Space to pick up, arrow keys to move, and Space to drop. Escape cancels.</span>
    </p>}
    {drag?.index != null && <p className="sr-only" role="status">Position {drag.index + 1} of {readyImages.length}.</p>}
    {imageOnly && readyImages.length === 1 && <p className={`${muted} mt-2`}>Keep at least one ready image on this record.</p>}
    {!files && !listError && <p className="mt-2" role="status">Loading attachments…</p>}
    {listError && <div className="mt-2 space-y-2"><p role="alert">Could not load attachments.</p>
      <button type="button" className={button} disabled={!!busy} onClick={() => run('loading', refresh)}>Retry list</button>
    </div>}
    {files && !attached.length && !pending.length && !queue.length && <p className="mt-3">No attachments yet.</p>}
    {!!files && <ul ref={list} className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
      {[...attached, ...pending].map(file => {
        const readyImage = file.state === 'ready' && isImage(file.media_type);
        const sortable = readyImage && readyImages.length > 1;
        const destination = drag?.destination;
        return <li key={file.id} data-reorder-image={sortable ? file.id : undefined}
          className={`relative space-y-1.5 py-2 ${drag?.id === file.id ? 'opacity-50' : ''}`}>
            {destination?.target === file.id && <span aria-hidden="true" data-drop-position={destination.after ? 'after' : 'before'}
              className={`pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded bg-blue-500 ${destination.after ? 'bottom-0' : 'top-0'}`} />}
            <div className="flex min-w-0 items-center gap-2">
              {sortable && <button type="button" disabled={!!busy} {...handleProps(file.id)}
                title="Drag to reorder" aria-label={`Reorder ${file.original_filename}`} aria-describedby={`${titleId}-reorder`}
                className="size-8 shrink-0 touch-none cursor-grab select-none rounded border border-gray-300 text-base leading-none active:cursor-grabbing disabled:opacity-50 dark:border-gray-600">
                <span aria-hidden="true">⠿</span>
              </button>}
              <p className="min-w-0 wrap-anywhere font-medium">{file.original_filename}</p>
            </div>
            <p className={muted}>
              {attachmentTypes[file.media_type]?.[0]} · {size(file.expected_bytes)} · {date.format(new Date(file.created_at))}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className={muted}>{busy === file.id || file.state === 'deleting' ? 'Deleting'
                : needsUpload(file) ? 'Upload pending' : 'Ready'}</span>
              {file.state === 'ready' && <>
                <button type="button" className={button} disabled={!!busy || preview?.id === file.id || downloads[file.id]?.loading}
                  aria-label={`Preview ${file.original_filename}`} onClick={() => openPreview(file)}>Preview</button>
                <button type="button" className={button} disabled={busy === file.id || preview?.id === file.id || downloads[file.id]?.loading}
                  aria-label={`Download ${file.original_filename}`} aria-busy={!!downloads[file.id]?.loading}
                  onClick={() => download(file)}>{downloads[file.id]?.loading ? 'Downloading…' : 'Download'}</button>
                {readyImage && <select className={button} aria-label={`Role for ${file.original_filename}`} value={file.attachment_role}
                  disabled={!!busy} onChange={event => {
                    const role = event.target.value;
                    updateImage(signal => api.setImageRole(file.id, role, signal));
                  }}>
                  <option value="question">Question</option><option value="attempt">Attempt</option><option value="context">Context</option>
                </select>}
              </>}
              {needsUpload(file) && <>
                {file.state === 'pending' && <button type="button" className={button} disabled={!!busy} onClick={() => run('recover', async signal => {
                  const result = await api.recover(file.id, signal);
                  setNotice({ message: result.state === 'ready' ? 'Attachment recovered.' : 'Choose the original file to finish uploading.' });
                  await refresh(signal);
                  if (result.state === 'ready' && !signal.aborted) onChanged?.([file.id]);
                })}>Check upload</button>}
                <label className={`${button} focus-within:outline`}>Choose original file
                  <input className="sr-only" type="file" accept={recovery ? imageFormats : formats} disabled={!!busy}
                    aria-label={`Resume ${file.original_filename}`}
                    onChange={event => { select([...event.target.files], file); event.target.value = ''; }} />
                </label>
              </>}
              <button type="button" className={button} disabled={!!busy || preview?.id === file.id || downloads[file.id]?.loading
                || (imageOnly && readyImage && readyImages.length === 1)}
                aria-label={`${file.state === 'deleting' ? 'Retry deletion of' : needsUpload(file) ? 'Cancel upload for' : 'Delete'} ${file.original_filename}`}
                onClick={() => remove(file)}>{file.state === 'deleting' ? 'Retry deletion' : needsUpload(file) ? 'Cancel upload' : 'Delete'}</button>
            </div>
            {file.state === 'ready' && downloads[file.id]?.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {downloads[file.id].error}
            </p>}
        </li>;
      })}
    </ul>}
    {!!queue.length && <ul aria-label="Upload queue" className="mt-2 space-y-2">
      {queue.map(job => <li key={job.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 wrap-anywhere">{job.file.name}</span>
        <span role="status" className={muted}>{job.phase}</span>
        {!busy && <button type="button" className={button} onClick={() => upload([job])}>Retry upload</button>}
        {!busy && <button type="button" className={button} onClick={() => setQueue(previous => previous.filter(item => item.id !== job.id))}>Dismiss</button>}
      </li>)}
    </ul>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className="mt-2">{notice.message}</p>}
    {preview && <Preview key={preview.id} api={api} file={preview} close={closePreview} />}
  </section>;
}
