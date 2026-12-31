import { useTranslation } from "../../locale/languageContext.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { fetchAccountOverview, registeredDays } from '../../lib/accountOverview.js';
import AISettings from './AISettings.jsx';
import FlashcardProfile from './FlashcardProfile.jsx';
import MistakeProfile from './MistakeProfile.jsx';
import AccountSecurity from './AccountSecurity.jsx';

const formatDate = (value, language) => value && !Number.isNaN(new Date(value).getTime())
  ? new Date(value).toLocaleDateString(language) : '—';

const panels = [['account', 'Account'], ['ai', 'AI API'], ['mistakes', 'Mistake Profile'], ['cards', 'Flashcard Profile']];

export default function UserProfile({ user, mistakeBookEnabled, panel, onChangePanel, accountMessage,
  onOpenEditor, onDeckAction, onOverviewLoaded, accountAI }) {
  const { t, language } = useTranslation();
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef({ version: 0 });

  const load = useCallback(async () => {
    const requests = request.current;
    const current = ++requests.version;
    setLoading(true);
    setError('');
    try {
      const next = await fetchAccountOverview(supabase);
      if (current !== requests.version) return;
      setOverview(next);
      onOverviewLoaded(next);
    } catch (failure) {
      if (current === requests.version) setError(failure.message);
    } finally {
      if (current === requests.version) setLoading(false);
    }
  }, [onOverviewLoaded]);

  const showCards = panel === 'cards';
  useEffect(() => {
    const requests = request.current;
    void load();
    // The overview also supplies the canonical username. Only keep the
    // card statistics live while their panel is visible.
    if (!showCards) return () => { ++requests.version; };
    const channel = supabase.channel(`account-overview-${user.id}`);
    for (const table of ['decks', 'cards', 'check_ins']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => { void load(); });
    }
    channel.subscribe();
    // Refresh on returning to the tab, and across midnight / new due times.
    const visible = () => { if (!document.hidden) void load(); };
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(visible, 60000);
    return () => {
      ++requests.version;
      void supabase.removeChannel(channel);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
      window.clearInterval(timer);
    };
  }, [load, user.id, showCards]);

  const username = overview?.username || user.user_metadata?.username || t('未设置用户名');
  const days = registeredDays(user.created_at);
  return <main className="user-profile-page" aria-label={t("个人信息")}>
    <div className="profile-container">
      <header className="profile-identity">
        <div className="profile-avatar" aria-hidden="true">{Array.from(username)[0].toUpperCase()}</div>
        <div className="profile-heading">
          <p className="profile-eyebrow">{t("个人信息")}</p>
          <h1>{username}</h1>
          <p>{user.email || t("未绑定邮箱")}
            {user.email && <span className="profile-email-status">{user.email_confirmed_at ? t("已确认") : t("未确认")}</span>}
          </p>
        </div>
        <dl className="profile-account-details">
          <div><dt>{t("注册日期")}</dt><dd>{formatDate(user.created_at, language)}</dd></div>
          <div><dt>{t("注册天数")}</dt><dd>{days == null ? '—' : t(days === 1 ? '{} day' : '{} days', days)}</dd></div>
        </dl>
      </header>

      <div className="profile-panels" role="group" aria-label={t("个人设置与统计")}>
        {panels.map(([id, label]) => (id !== 'mistakes' || mistakeBookEnabled) &&
          <button key={id} aria-pressed={panel === id} onClick={() => onChangePanel(id)}>{t(label)}</button>)}
      </div>
      {panel === 'account' && <AccountSecurity user={user} callbackMessage={accountMessage} />}
      <div hidden={panel !== 'ai'}>
        {accountAI.status === 'ready' ? <AISettings settings={accountAI.settings} onSave={accountAI.save}
          mistakeBookEnabled={mistakeBookEnabled} /> : <section className="profile-ai-settings">
          {accountAI.status === 'loading' ? <p role="status">{t('Loading saved AI settings…')}</p> : <>
            <p role="alert">{t('Could not load your saved AI settings.')}</p>
            <button className="ai-secondary-button" type="button" onClick={accountAI.retry}>{t('Retry')}</button>
          </>}
        </section>}
      </div>
      {mistakeBookEnabled && panel === 'mistakes' && <MistakeProfile userId={user.id} />}
      {showCards && <FlashcardProfile overview={overview} loading={loading} error={error} load={load}
        onDeckAction={onDeckAction} onOpenEditor={onOpenEditor} formatDate={value => formatDate(value, language)} />}
    </div>
  </main>;
}
