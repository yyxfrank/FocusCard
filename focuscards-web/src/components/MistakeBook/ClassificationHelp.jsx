import { useTranslation } from "../../locale/languageContext.js";
import { useId, useRef } from 'react';

export default function ClassificationHelp({ label, intro, options }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useRef(null);

  return <>
    <button type="button" aria-label={t("About {}", label)} aria-haspopup="dialog" aria-controls={id}
      className="inline-flex size-6 items-center justify-center rounded-full border border-gray-300 dark:border-gray-600 text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-700"
      onClick={() => dialog.current.showModal()}>?</button>
    <dialog ref={dialog} id={id} aria-labelledby={`${id}-title`}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 shadow-lg backdrop:bg-black/50"
      onClick={event => { if (event.target === event.currentTarget) dialog.current.close(); }}>
      <div className="flex max-h-[min(36rem,85dvh)] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-gray-200 dark:border-gray-700 px-4 py-3 sm:px-5">
          <h2 id={`${id}-title`} className="font-semibold">{t(label)}</h2>
          <button type="button" autoFocus className="rounded-md px-2 py-1 underline"
            onClick={() => dialog.current.close()}>{t("Close")}</button>
        </header>
        <div className="overflow-y-auto px-4 py-4 sm:px-5" tabIndex={0} role="region"
          aria-label={options.length ? t("{} options", label) : t("{} explanation", label)}>
          {intro && <p className="text-gray-600 dark:text-gray-300">{t(intro)}</p>}
          {options.length > 0 && <dl className={`divide-y divide-gray-200 dark:divide-gray-700${intro ? ' mt-3' : ''}`}>
            {options.map(({ id: key, name, definition }) => <div key={key} className="py-2 first:pt-0 last:pb-0">
              <dt className="font-medium">{t(name)}</dt>
              <dd className="mt-1">{t(definition)}</dd>
            </div>)}
          </dl>}
        </div>
      </div>
    </dialog>
  </>;
}
