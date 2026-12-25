const bucketName = 'mistake-book';

export function createMistakeFilesApi(client, userId) {
  async function authorization(signal) {
    signal.throwIfAborted();
    const { data: { session }, error } = await client.auth.getSession();
    if (error || !session || session.user.id !== userId) throw new Error('Account changed');
    signal.throwIfAborted();
    return `Bearer ${session.access_token}`;
  }

  async function run(query, signal) {
    const header = await authorization(signal);
    const { data, error } = await query.setHeader('Authorization', header).abortSignal(signal);
    await authorization(signal);
    if (error) throw error;
    return data;
  }

  async function command(name, id, signal, params = {}) {
    const file = await run(client.rpc(name, { p_id: id, ...params }).single(), signal);
    if (file?.id !== id || file.user_id !== userId) throw new Error('Invalid file response');
    return file;
  }

  async function bucket(signal) {
    // Each request uses a fresh bucket handle and a token for the initiating account.
    const header = await authorization(signal);
    return client.storage.from(bucketName).setHeader('Authorization', header);
  }

  const finalize = (id, signal) => command('mb_finalize_file', id, signal);
  const finishDelete = (id, signal) => command('mb_finish_file_delete', id, signal);

  async function resumeDelete(file, signal) {
    const storage = await bucket(signal);
    const { error } = await storage.remove([file.object_key]);
    // A lost acknowledgement can follow a successful Storage delete.
    const result = await finishDelete(file.id, signal);
    if (error && result.state !== 'deleted') throw error;
    return result;
  }

  return {
    async upload({ id, purpose, blob }, signal) {
      const file = await command('mb_reserve_file', id, signal, {
        p_purpose: purpose, p_media_type: blob.type, p_expected_bytes: blob.size,
      });
      if (file.state !== 'pending') return file;
      const existing = await finalize(id, signal);
      if (existing.state === 'ready') return existing;
      if (Date.parse(existing.expires_at) <= Date.now()) throw new Error('File reservation expired');

      const storage = await bucket(signal);
      const { error } = await storage.upload(file.object_key, blob, {
        upsert: false, contentType: file.media_type, cacheControl: '0',
      });
      const result = await finalize(id, signal);
      if (result.state === 'ready') return result;
      throw error ?? new Error('Upload is awaiting verification');
    },

    async listRecovery(signal) {
      const files = await run(client.from('mb_files').select('*').eq('user_id', userId)
        .in('state', ['pending', 'deleting']).order('created_at').order('id'), signal);
      if (!Array.isArray(files) || files.some(file => file.user_id !== userId)) {
        throw new Error('Invalid file recovery response');
      }
      return files;
    },

    async recover(id, signal) {
      const file = await run(client.from('mb_files').select('*').eq('user_id', userId)
        .eq('id', id).single(), signal);
      if (file?.id !== id || file.user_id !== userId) throw new Error('Invalid file response');
      if (file.state === 'pending') return finalize(id, signal);
      if (file.state === 'deleting') return resumeDelete(file, signal);
      return file;
    },

    async remove(id, signal) {
      const file = await command('mb_begin_file_delete', id, signal);
      return file.state === 'deleting' ? resumeDelete(file, signal) : file;
    },
  };
}
