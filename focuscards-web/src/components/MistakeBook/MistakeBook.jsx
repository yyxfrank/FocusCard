import { useMistakeBook } from '../../hooks/useMistakeBook.js';
import QuickCapture from './QuickCapture.jsx';
import MistakeInbox from './MistakeInbox.jsx';

export default function MistakeBook({ userId, onBack }) {
  const { capture, inbox } = useMistakeBook(userId);
  function leave() {
    if (capture.hasText && !window.confirm('Discard your unsaved mistake and return to cards?')) return;
    onBack();
  }

  return (
    <main className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900">
      <header className="flex items-center justify-between gap-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 sm:px-6 py-4 text-sm">
        <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <span className="workspace-logo" aria-hidden="true">F</span>
          <span className="hidden sm:inline font-bold text-lg">FocusCards</span>
          <span className="hidden sm:inline mx-1 text-gray-400 font-normal">/</span>
          Mistake Book
        </h1>
        <button className="py-2 text-gray-600 dark:text-gray-300 hover:underline disabled:opacity-50"
          onClick={leave} disabled={capture.saving}>← Back to cards</button>
      </header>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-12">
        <QuickCapture {...capture} />
        <MistakeInbox {...inbox} />
      </div>
    </main>
  );
}
