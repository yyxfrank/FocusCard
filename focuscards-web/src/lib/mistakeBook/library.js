import { validateAttachment } from './files.js';

export const sourceKinds = {
  unknown: 'Unknown', official_handout: 'Official handout', crib: 'Crib or worked answers',
  textbook: 'Textbook', personal_notes: 'Personal notes', external_reference: 'External reference',
};

export async function validatePdf(file) {
  if (file.type !== 'application/pdf') throw new Error('Choose a PDF file.');
  if (file.name != null) {
    const issue = validateAttachment(file);
    if (issue) throw new Error(issue);
  }
  if (!/^%PDF-[12]\.\d/u.test(await file.slice(0, 8).text())) throw new Error('This file does not have a valid PDF header.');
}

export function courseName(catalog, course) {
  const year = catalog.years.find(item => item.id === course.year_id);
  return [year?.name, course.name].filter(Boolean).join(' / ');
}

export function typeName(catalog, type) {
  const course = catalog.courses.find(item => item.id === type.course_id);
  return [course && courseName(catalog, course), type.name].filter(Boolean).join(' / ');
}

export function documentPath(catalog, doc) {
  const type = catalog.types.find(item => item.id === doc.resource_type_id);
  return type ? typeName(catalog, type) : '';
}

export function activeCourse(catalog, course) {
  return !course.archived_at && catalog.years.some(year => year.id === course.year_id && !year.archived_at);
}

export function activeType(catalog, type) {
  return !type.archived_at && catalog.courses.some(course => course.id === type.course_id && activeCourse(catalog, course));
}

export function createMistakeLibraryApi(client, userId) {
  async function call(name, args, signal) {
    signal.throwIfAborted();
    const { data: { session }, error } = await client.auth.getSession();
    if (error || session?.user.id !== userId) throw new Error('Account changed');
    signal.throwIfAborted();
    const { data, error: failure } = await client.rpc(name, args)
      .setHeader('Authorization', `Bearer ${session.access_token}`).abortSignal(signal);
    signal.throwIfAborted();
    if (failure) throw failure;
    return data;
  }

  return {
    catalog: signal => call('mb_library_catalog', {}, signal),
    sources: (id, signal) => call('mb_record_sources', { p_record: id }, signal),
    saveFolder: (kind, folder, signal) => call('mb_save_library_folder', {
      p_kind: kind, p_id: folder.id, p_parent: folder.parent || null, p_name: folder.name,
      p_revision: folder.revision ?? null, p_archived: folder.archived,
    }, signal),
    deleteFolder: (kind, folder, signal) => call('mb_delete_library_folder', {
      p_kind: kind, p_id: folder.id, p_revision: folder.revision,
    }, signal),
    reserveDocument: (entry, signal) => call('mb_reserve_library_document', {
      p_id: entry.id, p_file: entry.fileId, p_folder: entry.folder, p_title: entry.title,
      p_kind: entry.sourceKind, p_filename: entry.file.name, p_bytes: entry.file.size,
    }, signal),
    updateDocument: (entry, signal) => call('mb_update_library_document', {
      p_id: entry.id, p_revision: entry.revision, p_folder: entry.folder, p_title: entry.title,
      p_kind: entry.sourceKind, p_archived: entry.archived,
    }, signal),
    saveLink: (recordId, draft, signal) => call('mb_save_record_document', {
      p_id: draft.id, p_record: recordId, p_document: draft.documentId, p_page: draft.page ? Number(draft.page) : null,
      p_question: draft.question, p_note: draft.note, p_revision: draft.revision ?? null, p_cross_course: draft.crossCourse ?? false,
    }, signal),
    unlink: (recordId, link, signal) => call('mb_delete_record_document', {
      p_id: link.id, p_record: recordId, p_revision: link.revision,
    }, signal),
    saveConflict: (recordId, note, remove, signal) => call('mb_save_source_conflict', {
      p_id: note.id, p_record: recordId, p_first: note.first || null, p_second: note.second || null,
      p_note: note.text ?? null, p_remove: remove,
    }, signal),
    documentMistakes: (documentId, signal) => call('mb_document_mistakes', { p_document: documentId }, signal),
    linkableRecords: (documentId, text, signal) => call('mb_linkable_records', {
      p_document: documentId, p_text: text ?? '',
    }, signal),
    courseRecords: (courseId, signal) => call('mb_course_records', { p_course: courseId }, signal),
  };
}
