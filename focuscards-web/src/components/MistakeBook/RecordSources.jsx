import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCourseLibrary } from '../../hooks/useCourseLibrary.js';
import { activeType, documentPath, sourceKinds, typeName } from '../../lib/mistakeBook/library.js';
import { LibrarySelect, libraryButton, libraryControl } from './CourseLibrary.jsx';
import { LibraryPdfActions } from './LibraryPdf.jsx';
import { PdfIcon } from './LibraryIcons.jsx';

const dialogClass = 'm-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-lg rounded-xl bg-white p-4 text-gray-900 shadow-xl backdrop:bg-black/60 dark:bg-gray-900 dark:text-gray-100';

function locator(link) {
  return [link.page && `Page ${link.page}`, link.question && `Question ${link.question}`].filter(Boolean).join(' · ');
}

function LocatorForm({ link, busy, save, close }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(link.page ?? '');
  const [question, setQuestion] = useState(link.question ?? '');
  const [note, setNote] = useState(link.note ?? '');

  return <form className="rounded-md border border-gray-200 p-3 dark:border-gray-700" onSubmit={event => {
    event.preventDefault();
    void save({ id: link.id, documentId: link.document_id, page, question, note, revision: link.revision });
  }}>
    <fieldset disabled={busy} className="space-y-3">
      <legend className="font-medium">{t("Edit locator")}</legend>
      <label className="block">{t("Page number")}<input type="number" min="1" max="2147483647" className={libraryControl}
        value={page} onChange={event => setPage(event.target.value)} /></label>
      <label className="block">{t("Question locator")}<input className={libraryControl} maxLength={120} value={question}
        onChange={event => setQuestion(event.target.value)} /></label>
      <label className="block">{t("Locator note")}<textarea className={libraryControl} maxLength={1000} value={note}
        onChange={event => setNote(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={libraryButton}>{t("Save locator")}</button>
        <button type="button" className={libraryButton} onClick={close}>{t("Cancel")}</button>
      </div>
    </fieldset>
  </form>;
}

function ConflictForm({ entries, busy, save, close }) {
  const { t } = useTranslation();
  const [id] = useState(() => crypto.randomUUID());
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [text, setText] = useState('');
  return <form onSubmit={event => { event.preventDefault(); void save({ id, first, second, text }); }}>
    <fieldset disabled={busy} className="space-y-2 rounded-md border border-gray-200 p-3 dark:border-gray-700">
      <legend className="font-medium">{t("Source conflict note")}</legend>
      <LibrarySelect label={t("First citation")} value={first} onChange={setFirst} entries={entries} empty={t("Select a citation")} required />
      <LibrarySelect label={t("Second citation")} value={second} onChange={setSecond} entries={entries.filter(entry => entry.id !== first)}
        empty={t("Select a different citation")} required />
      <label className="block">{t("Your assessment")}<textarea className={libraryControl} required maxLength={3000} value={text}
        onChange={event => setText(event.target.value)} /></label>
      <div className="flex gap-2">
        <button className={libraryButton} type="submit" disabled={!first || !second || first === second || !text.trim()}>{t("Save conflict note")}</button>
        <button className={libraryButton} type="button" onClick={close}>{t("Cancel")}</button>
      </div>
    </fieldset>
  </form>;
}

function DocumentPicker({ catalog, linkedIds, busy, confirm, close }) {
  const { t } = useTranslation();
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
      <h4 id="link-resources-title" className="mr-auto font-semibold">{t("Link course material")}</h4>
      <button type="button" className="underline" onClick={close}>{t("Close")}</button>
    </header>
    <label className="block text-sm">{t("Search course materials")}<input type="search" autoFocus className={`${libraryControl} mt-1`} value={text} onChange={event => setText(event.target.value)} />
    </label>
    <div className="mt-3 text-sm">
      {!candidates.length ? <p>{t("No matching documents.")}</p>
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
        disabled={busy || !selected.size} onClick={() => confirm([...selected])}>{t("Link selected")}{selected.size ? ` (${selected.size})` : ''}
      </button>
      <button type="button" className={libraryButton} onClick={close}>{t("Cancel")}</button>
    </footer>
  </dialog>;
}

export default function RecordSources({ userId, record, disabled }) {
  const { t } = useTranslation();
  const { api, files, data, failure, busy, run, reload } = useCourseLibrary(userId, record.id);
  const [editing, setEditing] = useState(null);
  const [picking, setPicking] = useState(false);
  const [conflict, setConflict] = useState(false);
  const blocked = busy || disabled;

  if (!data) return failure ? <div className="mt-2"><p role="alert">{t(failure)}</p>
    <button type="button" className={libraryButton} onClick={reload}>{t("Retry sources")}</button></div> : <p role="status">{t("Loading sources…")}</p>;

  const { catalog, sources } = data;
  const docs = new Map(catalog.documents.map(doc => [doc.id, doc]));
  const linkedIds = new Set(sources.links.map(link => link.document_id));
  const entries = sources.links.map((link, index) => ({ id: link.id,
    label: [String(index + 1) + '.', docs.get(link.document_id)?.title ?? 'Document', locator(link)].filter(Boolean).join(' ') }));
  const citation = id => entries.find(entry => entry.id === id)?.label;

  async function saveLink(draft) {
    if (await run(signal => api.saveLink(record.id, draft, signal), 'Could not save the source link.')) {
      setEditing(null);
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
    {failure && <div><p role="alert">{t(failure)}</p><button type="button" className="underline" onClick={reload}>{t("Reload sources")}</button></div>}
    <section aria-label={t("Linked Resources")} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">{t("Linked Resources")} <span className="text-xs font-normal text-gray-600 dark:text-gray-400">({sources.links.length})</span></h4>
        <button type="button" className={libraryButton} disabled={blocked} onClick={() => setPicking(true)}>{t("+ Link course material")}</button>
      </div>
      {!sources.links.length && <p>{t("No linked resources.")}</p>}
      {!!sources.links.length && <ol className="divide-y divide-gray-200 dark:divide-gray-700" aria-label={t("Linked documents")}>
        {sources.links.map(link => {
          const doc = docs.get(link.document_id);
          const folder = catalog.types.find(type => type.id === doc?.resource_type_id);
          return <li key={link.id} className="space-y-1 py-2">
            <p className="flex items-start gap-2 wrap-anywhere font-medium">
              <PdfIcon className="mt-0.5 size-4" />
              <span>{doc?.title ?? t("Unavailable document")}{doc?.archived_at && ' (archived)'}</span>
            </p>
            {folder && <p className="wrap-anywhere text-xs text-gray-600 dark:text-gray-400">{typeName(catalog, folder)} · {t(sourceKinds[doc.source_kind])}</p>}
            {locator(link) && <p className="wrap-anywhere">{locator(link)}</p>}
            {link.note && <p className="whitespace-pre-wrap wrap-anywhere">{link.note}</p>}
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {doc?.state === 'ready' && <LibraryPdfActions files={files} doc={doc} page={link.page} />}
              <button type="button" className="underline" disabled={blocked}
                onClick={() => setEditing(link.id)}>{t("Edit locator")}</button>
              <button type="button" className="underline" disabled={blocked} onClick={() => {
                if (window.confirm(t("Unlink this resource?"))) void run(signal => api.unlink(record.id, link, signal), 'Could not unlink this resource.');
              }}>{t("Unlink")}</button>
            </div>
            {editing === link.id && <LocatorForm link={link} busy={blocked} save={saveLink} close={() => setEditing(null)} />}
          </li>;
        })}
      </ol>}
    </section>
    {!!sources.conflicts.length && <section className="space-y-2" aria-label={t("Source conflicts")}>
      <h4 className="font-medium">{t("Source conflicts")}</h4>
      {sources.conflicts.map(note => <article key={note.id} className="space-y-1 rounded-md border border-gray-200 p-2 dark:border-gray-700">
        <p className="wrap-anywhere">{citation(note.first_link_id)} ↔ {citation(note.second_link_id)}</p>
        <p className="whitespace-pre-wrap wrap-anywhere">{note.note}</p>
        <button type="button" className="underline" disabled={blocked} onClick={() => {
          if (window.confirm(t("Remove this conflict note?"))) void run(signal => api.saveConflict(record.id, note, true, signal));
        }}>{t("Remove conflict note")}</button>
      </article>)}
    </section>}
    {!conflict && entries.length >= 2 && <button type="button" className={libraryButton} disabled={blocked}
      onClick={() => setConflict(true)}>{t("Add conflict note")}</button>}
    {conflict && <ConflictForm entries={entries} busy={blocked} close={() => setConflict(false)} save={async note => {
      if (await run(signal => api.saveConflict(record.id, note, false, signal))) setConflict(false);
    }} />}
    {picking && <DocumentPicker catalog={catalog} linkedIds={linkedIds} busy={blocked} confirm={linkDocuments} close={() => setPicking(false)} />}
  </div>;
}
