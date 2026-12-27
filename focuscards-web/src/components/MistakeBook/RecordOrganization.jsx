import { useTranslation } from "../../locale/languageContext.js";
import { useState } from 'react';
import { localBoundary, splitTags } from '../../lib/mistakeBook/records.js';
import ClassificationHelp from './ClassificationHelp.jsx';
import FilterPicker from './FilterPicker.jsx';
import { errorCategories, recordTypes } from './classificationOptions.js';

const input = 'block w-full mt-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-2 py-1.5';
const primary = 'rounded-md bg-blue-600 px-3 py-2 text-white disabled:opacity-50';
const box = 'mb-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 text-sm';

export function RecordSearch({ filters, onApply, disabled }) {
  const { t } = useTranslation();
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState('');
  const [start, setStart] = useState(filters.start ?? '');
  const [end, setEnd] = useState(filters.end ?? '');
  const [expanded, setExpanded] = useState(() => Boolean(filters.start || filters.end
    || ['kinds', 'categories', 'tags'].some(key => filters[key]?.length)));

  function apply(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (start && end && start > end) { setError('End date must be on or after the start date.'); return; }
    setError('');
    onApply({
      ...filters, text: form.get('text').trim(), start, end, from: localBoundary(start), until: localBoundary(end, true),
      tags: splitTags(form.get('tags')),
    });
  }

  function clearDates() {
    setStart('');
    setEnd('');
    setError('');
    onApply({ ...filters, start: '', end: '', from: null, until: null });
  }

  function reset() {
    setStart('');
    setEnd('');
    setError('');
    setExpanded(false);
    onApply({});
    setResetKey(key => key + 1);
  }

  const groups = [
    ['kinds', 'Types', recordTypes], ['categories', 'Error categories', errorCategories],
  ];
  const filterCount = groups.filter(([key]) => filters[key]?.length).length
    + Number(Boolean(filters.start || filters.end)) + Number(Boolean(filters.tags?.length));
  return <form key={resetKey} className={box} onSubmit={apply}>
    <fieldset disabled={disabled} className="min-w-0">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-40 flex-1">{t("Search records")}<input className={input} name="text" type="search" maxLength={300} defaultValue={filters.text} placeholder={t("Text, type, category or tag")} />
        </label>
        <button className={primary}>{t("Search")}</button>
        <button type="button" className="p-2 underline" onClick={reset}>{t("Clear search")}</button>
      </div>
      <details className="mt-3" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="cursor-pointer">{t("Filters")}{filterCount > 0 ? t(" · {} active", filterCount) : ''}</summary>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="font-medium">{t("Captured date")}</span>
          <ClassificationHelp label={t("Captured date")} options={[]}
            intro={t("The date when this record was originally saved to FocusCards.")} />
          <button type="button" className="text-xs underline disabled:opacity-50"
            disabled={!start && !end && !filters.start && !filters.end} onClick={clearDates}>{t("Clear date range")}</button>
        </div>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label>{t("Start date")}<input className={input} name="start" type="date" value={start}
            onChange={event => { setStart(event.target.value); setError(''); }} /></label>
          <label>{t("End date")}<input className={input} name="end" type="date" value={end}
            onChange={event => { setEnd(event.target.value); setError(''); }} /></label>
        </div>
        <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">{t("Choices within a filter match any selected value. Different filters must all match.")}</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {groups.map(([key, label, options]) => <FilterPicker key={key} label={t(label)}
            options={["kind", "category"].includes(key) ? options.map(option => ({ ...option, name: t(option.name) })) : options}
            values={filters[key] ?? []} onChange={values => onApply({ ...filters, [key]: values })} />)}
          <label>{t("Tags (one per line)")}<textarea name="tags" rows={2} className={input} defaultValue={filters.tags?.join('\n')} /></label>
        </div>
      </details>
      {error && <p role="alert" className="mt-2">{t(error)}</p>}
    </fieldset>
  </form>;
}
