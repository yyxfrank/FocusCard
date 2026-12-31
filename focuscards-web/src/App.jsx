import { useTranslation } from "./locale/languageContext.js";
import { lazy, Suspense, useState, useEffect, useCallback, useRef } from 'react';
import WorkspaceLayout from './components/WorkspaceLayout.jsx';
import Toolbar from './components/Toolbar/Toolbar.jsx';
import EditorPane from './components/Editor/EditorPane.jsx';
import PreviewPane from './components/Preview/PreviewPane.jsx';
import CardManager from './components/CardManager/CardManager.jsx';
import ReviewPane from './components/Review/ReviewPane.jsx';
import UserProfile from './components/UserProfile/UserProfile.jsx';
import HomeDashboard from './components/HomeDashboard.jsx';
import { useSupabase } from './hooks/useSupabase.js';
import { supabase } from './lib/supabase.js';
import { splitCodeExample } from './utils/codeExample.js';
import { AI_PROVIDERS, initialAISettings } from './lib/aiAssistant.js';
import { useAIAnswer } from './hooks/useAIAnswer.js';
import { useTutorial } from './hooks/useTutorial.js';
import TutorialOverlay from './components/Tutorial/TutorialOverlay.jsx';
import './index.css';

const mistakeBookEnabled = import.meta.env.VITE_MISTAKE_BOOK_ENABLED === 'true';
const defaultWorkspace = mistakeBookEnabled ? 'home' : 'cards';

function initialWorkspace() {
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === 'cards' || view === 'profile' || (view === 'mistake-book' && mistakeBookEnabled)) return view;
  return defaultWorkspace;
}

const MistakeBook = lazy(() => import('./components/MistakeBook/MistakeBook.jsx')
  .catch(() => ({ default: MistakeBookUnavailable })));

function MistakeBookUnavailable({ navigation }) {
  const { t } = useTranslation();
  return <WorkspaceLayout navigation={navigation}>
    <p className="p-6 text-sm" role="alert">{t("Mistake Book couldn’t load. Save any card drafts, then reload the page to retry.")}</p>
  </WorkspaceLayout>;
}

