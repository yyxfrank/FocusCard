import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useCourseLibrary } from '../../hooks/useCourseLibrary.js';
import { activeCourse, activeType, courseName, documentPath, sourceKinds, typeName, validatePdf } from '../../lib/mistakeBook/library.js';
import { imageCaptureTitle } from '../../lib/mistakeBook/records.js';
import { LibraryPdfActions } from './LibraryPdf.jsx';
import { ChevronIcon, DotsIcon, FolderIcon, PdfIcon } from './LibraryIcons.jsx';

export const libraryControl = 'w-full rounded-md border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900';
export const libraryButton = 'rounded-md border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-gray-600';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50';
const panel = 'space-y-3 rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800';
const folderNames = { year: 'Academic year', course: 'Course', type: 'Resource type' };
const dialogClass = 'm-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-lg rounded-xl bg-white p-4 text-gray-900 shadow-xl backdrop:bg-black/60 dark:bg-gray-900 dark:text-gray-100';

export function LibrarySelect({ label, value, onChange, entries, empty, disabled, required }) {
  const { t } = useTranslation();
  const id = useId();
  return <div className="min-w-0 text-sm">
    <label htmlFor={id} className="block">{t(label)}</label>
    <select id={id} className={`${libraryControl} mt-1`} value={value} onChange={event => onChange(event.target.value)}
      disabled={disabled} required={required}>
      {empty != null && <option value="">{t(empty)}</option>}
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

function formatBytes(bytes) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function recordLabel(record) {
  const text = record.captured_text?.trim();
  if (text) return text.length > 140 ? `${text.slice(0, 140)}…` : text;
  return record.question_source?.trim() || record.question_md?.trim()?.slice(0, 140)
    || imageCaptureTitle(record);
}

function ActionsMenu({ label, items, disabled }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const holder = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => {
      if (!holder.current?.contains(event.target)) setOpen(false);
    };
    const key = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return <div ref={holder} className="relative shrink-0">
    <button type="button" className="rounded p-1 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-700"
      aria-label={t(label)} aria-haspopup="menu" aria-expanded={open} disabled={disabled}
      onClick={event => { event.stopPropagation(); setOpen(value => !value); }}>
      <DotsIcon />
    </button>
    {open && <div role="menu" className="absolute right-0 z-20 mt-1 w-48 rounded-md border border-gray-200 bg-white py-1 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-800">
      {items.map(item => <button key={item.label} type="button" role="menuitem" disabled={item.disabled}
        className="block w-full px-3 py-1.5 text-left hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-700"
        onClick={event => { event.stopPropagation(); setOpen(false); item.run(); }}>
        {item.label}
      </button>)}
    </div>}
  </div>;
}

function FolderForm({ editor, catalog, busy, save, close }) {
  const { t } = useTranslation();
  const { kind, row } = editor;
  const [name, setName] = useState(row?.name ?? '');
  const [parent, setParent] = useState(row?.year_id ?? row?.course_id ?? editor.parent ?? '');
  const [archived, setArchived] = useState(!!row?.archived_at);
  const [id] = useState(() => row?.id ?? crypto.randomUUID());

  return <form className={panel} onSubmit={event => { event.preventDefault(); void save(kind, { id, name, parent, archived, revision: row?.revision }); }}>
    <fieldset className="space-y-3" disabled={busy}>
      <legend className="font-medium">{row ? t("Manage") : t("New")} {t(folderNames[kind]).toLocaleLowerCase()}</legend>
      <label className="block text-sm">{t("Name")}<input className={libraryControl} autoFocus required maxLength={100} value={name} onChange={event => setName(event.target.value)} />
      </label>
      {kind !== 'year' && <LibrarySelect label={kind === 'course' ? t("Parent academic year") : t("Parent course")} value={parent}
        onChange={setParent} entries={parents(catalog, kind, row?.year_id ?? row?.course_id)} empty={t("Select a destination")} required />}
      {row && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived}
        onChange={event => setArchived(event.target.checked)} />{t("Archived")}</label>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={!name.trim()}>{t("Save folder")}</button>
        <button type="button" className={libraryButton} onClick={close}>{t("Cancel")}</button>
      </div>
    </fieldset>
  </form>;
}

function DocumentForm({ catalog, initialFolder, document, busy, save, close }) {
  const { t } = useTranslation();
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState(document?.title ?? '');
  const [folder, setFolder] = useState(document?.resource_type_id ?? initialFolder);
  const [sourceKind, setSourceKind] = useState(document?.source_kind ?? 'unknown');
  const [archived, setArchived] = useState(!!document?.archived_at);
  const pending = useRef(null);
  const initialType = catalog.types.find(type => type.id === initialFolder);

  function submit(event) {
    event.preventDefault();
    if (!document) {
      const input = JSON.stringify([title, folder, sourceKind]);
      if (pending.current?.input !== input || pending.current.file !== file) {
        pending.current = { input, file, id: crypto.randomUUID(), fileId: crypto.randomUUID() };
      }
    }
    void save({ id: document?.id ?? pending.current.id, revision: document?.revision,
      fileId: pending.current?.fileId, file, title, folder: document ? folder : (initialFolder ?? folder), sourceKind, archived });
  }

  return <form className={panel} onSubmit={submit}>
    <fieldset disabled={busy} className="space-y-3">
      <legend className="font-medium">{document ? t("Manage document") : t("Add PDF")}</legend>
      {!document && <p className="flex items-center gap-2 text-sm"><FolderIcon /> {initialType ? typeName(catalog, initialType) : t("Select a folder first")}</p>}
      {!document && <label className="block text-sm">{t("PDF file")}<input type="file" accept="application/pdf,.pdf" required className={libraryControl} onChange={event => {
          const next = event.target.files[0];
          setFile(next);
          if (next) setTitle(previous => previous || next.name.replace(/\.pdf$/i, '').slice(0, 180));
        }} />
      </label>}
      <label className="block text-sm">{t("Document title")}<input className={libraryControl} required maxLength={180} value={title}
        onChange={event => setTitle(event.target.value)} /></label>
      {document && <LibrarySelect label={t("Document resource type")} value={folder} onChange={setFolder} required
        entries={labeledTypes(catalog, document.resource_type_id)} empty={t("Select a resource type")} />}
      <LibrarySelect label={t("Source kind")} value={sourceKind} onChange={setSourceKind}
        entries={Object.entries(sourceKinds).map(([id, label]) => ({ id, label }))} />
      {document && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived}
        onChange={event => setArchived(event.target.checked)} />{t("Archived")}</label>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={!title.trim() || !folder || (!document && (!file || !initialFolder))}>
          {document ? t("Save document") : t("Upload PDF")}
        </button>
        <button type="button" className={libraryButton} onClick={close}>{t("Cancel")}</button>
      </div>
    </fieldset>
  </form>;
}

function MistakePicker({ api, documentId, busy, confirm, close }) {
  const { t } = useTranslation();
  const dialog = useRef(null);
  const [text, setText] = useState('');
  const [rows, setRows] = useState(null);
  const [failure, setFailure] = useState(null);
  const [selected, setSelected] = useState(() => new Map());

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setFailure(null);
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.linkableRecords(documentId, text, controller.signal);
        if (!controller.signal.aborted) setRows(Array.isArray(result) ? result : []);
      } catch (error) {
        if (!controller.signal.aborted) setFailure(error?.message || 'Could not search mistakes.');
      }
    }, 150);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, documentId, text]);

  function toggle(row) {
    setSelected(previous => {
      const next = new Map(previous);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, recordLabel(row));
      return next;
    });
  }

  return <dialog ref={dialog} aria-labelledby="link-mistakes-title" onCancel={event => { event.preventDefault(); close(); }}
    className={dialogClass}>
    <header className="mb-3 flex items-center gap-3">
      <h3 id="link-mistakes-title" className="mr-auto font-semibold">{t("Link existing mistake")}</h3>
      <button type="button" className="underline" onClick={close}>{t("Close")}</button>
    </header>
    <label className="block text-sm">{t("Search mistakes")}<input type="search" autoFocus className={`${libraryControl} mt-1`} value={text} onChange={event => setText(event.target.value)} />
    </label>
    <div className="mt-3 text-sm">
      {failure ? <p role="alert">{t(failure)}</p>
        : !rows ? <p role="status">{t("Searching mistakes…")}</p>
          : !rows.length ? <p>{t("No matching mistakes.")}</p>
            : <ul className="max-h-72 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-700">
              {rows.map(row => <li key={row.id}>
                <label className={`flex items-start gap-2 py-2 ${row.linked ? 'opacity-60' : ''}`}>
                  <input type="checkbox" className="mt-1 size-4 shrink-0" disabled={row.linked || busy}
                    checked={row.linked || selected.has(row.id)} onChange={() => toggle(row)} />
                  <span className="min-w-0">
                    <span className="block wrap-anywhere">{recordLabel(row)}</span>
                    <span className="block text-xs text-gray-600 dark:text-gray-400">
                      {[row.question_source, new Date(row.captured_at).toLocaleDateString(), row.archived_at ? 'archived' : row.workflow,
                        row.linked ? 'Linked' : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              </li>)}
            </ul>}
    </div>
    <footer className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" className={primary} disabled={busy || !selected.size} onClick={() => confirm([...selected.keys()])}>{t("Link selected")}{selected.size ? ` (${selected.size})` : ''}
      </button>
      <button type="button" className={libraryButton} onClick={close}>{t("Cancel")}</button>
    </footer>
  </dialog>;
}

function LinkedMistakes({ api, doc, blocked, canLink, run, openRecord }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState(null);
  const [failure, setFailure] = useState(null);
  const [picker, setPicker] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setFailure(null);
    api.documentMistakes(doc.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setRows(Array.isArray(result) ? result : []);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure('Could not load linked mistakes.');
    });
    return () => controller.abort();
  }, [api, doc.id, version]);

  const groups = useMemo(() => {
    const map = new Map();
    for (const row of rows ?? []) {
      const group = map.get(row.record_id);
      if (group) group.links.push(row);
      else map.set(row.record_id, { record: row, links: [row] });
    }
    return [...map.values()];
  }, [rows]);

  async function link(recordIds) {
    const done = await run(async signal => {
      for (const recordId of recordIds) {
        await api.saveLink(recordId, { id: crypto.randomUUID(), documentId: doc.id, page: '', question: '', note: '', crossCourse: true }, signal);
      }
    }, 'Could not link the selected mistakes.');
    if (done) {
      setPicker(false);
      setVersion(value => value + 1);
    }
  }

  async function unlink(group) {
    if (!window.confirm(t("Unlink this mistake from the document?"))) return;
    const done = await run(async signal => {
      for (const link of group.links) await api.unlink(group.record.record_id, link, signal);
    }, 'Could not unlink this mistake.');
    if (done) setVersion(value => value + 1);
  }

  return <section className={`${panel} text-sm`} aria-label={t("Linked mistakes")}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-medium">{t("Linked Mistakes")}{rows && ` (${groups.length})`}</h4>
      <button type="button" className={libraryButton} disabled={blocked || !canLink} onClick={() => setPicker(true)}>{t("+ Link existing mistake")}</button>
    </header>
    {!canLink && <p className="text-xs text-gray-600 dark:text-gray-400">{t("Only an active ready document can be linked to mistakes.")}</p>}
    {failure ? <p role="alert">{t(failure)}</p>
      : !rows ? <p role="status">{t("Loading linked mistakes…")}</p>
        : !groups.length ? <p>{t("No linked mistakes.")}</p>
          : <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {groups.map(({ record, links }) => <li key={record.record_id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="wrap-anywhere font-medium">{recordLabel(record)}</p>
                <p className="text-xs text-gray-600 dark:text-gray-400">
                  {record.archived_at ? t('Archived') : t(record.workflow)} · {new Date(record.captured_at).toLocaleDateString()}
                  {links.some(item => item.page || item.question) && t(" · {} citation{}", links.filter(item => item.page || item.question).length, links.filter(item => item.page || item.question).length === 1 ? '' : 's')}
                </p>
              </div>
              <div className="flex shrink-0 gap-3">
                {openRecord && <button type="button" className="underline" onClick={() => openRecord(record.record_id)}>{t("Open mistake")}</button>}
                <button type="button" className="underline disabled:opacity-50" disabled={blocked} onClick={() => void unlink({ record, links })}>{t("Unlink")}</button>
              </div>
            </li>)}
          </ul>}
    {picker && <MistakePicker api={api} documentId={doc.id} busy={blocked} confirm={link} close={() => setPicker(false)} />}
  </section>;
}

