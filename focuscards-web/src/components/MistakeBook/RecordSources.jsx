import { useState } from 'react';
import { useCourseLibrary } from '../../hooks/useCourseLibrary.js';
import { activeCourse, activeType, courseName, sourceKinds, typeName } from '../../lib/mistakeBook/library.js';
import { LibrarySelect, libraryButton, libraryControl } from './CourseLibrary.jsx';
import { LibraryPdfActions } from './LibraryPdf.jsx';

function locator(link) {
  return [link.page && `Page ${link.page}`, link.question && `Question ${link.question}`].filter(Boolean).join(' · ');
}

function SourceForm({ catalog, record, edit, busy, save, close }) {
  const [wide, setWide] = useState(false);
  const [course, setCourse] = useState(record.course_id ?? '');
  const [type, setType] = useState('');
  const [documentId, setDocument] = useState(edit?.document_id ?? '');
  const [page, setPage] = useState(edit?.page ?? '');
  const [question, setQuestion] = useState(edit?.question ?? '');
  const [note, setNote] = useState(edit?.note ?? '');
  const [id] = useState(() => edit?.id ?? crypto.randomUUID());
  const allowedCourse = wide ? course : record.course_id;
  const activeCourses = catalog.courses.filter(item => activeCourse(catalog, item));
  const types = catalog.types.filter(item => item.course_id === allowedCourse && activeType(catalog, item));
  const documents = catalog.documents.filter(doc => !doc.archived_at && doc.state === 'ready' &&
    types.some(item => item.id === doc.resource_type_id && (!type || item.id === type)));
  const selected = edit ? documentId : documents.find(doc => doc.id === documentId)?.id ?? '';

  return <form className="rounded-md border border-gray-200 p-3 dark:border-gray-700" onSubmit={event => {
    event.preventDefault();
    if (selected) void save({ id, documentId: selected, page, question, note, revision: edit?.revision, crossCourse: wide });
  }}>
    <fieldset disabled={busy} className="space-y-3">
      <legend className="font-medium">{edit ? 'Edit locator' : 'Link a library document'}</legend>
      {!edit && <>
        {record.course_id && !wide && <p>Browsing {catalog.courses.find(item => item.id === record.course_id)?.name ?? 'the record course'}.</p>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={wide} onChange={event => {
          setWide(event.target.checked); setType(''); setDocument('');
        }} />{record.course_id ? 'Browse another course' : 'Choose a course to browse'}</label>
        {wide && <LibrarySelect label="Course to browse" value={course} onChange={value => { setCourse(value); setType(''); setDocument(''); }}
          entries={activeCourses.map(item => ({ id: item.id, label: courseName(catalog, item) }))} empty="Select a course" />}
        {allowedCourse && <>
          <LibrarySelect label="Filter by resource type" value={type} onChange={value => { setType(value); setDocument(''); }}
            entries={types} empty="All resource types" />
          <LibrarySelect label="Library document" value={selected} onChange={setDocument} required
            entries={documents.map(doc => ({ id: doc.id, label: doc.title }))} empty="Select a PDF" />
          {!documents.length && <p>No ready PDFs in this selection.</p>}
        </>}
      </>}
      <label className="block">Page number<input type="number" min="1" max="2147483647" className={libraryControl}
        value={page} onChange={event => setPage(event.target.value)} /></label>
      <label className="block">Question locator<input className={libraryControl} maxLength={120} value={question}
        onChange={event => setQuestion(event.target.value)} /></label>
      <label className="block">Locator note<textarea className={libraryControl} maxLength={1000} value={note}
        onChange={event => setNote(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={libraryButton} disabled={!selected}>{edit ? 'Save locator' : 'Link source'}</button>
        <button type="button" className={libraryButton} onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function ConflictForm({ entries, busy, save, close }) {
  const [id] = useState(() => crypto.randomUUID());
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [text, setText] = useState('');
  return <form onSubmit={event => { event.preventDefault(); void save({ id, first, second, text }); }}>
    <fieldset disabled={busy} className="space-y-2 rounded-md border border-gray-200 p-3 dark:border-gray-700">
      <legend className="font-medium">Source conflict note</legend>
      <LibrarySelect label="First citation" value={first} onChange={setFirst} entries={entries} empty="Select a citation" required />
      <LibrarySelect label="Second citation" value={second} onChange={setSecond} entries={entries.filter(entry => entry.id !== first)}
        empty="Select a different citation" required />
      <label className="block">Your assessment<textarea className={libraryControl} required maxLength={3000} value={text}
        onChange={event => setText(event.target.value)} /></label>
      <div className="flex gap-2">
        <button className={libraryButton} type="submit" disabled={!first || !second || first === second || !text.trim()}>Save conflict note</button>
        <button className={libraryButton} type="button" onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

export default function RecordSources({ userId, record, disabled, changeCourse }) {
  const { api, files, data, failure, busy, run, reload } = useCourseLibrary(userId, record.id);
  const [course, setCourse] = useState(record.course_id ?? '');
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [conflict, setConflict] = useState(false);
  const blocked = busy || disabled;

  if (!data) return failure ? <div className="mt-2"><p role="alert">{failure}</p>
    <button type="button" className={libraryButton} onClick={reload}>Retry sources</button></div> : <p role="status">Loading sources…</p>;

  const { catalog, sources } = data;
  const docs = new Map(catalog.documents.map(doc => [doc.id, doc]));
  const entries = sources.links.map((link, index) => ({ id: link.id,
    label: [String(index + 1) + '.', docs.get(link.document_id)?.title ?? 'Document', locator(link)].filter(Boolean).join(' ') }));
  const citation = id => entries.find(entry => entry.id === id)?.label;
  const courses = catalog.courses.filter(item => item.id === record.course_id || activeCourse(catalog, item));

  async function saveLink(draft) {
    if (await run(signal => api.saveLink(record.id, draft, signal), 'Could not save the source link.')) {
      setAdding(false); setEditing(null);
    }
  }

  return <div className="mt-3 space-y-3">
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void changeCourse(course); }}>
      <div className="min-w-40 flex-1">
        <LibrarySelect label="Record course" value={course} onChange={setCourse}
          entries={courses.map(item => ({ id: item.id, label: courseName(catalog, item) }))} empty="No course" disabled={blocked} />
      </div>
      <button type="submit" className={libraryButton} disabled={blocked || (record.course_id ?? '') === course}>Save course</button>
    </form>
    {failure && <div><p role="alert">{failure}</p><button type="button" className="underline" onClick={reload}>Reload sources</button></div>}
    {!sources.links.length && <p>No linked documents.</p>}
    {!!sources.links.length && <ol className="divide-y divide-gray-200 dark:divide-gray-700" aria-label="Linked documents">
      {sources.links.map(link => {
        const doc = docs.get(link.document_id);
        const folder = catalog.types.find(type => type.id === doc?.resource_type_id);
        return <li key={link.id} className="space-y-1 py-2">
          <p className="wrap-anywhere font-medium">{doc?.title ?? 'Unavailable document'}{doc?.archived_at && ' (archived)'}</p>
          {folder && <p className="wrap-anywhere">{typeName(catalog, folder)} · {sourceKinds[doc.source_kind]}</p>}
          {locator(link) && <p className="wrap-anywhere">{locator(link)}</p>}
          {link.note && <p className="whitespace-pre-wrap wrap-anywhere">{link.note}</p>}
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {doc?.state === 'ready' && <LibraryPdfActions files={files} doc={doc} page={link.page} />}
            <button type="button" className="underline" disabled={blocked}
              onClick={() => { setAdding(false); setEditing(link.id); }}>Edit locator</button>
            <button type="button" className="underline" disabled={blocked} onClick={() => {
              if (window.confirm('Unlink this citation?')) void run(signal => api.unlink(record.id, link, signal), 'Could not unlink this citation.');
            }}>Unlink source</button>
          </div>
          {editing === link.id && <SourceForm catalog={catalog} record={record} edit={link} busy={blocked} save={saveLink} close={() => setEditing(null)} />}
        </li>;
      })}
    </ol>}
    {!adding && <button type="button" className={libraryButton} disabled={blocked}
      onClick={() => { setAdding(true); setEditing(null); }}>Add source</button>}
    {adding && <SourceForm key={record.course_id ?? 'unclassified'} catalog={catalog} record={record} busy={blocked} save={saveLink} close={() => setAdding(false)} />}
    {!!sources.conflicts.length && <section className="space-y-2" aria-label="Source conflicts">
      <h4 className="font-medium">Source conflicts</h4>
      {sources.conflicts.map(note => <article key={note.id} className="space-y-1 rounded-md border border-gray-200 p-2 dark:border-gray-700">
        <p className="wrap-anywhere">{citation(note.first_link_id)} ↔ {citation(note.second_link_id)}</p>
        <p className="whitespace-pre-wrap wrap-anywhere">{note.note}</p>
        <button type="button" className="underline" disabled={blocked} onClick={() => {
          if (window.confirm('Remove this conflict note?')) void run(signal => api.saveConflict(record.id, note, true, signal));
        }}>Remove conflict note</button>
      </article>)}
    </section>}
    {!conflict && entries.length >= 2 && <button type="button" className={libraryButton} disabled={blocked}
      onClick={() => setConflict(true)}>Add conflict note</button>}
    {conflict && <ConflictForm entries={entries} busy={blocked} close={() => setConflict(false)} save={async note => {
      if (await run(signal => api.saveConflict(record.id, note, false, signal))) setConflict(false);
    }} />}
  </div>;
}
