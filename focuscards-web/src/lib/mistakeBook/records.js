const pageSize = 50;
const fields = 'id,user_id,captured_text,captured_at,created_at,workflow,published_at,archived_at';
const detailFields = fields + ',revision,question_source,question_md,original_reasoning_md,corrected_solution_md,kind,initial_error_type,subject_id,topic_id,tags';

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

  async function readLabels(table, columns, signal) {
    const labels = [];
    const limit = 500;
    for (let offset = 0; ; offset += limit) {
      const query = client.from(table).select(columns).eq('user_id', userId)
        .order('name').order('id').range(offset, offset + limit - 1).abortSignal(withTimeout(signal));
      const { data } = await run(query, signal);
      labels.push(...data);
      if (data.length < limit) return labels;
    }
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
        .not('published_at', 'is', null).is('archived_at', null);
      const { data } = await run(query.abortSignal(withTimeout(signal)).maybeSingle(), signal);
      if (!data || data.id !== id || data.user_id !== userId || !Number.isInteger(data.revision)) {
        throw new Error('Record not found');
      }
      return data;
    },

    edit(record, draft, signal) {
      return readRecord(client.rpc('mb_save_record_draft', {
        p_id: record.id, p_expected_revision: record.revision,
        p_question_source: draft.question_source || null, p_question_md: draft.question_md || null,
        p_original_reasoning_md: draft.original_reasoning_md || null,
        p_corrected_solution_md: draft.corrected_solution_md || null,
      }), record.id, signal);
    },

    classify(record, draft, signal) {
      return readRecord(client.rpc('mb_save_record_classification', {
        p_id: record.id, p_expected_revision: record.revision,
        p_kind: draft.kind || null, p_initial_error_type: draft.initial_error_type || null,
        p_subject_id: draft.subject_id || null, p_topic_id: draft.topic_id || null, p_tags: draft.tags,
      }), record.id, signal);
    },

    async taxonomy(signal) {
      const [subjects, topics] = await Promise.all([
        readLabels('mb_subjects', 'id,name', signal),
        readLabels('mb_topics', 'id,name,subject_id', signal),
      ]);
      return { subjects, topics };
    },

    async createLabel(name, subjectId, signal) {
      const table = subjectId ? 'mb_topics' : 'mb_subjects';
      const fields = subjectId ? 'id,name,subject_id' : 'id,name';
      const input = subjectId ? { name, subject_id: subjectId } : { name };
      const { data } = await run(client.from(table).insert(input).select(fields)
        .abortSignal(withTimeout(signal)).single(), signal);
      return data;
    },
  };
}
