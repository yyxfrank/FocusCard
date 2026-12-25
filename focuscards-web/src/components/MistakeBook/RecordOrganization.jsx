import { useMemo, useState } from 'react';
import ClassificationHelp from './ClassificationHelp.jsx';
import FilterPicker from './FilterPicker.jsx';
import { initialErrorTypes, recordTypes } from './classificationOptions.js';

const input = 'block w-full mt-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-2 py-1.5';
const primary = 'rounded-md bg-blue-600 px-3 py-2 text-white disabled:opacity-50';
const box = 'mb-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 text-sm';

function LabelStatus({ labels, error, retry }) {
  if (labels) return null;
  return error
    ? <p role="alert">Couldn’t load subjects and topics. <button type="button" className="underline" onClick={retry}>Retry labels</button></p>
    : <p role="status">Loading subjects and topics…</p>;
}

function localBoundary(date, nextDay = false) {
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day + Number(nextDay)).toISOString();
}

export function RecordSearch({ filters, onApply, taxonomy, disabled }) {
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState('');
  const [start, setStart] = useState(filters.start ?? '');
  const [end, setEnd] = useState(filters.end ?? '');
  const [expanded, setExpanded] = useState(() => Boolean(filters.start || filters.end
    || ['subjects', 'topics', 'kinds', 'errorTypes', 'tags'].some(key => filters[key]?.length)));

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

  const { labels } = taxonomy;
  const topicOptions = useMemo(() => {
    if (!labels) return null;
    const subjectNames = new Map(labels.subjects.map(({ id, name }) => [id, name]));
    const selectedSubjects = new Set(filters.subjects);
    return labels.topics.map(topic => ({
      ...topic,
      name: subjectNames.get(topic.subject_id) + ' / ' + topic.name,
      outsideScope: selectedSubjects.size > 0 && !selectedSubjects.has(topic.subject_id),
    }));
  }, [labels, filters.subjects]);
  const hasOutsideTopics = topicOptions?.some(topic => topic.outsideScope && filters.topics?.includes(topic.id));
  const groups = [
    ['subjects', 'Subjects', labels?.subjects], ['topics', 'Topics', topicOptions],
    ['kinds', 'Types', recordTypes], ['errorTypes', 'Initial error types', initialErrorTypes],
  ];
  const filterCount = groups.filter(([key]) => filters[key]?.length).length
    + Number(Boolean(filters.start || filters.end)) + Number(Boolean(filters.tags?.length));
  return <form key={resetKey} className={box} onSubmit={apply}>
    <fieldset disabled={disabled} className="min-w-0">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-40 flex-1">Search records
          <input className={input} name="text" type="search" maxLength={300} defaultValue={filters.text} placeholder="Text, topic, type or tag" />
        </label>
        <button className={primary}>Search</button>
        <button type="button" className="p-2 underline" onClick={reset}>Clear search</button>
      </div>
      <details className="mt-3" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="cursor-pointer">Filters{filterCount > 0 ? ` · ${filterCount} active` : ''}</summary>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="font-medium">Captured date</span>
          <ClassificationHelp label="Captured date" options={[]}
            intro="The date when this record was originally saved to FocusCards." />
          <button type="button" className="text-xs underline disabled:opacity-50"
            disabled={!start && !end && !filters.start && !filters.end} onClick={clearDates}>Clear date range</button>
        </div>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label>Start date<input className={input} name="start" type="date" value={start}
            onChange={event => { setStart(event.target.value); setError(''); }} /></label>
          <label>End date<input className={input} name="end" type="date" value={end}
            onChange={event => { setEnd(event.target.value); setError(''); }} /></label>
        </div>
        <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">Choices within a filter match any selected value. Different filters must all match.</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {groups.map(([key, label, options]) => <FilterPicker key={key} label={label} options={options}
            values={filters[key] ?? []} onChange={values => onApply({ ...filters, [key]: values })}
            warning={key === 'topics' && hasOutsideTopics ? 'Topics outside the selected subjects stay selected. Remove them or include their subjects to see matching records.' : undefined} />)}
          <label>Tags (one per line)<textarea name="tags" rows={2} className={input} defaultValue={filters.tags?.join('\n')} /></label>
        </div>
        {hasOutsideTopics && <p role="status" className="mt-2 text-xs text-gray-600 dark:text-gray-300">
          Some selected topics are outside the selected subjects. Open Topics to review them.
        </p>}
        <LabelStatus {...taxonomy} />
      </details>
      {error && <p role="alert" className="mt-2">{error}</p>}
    </fieldset>
  </form>;
}

function splitTags(value) {
  return value.split(/\r?\n/).map(tag => tag.trim().toLowerCase()).filter(Boolean);
}
