import { useTranslation } from "../../locale/languageContext.js";
import { useState } from 'react';
import { useMistakeBook } from '../../hooks/useMistakeBook.js';
import QuickCapture from './QuickCapture.jsx';
import CaptureRecovery from './CaptureRecovery.jsx';
import MistakeRecordList from './MistakeRecordList.jsx';
import RecordDetail from './RecordDetail.jsx';
import CourseLibrary from './CourseLibrary.jsx';
import Patterns from './Patterns.jsx';
import KnowledgeGaps from './KnowledgeGaps.jsx';
import MistakeReview from './MistakeReview.jsx';

import WorkspaceLayout from '../WorkspaceLayout.jsx';

export default function MistakeBook({ userId, navigation, initialView = 'inbox', ai, tutorialSignal, tutorialRecordId }) {
  const { t } = useTranslation();
  const [view, setView] = useState(initialView);
  const [id, setId] = useState(null);
  const [returned, setReturned] = useState(false);
  const [filters, setFilters] = useState({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryTarget, setLibraryTarget] = useState(null);
  const [patternTarget, setPatternTarget] = useState(null);
  const [knowledgeGapTarget, setKnowledgeGapTarget] = useState(null);
  const [patternsBusy, setPatternsBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewActive, setReviewActive] = useState(false);
  const { api, files, capture, list } = useMistakeBook(userId, view,
    !id && !['library', 'patterns', 'gaps', 'review'].includes(view), filters,
    recordId => tutorialSignal('capture', recordId));
  const title = { inbox: 'Inbox', archive: 'Archive', all: 'All Records', library: 'Course Library', patterns: 'Patterns', gaps: 'Knowledge Gaps', review: 'Review' }[view];
  const busy = capture.saving || batchBusy || libraryBusy || patternsBusy || reviewBusy;
  const captureWarning = capture.hasDraft && 'Discard your unsaved mistake and leave Mistake Book?';
  const reviewWarning = reviewActive && 'End this session? Saved ratings will be kept.';
  const leaveMessage = [reviewWarning, captureWarning].filter(Boolean).join('\n');

  function switchView(key) {
    if (key === view || (reviewWarning && !window.confirm(t(reviewWarning)))) return;
    setReviewActive(false);
    setLibraryTarget(null); setPatternTarget(null); setKnowledgeGapTarget(null); setView(key);
  }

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

  if (id) return <RecordDetail api={api} id={id} userId={userId} navigation={navigation} ai={ai}
    tutorialSignal={tutorialSignal}
    captureWarning={captureWarning} listTitle={title} openLibrary={openLibrary} openPattern={openPattern}
    onBack={() => { setReturned(true); setId(null); }} />;

  return (
    <WorkspaceLayout navigation={navigation} busy={busy} bookPage={t(title)} leaveMessage={leaveMessage}>
      <main className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900">
        <h1 className="sr-only">{t("Mistake Book")}</h1>
        <div className={`${['library', 'patterns', 'gaps'].includes(view) ? 'max-w-5xl' : 'max-w-3xl'} mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-12`}>
          {view !== 'review' && <>
            <QuickCapture {...capture} focusOnMount={!returned} />
            <CaptureRecovery api={files} userId={userId} version={capture.recoveryVersion} onRecovered={capture.recovered} />
          </>}
          <div className={`card-views ${view === 'review' ? '' : 'mt-8'} flex-wrap gap-2`} role="group" aria-label={t("Mistake Book lists")}>
            {[['inbox', 'Inbox'], ['all', 'All Records'], ['archive', 'Archive'], ['library', 'Course Library'], ['patterns', 'Patterns'], ['gaps', 'Knowledge Gaps'], ['review', 'Review']].map(([key, name]) => (
              <button type="button" key={key} data-tour={key === 'review' || key === 'inbox' ? `mistake-${key}` : undefined}
                aria-pressed={view === key} autoFocus={returned && view === key}
                disabled={busy} onClick={() => switchView(key)}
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
            : view === 'review' ? <MistakeReview userId={userId} files={files} onBusy={setReviewBusy} onActive={setReviewActive} />
            : <MistakeRecordList key={view} {...list} api={api} filters={filters} onSearch={setFilters}
              view={view} title={t(title)} tutorialRecordId={tutorialRecordId}
              openRecord={recordId => { setId(recordId); tutorialSignal('open-record', recordId); }}
              openEvidence={() => openPattern('evidence')}
              busy={capture.saving} onBatchBusy={setBatchBusy} />}
        </div>
      </main>
    </WorkspaceLayout>
  );
}
