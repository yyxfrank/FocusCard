import { useEffect, useId, useRef, useState } from 'react';
import { useCourseLibrary } from '../../hooks/useCourseLibrary.js';
import { activeCourse, activeType, courseName, sourceKinds, typeName, validatePdf } from '../../lib/mistakeBook/library.js';
import { LibraryPdfActions } from './LibraryPdf.jsx';

export const libraryControl = 'w-full rounded-md border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900';
export const libraryButton = 'rounded-md border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-gray-600';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50';
const panel = 'space-y-3 rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800';
const folderNames = { year: 'Academic year', course: 'Course', type: 'Resource type' };

export function LibrarySelect({ label, value, onChange, entries, empty, disabled, required }) {
  const id = useId();
  return <div className="min-w-0 text-sm">
    <label htmlFor={id} className="block">{label}</label>
    <select id={id} className={`${libraryControl} mt-1`} value={value} onChange={event => onChange(event.target.value)}
      disabled={disabled} required={required}>
      {empty != null && <option value="">{empty}</option>}
      {entries.map(item => <option key={item.id} value={item.id}>{item.label ?? item.name}</option>)}
    </select>
  </div>;
}

function named(items, name) {
  return items.map(item => ({ ...item, label: `${name(item)}${item.archived_at ? ' (archived)' : ''}` }));
}

function labeledTypes(catalog, current) {
  return named(catalog.types.filter(type => type.id === current || activeType(catalog, type)), type => typeName(catalog, type));
}

function parents(catalog, kind, selected) {
  if (kind === 'course') return named(catalog.years.filter(year => !year.archived_at || year.id === selected), year => year.name);
  return named(catalog.courses.filter(course => course.id === selected || activeCourse(catalog, course)), course => courseName(catalog, course));
}

