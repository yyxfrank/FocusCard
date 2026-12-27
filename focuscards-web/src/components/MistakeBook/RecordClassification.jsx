import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useId, useState } from 'react';
import ClassificationHelp from './ClassificationHelp.jsx';
import { recordTypes } from './classificationOptions.js';

const control = 'block w-full min-w-0 mt-1 p-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900';
const secondary = 'rounded-md px-3 py-2 border border-gray-300 dark:border-gray-600 disabled:opacity-50';
const own = (object, key) => Object.hasOwn(object, key);
const optionValue = value => 'set:' + value;
const fields = [
  ['kind', 'Type'], ['tags', 'Tags'],
];

function ChangeSelect({ label, value, options, onChange, help, current, canAdd, tagCount, onUndo }) {
  const { t } = useTranslation();
  const id = useId();
  const showCurrent = value === '' && Boolean(current);
  return <div className="min-w-0">
    <div className="flex min-h-6 items-center gap-2">
      <label htmlFor={id}>{t(label)}</label>
      {help}
      {onUndo && <button type="button" className="ml-auto text-xs underline"
        aria-label={t("Undo {} change", label)} onClick={onUndo}>{t("Undo")}</button>}
    </div>
    <div className="relative">
      <select id={id} className={control} value={value} aria-describedby={showCurrent ? `${id}-current` : undefined}
        onChange={event => onChange(event.target.value)}>
        <option value="" hidden />
        {tagCount > 0 && <option value="tags-selected" disabled>{tagCount} {t("selected")}</option>}
        {value.startsWith('set:') && !options.some(option => optionValue(option.id) === value) &&
          <option value={value} disabled>{t("Selected value unavailable")}</option>}
        {options.map(({ id, name }) => <option key={id} value={optionValue(id)}>{name}</option>)}
        {canAdd && <option value="add">{t("Add...")}</option>}
        <option value="clear">{t("Clear")}</option>
      </select>
      {showCurrent && <span id={`${id}-current`} dir="auto"
        className="pointer-events-none absolute inset-s-2 inset-e-7 top-1/2 -translate-y-1/2 truncate">{current}</span>}
    </div>
  </div>;
}

export default function RecordClassification({ api, record, batchCount, changes, setChanges, save, disabled, className }) {
  const { t } = useTranslation();
  const [tags, setTags] = useState([]);
  const [tagError, setTagError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [addition, setAddition] = useState(null);
  const batch = batchCount != null;
  const editableTags = own(changes, 'tags') ? changes.tags ?? [] : record?.tags ?? [];

  useEffect(() => {
    const controller = new AbortController();
    api.tagOptions(controller.signal).then(value => {
      if (!controller.signal.aborted) setTags(value);
    }).catch(() => { if (!controller.signal.aborted) setTagError(true); });
    return () => controller.abort();
  }, [api, retry]);

  const options = {
    kind: recordTypes,
    tags: [...new Set([...tags, ...editableTags])].map(tag => ({ id: tag, name: tag })),
  };

  function update(key, value) {
    const sameAsSaved = record && (key === 'tags'
      ? (value ?? []).length === record.tags.length && record.tags.every(tag => value?.includes(tag))
      : value === (record[key] ?? null));
    setChanges(previous => {
      const next = { ...previous };
      if (value === undefined || sameAsSaved) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  function addTag(tag) {
    update('tags', [...new Set([...editableTags, tag])]);
  }

  function choose(key, value) {
    setAddition(value === 'add' ? { key, name: '' } : null);
    if (value === 'add') return;
    if (value === '') update(key, undefined);
    else if (value === 'clear') update(key, null);
    else if (key === 'tags') addTag(value.slice(4));
    else update(key, value.slice(4));
  }

  function add() {
    if (disabled || !addition?.name.trim()) return;
    addTag(addition.name.trim().toLowerCase());
    setAddition(null);
  }

  const canSave = !addition && Object.keys(changes).length > 0;
  const currentLabel = key => {
    if (!record || !record[key]) return '';
    if (key === 'tags') return record.tags.join(', ');
    return options[key].find(option => option.id === record[key])?.name;
  };
  const currentOption = key => key !== 'tags' && options[key].some(option => option.id === record?.[key])
    ? optionValue(record[key]) : '';
  return <form aria-label={batch ? t("Batch classification") : t("Classification")} className={className}
    onSubmit={event => { event.preventDefault(); if (canSave && !disabled) void save(changes); }}>
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="mb-3 font-semibold">{batch ? t("Batch classification · {} selected", batchCount) : t("Classification")}</legend>
      {batch && <p className="text-gray-600 dark:text-gray-300">{t("Selected tags replace existing tags on the selected records.")}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([key, label]) => <div key={key}>
          <ChangeSelect label={t(label)} options={key === "kind" ? options[key].map(option => ({ ...option, name: t(option.name) })) : options[key]}
            current={key === "kind" ? t(currentLabel(key)) : currentLabel(key)}
            value={addition?.key === key ? 'add' : !own(changes, key) ? currentOption(key) : changes[key] === null ? 'clear'
              : key === 'tags' ? 'tags-selected' : optionValue(changes[key])}
            onChange={value => choose(key, value)}
            onUndo={own(changes, key) && (batch || key === 'tags') ? () => {
              if (addition?.key === key) setAddition(null);
              update(key, undefined);
            } : null}
            canAdd={key === 'tags'}
            tagCount={key === 'tags' && own(changes, 'tags') ? editableTags.length : 0}
            help={key === 'kind' ? <ClassificationHelp label={t("Type")} options={recordTypes} /> : null} />
          {addition?.key === key && <div className="mt-2">
            <label>{t("Tag name")}<input className={control} autoFocus value={addition.name}
                onChange={event => setAddition({ key, name: event.target.value })}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void add(); }
                }} />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={secondary} disabled={!addition.name.trim()} onClick={add}>{t("Add tag")}</button>
              <button type="button" className={secondary} onClick={() => setAddition(null)}>{t("Cancel")}</button>
            </div>
          </div>}
          {key === 'tags' && editableTags.length > 0 && <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("Selected tags")}>
            {editableTags.map(tag => <li key={tag} className="max-w-full">
              <button type="button" className="rounded-md bg-blue-50 dark:bg-gray-700 px-2 py-1 text-xs wrap-anywhere"
                aria-label={t("Remove tag {}", tag)} disabled={editableTags.length === 1}
                title={editableTags.length === 1 ? t("Choose Clear to remove all tags") : undefined}
                onClick={() => update('tags', editableTags.filter(name => name !== tag))}>{tag} ×</button>
            </li>)}
          </ul>}
        </div>)}
      </div>
      {tagError && <p role="alert">{t("Couldn’t load existing tags.")}{' '}
        <button type="button" className="underline" onClick={() => { setTagError(false); setRetry(value => value + 1); }}>{t("Retry")}</button>
      </p>}
      <button type="submit" disabled={!canSave} className="rounded-md bg-blue-600 text-white px-4 py-2 disabled:opacity-50">
        {batch ? t("Save batch classification") : t("Save classification")}
      </button>
    </fieldset>
  </form>;
}
