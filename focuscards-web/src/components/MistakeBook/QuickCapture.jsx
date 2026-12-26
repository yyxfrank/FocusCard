import { useEffect, useRef } from 'react';
import { imageFormats } from '../../lib/mistakeBook/images.js';
import ImageThumbnail from './ImageThumbnail.jsx';

export default function QuickCapture({ text, change, hasText, saving, checking, feedback, save, focusOnMount,
  images, addImages, removeImage, separate, setSeparate, jobs, retry, dismiss }) {
  const input = useRef(null);
  const picker = useRef(null);
  const wasSaving = useRef(false);
  const busy = saving || checking;
  const shortcut = navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl';
  useEffect(() => {
    if (!saving && (focusOnMount || wasSaving.current)) input.current.focus();
    wasSaving.current = saving;
  }, [saving, focusOnMount]);

  function submit(event) {
    event.preventDefault();
    void save();
  }

  return (
    <form aria-labelledby="capture-title" onSubmit={submit}
      onPaste={event => {
        const files = [...event.clipboardData.files];
        if (!files.length) return;
        event.preventDefault();
        void addImages(files);
      }}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
      }}
      onDrop={event => {
        const files = [...event.dataTransfer.files];
        if (!files.length) return;
        event.preventDefault();
        void addImages(files);
      }}>
      <h2 className="text-lg font-semibold tracking-tight mb-3" id="capture-title">
        <label htmlFor="mistake-text">Quick capture</label>
      </h2>
      <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 focus-within:border-blue-500 dark:focus-within:border-gray-400 focus-within:ring-2 focus-within:ring-blue-500/10 dark:focus-within:ring-white/10">
        <textarea id="mistake-text" ref={input} rows={4} value={text} readOnly={busy}
          className="block w-full min-h-28 resize-y p-4 text-base sm:text-sm leading-relaxed outline-none placeholder:text-gray-500 dark:placeholder:text-gray-400"
          placeholder="Paste a question or describe what went wrong…"
          onChange={event => change(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!event.repeat) void save();
            }
          }} />
        <div className="space-y-3 px-4 pb-3 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="rounded-md border border-gray-300 px-2.5 py-1.5 disabled:opacity-50 dark:border-gray-600"
              disabled={busy} onClick={() => picker.current.click()}>Add images</button>
            <input ref={picker} type="file" aria-label="Choose capture images" accept={imageFormats} multiple hidden
              onChange={event => { void addImages([...event.target.files]); event.target.value = ''; }} />
            <span className="text-xs text-gray-600 dark:text-gray-400">Paste or drop PNG, JPEG or WebP images up to 10 MiB each.</span>
          </div>
          {checking && <p role="status">Checking images…</p>}
          {!!images.length && <ol aria-label="Selected capture images" className="flex flex-wrap gap-3">
            {images.map(image => <li key={image.id} className="w-28 text-xs">
              <ImageThumbnail blob={image.thumbnail} />
              <span className="block truncate" title={image.file.name}>{image.file.name}</span>
              <button type="button" className="underline disabled:opacity-50" disabled={busy}
                aria-label={`Remove ${image.file.name}`} onClick={() => removeImage(image.id)}>Remove</button>
            </li>)}
          </ol>}
          {images.length > 1 && <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={separate} disabled={busy} onChange={event => setSeparate(event.target.checked)} />
            <span>Save each image as its own record{hasText && separate && ' and save the text as a separate record'}</span>
          </label>}
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-gray-100 dark:border-gray-700 text-sm">
          <div className="min-w-0 wrap-anywhere text-xs text-gray-600 dark:text-gray-400">
            {feedback?.error
              ? <p role="alert" className="text-red-700 dark:text-red-300">{feedback.message}</p>
              : <p role="status" className="text-green-700 dark:text-green-300">{feedback?.message}</p>}
            {!feedback && (text && !hasText && !images.length ? 'Type or paste a mistake to save it.' :
              <span><kbd className="rounded border border-gray-200 dark:border-gray-700 px-1.5 py-1 font-mono">{shortcut} + Enter</kbd>
                <span className="hidden sm:inline ml-2">to save</span></span>)}
          </div>
          <button type="submit" disabled={(!hasText && !images.length) || busy}
            className="shrink-0 rounded-md px-4 py-2 bg-blue-600 disabled:opacity-50">
            {saving ? 'Saving…' : feedback?.error ? 'Retry save' : 'Save to Inbox'}
          </button>
        </div>
      </div>
      {!!jobs.length && <ul aria-label="Capture upload queue" className="mt-3 space-y-2 text-sm">
        {jobs.map(job => <li key={job.id} className="flex flex-wrap items-center gap-2">
          <span className="wrap-anywhere">{job.file.name}</span>
          <span role={job.error ? 'alert' : 'status'} className="text-xs text-gray-600 dark:text-gray-400">{job.phase}</span>
          {job.error && !saving && <>
            <button type="button" className="underline" onClick={() => retry(job)}>Retry upload</button>
            <button type="button" className="underline" onClick={() => dismiss(job.id)}>Dismiss local retry</button>
          </>}
        </li>)}
      </ul>}
    </form>
  );
}
