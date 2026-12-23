const pageSize = 50;
const fields = 'id,user_id,captured_text,captured_at,created_at,workflow,published_at,archived_at';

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

    async inbox(cursor, signal) {
      const query = client.from('mb_records').select(fields, { count: 'exact' })
        .eq('user_id', userId).eq('workflow', 'inbox')
        .not('published_at', 'is', null).is('archived_at', null)
        .order('captured_at', { ascending: false }).order('id', { ascending: false })
        .limit(pageSize).abortSignal(withTimeout(signal));
      if (cursor) {
        // Use the original database timestamp, including sub-millisecond precision.
        const { captured_at: date, id } = cursor;
        query.or(`captured_at.lt.${date},and(captured_at.eq.${date},id.lt.${id})`);
      }
      const { data, count } = await run(query, signal);
      if (!Array.isArray(data) || data.some(row => row.user_id !== userId)) {
        throw new Error('Invalid Inbox response');
      }
      return { rows: data, count, hasMore: count == null ? data.length === pageSize : count > data.length };
    },
  };
}