export default function CourseLibrary({ userId, onBusyChange, openRecord, initialTarget, onInitialTargetHandled }) {
  const { t } = useTranslation();
  const { api, files, data, failure, busy, run, reload } = useCourseLibrary(userId);
  const [path, setPath] = useState({});
  const [expanded, setExpanded] = useState(() => new Set());
  const [pane, setPane] = useState('tree');
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [folderEditor, setFolderEditor] = useState(null);
  const [docEditor, setDocEditor] = useState(null);
  const [progress, setProgress] = useState('');
  const [autoViewId, setAutoViewId] = useState(null);
  const [courseTab, setCourseTab] = useState('documents');
  const [related, setRelated] = useState({ id: null, rows: [], loading: false, error: false });
  const [relatedRetry, setRelatedRetry] = useState(0);
  const catalog = data?.catalog;
  const courseIdForPath = path.course ?? null;
  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);
  useEffect(() => {
    if (!autoViewId) return undefined;
    const timer = window.setTimeout(() => setAutoViewId(null), 0);
    return () => window.clearTimeout(timer);
  }, [autoViewId]);
  useEffect(() => {
    if (!courseIdForPath) {
      setRelated({ id: null, rows: [], loading: false, error: false });
      return undefined;
    }
    const controller = new AbortController();
    setRelated(previous => ({ id: courseIdForPath, rows: previous.id === courseIdForPath ? previous.rows : [], loading: true, error: false }));
    api.courseRecords(courseIdForPath, controller.signal).then(rows => {
      if (!controller.signal.aborted) setRelated({ id: courseIdForPath, rows: Array.isArray(rows) ? rows : [], loading: false, error: false });
    }).catch(() => {
      if (!controller.signal.aborted) setRelated(previous => ({ ...previous, id: courseIdForPath, loading: false, error: true }));
    });
    return () => controller.abort();
  }, [api, courseIdForPath, relatedRetry]);
  useEffect(() => {
    if (!catalog || !initialTarget) return;
    const targetCourse = initialTarget.courseId ? catalog.courses.find(item => item.id === initialTarget.courseId) : null;
    const targetYear = targetCourse ? catalog.years.find(item => item.id === targetCourse.year_id)
      : initialTarget.yearId ? catalog.years.find(item => item.id === initialTarget.yearId) : null;
    if (targetCourse && targetYear) {
      setPath({ year: targetYear.id, course: targetCourse.id });
      setCourseTab('documents');
      setExpanded(previous => new Set(previous).add(targetYear.id).add(targetCourse.id));
      setPane('docs');
    } else if (targetYear) {
      setPath({ year: targetYear.id });
      setExpanded(previous => new Set(previous).add(targetYear.id));
      setPane('tree');
    }
    setFolderEditor(null);
    setDocEditor(null);
    onInitialTargetHandled?.();
  }, [catalog, initialTarget, onInitialTargetHandled]);
  if (!catalog) return <section className={panel} aria-label={t("Course Library")}>
    {failure ? <><p role="alert">{t(failure)}</p><button type="button" className={libraryButton} onClick={reload}>{t("Retry library")}</button></>
      : <p role="status">{t("Loading Course Library…")}</p>}
  </section>;

  const visible = entry => showArchived || !entry.archived_at;
  const year = catalog.years.find(item => item.id === path.year);
  const course = catalog.courses.find(item => item.id === path.course && item.year_id === year?.id);
  const type = catalog.types.find(item => item.id === path.type && item.course_id === course?.id);
  const documents = type ? catalog.documents.filter(doc => doc.resource_type_id === type.id && visible(doc)) : [];
  const categories = catalog.years.filter(visible).map(item => ({ ...item,
    courses: catalog.courses.filter(child => child.year_id === item.id && visible(child)).map(child => ({ ...child,
      types: catalog.types.filter(leaf => leaf.course_id === child.id && visible(leaf)) })) }));
  const term = query.trim().toLowerCase();
  const searching = term.length > 0;
  const results = searching
    ? catalog.documents.filter(doc => visible(doc) && doc.title.toLowerCase().includes(term))
    : [];

  function expand(...ids) {
    setExpanded(previous => {
      const next = new Set(previous);
      for (const id of ids) if (id) next.add(id);
      return next;
    });
  }

  function toggle(id) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectYear(item) {
    setPath({ year: item.id });
    expand(item.id);
    setPane('tree');
    setFolderEditor(null);
    setDocEditor(null);
  }

  function selectCourse(parent, item) {
    setPath({ year: parent.id, course: item.id });
    expand(parent.id, item.id);
    setPane('docs');
    setCourseTab('documents');
    setFolderEditor(null);
    setDocEditor(null);
  }

  function openType(parent, item, autoDocId) {
    setPath({ year: parent.year_id, course: parent.id, type: item.id });
    expand(parent.year_id, parent.id);
    setPane('docs');
    setFolderEditor(null);
    setDocEditor(null);
    if (autoDocId) setAutoViewId(autoDocId);
  }

  function showFolderEditor(kind, row, parent) {
    setDocEditor(null);
    setFolderEditor({ kind, row, parent });
  }

  function showDocEditor(doc) {
    setFolderEditor(null);
    setDocEditor(doc ? { doc } : {});
  }

  function openSearchResult(doc) {
    const folder = catalog.types.find(item => item.id === doc.resource_type_id);
    const parent = folder && catalog.courses.find(item => item.id === folder.course_id);
    if (!folder || !parent) return;
    setQuery('');
    openType(parent, folder, doc.state === 'ready' ? doc.id : null);
  }

  async function saveFolder(kind, draft) {
    if (!await run(signal => api.saveFolder(kind, draft, signal))) return;
    if (draft.archived) setShowArchived(true);
    const parent = catalog.courses.find(item => item.id === draft.parent);
    if (kind === 'year') { setPath({ year: draft.id }); expand(draft.id); }
    if (kind === 'course') { setPath({ year: draft.parent, course: draft.id }); expand(draft.parent, draft.id); }
    if (kind === 'type') {
      setPath({ year: parent?.year_id, course: draft.parent, type: draft.id });
      expand(parent?.year_id, draft.parent);
      setPane('docs');
    }
    setFolderEditor(null);
  }

  async function deleteFolder(kind, row) {
    if (!window.confirm(t("Delete “{}”?", row.name))) return;
    if (!await run(signal => api.deleteFolder(kind, row, signal))) return;
    if (kind === 'year' && path.year === row.id) setPath({});
    if (kind === 'course' && path.course === row.id) setPath({ year: row.year_id, course: null, type: null });
    if (kind === 'type' && path.type === row.id) {
      const parent = catalog.courses.find(item => item.id === row.course_id);
      setPath({ year: parent?.year_id, course: row.course_id });
      setPane('tree');
    }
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
    expand(parent?.year_id, parent?.id);
    setPane('docs');
    setDocEditor(null);
  }

  async function removeDocument(doc) {
    if (doc.state !== 'deleting' && !window.confirm(doc.state === 'ready'
      ? t("Permanently delete “{}” and its PDF?", doc.title)
      : t("Cancel the upload for “{}”?", doc.title))) return;
    const removed = await run(async signal => {
      const file = await files.remove(doc.file_id, signal);
      if (file.state !== 'deleted') throw new Error('Deletion is pending. Retry to finish removing the PDF.');
    }, 'Could not delete this PDF. Retry the deletion.');
    if (removed && docEditor?.doc?.id === doc.id) setDocEditor(null);
  }

  const courseDocuments = course ? catalog.documents.filter(doc => {
    const docType = catalog.types.find(item => item.id === doc.resource_type_id);
    return docType?.course_id === course.id && visible(doc);
  }) : [];
  const relatedForCourse = course && related.id === course.id
    ? related : { id: course?.id ?? null, rows: [], loading: Boolean(course), error: false };
  const editorDocument = docEditor?.doc;
  const editorVisible = docEditor && (!editorDocument || catalog.documents.some(doc => doc.id === editorDocument.id && doc.state === 'ready'));
  const editorFolder = editorDocument?.resource_type_id ?? type?.id ?? null;
  const selectedDocType = editorDocument && catalog.types.find(item => item.id === editorDocument.resource_type_id);
  const documentRow = (doc, showType = false) => <li key={doc.id} className="flex items-start gap-3 py-3 text-sm">
    <PdfIcon className="mt-0.5 size-5" />
    <div className="min-w-0 flex-1 space-y-1">
      <p className="wrap-anywhere font-medium">{doc.title}{doc.archived_at && ' (archived)'}</p>
      {showType && <p className="wrap-anywhere text-xs text-gray-600 dark:text-gray-400">
        {typeName(catalog, catalog.types.find(item => item.id === doc.resource_type_id))}
      </p>}
      <p className="wrap-anywhere text-xs text-gray-600 dark:text-gray-400">
        {[formatBytes(doc.expected_bytes), t(sourceKinds[doc.source_kind])].filter(Boolean).join(' · ')}
      </p>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {doc.state === 'ready' ? <>
          <LibraryPdfActions files={files} doc={doc} autoView={autoViewId === doc.id} />
          <button type="button" className="underline" disabled={busy} onClick={() => showDocEditor(doc)}>{t("Manage document")}</button>
          <button type="button" className="text-red-700 underline dark:text-red-300" disabled={busy}
            onClick={() => void removeDocument(doc)}>{t("Delete document")}</button>
        </> : <>
          <span>{doc.state === 'deleting' ? t("Deletion pending") : t("Upload pending")}</span>
          {doc.state === 'pending' && <button type="button" className="underline" disabled={busy}
            onClick={() => run(signal => files.recover(doc.file_id, signal))}>{t("Check upload")}</button>}
          {doc.state === 'pending' && <label className="cursor-pointer underline">{t("Choose original PDF")}<input type="file" className="sr-only" accept="application/pdf,.pdf" disabled={busy} aria-label={t("Resume {}", doc.title)}
              onChange={event => {
                const file = event.target.files[0];
                event.target.value = '';
                if (!file) return;
                void run(async signal => {
                  if (file.name !== doc.original_filename || file.size !== doc.expected_bytes) throw new Error('Choose the original PDF for this upload.');
                  try { await uploadPdf(doc.file_id, file, signal); } finally { setProgress(''); }
                });
              }} /></label>}
          <button type="button" className="underline" disabled={busy} onClick={() => void removeDocument(doc)}>
            {doc.state === 'deleting' ? t("Retry deletion") : t("Cancel upload")}</button>
        </>}
      </div>
    </div>
  </li>;
  const crumbs = [{
    label: 'Course Library',
    run: () => { setPath({}); setPane('tree'); setFolderEditor(null); setDocEditor(null); },
  }];
  if (year) crumbs.push({ label: year.name, run: () => selectYear(year) });
  if (year && course) crumbs.push({ label: course.name, run: () => selectCourse(year, course) });
  if (year && course && type) crumbs.push({ label: type.name, run: () => openType(course, type) });

  const showDocsPane = searching || pane === 'docs';

  return <section className="space-y-4 pt-4" aria-labelledby="course-library-heading">
    <header className="flex flex-wrap items-center gap-2">
      <h2 id="course-library-heading" className="mr-auto text-lg font-semibold">{t("Course Library")}</h2>
      <input type="search" aria-label={t("Search documents")} placeholder={t("Search documents")} value={query} disabled={busy}
        onChange={event => setQuery(event.target.value)}
        className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm sm:w-56 dark:border-gray-600 dark:bg-gray-900" />
      <button type="button" className={libraryButton} disabled={busy || !type || !activeType(catalog, type)}
        onClick={() => showDocEditor(null)}>{t("Add PDF")}</button>
      <ActionsMenu label={t("Category actions")} disabled={busy}
        items={[{ label: 'New academic year', run: () => showFolderEditor('year', null, null) }]} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showArchived} disabled={busy}
        onChange={event => setShowArchived(event.target.checked)} />{t("Show archived")}</label>
    </header>

    {failure && <div className="flex flex-wrap gap-2 text-sm"><p role="alert">{t(failure)}</p>
      <button type="button" className="underline" disabled={busy} onClick={reload}>{t("Reload library")}</button></div>}
    {progress && <p role="status" className="text-sm">{t(progress)}…</p>}
    {folderEditor && <FolderForm key={`${folderEditor.kind}/${folderEditor.row?.id}`} editor={folderEditor} catalog={catalog}
      busy={busy} save={saveFolder} close={() => setFolderEditor(null)} />}

    <div className="grid gap-4 sm:grid-cols-[minmax(13rem,1fr)_minmax(0,2.5fr)] sm:items-start">
      <aside className={`${panel} ${showDocsPane ? 'hidden' : 'block'} sm:block`} aria-label={t("Folder tree")}>
        <header className="flex items-center justify-between">
          <h3 className="text-sm font-medium">{t("Folders")}</h3>
          <button type="button" className="text-xs underline disabled:opacity-50" disabled={busy}
            onClick={() => showFolderEditor('year', null, null)}>{t("New academic year")}</button>
        </header>
        {!categories.length && <p className="text-sm">{t("No folders yet.")}</p>}
        <ul className="space-y-0.5 text-sm">
          {categories.map(item => {
            const yearOpen = expanded.has(item.id);
            return <li key={item.id}>
              <div className={`flex items-center gap-1 rounded-md px-1 py-0.5 ${path.year === item.id && !path.course ? 'bg-blue-50 font-medium dark:bg-gray-700' : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'}`}>
                <button type="button" className="rounded p-1 hover:bg-gray-200 disabled:opacity-50 dark:hover:bg-gray-600"
                  aria-label={`${yearOpen ? 'Collapse' : 'Expand'} ${item.name}`} aria-expanded={yearOpen}
                  disabled={busy} onClick={() => toggle(item.id)}><ChevronIcon open={yearOpen} /></button>
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left" onClick={() => selectYear(item)}>
                  <FolderIcon open={yearOpen} /><span className="truncate wrap-anywhere">{item.name}</span>
                  {item.archived_at && <span className="text-xs font-normal">{t("(archived)")}</span>}
                </button>
                <ActionsMenu label={t("Actions for {}", item.name)} disabled={busy} items={[
                  { label: 'New course', disabled: !!item.archived_at, run: () => showFolderEditor('course', null, item.id) },
                  { label: 'Manage academic year', run: () => showFolderEditor('year', item, null) },
                  { label: 'Delete academic year', run: () => void deleteFolder('year', item) },
                ]} />
              </div>
              {yearOpen && <ul className="ml-3 space-y-0.5 border-l border-gray-200 pl-2 dark:border-gray-700">
                {!item.courses.length && <li className="px-2 py-1 text-xs text-gray-600 dark:text-gray-400">{t("No courses")}</li>}
                {item.courses.map(child => {
                  const courseOpen = expanded.has(child.id);
                  return <li key={child.id}>
                    <div className={`flex items-center gap-1 rounded-md px-1 py-0.5 ${path.course === child.id && !path.type ? 'bg-blue-50 font-medium dark:bg-gray-700' : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'}`}>
                      <button type="button" className="rounded p-1 hover:bg-gray-200 disabled:opacity-50 dark:hover:bg-gray-600"
                        aria-label={`${courseOpen ? 'Collapse' : 'Expand'} ${child.name}`} aria-expanded={courseOpen}
                        disabled={busy} onClick={() => toggle(child.id)}><ChevronIcon open={courseOpen} /></button>
                      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left" onClick={() => selectCourse(item, child)}>
                        <FolderIcon open={courseOpen} /><span className="truncate wrap-anywhere">{child.name}</span>
                        {child.archived_at && <span className="text-xs font-normal">{t("(archived)")}</span>}
                      </button>
                      <ActionsMenu label={t("Actions for {}", child.name)} disabled={busy} items={[
                        { label: 'New resource type', disabled: !!child.archived_at || !!item.archived_at, run: () => showFolderEditor('type', null, child.id) },
                        { label: 'Manage course', run: () => showFolderEditor('course', child, item.id) },
                        { label: 'Delete course', run: () => void deleteFolder('course', child) },
                      ]} />
                    </div>
                    {courseOpen && <ul className="ml-3 space-y-0.5 border-l border-gray-200 pl-2 dark:border-gray-700">
                      {!child.types.length && <li className="px-2 py-1 text-xs text-gray-600 dark:text-gray-400">{t("No resource types")}</li>}
                      {child.types.map(leaf => <li key={leaf.id}>
                        <div className={`flex items-center gap-1 rounded-md px-1 py-0.5 ${path.type === leaf.id ? 'bg-blue-100 font-medium dark:bg-gray-700' : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'}`}>
                          <button type="button" aria-current={path.type === leaf.id ? 'page' : undefined}
                            className="flex min-w-0 flex-1 items-center gap-2 py-1 pl-6 text-left"
                            onClick={() => openType(child, leaf)}>
                            <FolderIcon open={path.type === leaf.id} /><span className="truncate wrap-anywhere">{leaf.name}</span>
                            {leaf.archived_at && <span className="text-xs font-normal">{t("(archived)")}</span>}
                          </button>
                          <ActionsMenu label={t("Actions for {}", leaf.name)} disabled={busy} items={[
                            { label: 'Add PDF', disabled: !activeType(catalog, leaf) || busy, run: () => { openType(child, leaf); showDocEditor(null); } },
                            { label: 'Manage resource type', run: () => showFolderEditor('type', leaf, child.id) },
                            { label: 'Delete resource type', run: () => void deleteFolder('type', leaf) },
                          ]} />
                        </div>
                      </li>)}
                    </ul>}
                  </li>;
                })}
              </ul>}
            </li>;
          })}
        </ul>
      </aside>

      <section className={`${panel} ${showDocsPane ? 'block' : 'hidden'} min-w-0 sm:block`} aria-label={t("Library documents")}>
        <nav aria-label={t("Folder path")} className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
          {pane === 'docs' && <button type="button" className="mr-1 underline sm:hidden" onClick={() => setPane('tree')}>{t("← Folders")}</button>}
          {crumbs.map((crumb, index) => <span key={crumb.label} className="flex items-center gap-1">
            {index > 0 && <span aria-hidden="true" className="text-gray-400">/</span>}
            <button type="button" className="underline underline-offset-2" onClick={crumb.run}>{t(crumb.label)}</button>
          </span>)}
          {searching && <>
            <span aria-hidden="true" className="text-gray-400">/</span>
            <span className="font-medium">{t("Search results")}</span>
          </>}
        </nav>

        {searching ? <>
          <h3 className="font-medium">{t("Search results")} <span className="text-xs font-normal text-gray-600 dark:text-gray-400">({results.length})</span></h3>
          {!results.length && <p className="text-sm">{t("No documents match “")}{query.trim()}”.</p>}
          {!!results.length && <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {results.map(doc => <li key={doc.id}>
              <button type="button" className="flex w-full items-start gap-2 rounded px-1 py-2 text-left text-sm hover:bg-blue-50 dark:hover:bg-gray-700"
                onClick={() => openSearchResult(doc)}>
                <PdfIcon className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
                <span className="min-w-0 wrap-anywhere">{documentPath(catalog, doc)} / <span className="font-medium">{doc.title}</span>
                  {doc.archived_at && ' (archived)'}</span>
              </button>
            </li>)}
          </ul>}
        </> : !year ? <p className="text-sm text-gray-600 dark:text-gray-400">{t("Select a folder to browse documents.")}</p>
          : !course ? <p className="text-sm text-gray-600 dark:text-gray-400">{t("Select a course to view its contents.")}</p>
            : !type ? <>
              <header className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-medium"><FolderIcon open /> {course.name}</h3>
              </header>
              <div role="tablist" aria-label={t("Course contents")} className="flex flex-wrap gap-2 text-sm">
                <button type="button" role="tab" id="course-documents-tab" aria-selected={courseTab === 'documents'}
                  aria-controls="course-documents" onClick={() => setCourseTab('documents')}
                  className={`rounded-md border px-3 py-1.5 ${courseTab === 'documents'
                    ? 'border-blue-200 bg-blue-50 font-medium dark:border-gray-600 dark:bg-gray-700'
                    : 'border-gray-200 dark:border-gray-700'}`}>{t("Documents (")}{courseDocuments.length})
                </button>
                <button type="button" role="tab" id="course-related-tab" aria-selected={courseTab === 'related'}
                  aria-controls="course-related" onClick={() => setCourseTab('related')}
                  className={`rounded-md border px-3 py-1.5 ${courseTab === 'related'
                    ? 'border-blue-200 bg-blue-50 font-medium dark:border-gray-600 dark:bg-gray-700'
                    : 'border-gray-200 dark:border-gray-700'}`}>{t("Related Mistakes (")}{relatedForCourse.loading ? '…' : relatedForCourse.rows.length})
                </button>
              </div>
              {courseTab === 'documents'
                ? <div role="tabpanel" id="course-documents" aria-labelledby="course-documents-tab" className="space-y-2">
                  {!courseDocuments.length && <div className="rounded-md border border-dashed border-gray-300 p-4 text-sm dark:border-gray-700">
                    <p>{t("No documents yet. Add your first course resource.")}</p>
                    {!catalog.types.some(item => item.course_id === course.id) &&
                      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{t("Create a resource type in this course, then add a PDF.")}</p>}
                  </div>}
                  {!!courseDocuments.length && <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                    {courseDocuments.map(doc => documentRow(doc, true))}
                  </ul>}
                </div>
                : <div role="tabpanel" id="course-related" aria-labelledby="course-related-tab" className="space-y-2">
                  {relatedForCourse.error ? <p role="alert">{t("Couldn’t load related mistakes.")}{' '}
                    <button type="button" className="underline" onClick={() => setRelatedRetry(value => value + 1)}>{t("Retry")}</button>
                  </p> : relatedForCourse.loading ? <p role="status">{t("Loading related mistakes…")}</p>
                    : !relatedForCourse.rows.length ? <p className="text-sm">{t("No related mistakes in this course.")}</p>
                      : <ul aria-label={t("Related mistakes")} className="divide-y divide-gray-200 dark:divide-gray-700">
                        {relatedForCourse.rows.map(record => <li key={record.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                          <div className="min-w-0">
                            <p className="wrap-anywhere font-medium">{recordLabel(record)}</p>
                            <p className="text-xs text-gray-600 dark:text-gray-400">
                              {record.archived_at ? t('Archived') : t(record.workflow)} · {new Date(record.captured_at).toLocaleDateString()}
                            </p>
                          </div>
                          {openRecord && <button type="button" className="underline" onClick={() => openRecord(record.id)}>{t("Open mistake")}</button>}
                        </li>)}
                      </ul>}
                </div>}
            </> : <>
              <header className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-medium"><FolderIcon open /> {type.name}
                  <span className="text-xs font-normal text-gray-600 dark:text-gray-400">({documents.length})</span></h3>
              </header>
              {!documents.length && <div className="rounded-md border border-dashed border-gray-300 p-4 text-sm dark:border-gray-700">
                <p>{t("No documents in this resource type.")}</p>
              </div>}
              {!!documents.length && <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                {documents.map(doc => documentRow(doc))}
              </ul>}
            </>}
      </section>
    </div>

    {editorVisible && editorFolder && <DocumentForm key={`document/${editorDocument?.id ?? `new/${editorFolder}`}`} catalog={catalog} initialFolder={editorFolder}
      document={editorDocument} busy={busy} save={saveDocument} close={() => setDocEditor(null)} />}
    {editorVisible && editorDocument && <LinkedMistakes key={`links/${editorDocument.id}`} api={api} doc={editorDocument} blocked={busy}
      canLink={!editorDocument.archived_at && !!selectedDocType && activeType(catalog, selectedDocType)} run={run} openRecord={openRecord} />}
  </section>;
}
