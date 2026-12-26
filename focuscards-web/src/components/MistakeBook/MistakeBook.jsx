import { useState } from 'react';
import { useMistakeBook } from '../../hooks/useMistakeBook.js';
import QuickCapture from './QuickCapture.jsx';
import CaptureRecovery from './CaptureRecovery.jsx';
import MistakeRecordList from './MistakeRecordList.jsx';
import RecordDetail from './RecordDetail.jsx';
import CourseLibrary from './CourseLibrary.jsx';
import Patterns from './Patterns.jsx';
import KnowledgeGaps from './KnowledgeGaps.jsx';

import WorkspaceLayout from '../WorkspaceLayout.jsx';

export default function MistakeBook({ userId, navigation }) {
  const [view, setView] = useState('inbox');
  const [id, setId] = useState(null);
  const [returned, setReturned] = useState(false);
  const [filters, setFilters] = useState({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryTarget, setLibraryTarget] = useState(null);
  const [patternTarget, setPatternTarget] = useState(null);
  const [knowledgeGapTarget, setKnowledgeGapTarget] = useState(null);
  const [patternsBusy, setPatternsBusy] = useState(false);
  const { api, files, capture, list } = useMistakeBook(userId, view, !id && !['library', 'patterns', 'gaps'].includes(view), filters);
  const title = { inbox: 'Inbox', archive: 'Archive', all: 'All Records', library: 'Course Library', patterns: 'Patterns', gaps: 'Knowledge Gaps' }[view];
  const busy = capture.saving || batchBusy || libraryBusy || patternsBusy;
  const captureWarning = capture.hasDraft && 'Discard your unsaved mistake and leave Mistake Book?';

  function openLibrary(target) {
    setLibraryTarget(target);
    setView('library');
    setReturned(true);
    setId(null);
  }

  function openPattern(target) {
    setPatternTarget(target);
    setView('patterns');
    setReturned(true);
    setId(null);
  }

  function openKnowledgeGap(target) {
    setKnowledgeGapTarget(target);
    setView('gaps');
    setReturned(true);
    setId(null);
  }

  if (id) return <RecordDetail api={api} id={id} userId={userId} navigation={navigation}
    captureWarning={captureWarning} listTitle={title} openLibrary={openLibrary} openPattern={openPattern}
    onBack={() => { setReturned(true); setId(null); }} />;

  return (
    <WorkspaceLayout navigation={navigation} busy={busy} bookPage={title} leaveMessage={captureWarning}>
      <main className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900">
        <h1 className="sr-only">Mistake Book</h1>
        <div className={`${['library', 'patterns', 'gaps'].includes(view) ? 'max-w-5xl' : 'max-w-3xl'} mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-12`}>
          <QuickCapture {...capture} focusOnMount={!returned} />
          <CaptureRecovery api={files} userId={userId} version={capture.recoveryVersion} onRecovered={capture.recovered} />
          <div className="card-views mt-8 flex-wrap gap-2" role="group" aria-label="Mistake Book lists">
            {[['inbox', 'Inbox'], ['all', 'All Records'], ['archive', 'Archive'], ['library', 'Course Library'], ['patterns', 'Patterns'], ['gaps', 'Knowledge Gaps']].map(([key, name]) => (
              <button type="button" key={key} aria-pressed={view === key} autoFocus={returned && view === key}
                disabled={busy} onClick={() => { setLibraryTarget(null); setPatternTarget(null); setKnowledgeGapTarget(null); setView(key); }}
                className="rounded-md py-1.5 border border-gray-200 dark:border-gray-700 aria-pressed:bg-blue-100 dark:aria-pressed:bg-gray-700">
                {name}
              </button>
            ))}
          </div>
          {view === 'library' ? <CourseLibrary userId={userId} onBusyChange={setLibraryBusy} openRecord={setId}
              initialTarget={libraryTarget} onInitialTargetHandled={() => setLibraryTarget(null)} />
            : view === 'patterns' ? <Patterns api={api} target={patternTarget} openPattern={openPattern}
              openRecord={setId} onBusyChange={setPatternsBusy} />
            : view === 'gaps' ? <KnowledgeGaps api={api} target={knowledgeGapTarget}
              openGap={openKnowledgeGap} openRecord={setId} />
            : <MistakeRecordList key={view} {...list} api={api} filters={filters} onSearch={setFilters}
              view={view} title={title} openRecord={setId} openEvidence={() => openPattern('evidence')}
              busy={capture.saving} onBatchBusy={setBatchBusy} />}
        </div>
      </main>
    </WorkspaceLayout>
  );
}
