import { useEffect, useId, useState } from 'react';
import ClassificationHelp from './ClassificationHelp.jsx';
import { initialErrorTypes, recordTypes } from './classificationOptions.js';

const control = 'block w-full min-w-0 mt-1 p-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900';
const secondary = 'rounded-md px-3 py-2 border border-gray-300 dark:border-gray-600 disabled:opacity-50';
const own = (object, key) => Object.hasOwn(object, key);
const optionValue = value => 'set:' + value;
const fields = [
  ['kind', 'Type'], ['initial_error_type', 'Initial error type'], ['subject_id', 'Subject'],
  ['topic_id', 'Topic'], ['tags', 'Tags'],
];

function ChangeSelect({ label, value, options, onChange, help, current, canAdd, addDisabled, tagCount, onUndo }) {
  const id = useId();
  const showCurrent = value === '' && Boolean(current);
  return <div className="min-w-0">
    <div className="flex min-h-6 items-center gap-2">
      <label htmlFor={id}>{label}</label>
      {help}
      {onUndo && <button type="button" className="ml-auto text-xs underline"
        aria-label={`Undo ${label} change`} onClick={onUndo}>Undo</button>}
    </div>
    <div className="relative">
      <select id={id} className={control} value={value} aria-describedby={showCurrent ? `${id}-current` : undefined}
        onChange={event => onChange(event.target.value)}>
        <option value="" hidden />
        {tagCount > 0 && <option value="tags-selected" disabled>{tagCount} selected</option>}
        {value.startsWith('set:') && !options.some(option => optionValue(option.id) === value) &&
          <option value={value} disabled>Selected value unavailable</option>}
        {options.map(({ id, name }) => <option key={id} value={optionValue(id)}>{name}</option>)}
        {canAdd && <option value="add" disabled={addDisabled}>Add...</option>}
        <option value="clear">Clear</option>
      </select>
      {showCurrent && <span id={`${id}-current`} dir="auto"
        className="pointer-events-none absolute inset-s-2 inset-e-7 top-1/2 -translate-y-1/2 truncate">{current}</span>}
    </div>
  </div>;
}

