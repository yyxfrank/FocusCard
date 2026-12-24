import { useEffect, useId, useState } from 'react';
import ClassificationHelp from './ClassificationHelp.jsx';
import { initialErrorTypes, recordTypes } from './classificationOptions.js';

const control = 'block w-full min-w-0 mt-1 p-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900';
const secondary = 'rounded-md px-3 py-2 border border-gray-300 dark:border-gray-600 disabled:opacity-50';

function SelectField({ label, value, options, onChange, disabled, help }) {
  const id = useId();
  return <div className="min-w-0">
    <div className="flex min-h-6 items-center gap-2">
      <label htmlFor={id}>{label}</label>
      {help}
    </div>
    <select id={id} className={control} value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      <option value="">Unspecified</option>
      {options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select>
  </div>;
}

export default function RecordClassification({ api, draft, setDraft, save, createLabel, busy, disabled, canSave }) {
  const [taxonomy, setTaxonomy] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [tag, setTag] = useState('');
  const [newLabel, setNewLabel] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    api.taxonomy(controller.signal).then(data => {
      if (!controller.signal.aborted) setTaxonomy(data);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError(true);
    });
    return () => controller.abort();
  }, [api, retry]);

  function update(field, value) {
    setDraft(previous => ({ ...previous, [field]: value }));
  }

  function chooseSubject(value) {
    setNewLabel(null);
    setDraft(previous => ({ ...previous, subject_id: value, topic_id: '' }));
  }

  function addTag() {
    const name = tag.trim();
    if (name && !draft.tags.includes(name)) update('tags', [...draft.tags, name]);
    setTag('');
  }

  async function addLabel() {
    if (!newLabel?.name.trim()) return;
    const subjectId = newLabel.field === 'topic_id' ? draft.subject_id : null;
    const label = await createLabel(newLabel.name.trim(), subjectId);
    if (!label) return;
    if (subjectId) {
      setTaxonomy(previous => ({ ...previous, topics: [...previous.topics, label] }));
      update('topic_id', label.id);
    } else {
      setTaxonomy(previous => ({ ...previous, subjects: [...previous.subjects, label] }));
      chooseSubject(label.id);
    }
    setNewLabel(null);
  }

  const subjects = taxonomy?.subjects ?? [];
  const topics = taxonomy?.topics.filter(topic => topic.subject_id === draft.subject_id) ?? [];

  return <form aria-labelledby="classification-title" onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend id="classification-title" className="mb-3 font-semibold">Classification</legend>
      <div className="grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4">
        <SelectField label="Type" value={draft.kind} options={recordTypes} onChange={value => update('kind', value)}
          help={<ClassificationHelp label="Type" options={recordTypes} />} />
        <SelectField label="Initial error type" value={draft.initial_error_type} options={initialErrorTypes}
          onChange={value => update('initial_error_type', value)}
          help={<ClassificationHelp label="Initial error type" options={initialErrorTypes}
            intro="Your preliminary assessment. Choose Unspecified if you’re unsure. A confirmed diagnosis is recorded separately." />} />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <SelectField label="Subject" value={draft.subject_id} options={subjects} onChange={chooseSubject} disabled={!taxonomy} />
          <button type="button" disabled={!taxonomy} className="mt-2 underline disabled:opacity-50"
            onClick={() => setNewLabel({ field: 'subject_id', name: '' })}>New subject</button>
        </div>
        <div>
          <SelectField label="Topic" value={draft.topic_id} options={topics}
            onChange={value => update('topic_id', value)} disabled={!taxonomy || !draft.subject_id} />
          <button type="button" disabled={!taxonomy || !draft.subject_id} className="mt-2 underline disabled:opacity-50"
            onClick={() => setNewLabel({ field: 'topic_id', name: '' })}>New topic</button>
        </div>
      </div>

      {loadError && <p role="alert">Couldn’t load subjects and topics. <button type="button" className="underline"
        onClick={() => { setLoadError(false); setRetry(value => value + 1); }}>Retry labels</button></p>}
      {!taxonomy && !loadError && <p role="status">Loading subjects and topics…</p>}

      {newLabel && <div className="rounded-md border border-gray-200 dark:border-gray-700 p-3">
        <label>
          {newLabel.field === 'subject_id' ? 'Subject name' : 'Topic name'}
          <input className={control} autoFocus value={newLabel.name}
            onChange={event => setNewLabel({ ...newLabel, name: event.target.value })}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void addLabel(); }
            }} />
        </label>
        <div className="flex gap-2 mt-2">
          <button type="button" className={secondary} disabled={!newLabel.name.trim()} onClick={() => void addLabel()}>Create label</button>
          <button type="button" className={secondary} onClick={() => setNewLabel(null)}>Cancel</button>
        </div>
      </div>}

      <div>
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            New tag
            <input className={control} value={tag} onChange={event => setTag(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(); }
              }} />
          </label>
          <button type="button" className={`${secondary} shrink-0`} onClick={addTag} disabled={!tag.trim()}>Add tag</button>
        </div>
        {draft.tags.length > 0 && <ul className="flex flex-wrap gap-2 mt-3" aria-label="Tags">
          {draft.tags.map(name => <li key={name} className="max-w-full">
            <button type="button" className={`${secondary} wrap-anywhere text-left`} aria-label={`Remove tag ${name}`}
              onClick={() => update('tags', draft.tags.filter(value => value !== name))}>{name} ×</button>
          </li>)}
        </ul>}
      </div>
      <button type="submit" disabled={!canSave || busy} className="rounded-md bg-blue-600 text-white px-4 py-2 disabled:opacity-50">
        Save classification
      </button>
    </fieldset>
  </form>;
}
