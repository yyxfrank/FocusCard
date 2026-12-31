const pageSize = 50;
const fields = 'id,user_id,captured_text,captured_at,created_at,workflow,published_at,archived_at,revision,image_capture_number';
const detailFields = fields + ',question_source,question_md,original_work_md,corrected_solution_md,kind,subject_id,topic_id,course_id,academic_year_id,tags';

export function imageCaptureTitle(record) {
  return record.image_capture_number == null ? 'Image capture' : `Image capture (${record.image_capture_number})`;
}

export function localBoundary(date, nextDay = false) {
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day + Number(nextDay)).toISOString();
}

export function splitTags(value) {
  return value.split(/\r?\n/).map(tag => tag.trim().toLowerCase()).filter(Boolean);
}

function withTimeout(signal) {
  return AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : signal;
}

export function createMistakeRecordsApi(client, userId) {
  async function run(query, signal) {
    const { data: { session }, error } = await client.auth.getSession();
    if (error || !session || session.user.id !== userId) throw new Error('Account changed');
    signal.throwIfAborted();
    // Keep the initiating account even if another tab switches sessions during dispatch.
    const result = await query.setHeader('Authorization', `Bearer ${session.access_token}`);
    if (result.error) throw result.error;
    return result;
  }

  async function readRecord(query, id, signal) {
    const { data } = await run(query.select(detailFields).abortSignal(withTimeout(signal)).single(), signal);
    if (data?.id !== id || data.user_id !== userId || !data.published_at || !Number.isInteger(data.revision)) {
      throw new Error('Invalid record response');
    }
    return data;
  }

  async function runBatch(query, records, signal) {
    const { data } = await run(query, signal);
    if (!Array.isArray(data) || data.length !== records.length
      || new Set(data.map(row => row.id)).size !== records.length
      || data.some(row => !records.some(record => record.id === row.id)
        || !['updated', 'stale', 'failed'].includes(row.status))) throw new Error('Invalid batch response');
    return data;
  }

  return {
    async dashboardCounts(signal) {
      const query = client.rpc('mb_dashboard_counts').abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Number.isSafeInteger(data?.total) || !Number.isSafeInteger(data?.inbox)
        || data.inbox < 0 || data.inbox > data.total) {
        throw new Error('Invalid dashboard counts');
      }
      return data;
    },

    async capture({ id, text }, signal) {
      const query = client.rpc('mb_create_record', { p_id: id, p_captured_text: text })
        .select(fields).abortSignal(withTimeout(signal)).single();
      const { data } = await run(query, signal);
      if (data?.id !== id || data.user_id !== userId || !data.published_at) {
        throw new Error('Unconfirmed capture');
      }
      return data;
    },

    async createImageCapture(id, text, images, signal, evidence) {
      const query = client.rpc(evidence ? 'mb_capture_with_evidence' : 'mb_create_image_capture', {
        p_id: id,
        p_captured_text: text,
        p_images: images.map(({ id, file, role }) => ({
          id, filename: file.name, media_type: file.type, bytes: file.size,
          ...(role && role !== 'question' ? { role } : {}),
        })),
        ...(evidence ? { p_original_work_md: evidence.attempt, p_corrected_solution_md: evidence.solution } : {}),
      }).select(fields).abortSignal(withTimeout(signal)).single();
      const { data } = await run(query, signal);
      signal.throwIfAborted();
      if (data?.id !== id || data.user_id !== userId || data.captured_text !== text || (text !== null && !data.published_at)) {
        throw new Error('Unconfirmed capture');
      }
      return data;
    },

    async list(view, cursor, signal) {
      const query = client.from('mb_records').select(fields, { count: 'exact' })
        .eq('user_id', userId)
        .not('published_at', 'is', null).is('archived_at', null)
        .order('captured_at', { ascending: false }).order('id', { ascending: false })
        .limit(pageSize).abortSignal(withTimeout(signal));
      if (view === 'inbox') query.eq('workflow', 'inbox');
      if (cursor) {
        // Use the original database timestamp, including sub-millisecond precision.
        const { captured_at: date, id } = cursor;
        query.or(`captured_at.lt.${date},and(captured_at.eq.${date},id.lt.${id})`);
      }
      const { data, count } = await run(query, signal);
      if (!Array.isArray(data) || data.some(row => row.user_id !== userId)) {
        throw new Error('Invalid record list');
      }
      return { rows: data, count, hasMore: count == null ? data.length === pageSize : count > data.length };
    },

    async detail(id, signal) {
      const query = client.from('mb_records').select(detailFields).eq('id', id).eq('user_id', userId)
        .not('published_at', 'is', null);
      const { data } = await run(query.abortSignal(withTimeout(signal)).maybeSingle(), signal);
      if (!data || data.id !== id || data.user_id !== userId || !Number.isInteger(data.revision)) {
        throw new Error('Record not found');
      }
      return data;
    },

    async search(view, filters, cursor, signal) {
      const query = client.rpc('mb_search_records', {
        p_archived: view === 'archive', p_text: filters.text ?? '',
        p_from: filters.from ?? null, p_until: filters.until ?? null,
        p_subjects: [], p_topics: [],
        p_kinds: filters.kinds ?? [], p_categories: filters.categories ?? [], p_tags: filters.tags ?? [],
        p_before: cursor?.captured_at ?? null, p_before_id: cursor?.id ?? null,
      }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Array.isArray(data?.rows) || !Number.isSafeInteger(data.count)
        || data.rows.some(row => row.user_id !== userId)) throw new Error('Invalid record search');
      return data;
    },

    async batchClassify(records, changes, signal) {
      const query = client.rpc('mb_batch_classify_records', {
        p_records: records.map(({ id, revision }) => ({ id, revision })), p_changes: changes,
      }).abortSignal(withTimeout(signal));
      return runBatch(query, records, signal);
    },

    batchAcademicContext(records, draft, signal) {
      const query = client.rpc('mb_batch_save_record_academic_context', {
        p_records: records.map(({ id, revision }) => ({ id, revision })),
        p_change_year: draft.changeYear, p_year_id: draft.yearId, p_year_name: draft.yearName,
        p_change_course: draft.changeCourse, p_course_id: draft.courseId, p_course_name: draft.courseName,
      }).abortSignal(withTimeout(signal));
      return runBatch(query, records, signal);
    },

    batchArchive(records, archived, signal) {
      const query = client.rpc('mb_batch_set_record_archived', {
        p_records: records.map(({ id, revision }) => ({ id, revision })), p_archived: archived,
      }).abortSignal(withTimeout(signal));
      return runBatch(query, records, signal);
    },

    async deleteRecord(record, signal) {
      const query = client.rpc('mb_delete_record', {
        p_id: record.id, p_expected_revision: record.revision,
      }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (data !== record.id) throw new Error('Invalid record deletion response');
      return data;
    },

    archive(record, archived, signal) {
      return readRecord(client.rpc('mb_set_record_archived', {
        p_id: record.id, p_expected_revision: record.revision, p_archived: archived,
      }), record.id, signal);
    },

    setCourse(record, course, signal) {
      return readRecord(client.rpc('mb_set_record_course', {
        p_id: record.id, p_revision: record.revision, p_course: course || null,
      }), record.id, signal);
    },

    saveAcademicContext(record, draft, signal) {
      return readRecord(client.rpc('mb_save_record_academic_context', {
        p_id: record.id, p_expected_revision: record.revision,
        p_year_id: draft.yearId || null, p_year_name: draft.yearName || null,
        p_course_id: draft.courseId || null, p_course_name: draft.courseName || null,
      }), record.id, signal);
    },

    async academicOptions(signal) {
      const query = client.rpc('mb_academic_context_options').abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Array.isArray(data?.years) || !Array.isArray(data?.courses)) {
        throw new Error('Invalid academic context options');
      }
      return data;
    },

    edit(record, draft, signal) {
      return readRecord(client.rpc('mb_save_record_draft', {
        p_id: record.id, p_expected_revision: record.revision,
        p_question_source: draft.question_source || null, p_question_md: draft.question_md || null,
        p_corrected_solution_md: draft.corrected_solution_md || null,
        p_original_work_md: draft.original_work_md || null,
      }), record.id, signal);
    },

    async diagnosis(id, signal) {
      const query = client.rpc('mb_record_diagnosis', { p_record: id }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Array.isArray(data?.occurrences) || !Array.isArray(data?.patterns) ||
        data.occurrences.some(item => item.user_id !== userId || item.record_id !== id)) {
        throw new Error('Invalid diagnosis response');
      }
      return data;
    },

    async patternCatalog(signal) {
      const { data } = await run(client.rpc('mb_pattern_catalog').abortSignal(withTimeout(signal)), signal);
      if (!['patterns', 'years', 'courses'].every(key => Array.isArray(data?.[key]))) {
        throw new Error('Invalid Pattern catalog');
      }
      return data;
    },

    async reviewHistory(kind, id, cursor, signal) {
      const query = client.rpc('mb_review_history', { p_kind: kind, p_target: id,
        p_before_at: cursor?.at ?? null, p_before_type: cursor?.type ?? null, p_before_id: cursor?.id ?? null,
      }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Array.isArray(data?.entries) || typeof data.has_more !== 'boolean') throw new Error('Invalid review history');
      return data;
    },

    async savePattern(id, revision, draft, signal) {
      const query = client.rpc('mb_save_pattern', {
        p_id: id, p_expected_revision: revision ?? null, p_title: draft.title,
        p_shared_cause: draft.shared_cause || null, p_rule: draft.rule || null,
        p_retired: Boolean(draft.retired_at),
      }).abortSignal(withTimeout(signal)).single();
      const { data } = await run(query, signal);
      if (data?.id !== id || data.user_id !== userId || !Number.isInteger(data.revision)) {
        throw new Error('Invalid saved Pattern');
      }
      return data;
    },

    async searchPatternEvidence(pattern, filters, cursor, signal) {
      const query = client.rpc('mb_search_pattern_evidence', {
        p_pattern: pattern, p_filters: filters,
        p_before: cursor?.observed_at ?? null, p_before_id: cursor?.id ?? null,
      }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Array.isArray(data?.rows) || !Number.isSafeInteger(data.count) || !Number.isSafeInteger(data.total)
        || typeof data.hasMore !== 'boolean'
        || data.rows.some(row => row.user_id !== userId)) throw new Error('Invalid Pattern evidence');
      return data;
    },

    async knowledgeGaps(filters, signal) {
      const query = client.rpc('mb_knowledge_gaps', { p_filters: filters })
        .abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!['gaps', 'tags', 'years', 'courses'].every(key => Array.isArray(data?.[key]))
        || data.tags.some(tag => typeof tag !== 'string')
        || data.gaps.some(gap => typeof gap.tag !== 'string' || !Number.isSafeInteger(gap.record_count)
          || !['repeated', 'single'].includes(gap.status)
          || !Array.isArray(gap.years) || !Array.isArray(gap.courses))) {
        throw new Error('Invalid Knowledge Gaps');
      }
      return data;
    },

    async searchKnowledgeGap(tag, filters, cursor, signal) {
      const query = client.rpc('mb_search_knowledge_gap', {
        p_tag: tag, p_filters: filters,
        p_before: cursor?.captured_at ?? null, p_before_id: cursor?.id ?? null,
      }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (!Array.isArray(data?.rows) || !Number.isSafeInteger(data.count) || typeof data.hasMore !== 'boolean'
        || data.rows.some(row => row.user_id !== userId || !Array.isArray(row.occurrences))) {
        throw new Error('Invalid Knowledge Gap records');
      }
      return data;
    },

    async writeOccurrence(record, draft, signal) {
      const query = client.rpc('mb_write_occurrence', {
        p_record_id: record.id, p_record_revision: draft.recordRevision,
        p_occurrence_id: draft.id, p_occurrence_revision: draft.revision ?? null, p_request_id: draft.requestId,
        p_action: draft.action, p_fields: draft.fields, p_sources: draft.sources,
        p_pattern_id: draft.patternId || null, p_pattern_title: draft.patternTitle || null, p_reason: draft.reason || null,
      }).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      if (data?.id !== record.id || data.user_id !== userId || !Number.isInteger(data.revision)) {
        throw new Error('Invalid occurrence response');
      }
      return data;
    },

    async reassignOccurrencePattern(occurrenceId, revision, patternId, signal) {
      const query = client.rpc('mb_reassign_occurrence_pattern', {
        p_occurrence_id: occurrenceId, p_expected_revision: revision, p_pattern_id: patternId,
      }).abortSignal(withTimeout(signal)).single();
      const { data } = await run(query, signal);
      if (data?.id !== occurrenceId || data.user_id !== userId || !Number.isInteger(data.revision)
        || data.pattern_id !== patternId || data.membership_voided_at != null) {
        throw new Error('Invalid Pattern membership response');
      }
      return data;
    },

    async createAndReassignOccurrencePattern(occurrenceId, revision, title, signal) {
      const query = client.rpc('mb_create_and_reassign_occurrence_pattern', {
        p_occurrence_id: occurrenceId, p_expected_revision: revision, p_title: title,
      }).abortSignal(withTimeout(signal)).single();
      const { data } = await run(query, signal);
      if (data?.id !== occurrenceId || data.user_id !== userId || !Number.isInteger(data.revision)
        || !data.pattern_id || data.membership_voided_at != null) {
        throw new Error('Invalid Pattern membership response');
      }
      return data;
    },

    async voidOccurrencePattern(occurrenceId, revision, signal) {
      const query = client.rpc('mb_void_occurrence_pattern', {
        p_occurrence_id: occurrenceId, p_expected_revision: revision,
      }).abortSignal(withTimeout(signal)).single();
      const { data } = await run(query, signal);
      if (data?.id !== occurrenceId || data.user_id !== userId || !Number.isInteger(data.revision)
        || data.membership_voided_at == null) {
        throw new Error('Invalid Pattern membership response');
      }
      return data;
    },

    finishRecord(record, signal) {
      return readRecord(client.rpc('mb_finish_record', { p_id: record.id, p_revision: record.revision }), record.id, signal);
    },

    classify(record, draft, signal) {
      return readRecord(client.rpc('mb_save_record_classification', {
        p_id: record.id, p_expected_revision: record.revision,
        p_kind: draft.kind || null,
        p_subject_id: record.subject_id ?? null, p_topic_id: record.topic_id ?? null,
        p_tags: draft.tags ?? [],
      }), record.id, signal);
    },

    async tagOptions(signal) {
      const tags = new Set();
      const limit = 500;
      for (let offset = 0; ; offset += limit) {
        const query = client.from('mb_records').select('tags').eq('user_id', userId)
          .not('published_at', 'is', null).neq('tags', '{}').order('id')
          .range(offset, offset + limit - 1).abortSignal(withTimeout(signal));
        const { data } = await run(query, signal);
        for (const row of data) for (const tag of row.tags) tags.add(tag);
        if (data.length < limit) return [...tags].sort((a, b) => a.localeCompare(b));
      }
    },
  };
}