export default function RecordClassification({ api, record, batchCount, changes, setChanges, save, createLabel, disabled, className }) {
  const [labels, setLabels] = useState(null);
  const [tags, setTags] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const [tagError, setTagError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [addition, setAddition] = useState(null);
  const batch = batchCount != null;
  const subjects = labels?.subjects ?? [];
  const effectiveSubject = own(changes, 'subject_id') ? changes.subject_id : record?.subject_id;
  const effectiveTopic = own(changes, 'topic_id') ? changes.topic_id : record?.topic_id;
  const availableTopics = labels?.topics ?? [];
  const topicSubject = availableTopics.find(topic => topic.id === effectiveTopic)?.subject_id;
  const incompatibleTopic = effectiveTopic && (own(changes, 'subject_id') || own(changes, 'topic_id')) &&
    (!effectiveSubject ? !batch || own(changes, 'subject_id') : topicSubject && topicSubject !== effectiveSubject);
  const editableTags = own(changes, 'tags') ? changes.tags ?? [] : record?.tags ?? [];

  useEffect(() => {
    const controller = new AbortController();
    api.taxonomy(controller.signal).then(value => {
      if (!controller.signal.aborted) setLabels(value);
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    api.tagOptions(controller.signal).then(value => {
      if (!controller.signal.aborted) setTags(value);
    }).catch(() => { if (!controller.signal.aborted) setTagError(true); });
    return () => controller.abort();
  }, [api, retry]);

  const subjectNames = new Map(subjects.map(row => [row.id, row.name]));
  const options = {
    kind: recordTypes,
    initial_error_type: initialErrorTypes,
    subject_id: subjects,
    topic_id: availableTopics
      .filter(topic => effectiveSubject ? topic.subject_id === effectiveSubject : batch && !own(changes, 'subject_id'))
      .map(topic => ({ ...topic, name: effectiveSubject ? topic.name : subjectNames.get(topic.subject_id) + ' / ' + topic.name })),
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

  async function add() {
    if (disabled || !addition?.name.trim()) return;
    const { key } = addition;
    const name = addition.name.trim();
    if (key === 'tags') {
      addTag(name.toLowerCase());
      setAddition(null);
      return;
    }
    if (key === 'topic_id' && !effectiveSubject) return;
    const label = await createLabel(name, key === 'topic_id' ? effectiveSubject : null);
    if (!label) return;
    const group = key === 'topic_id' ? 'topics' : 'subjects';
    setLabels(previous => ({ ...previous, [group]: [...previous[group], label] }));
    update(key, label.id);
    setAddition(null);
  }

  const canSave = !addition && !incompatibleTopic && Object.keys(changes).length > 0;
  const currentLabel = key => {
    if (!record || !record[key]) return '';
    if (key === 'tags') return record.tags.join(', ');
    if (key === 'topic_id') return availableTopics.find(topic => topic.id === record[key])?.name;
    return options[key].find(option => option.id === record[key])?.name;
  };
  const currentOption = key => key !== 'tags' && options[key].some(option => option.id === record?.[key])
    ? optionValue(record[key]) : '';
  return <form aria-label={batch ? 'Batch classification' : 'Classification'} className={className}
    onSubmit={event => { event.preventDefault(); if (canSave && !disabled) void save(changes); }}>
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="mb-3 font-semibold">{batch ? `Batch classification · ${batchCount} selected` : 'Classification'}</legend>
      {batch && <p className="text-gray-600 dark:text-gray-300">Changing the subject requires setting or clearing any incompatible topic. Selected tags replace existing tags on the selected records.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([key, label]) => <div key={key}>
          <ChangeSelect label={label} options={options[key]} current={currentLabel(key)}
            value={addition?.key === key ? 'add' : !own(changes, key) ? currentOption(key) : changes[key] === null ? 'clear'
              : key === 'tags' ? 'tags-selected' : optionValue(changes[key])}
            onChange={value => choose(key, value)}
            onUndo={own(changes, key) && (batch || key === 'tags') ? () => {
              if (addition?.key === key) setAddition(null);
              update(key, undefined);
            } : null}
            canAdd={['subject_id', 'topic_id', 'tags'].includes(key)}
            addDisabled={(key === 'subject_id' && !labels) || (key === 'topic_id' && (!labels || !effectiveSubject))}
            tagCount={key === 'tags' && own(changes, 'tags') ? editableTags.length : 0}
            help={!batch && key === 'kind' ? <ClassificationHelp label="Type" options={recordTypes} />
              : !batch && key === 'initial_error_type' ? <ClassificationHelp label="Initial error type" options={initialErrorTypes}
                intro="Your preliminary assessment. Leave the value unchanged if you are unsure." /> : null} />
          {key === 'topic_id' && !effectiveSubject &&
            <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">Choose a subject before adding a topic.</p>}
          {addition?.key === key && <div className="mt-2">
            <label>{key === 'tags' ? 'Tag name' : `${label} name`}
              <input className={control} autoFocus value={addition.name}
                onChange={event => setAddition({ key, name: event.target.value })}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void add(); }
                }} />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={secondary} disabled={!addition.name.trim()} onClick={() => void add()}>
                {key === 'tags' ? 'Add tag' : 'Create label'}
              </button>
              <button type="button" className={secondary} onClick={() => setAddition(null)}>Cancel</button>
            </div>
          </div>}
          {key === 'tags' && editableTags.length > 0 && <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Selected tags">
            {editableTags.map(tag => <li key={tag} className="max-w-full">
              <button type="button" className="rounded-md bg-blue-50 dark:bg-gray-700 px-2 py-1 text-xs wrap-anywhere"
                aria-label={`Remove tag ${tag}`} disabled={editableTags.length === 1}
                title={editableTags.length === 1 ? 'Choose Clear to remove all tags' : undefined}
                onClick={() => update('tags', editableTags.filter(name => name !== tag))}>{tag} ×</button>
            </li>)}
          </ul>}
        </div>)}
      </div>
      {incompatibleTopic && <p role="alert">Choose a topic for the selected subject or clear the topic.</p>}
      {(loadError || tagError) && <p role="alert">
        {loadError ? 'Couldn’t load subjects and topics. ' : 'Couldn’t load existing tags. '}
        <button type="button" className="underline" onClick={() => { setLoadError(false); setTagError(false); setRetry(n => n + 1); }}>Retry</button>
      </p>}
      {!labels && !loadError && <p role="status">Loading subjects and topics…</p>}
      <button type="submit" disabled={!canSave} className="rounded-md bg-blue-600 text-white px-4 py-2 disabled:opacity-50">
        {batch ? 'Save batch classification' : 'Save classification'}
      </button>
    </fieldset>
  </form>;
}