function FolderForm({ editor, catalog, busy, save, close }) {
  const { kind, row } = editor;
  const [name, setName] = useState(row?.name ?? '');
  const [parent, setParent] = useState(row?.year_id ?? row?.course_id ?? editor.parent ?? '');
  const [archived, setArchived] = useState(!!row?.archived_at);
  const [id] = useState(() => row?.id ?? crypto.randomUUID());

  return <form className={panel} onSubmit={event => { event.preventDefault(); void save(kind, { id, name, parent, archived, revision: row?.revision }); }}>
    <fieldset className="space-y-3" disabled={busy}>
      <legend className="font-medium">{row ? 'Manage' : 'New'} {folderNames[kind].toLowerCase()}</legend>
      <label className="block text-sm">Name
        <input className={libraryControl} autoFocus required maxLength={100} value={name} onChange={event => setName(event.target.value)} />
      </label>
      {kind !== 'year' && <LibrarySelect label={kind === 'course' ? 'Parent academic year' : 'Parent course'} value={parent}
        onChange={setParent} entries={parents(catalog, kind, row?.year_id ?? row?.course_id)} empty="Select a destination" required />}
      {row && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived}
        onChange={event => setArchived(event.target.checked)} />Archived</label>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={!name.trim()}>Save folder</button>
        <button type="button" className={libraryButton} onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function DocumentForm({ catalog, initialFolder, document, busy, save, close }) {
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState(document?.title ?? '');
  const [folder, setFolder] = useState(document?.resource_type_id ?? initialFolder);
  const [sourceKind, setSourceKind] = useState(document?.source_kind ?? 'unknown');
  const [author, setAuthor] = useState(document?.author ?? '');
  const [edition, setEdition] = useState(document?.edition ?? '');
  const [notes, setNotes] = useState(document?.notes ?? '');
  const [archived, setArchived] = useState(!!document?.archived_at);
  const pending = useRef(null);

  function submit(event) {
    event.preventDefault();
    if (!document) {
      const input = JSON.stringify([title, folder, sourceKind]);
      if (pending.current?.input !== input || pending.current.file !== file) {
        pending.current = { input, file, id: crypto.randomUUID(), fileId: crypto.randomUUID() };
      }
    }
    void save({ id: document?.id ?? pending.current.id, revision: document?.revision,
      fileId: pending.current?.fileId, file, title, folder, sourceKind, author, edition, notes, archived });
  }

  return <form className={panel} onSubmit={submit}>
    <fieldset disabled={busy} className="space-y-3">
      <legend className="font-medium">{document ? 'Manage document' : 'Add PDF'}</legend>
      {!document && <label className="block text-sm">PDF file
        <input type="file" accept="application/pdf,.pdf" required className={libraryControl} onChange={event => {
          const next = event.target.files[0];
          setFile(next);
          if (next) setTitle(previous => previous || next.name.replace(/\.pdf$/i, '').slice(0, 180));
        }} />
      </label>}
      <label className="block text-sm">Document title<input className={libraryControl} required maxLength={180} value={title}
        onChange={event => setTitle(event.target.value)} /></label>
      <LibrarySelect label="Document resource type" value={folder} onChange={setFolder} required
        entries={labeledTypes(catalog, document?.resource_type_id)} empty="Select a resource type" />
      <LibrarySelect label="Source kind" value={sourceKind} onChange={setSourceKind}
        entries={Object.entries(sourceKinds).map(([id, label]) => ({ id, label }))} />
      {document && <>
        <label className="block text-sm">Author<input className={libraryControl} maxLength={180} value={author}
          onChange={event => setAuthor(event.target.value)} /></label>
        <label className="block text-sm">Edition or date<input className={libraryControl} maxLength={180} value={edition}
          onChange={event => setEdition(event.target.value)} /></label>
        <label className="block text-sm">Document notes<textarea className={libraryControl} maxLength={3000} value={notes}
          onChange={event => setNotes(event.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived}
          onChange={event => setArchived(event.target.checked)} />Archived</label>
      </>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={!title.trim() || !folder || (!document && !file)}>
          {document ? 'Save document' : 'Upload PDF'}
        </button>
        <button type="button" className={libraryButton} onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function FolderPicker({ kind, selected, onChange, entries, disabled, canCreate, manage, remove, create }) {
  const label = folderNames[kind];
  return <div className="min-w-0 space-y-1">
    <LibrarySelect label={label} value={selected?.id ?? ''} onChange={onChange} entries={entries}
      empty={`Select ${label.toLowerCase()}`} disabled={disabled} />
    <div className="flex flex-wrap gap-2 text-sm">
      <button type="button" className="underline disabled:opacity-50" disabled={disabled || !canCreate} onClick={create}>New {label.toLowerCase()}</button>
      {selected && <>
        <button type="button" className="underline disabled:opacity-50" disabled={disabled} onClick={manage}>Manage {label.toLowerCase()}</button>
        <button type="button" className="underline disabled:opacity-50" disabled={disabled} onClick={remove}>Delete {label.toLowerCase()}</button>
      </>}
    </div>
  </div>;
}

export default function CourseLibrary({ userId, onBusyChange }) {
  const { api, files, data, failure, busy, run, reload } = useCourseLibrary(userId);
  const [path, setPath] = useState({});
  const [showArchived, setShowArchived] = useState(false);
  const [folderEditor, setFolderEditor] = useState(null);
  const [docEditor, setDocEditor] = useState(null);
  const [progress, setProgress] = useState('');
  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  const catalog = data?.catalog;
  if (!catalog) return <section className={panel} aria-label="Course Library">
    {failure ? <><p role="alert">{failure}</p><button type="button" className={libraryButton} onClick={reload}>Retry library</button></>
      : <p role="status">Loading Course Library…</p>}
  </section>;

  const visible = entry => showArchived || !entry.archived_at;
  const years = catalog.years.filter(visible);
  const year = years.find(item => item.id === path.year);
  const courses = catalog.courses.filter(item => item.year_id === year?.id && visible(item));
  const course = courses.find(item => item.id === path.course);
  const types = catalog.types.filter(item => item.course_id === course?.id && visible(item));
  const type = types.find(item => item.id === path.type);
  const documents = catalog.documents.filter(doc => doc.resource_type_id === type?.id && visible(doc));

  async function saveFolder(kind, draft) {
    if (!await run(signal => api.saveFolder(kind, draft, signal))) return;
    if (draft.archived) setShowArchived(true);
    const parent = catalog.courses.find(item => item.id === draft.parent);
    if (kind === 'year') setPath({ ...path, year: draft.id });
    if (kind === 'course') setPath({ ...path, year: draft.parent, course: draft.id });
    if (kind === 'type') setPath({ year: parent?.year_id, course: draft.parent, type: draft.id });
    setFolderEditor(null);
  }

  async function uploadPdf(id, file, signal) {
    await validatePdf(file);
    const result = await files.upload({ id, purpose: 'library_document', blob: file, onPhase: setProgress }, signal);
    if (result.state !== 'ready') throw new Error('The PDF is not ready. Check the pending upload.');
  }

  async function saveDocument(draft) {
    const done = await run(async signal => {
      if (draft.revision != null) await api.updateDocument(draft, signal);
      else {
        await validatePdf(draft.file);
        await api.reserveDocument(draft, signal);
        await uploadPdf(draft.fileId, draft.file, signal);
      }
    }, 'Could not save the PDF. Check your connection and retry.');
    setProgress('');
    if (!done) return;
    if (draft.archived) setShowArchived(true);
    const folder = catalog.types.find(item => item.id === draft.folder);
    const parent = catalog.courses.find(item => item.id === folder?.course_id);
    setPath({ year: parent?.year_id, course: parent?.id, type: draft.folder });
    setDocEditor(null);
  }

  function showFolderEditor(kind, row, parent) {
    setDocEditor(null);
    setFolderEditor({ kind, row, parent });
  }

  function selectPath(kind, id) {
    setFolderEditor(null);
    setDocEditor(null);
    setPath(kind === 'year' ? { year: id } : kind === 'course' ? { year: year.id, course: id }
      : { year: year.id, course: course.id, type: id });
  }

  return <section className="space-y-4 pt-4" aria-labelledby="course-library-heading">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="course-library-heading" className="text-lg font-semibold">Course Library</h2>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showArchived} disabled={busy}
        onChange={event => setShowArchived(event.target.checked)} />Show archived</label>
    </header>
    <div className={`${panel} grid gap-3 sm:grid-cols-3`}>
      {[
        ['year', year, years, true, null], ['course', course, courses, year && !year.archived_at, year?.id],
        ['type', type, types, course && activeCourse(catalog, course), course?.id],
      ].map(([kind, row, entries, canCreate, parent]) => <FolderPicker key={kind} kind={kind} selected={row} entries={named(entries, item => item.name)}
        onChange={id => selectPath(kind, id)} canCreate={canCreate} disabled={busy}
        create={() => showFolderEditor(kind, null, parent)} manage={() => showFolderEditor(kind, row, parent)}
        remove={() => {
          if (window.confirm(`Delete “${row.name}”?`)) void run(signal => api.deleteFolder(kind, row, signal));
        }} />)}
    </div>
    {failure && <div className="flex flex-wrap gap-2 text-sm"><p role="alert">{failure}</p>
      <button type="button" className="underline" disabled={busy} onClick={reload}>Reload library</button></div>}
    {progress && <p role="status" className="text-sm">{progress}…</p>}
    {folderEditor && <FolderForm key={`${folderEditor.kind}/${folderEditor.row?.id}`} editor={folderEditor} catalog={catalog}
      busy={busy} save={saveFolder} close={() => setFolderEditor(null)} />}
    {type && <section className={panel} aria-label="Library documents">
      <header className="flex items-center justify-between gap-2"><h3 className="font-medium">Documents</h3>
        <button type="button" className={libraryButton} disabled={busy || !activeType(catalog, type)}
          onClick={() => { setFolderEditor(null); setDocEditor({}); }}>Add PDF</button></header>
      {!documents.length && <p className="text-sm">No documents in this resource type.</p>}
      {!!documents.length && <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {documents.map(doc => <li key={doc.id} className="space-y-1 py-2 text-sm">
          <p className="wrap-anywhere font-medium">{doc.title}{doc.archived_at && ' (archived)'}</p>
          <p className="wrap-anywhere">{[sourceKinds[doc.source_kind], doc.author, doc.edition].filter(Boolean).join(' · ')}</p>
          {doc.notes && <p className="whitespace-pre-wrap wrap-anywhere">{doc.notes}</p>}
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {doc.state === 'ready' ? <>
              <LibraryPdfActions files={files} doc={doc} />
              <button type="button" className="underline" disabled={busy} onClick={() => { setFolderEditor(null); setDocEditor({ doc }); }}>Manage document</button>
            </> : <>
              <span>{doc.state === 'deleting' ? 'Cancelling upload' : 'Upload pending'}</span>
              <button type="button" className="underline" disabled={busy} onClick={() => run(signal => files.recover(doc.file_id, signal))}>Check upload</button>
              {doc.state === 'pending' && <label className="cursor-pointer underline">Choose original PDF
                <input type="file" className="sr-only" accept="application/pdf,.pdf" disabled={busy} aria-label={`Resume ${doc.title}`}
                  onChange={event => {
                    const file = event.target.files[0];
                    event.target.value = '';
                    if (!file) return;
                    void run(async signal => {
                      if (file.name !== doc.original_filename || file.size !== doc.expected_bytes) throw new Error('Choose the original PDF for this upload.');
                      try { await uploadPdf(doc.file_id, file, signal); } finally { setProgress(''); }
                    });
                  }} /></label>}
              <button type="button" className="underline" disabled={busy} onClick={() => {
                if (window.confirm(`Cancel the upload for “${doc.title}”?`)) void run(signal => files.remove(doc.file_id, signal));
              }}>Cancel upload</button>
            </>}
          </div>
        </li>)}
      </ul>}
    </section>}
    {docEditor && type && <DocumentForm key={docEditor.doc?.id ?? 'new'} catalog={catalog} initialFolder={type.id} document={docEditor.doc}
      busy={busy} save={saveDocument} close={() => setDocEditor(null)} />}
  </section>;
}
