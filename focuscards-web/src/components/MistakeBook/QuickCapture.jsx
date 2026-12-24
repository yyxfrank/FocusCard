import { useEffect, useRef } from 'react';

export default function QuickCapture({ text, change, hasText, saving, feedback, save, focusOnMount }) {
  const input = useRef(null);
  const wasSaving = useRef(false);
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
    <form aria-labelledby="capture-title" onSubmit={submit}>
      <h2 className="text-lg font-semibold tracking-tight mb-3" id="capture-title">
        <label htmlFor="mistake-text">Quick capture</label>
      </h2>
      <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 focus-within:border-blue-500 dark:focus-within:border-gray-400 focus-within:ring-2 focus-within:ring-blue-500/10 dark:focus-within:ring-white/10">
        <textarea id="mistake-text" ref={input} rows={4} value={text} readOnly={saving}
          className="block w-full min-h-28 resize-y p-4 text-base sm:text-sm leading-relaxed outline-none placeholder:text-gray-500 dark:placeholder:text-gray-400"
          placeholder="Paste a question or describe what went wrong…"
          onChange={event => change(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!event.repeat) void save();
            }
          }} />
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-gray-100 dark:border-gray-700 text-sm">
          <div className="text-xs text-gray-600 dark:text-gray-400">
            {feedback?.error
              ? <p role="alert" className="text-red-700 dark:text-red-300">{feedback.message}</p>
              : <p role="status" className="text-green-700 dark:text-green-300">{feedback?.message}</p>}
            {!feedback && (text && !hasText ? 'Type or paste a mistake to save it.' :
              <span><kbd className="rounded border border-gray-200 dark:border-gray-700 px-1.5 py-1 font-mono">{shortcut} + Enter</kbd>
                <span className="hidden sm:inline ml-2">to save</span></span>)}
          </div>
          <button type="submit" disabled={!hasText || saving}
            className="shrink-0 rounded-md px-4 py-2 bg-blue-600 disabled:opacity-50">
            {saving ? 'Saving…' : feedback?.error ? 'Retry save' : 'Save to Inbox'}
          </button>
        </div>
      </div>
    </form>
  );
}
