import { useTranslation } from "../locale/languageContext.js";
import { useRef } from 'react';

function Action({ title, description, onClick, autoFocus, disabled, children }) {
  const { t } = useTranslation();
  return (
    <button className="group flex items-center gap-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 sm:p-8 sm:min-h-40 text-left enabled:hover:border-blue-500 dark:enabled:hover:border-gray-400 disabled:opacity-60"
      aria-label={t(title)} disabled={disabled} aria-description={t(description)} onClick={onClick} autoFocus={autoFocus}>
      <svg aria-hidden="true" className="size-12 shrink-0 text-blue-600 dark:text-lime-300" viewBox="0 0 48 48"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
      <span className="flex-1">
        <span className="block text-xl font-semibold tracking-tight">{t(title)}</span>
        <span className="block mt-1 text-sm text-gray-600 dark:text-gray-400">{t(description)}</span>
      </span>
      {!disabled && <svg aria-hidden="true" className="size-5 shrink-0 text-gray-500 dark:text-gray-400 group-hover:text-current"
        viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12h16m-6-6 6 6-6 6" />
      </svg>}
    </button>
  );
}

export default function HomeDashboard({ focus, onCapture, onCreateCard, hasDraft, decks, onRetry, onReview, onMistakeReview }) {
  const { t } = useTranslation();
  const picker = useRef(null);
  return <main className="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900 flex flex-col">
    <h1 className="sr-only">{t("Home")}</h1>
    <div className="grid sm:grid-cols-2 gap-4 w-full max-w-4xl m-auto px-4 sm:px-8 py-8">
      <Action title={t("错误记录")} description={t("快速保存到错题收件箱")} onClick={onCapture} autoFocus={focus === 'capture'}>
        <path d="M35 12V5H13a5 5 0 0 0-5 5v28m27-8v5H13a4 4 0 0 0 0 8h22v-8" fill="currentColor" fillOpacity=".08" />
        <path d="M15 13h10m-10 6h6m2 12 1-6 14-14a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L29 30zM36 13l5 5" />
      </Action>
      <Action title={t("闪卡创建")} description={hasDraft ? t("继续未保存的草稿") : t("编写问题与答案")}
        onClick={onCreateCard} autoFocus={focus === 'cards'}>
        <path d="m7 32-4-17q-.5-3 2.5-3.5L32 5q3-.5 3.5 2.5L36 10" />
        <rect x="10" y="15" width="35" height="26" rx="4" fill="currentColor" fillOpacity=".08" />
        <path d="M27.5 22v12m-6-6h12" />
      </Action>
      <Action title={t("错题复习")} description={t("按错误模式或课程复习")} onClick={onMistakeReview}>
        <path d="M35 13V5H13a5 5 0 0 0-5 5v28m1 0a4 4 0 0 1 4-4h6m-10 4a5 5 0 0 0 5 5h11" />
        <path d="M15 13h10m-10 6h6M42 27a11 11 0 1 0 0 8m0-16v8h-8" />
        <path d="m27 31 3 3 6-7" />
      </Action>
      <Action title={t("闪卡复习")} description={t("选择卡包开始复习")} autoFocus={focus === 'review'}
        onClick={() => picker.current.showModal()}>
        <path d="m7 32-4-17q-.5-3 2.5-3.5L32 5q3-.5 3.5 2.5L36 10" />
        <rect x="10" y="15" width="35" height="26" rx="4" fill="currentColor" fillOpacity=".08" />
        <path d="M34 26a7 7 0 1 0 0 5m0-11v6h-6" />
      </Action>
    </div>
    <dialog ref={picker} aria-labelledby="deck-picker-title"
      className="m-auto w-sm max-w-[90vw] max-h-[80dvh] rounded-xl bg-white dark:bg-gray-800 text-inherit p-6 backdrop:bg-black/50">
      <div className="flex items-center justify-between mb-5">
        <h2 id="deck-picker-title" className="text-lg font-semibold">{t("选择复习卡包")}</h2>
        <button className="text-gray-600 dark:text-gray-300" onClick={() => picker.current.close()}>{t("取消")}</button>
      </div>
      {decks === undefined ? <p role="status">{t("正在加载卡包…")}</p>
        : decks === null ? <p role="alert">{t("无法加载卡包。")}<button className="underline" onClick={onRetry}>{t("重试")}</button></p>
        : !decks.length ? <p>{t("还没有卡包。请先在「闪卡创建」中创建卡包。")}</p>
        : <div className="grid gap-2">{decks.map(deck => (
          <button key={deck.id} onClick={() => onReview(deck.id)}
            className="text-left p-3 border border-gray-200 dark:border-gray-700 rounded-lg hover:border-blue-500 wrap-anywhere">
            {deck.name}
          </button>
        ))}</div>}
    </dialog>
  </main>;
}
