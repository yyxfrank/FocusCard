import { useEffect, useMemo, useRef, useState } from 'react';
import { useCourseLibrary } from '../../hooks/useCourseLibrary.js';
import { activeCourse, activeType, courseName, documentPath, sourceKinds, typeName } from '../../lib/mistakeBook/library.js';
import { LibrarySelect, libraryButton, libraryControl } from './CourseLibrary.jsx';
import { LibraryPdfActions } from './LibraryPdf.jsx';
import { PdfIcon } from './LibraryIcons.jsx';

const dialogClass = 'm-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-lg rounded-xl bg-white p-4 text-gray-900 shadow-xl backdrop:bg-black/60 dark:bg-gray-900 dark:text-gray-100';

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
      <legend className="font-medium">{edit ? 'Edit locator' : 'Add citation with locator'}</legend>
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

function DocumentPicker({ catalog, linkedIds, busy, confirm, close }) {
  const dialog = useRef(null);
  const [text, setText] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  const candidates = useMemo(() => {
    const term = text.trim().toLowerCase();
    return catalog.documents
      .filter(doc => doc.state === 'ready' && !doc.archived_at)
      .map(doc => ({ doc, path: documentPath(catalog, doc) }))
      .filter(({ doc }) => {
        const folder = catalog.types.find(type => type.id === doc.resource_type_id);
        return folder && activeType(catalog, folder);
      })
      .filter(({ doc, path }) => !term || doc.title.toLowerCase().includes(term) || path.toLowerCase().includes(term))
      .sort((a, b) => a.path.localeCompare(b.path) || a.doc.title.localeCompare(b.doc.title));
  }, [catalog, text]);

  function toggle(doc) {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(doc.id)) next.delete(doc.id);
      else next.add(doc.id);
      return next;
    });
  }

  return <dialog ref={dialog} aria-labelledby="link-resources-title" onCancel={event => { event.preventDefault(); close(); }}
    className={dialogClass}>
    <header className="mb-3 flex items-center gap-3">
      <h4 id="link-resources-title" className="mr-auto font-semibold">Link course material</h4>
      <button type="button" className="underline" onClick={close}>Close</button>
    </header>
    <label className="block text-sm">Search course materials
      <input type="search" autoFocus className={`${libraryControl} mt-1`} value={text} onChange={event => setText(event.target.value)} />
    </label>
    <div className="mt-3 text-sm">
      {!candidates.length ? <p>No matching documents.</p>
        : <ul className="max-h-72 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-700">
          {candidates.map(({ doc, path }) => {
            const linked = linkedIds.has(doc.id);
            return <li key={doc.id}>
              <label className={`flex items-start gap-2 py-2 ${linked ? 'opacity-60' : ''}`}>
                <input type="checkbox" className="mt-1 size-4 shrink-0" disabled={linked || busy}
                  checked={linked || selected.has(doc.id)} onChange={() => toggle(doc)} />
                <PdfIcon className="mt-0.5 size-4" />
                <span className="min-w-0">
                  <span className="block wrap-anywhere font-medium">{doc.title}{linked && ' (linked)'}</span>
                  <span className="block wrap-anywhere text-xs text-gray-600 dark:text-gray-400">{path}</span>
                </span>
              </label>
            </li>;
          })}
        </ul>}
    </div>
    <footer className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" className="rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        disabled={busy || !selected.size} onClick={() => confirm([...selected])}>
        Link selected{selected.size ? ` (${selected.size})` : ''}
      </button>
      <button type="button" className={libraryButton} onClick={close}>Cancel</button>
    </footer>
  </dialog>;
}

export default function RecordSources({ userId, record, disabled, changeCourse }) {
  const { api, files, data, failure, busy, run, reload } = useCourseLibrary(userId, record.id);
  const [course, setCourse] = useState(record.course_id ?? '');
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [conflict, setConflict] = useState(false);
  const blocked = busy || disabled;

  if (!data) return failure ? <div className="mt-2"><p role="alert">{failure}</p>
    <button type="button" className={libraryButton} onClick={reload}>Retry sources</button></div> : <p role="status">Loading sources…</p>;

  const { catalog, sources } = data;
  const docs = new Map(catalog.documents.map(doc => [doc.id, doc]));
  const linkedIds = new Set(sources.links.map(link => link.document_id));
  const entries = sources.links.map((link, index) => ({ id: link.id,
    label: [String(index + 1) + '.', docs.get(link.document_id)?.title ?? 'Document', locator(link)].filter(Boolean).join(' ') }));
  const citation = id => entries.find(entry => entry.id === id)?.label;
  const courses = catalog.courses.filter(item => item.id === record.course_id || activeCourse(catalog, item));

  async function saveLink(draft) {
    if (await run(signal => api.saveLink(record.id, draft, signal), 'Could not save the source link.')) {
      setAdding(false); setEditing(null);
    }
  }

  async function linkDocuments(documentIds) {
    const done = await run(async signal => {
      for (const documentId of documentIds) {
        await api.saveLink(record.id, { id: crypto.randomUUID(), documentId, page: '', question: '', note: '', crossCourse: true }, signal);
      }
    }, 'Could not link the selected course materials.');
    if (done) setPicking(false);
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
    <section aria-label="Linked Resources" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">Linked Resources <span className="text-xs font-normal text-gray-600 dark:text-gray-400">({sources.links.length})</span></h4>
        <button type="button" className={libraryButton} disabled={blocked} onClick={() => { setAdding(false); setPicking(true); }}>
          + Link course material
        </button>
      </div>
      {!sources.links.length && <p>No linked resources.</p>}
      {!!sources.links.length && <ol className="divide-y divide-gray-200 dark:divide-gray-700" aria-label="Linked documents">
        {sources.links.map(link => {
          const doc = docs.get(link.document_id);
          const folder = catalog.types.find(type => type.id === doc?.resource_type_id);
          return <li key={link.id} className="space-y-1 py-2">
            <p className="flex items-start gap-2 wrap-anywhere font-medium">
              <PdfIcon className="mt-0.5 size-4" />
              <span>{doc?.title ?? 'Unavailable document'}{doc?.archived_at && ' (archived)'}</span>
            </p>
            {folder && <p className="wrap-anywhere text-xs text-gray-600 dark:text-gray-400">{typeName(catalog, folder)} · {sourceKinds[doc.source_kind]}</p>}
            {locator(link) && <p className="wrap-anywhere">{locator(link)}</p>}
            {link.note && <p className="whitespace-pre-wrap wrap-anywhere">{link.note}</p>}
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {doc?.state === 'ready' && <LibraryPdfActions files={files} doc={doc} page={link.page} />}
              <button type="button" className="underline" disabled={blocked}
                onClick={() => { setAdding(false); setEditing(link.id); }}>Edit locator</button>
              <button type="button" className="underline" disabled={blocked} onClick={() => {
                if (window.confirm('Unlink this resource?')) void run(signal => api.unlink(record.id, link, signal), 'Could not unlink this resource.');
              }}>Unlink</button>
            </div>
            {editing === link.id && <SourceForm catalog={catalog} record={record} edit={link} busy={blocked} save={saveLink} close={() => setEditing(null)} />}
          </li>;
        })}
      </ol>}
    </section>
    {!adding && <button type="button" className="text-sm underline disabled:opacity-50" disabled={blocked}
      onClick={() => { setPicking(false); setEditing(null); setAdding(true); }}>Add citation with locator</button>}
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
    {picking && <DocumentPicker catalog={catalog} linkedIds={linkedIds} busy={blocked} confirm={linkDocuments} close={() => setPicking(false)} />}
  </div>;
}
