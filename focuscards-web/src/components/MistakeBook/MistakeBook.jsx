import { useState } from 'react';
import { useMistakeBook } from '../../hooks/useMistakeBook.js';
import QuickCapture from './QuickCapture.jsx';
import MistakeRecordList from './MistakeRecordList.jsx';
import RecordDetail from './RecordDetail.jsx';

import WorkspaceLayout from '../WorkspaceLayout.jsx';

export default function MistakeBook({ userId, navigation }) {
  const [view, setView] = useState('inbox');
  const [id, setId] = useState(null);
  const [returned, setReturned] = useState(false);
  const { api, capture, list } = useMistakeBook(userId, view, !id);
  const title = view === 'inbox' ? 'Inbox' : 'All Records';
  const captureWarning = capture.hasText && 'Discard your unsaved mistake and leave Mistake Book?';

  if (id) return <RecordDetail api={api} id={id} navigation={navigation}
    captureWarning={captureWarning} listTitle={title}
    onBack={() => { setReturned(true); setId(null); }} />;

  return (
    <WorkspaceLayout navigation={navigation} busy={capture.saving} bookPage={title} leaveMessage={captureWarning}>
      <main className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900">
        <h1 className="sr-only">Mistake Book</h1>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-12">
          <QuickCapture {...capture} focusOnMount={!returned} />
          <div className="card-views mt-8 gap-2" role="group" aria-label="Mistake Book lists">
            {[['inbox', 'Inbox'], ['all', 'All Records']].map(([key, name]) => (
              <button type="button" key={key} aria-pressed={view === key} autoFocus={returned && view === key}
                disabled={capture.saving} onClick={() => setView(key)}
                className="rounded-md py-1.5 border border-gray-200 dark:border-gray-700 aria-pressed:bg-blue-100 dark:aria-pressed:bg-gray-700">
                {name}
              </button>
            ))}
          </div>
          <MistakeRecordList {...list} title={title} openRecord={setId} busy={capture.saving} />
        </div>
      </main>
    </WorkspaceLayout>
  );
}
