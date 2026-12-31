import { useTranslation } from "../locale/languageContext.js";
import HelpCenter from './Tutorial/HelpCenter.jsx';
const workspaces = [
  ['home', 'Home'],
  ['mistake-book', 'Mistake Book'],
  ['cards', 'Flashcards'],
  ['profile', 'Profile'],
];

const cardViews = [
  ['editor', 'Editor'],
  ['browse', 'Cards'],
  ['review', 'Review'],
];

function Divider() {
  return <span className="crumb-divider" aria-hidden="true">/</span>;
}

export default function WorkspaceLayout({ navigation, busy = false, leaveMessage, bookPage = 'Inbox', children }) {
  const { t } = useTranslation();
  const { workspace, cardView, enabled, hasDeck, onNavigate, accountBar } = navigation;
  const locked = busy || navigation.saving;
  const inCards = workspace === 'cards';
  const inBook = workspace === 'mistake-book';
  const current = inCards ? cardView : workspace;

  function go(destination) {
    if (locked || destination === current || destination === workspace) return;
    if (leaveMessage && !window.confirm(t(leaveMessage))) return;
    onNavigate(destination);
  }

  return <div className="contents">
    <header className="workspace-header">
      <nav aria-label={t("Breadcrumb")}>
        <ol className="workspace-path">
          <li>
            <button type="button" className="workspace-brand" disabled={locked}
              aria-label={t("FocusCards")} title={enabled ? t("Home") : t("Flashcards")}
              onClick={() => go(enabled ? 'home' : 'editor')}>
              <span className="workspace-logo" aria-hidden="true">{t("F")}</span>
              <span>{t("FocusCards")}</span>
            </button>
          </li>
          <li>
            <Divider />
            <div className="workspace-picker">
              <select data-tour="workspace" aria-label={t("Switch workspace")} value={workspace} disabled={locked} autoFocus={inCards}
                aria-current={!inCards && !inBook ? 'page' : undefined}
                onChange={event => go(event.target.value)}>
                {workspaces.map(([id, label]) => (
                  (enabled || id === 'cards' || id === 'profile') && <option key={id} value={id}>{t(label)}</option>
                ))}
              </select>
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="m4 6 4 4 4-4" />
              </svg>
            </div>
          </li>
          {inBook && <li><Divider /><span aria-current="page">{t(bookPage)}</span></li>}
          {inCards && <li>
            <Divider />
            <div className="card-views">
              {cardViews.map(([id, label]) => (
                <button type="button" key={id} disabled={locked || (id !== current && id !== 'editor' && !hasDeck)}
                  data-tour={id === 'editor' ? 'card-editor' : undefined}
                  title={id !== current && id !== 'editor' && !hasDeck ? t("Select a deck first") : undefined}
                  aria-current={current === id ? 'page' : undefined} onClick={() => go(id)}>
                  {t(label)}
                </button>
              ))}
            </div>
          </li>}
        </ol>
      </nav>
      <div className="workspace-account">
        {accountBar}
        <HelpCenter bookEnabled={enabled} replay={navigation.replayTutorial} />
      </div>
    </header>
    <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
    {navigation.tutorialOverlay}
  </div>;
}
