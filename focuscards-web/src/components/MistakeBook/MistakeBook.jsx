import { useMistakeBook } from '../../hooks/useMistakeBook.js';
import QuickCapture from './QuickCapture.jsx';
import MistakeInbox from './MistakeInbox.jsx';

import WorkspaceLayout from '../WorkspaceLayout.jsx';

export default function MistakeBook({ userId, navigation }) {
  const { capture, inbox } = useMistakeBook(userId);

  return (
    <WorkspaceLayout navigation={navigation} busy={capture.saving}
      leaveMessage={capture.hasText && 'Discard your unsaved mistake and leave Mistake Book?'}>
      <main className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900">
        <h1 className="sr-only">Mistake Book</h1>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-12">
          <QuickCapture {...capture} />
          <MistakeInbox {...inbox} />
        </div>
      </main>
    </WorkspaceLayout>
  );
}