function App({ user, accountBar, accountMessage }) {
  const { t, language } = useTranslation();
  const { tour, replay, signal: tutorialSignal, exit: exitTutorial } = useTutorial(user.id, mistakeBookEnabled);
  const {
    error: dbError,
    fetchDecks,
    createDeck,
    deleteDeck,
    createCard,
    fetchCards,
    deleteCard,
    updateCard,
  } = useSupabase();

  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  // undefined while loading, null on failure, [] for an empty account.
  const [decks, setDecks] = useState();
  const [selectedDeckId, setSelectedDeckId] = useState(null);
  const [selectedDeckName, setSelectedDeckName] = useState('');
  const [saving, setSaving] = useState(false);
  const [workspace, setWorkspace] = useState(() => accountMessage ? 'profile' : initialWorkspace());
  const [mistakeView, setMistakeView] = useState('inbox');
  const [homeFocus, setHomeFocus] = useState(null);
  const [profilePanel, setProfilePanel] = useState(accountMessage ? 'account' : mistakeBookEnabled ? 'mistakes' : 'cards');
  // Reviewing a different deck must leave the editor and its draft intact.
  const [reviewDeckId, setReviewDeckId] = useState(null);
  const reviewing = Boolean(reviewDeckId);
  const profileOpen = workspace === 'profile';
  // AuthGate mounts App only after sign-in. Consume the one-time destination
  // without persisting it for a reload or the next account.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('view')) return;
    url.searchParams.delete('view');
    window.history.replaceState(window.history.state, '', url);
  }, []);

  // ── Browsing / card management states ───────────────────────────
  const [browsing, setBrowsing] = useState(false);
  const [cards, setCards] = useState([]);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [editingCardId, setEditingCardId] = useState(null); // null = creating new; set = editing existing
  const [dirty, setDirty] = useState(false); // true when editor has unsaved changes

  // ── Transient UI feedback states ─────────────────────────────────
  const [feedback, setFeedback] = useState(null); // { type: 'success'|'error'|'validation', message }
  // Credentials intentionally live only in this authenticated App instance.
  const [aiSettings, setAISettings] = useState(initialAISettings);
  const mistakeAIConsent = useRef(new Set());
  const applyAIAnswer = useCallback((answer) => { setBack(answer); setDirty(true); }, []);
  const editorOpen = workspace === 'cards' && !browsing && !reviewing;
  const ai = useAIAnswer({ front, back, deckId: selectedDeckId, cardId: editingCardId,
    active: editorOpen && !saving,
    settings: aiSettings, language, onAnswer: applyAIAnswer });
  const { cancel: cancelAI, busy: aiBusy } = ai;
  const handleGenerateAI = () => {
    if (saving || aiBusy || !selectedDeckId) return;
    if (back.trim() && !window.confirm(t("AI回答将替换当前反面内容，是否继续？"))) return;
    void ai.generate();
  };
  function navigate(destination, bookView = 'inbox') {
    if (saving) return;
    if ((destination === 'browse' || destination === 'review') && !selectedDeckId) return;
    if (destination === 'mistake-book') setMistakeView(bookView);
    cancelAI();
    setReviewDeckId(destination === 'review' ? selectedDeckId : null);
    if (destination === 'home') {
      setHomeFocus(reviewing ? 'review' : workspace === 'mistake-book' ? 'capture' : workspace === 'cards' ? 'cards' : null);
    }
    // Switching workspaces preserves the card list or editor. Only an explicit
    // card view selection changes it, including when leaving a review.
    if (destination === 'editor' || destination === 'browse') {
      setBrowsing(destination === 'browse');
      setWorkspace('cards');
    } else if (destination !== 'review') {
      setWorkspace(destination);
    }
  }
  const openEditor = () => navigate('editor');
  const createFromHome = () => {
    // A new-card draft resumes in place. Never turn an edit into a new card.
    if (editingCardId) {
      if (dirty && !window.confirm(t("Discard your unsaved edits and create a new flashcard?"))) return;
      setFront('');
      setBack('');
      setEditingCardId(null);
      setDirty(false);
      setFeedback(null);
    }
    openEditor();
  };

  // ── Fetch decks on mount ─────────────────────────────────────────
  useEffect(() => {
    fetchDecks().then(setDecks);
  }, [fetchDecks]);

  // ── Deck selection ───────────────────────────────────────────────
  const handleSelectDeck = useCallback((id, name) => {
    if (saving || id === selectedDeckId) return;
    if (dirty && !window.confirm(t("Discard unsaved changes and switch decks?"))) return;
    cancelAI();
    setFront('');
    setBack('');
    setEditingCardId(null);
    setDirty(false);
    setCards([]);
    setSelectedDeckId(id);
    setSelectedDeckName(name);
    setBrowsing(false);
    setFeedback(null);
    tutorialSignal('deck');
  }, [saving, dirty, selectedDeckId, cancelAI, t, tutorialSignal]);

  // ── Deck creation ────────────────────────────────────────────────
  const handleCreateDeck = useCallback(
    async (name) => {
      if (saving || (dirty && !window.confirm(t("Discard unsaved changes and create a deck?")))) return;
      cancelAI();
      const deck = await createDeck(name);
      if (deck) {
        setFront('');
        setBack('');
        setEditingCardId(null);
        setDirty(false);
        setBrowsing(false);
        setCards([]);
        setDecks((prev) => [deck, ...(prev ?? []).filter((item) => item.id !== deck.id)]);
        setSelectedDeckId(deck.id);
        setSelectedDeckName(deck.name);
        tutorialSignal('deck');
        setFeedback({ type: 'success', message: `Deck "${deck.name}" created` });
        setTimeout(() => setFeedback(null), 2500);
      }
    },
    [createDeck, saving, dirty, cancelAI, t, tutorialSignal],
  );

  // ── Deck deletion ────────────────────────────────────────────────
  const handleDeleteDeck = useCallback(
    async (id) => {
      if (selectedDeckId === id) cancelAI();
      const success = await deleteDeck(id);
      if (success) {
        setDecks((prev) => (prev ?? []).filter((d) => d.id !== id));
        if (selectedDeckId === id) {
          setFront('');
          setBack('');
          setEditingCardId(null);
          setDirty(false);
          setBrowsing(false);
          setCards([]);
          setSelectedDeckId(null);
          setSelectedDeckName('');
        }
        setFeedback({ type: 'success', message: 'Deck deleted' });
        setTimeout(() => setFeedback(null), 2500);
      }
    },
    [deleteDeck, selectedDeckId, cancelAI],
  );

  // ── Browse cards ─────────────────────────────────────────────────
  useEffect(() => {
    if (!browsing || !selectedDeckId || workspace !== 'cards') return;
    let active = true;
    setCardsLoading(true);
    fetchCards(selectedDeckId).then((data) => {
      if (!active) return;
      setCards(data);
      setCardsLoading(false);
    });
    return () => { active = false; };
  }, [browsing, selectedDeckId, fetchCards, workspace]);

  const handleOverviewLoaded = useCallback((overview) => {
    setDecks(overview.decks);
  }, []);

  const handleProfileDeckAction = useCallback((deck, action) => {
    if (saving) return;
    if (action === 'review') {
      setReviewDeckId(deck.id);
      return;
    }
    if (dirty && !window.confirm(t("当前闪卡有未保存的修改，是否放弃修改并打开卡包？"))) return;
    cancelAI();
    setFront('');
    setBack('');
    setEditingCardId(null);
    setDirty(false);
    setFeedback(null);
    setCards([]);
    setSelectedDeckId(deck.id);
    setSelectedDeckName(deck.name);
    setBrowsing(action === 'browse');
    setWorkspace('cards');
  }, [saving, dirty, cancelAI, t]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel('web-card-manager')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'decks' }, () => {
        fetchDecks().then((data) => { if (active) setDecks(data); });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cards' }, () => {
        if (selectedDeckId && browsing && workspace === 'cards') {
          fetchCards(selectedDeckId).then((data) => { if (active) setCards(data); });
        }
      }).subscribe();
    return () => { active = false; void supabase.removeChannel(channel); };
  }, [fetchDecks, fetchCards, selectedDeckId, browsing, workspace]);

  // ── Editor content change handlers ──────────────────────────────
  const handleFrontChange = useCallback((value) => {
    cancelAI();
    setFront(value);
    setDirty(true);
  }, [cancelAI]);

  const handleBackChange = useCallback((value) => {
    cancelAI();
    setBack(value);
    setDirty(true);
  }, [cancelAI]);

  // ── Edit card (populate editor from card list) ──────────────────
  const handleEditCard = useCallback((card) => {
    if (dirty && !window.confirm(t("Discard your unsaved changes and edit this card?"))) return;
    cancelAI();
    setFront(card.front || '');
    setBack(card.back || '');
    setEditingCardId(card.id);
    setDirty(false);
    setBrowsing(false);
    setFeedback(null);
  }, [cancelAI, dirty, t]);

  // ── Delete card ──────────────────────────────────────────────────
  const handleDeleteCard = useCallback(
    async (id) => {
      const success = await deleteCard(id);
      if (success) {
        setCards((prev) => prev.filter((c) => c.id !== id));
        setFeedback({ type: 'success', message: 'Card deleted' });
        setTimeout(() => setFeedback(null), 2500);
      } else {
        setFeedback({ type: 'error', message: dbError || 'Failed to delete card' });
        setTimeout(() => setFeedback(null), 2500);
      }
    },
    [deleteCard, dbError],
  );

  // ── Card save (Cmd+Enter) ────────────────────────────────────────
  const handleSaveCard = useCallback(async () => {
    if (aiBusy) return;
    // Guard: no deck selected
    if (!selectedDeckId) {
      setFeedback({ type: 'validation', message: 'Select a deck first' });
      setTimeout(() => setFeedback(null), 2500);
      return;
    }

    // Guard: Front and Back must both be non-empty
    const hasContent = (value) => {
      const example = splitCodeExample(value);
      return Boolean(example.text.trim() || (example.enabled && example.code.trim()));
    };
    if (!hasContent(front) || !hasContent(back)) {
      setFeedback({ type: 'validation', message: 'Both Front and Back must not be empty' });
      setTimeout(() => setFeedback(null), 2500);
      return;
    }

    // Guard: spam-click preventer (TEST.md Phase 4 — Spam Click Preventer)
    if (saving) return;

    setSaving(true);
    setFeedback(null);

    let result;
    if (editingCardId) {
      result = await updateCard(editingCardId, { front, back });
    } else {
      result = await createCard(selectedDeckId, front, back);
    }
    setSaving(false);

    if (result) {
      if (!editingCardId) tutorialSignal('save-card', result);
      setFront('');
      setBack('');
      setEditingCardId(null);
      setDirty(false);
      setFeedback({ type: 'success', message: editingCardId ? 'Card updated' : 'Card saved' });
      setTimeout(() => setFeedback(null), 2000);
    } else if (dbError) {
      setFeedback({ type: 'error', message: dbError });
    } else {
      setFeedback({ type: 'error', message: 'Failed to save card' });
    }
  }, [selectedDeckId, front, back, saving, editingCardId, createCard, updateCard, dbError, aiBusy, tutorialSignal]);

  // ── Keyboard listener: Cmd+Enter / Ctrl+Enter ───────────────────
  useEffect(() => {
    if (!editorOpen) return;
    function onKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSaveCard();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveCard, editorOpen]);

  // ── New Card button handler ──────────────────────────────────────
  const handleNewCard = useCallback(() => {
    if (aiBusy || saving) return;
    if (!selectedDeckId) return;
    if (dirty) {
      setFeedback({ type: 'validation', message: 'Please save or discard current changes first' });
      setTimeout(() => setFeedback(null), 2500);
      return;
    }
    setBrowsing(false);
    setFront('');
    setBack('');
    setEditingCardId(null);
    setDirty(false);
    setFeedback(null);
    tutorialSignal('new-card');
  }, [selectedDeckId, dirty, aiBusy, saving, tutorialSignal]);

  // ── Render ───────────────────────────────────────────────────────
  const navigation = {
    workspace: reviewing ? 'cards' : workspace,
    cardView: reviewing ? 'review' : browsing ? 'browse' : 'editor',
    enabled: mistakeBookEnabled, hasDeck: Boolean(selectedDeckId),
    saving, onNavigate: navigate, accountBar, replayTutorial: replay,
    tutorialOverlay: tour && <TutorialOverlay key={tour.step} tour={tour} workspace={workspace}
      editorOpen={editorOpen} hasDeck={Boolean(selectedDeckId)}
      onContinue={() => tutorialSignal('continue', tour.step)} onExit={exitTutorial} />,
  };

  if (workspace === 'mistake-book') return (
    <Suspense fallback={<WorkspaceLayout navigation={navigation}>
      <p className="p-6 text-sm" role="status">{t("Loading Mistake Book…")}</p>
    </WorkspaceLayout>}>
      <MistakeBook userId={user.id} navigation={navigation} initialView={mistakeView}
        tutorialSignal={tutorialSignal} tutorialRecordId={tour?.recordId}
        ai={{ settings: aiSettings, consent: mistakeAIConsent,
          openSettings: () => { setProfilePanel('ai'); navigate('profile'); } }} />
    </Suspense>
  );

  if (reviewing) return <ReviewPane deckId={reviewDeckId} navigation={navigation}
    onClose={() => setReviewDeckId(null)} />;

  if (profileOpen) return <WorkspaceLayout navigation={navigation}>
    <UserProfile user={user} mistakeBookEnabled={mistakeBookEnabled} accountMessage={accountMessage}
      panel={profilePanel} onChangePanel={setProfilePanel} onOpenEditor={openEditor}
      aiSettings={aiSettings} onSaveAISettings={setAISettings}
      onDeckAction={handleProfileDeckAction} onOverviewLoaded={handleOverviewLoaded} />
  </WorkspaceLayout>;

  if (workspace === 'home') return <WorkspaceLayout navigation={navigation}>
    <HomeDashboard focus={homeFocus} decks={decks}
      onRetry={() => { setDecks(undefined); void fetchDecks().then(setDecks); }}
      onReview={id => { setHomeFocus('review'); setReviewDeckId(id); }}
      onMistakeReview={() => navigate('mistake-book', 'review')}
      onCapture={() => navigate('mistake-book')} onCreateCard={createFromHome}
      hasDraft={dirty && !editingCardId} />
  </WorkspaceLayout>;

  return <WorkspaceLayout navigation={navigation}>
    <div className="h-full flex flex-col bg-gray-50 dark:bg-gray-900">
      <Toolbar
        decks={decks ?? []}
        selectedDeckId={selectedDeckId}
        selectedDeck={selectedDeckName}
        onSelectDeck={handleSelectDeck}
        onCreateDeck={handleCreateDeck}
        onDeleteDeck={handleDeleteDeck}
        onNewCard={handleNewCard}
        saving={saving}
        aiBusy={aiBusy}
      />

      {/* ── Feedback bar ─────────────────────────────────────────── */}
      {feedback && (
        <div
          className={`px-4 py-1.5 text-xs font-medium text-center border-b transition-opacity ${
            feedback.type === 'success'
              ? 'text-green-700 bg-green-50 dark:text-green-300 dark:bg-green-900/20 border-green-200 dark:border-green-800'
              : feedback.type === 'validation'
                ? 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800'
                : 'text-red-700 bg-red-50 dark:text-red-300 dark:bg-red-900/20 border-red-200 dark:border-red-800'
          }`}
        >
          {t(feedback.message)}
        </div>
      )}

      {/* ── Main content: CardManager (browsing) or Editor+Preview ── */}
      <main className="flex flex-1 overflow-hidden">
        {browsing ? (
          <section className="flex-1 flex flex-col">
            <CardManager
              cards={cards}
              deckName={selectedDeckName}
              onEditCard={handleEditCard}
              onDeleteCard={handleDeleteCard}
              loading={cardsLoading}
            />
          </section>
        ) : (
          <>
            <section className="flex-1 flex flex-col border-r border-gray-200 dark:border-gray-700">
              <EditorPane
                front={front}
                back={back}
                onFrontChange={handleFrontChange}
                onBackChange={handleBackChange}
                selectedDeckId={selectedDeckId}
                editingCardId={editingCardId}
                saving={saving}
                ai={ai}
                aiProvider={AI_PROVIDERS[aiSettings.provider].label}
                aiConfigured={Boolean(aiSettings.providers[aiSettings.provider].apiKey)}
                onGenerateAI={handleGenerateAI}
                onOpenAISettings={() => { setProfilePanel('ai'); navigate('profile'); }}
                onTutorialSave={tour?.step === 'save-card' ? handleSaveCard : undefined}
              />
            </section>

            <section data-tour="card-preview" className="flex-1 flex flex-col">
              <PreviewPane front={tour?.card?.front ?? front} back={tour?.card?.back ?? back} />
            </section>
          </>
        )}
      </main>
    </div>
  </WorkspaceLayout>;
}

export default App;
