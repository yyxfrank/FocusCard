import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useRef, useState } from 'react';

const actions = [
  ['browse', '查看闪卡信息', '☷'],
  ['add', '添加闪卡', '+'],
  ['review', '开始复习', '→'],
];


export default function FlashcardProfile({ overview, loading, error, load, onDeckAction, onOpenEditor, formatDate }) {
  const { t, language } = useTranslation();
  const formatNumber = value => value == null ? "—" : Number(value).toLocaleString(language);
  const [menu, setMenu] = useState(null);
  const menuRef = useRef(null);
  const menuTrigger = useRef(null);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenu(null);
    };
    const close = () => setMenu(null);
    // A scroll that brought the trigger into view can fire after the click.
    const onScroll = () => {
      if (menuTrigger.current?.getBoundingClientRect().top !== menu.triggerTop) close();
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  const openMenu = (event, deck, keyboard = false) => {
    event.preventDefault();
    menuTrigger.current = event.currentTarget.querySelector?.('.profile-deck-actions') || event.currentTarget;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = keyboard ? rect.left : event.clientX;
    const y = keyboard ? rect.bottom : event.clientY;
    setMenu({ deck, triggerTop: menuTrigger.current.getBoundingClientRect().top,
      x: Math.max(8, Math.min(x, window.innerWidth - 248)),
      y: Math.max(8, Math.min(y, window.innerHeight - 208)) });
  };

  const menuKeys = (event) => {
    const buttons = Array.from(menuRef.current.querySelectorAll('button'));
    const index = buttons.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault(); setMenu(null); menuTrigger.current?.focus();
    } else if (event.key === 'Tab') {
      setMenu(null);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  };

  const stats = [
    ['卡包数量', overview?.decks.length, '个卡包'],
    ['闪卡总数', overview?.cardCount, '张闪卡'],
    ['当前到期', overview?.dueCount, '张待复习闪卡'],
    ['连续打卡', overview?.streak, '天 · 完成复习后打卡'],
  ];

  return <section aria-label={t("闪卡统计")}>
    <div className="profile-nav">
      <span className={`profile-checkin ${overview?.checkedInToday ? 'is-complete' : ''}`}>
        <span className="status-dot" />{!overview ? loading ? t("打卡状态加载中") : t("打卡状态暂不可用") : overview.checkedInToday ? t("今天已打卡") : t("今天尚未打卡")}
      </span>
      <button className="profile-refresh" onClick={() => { void load(); }} disabled={loading}>
        {loading ? t("更新中…") : t("刷新统计")}
      </button>
    </div>

    {error && <div className="profile-error" role="alert"><span>{t(error)}{overview && t(" 当前显示上次成功加载的数据。")}</span>
      <button onClick={() => { void load(); }} disabled={loading}>{t("重试")}</button></div>}
    {loading && <p className="profile-loading" role="status">{t("正在更新闪卡统计…")}</p>}

    <section className="profile-stat-grid" aria-label={t("学习统计")} aria-busy={loading}>
      {stats.map(([label, value, caption]) => <div key={label} className="profile-stat">
        <h2>{t(label)}</h2><strong>{formatNumber(value)}</strong><p>{t(caption)}</p>
      </div>)}
    </section>

    <section className="profile-review-summary" aria-labelledby="profile-review-title">
      <div><p className="profile-eyebrow">{t("下一次复习")}</p><h2 id="profile-review-title">{t("明天待复习")}</h2>
        <p>{t("截至明天结束到期的卡片，包含尚未完成的逾期卡片。")}<br />{t("按本地日期和当前计划统计，不受每日复习上限限制，今天复习后数量会变化。")}</p>
      </div>
      <div className="profile-due-number"><strong>{formatNumber(overview?.tomorrowDueCount)}</strong><span>{t("张闪卡")}</span></div>
    </section>

    <section className="profile-library" aria-labelledby="profile-library-title" aria-busy={loading}>
      <div className="profile-library-heading"><div><h2 id="profile-library-title">{t("我的卡包")} <span>{formatNumber(overview?.decks.length)}</span></h2>
        <p>{t("点击名称查看闪卡，右键卡包或点击 ⋯ 选择其他操作。")}</p></div></div>
      {!overview ? <div className="profile-empty">{loading ? t("正在加载卡包…") : t("暂时无法加载卡包，请重试。")}</div>
        : !overview.decks.length ? <div className="profile-empty"><h3>{t("你的第一个卡包，从这里开始")}</h3>
          <p>{t("在闪卡界面创建卡包，再添加想记住的知识。")}</p><button className="profile-back" onClick={onOpenEditor}>{t("去创建卡包 →")}</button></div>
        : <div className="profile-deck-list">{overview.decks.map((deck, index) => <article className="profile-deck" key={deck.id}
          onContextMenu={(event) => openMenu(event, deck)}>
          <span className="profile-deck-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <button className="profile-deck-name" onClick={() => onDeckAction(deck, 'browse')}
            onKeyDown={(event) => { if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openMenu(event, deck, true); }}>
            <strong>{deck.name}</strong><span>{t("创建于")} {formatDate(deck.created_at)}</span>
          </button>
          <div className="profile-deck-count"><strong>{formatNumber(deck.card_count)}</strong><span>{t("张闪卡")}</span></div>
          <div className="profile-deck-count"><strong>{formatNumber(deck.tomorrow_due_count)}</strong><span>{t("明天待复习")}</span></div>
          <button className="profile-deck-actions" aria-label={t("{}的卡包操作", deck.name)} aria-haspopup="menu"
            aria-expanded={menu?.deck.id === deck.id} aria-controls={menu?.deck.id === deck.id ? 'profile-deck-menu' : undefined}
            onClick={(event) => openMenu(event, deck, true)}>⋯</button>
        </article>)}</div>}
    </section>

    {menu && <div id="profile-deck-menu" ref={menuRef} className="profile-context-menu" role="menu"
      aria-label={t("{}的卡包操作", menu.deck.name)} style={{ left: menu.x, top: menu.y }} onKeyDown={menuKeys}>
      <p className="profile-menu-heading">{menu.deck.name}</p>
      {actions.map(([action, label, icon]) => <button key={action} role="menuitem" onClick={() => {
        const deck = menu.deck;
        setMenu(null);
        menuTrigger.current?.focus();
        onDeckAction(deck, action);
      }}><span aria-hidden="true">{icon}</span>{t(label)}</button>)}
    </div>}
  </section>;
}
