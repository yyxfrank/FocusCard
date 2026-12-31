import { isImage, validateImage } from './images.js';

const bucketName = 'mistake-book';
export const attachmentTypes = {
  'image/png': ['PNG', 10],
  'image/jpeg': ['JPEG', 10],
  'image/webp': ['WebP', 10],
  'application/pdf': ['PDF', 30],
};

export function validateAttachment(file) {
  const type = Object.hasOwn(attachmentTypes, file.type) && attachmentTypes[file.type];
  if (!type) return 'Choose a PNG, JPEG, WebP, or PDF file.';
  if (!file.size || file.size > type[1] * 1024 * 1024) return `${type[0]} files must be between 1 byte and ${type[1]} MiB.`;
  if (!file.name.trim() || [...file.name].length > 255 || /[\p{Cc}/\\]/u.test(file.name)) {
    return 'Choose a file with a valid name of up to 255 characters.';
  }
  return null;
}

export function matchesAttachment(file, attachment) {
  return file.name === attachment.original_filename && file.type === attachment.media_type && file.size === attachment.expected_bytes;
}

export function needsUpload(file) {
  return file.state === 'pending' || file.state === 'awaiting_reservation';
}
const fileId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const downloadErrors = {
  401: 'Your session has expired. Sign in again to access this file.',
  403: 'You do not have access to this file.',
  404: 'This file is unavailable or has been deleted.',
  416: 'The requested part of this file is unavailable.',
};

function downloadError(status) {
  return Object.assign(new Error(downloadErrors[status] ?? 'Unable to read this file. Try again.'), { status });
}

function validPartialResponse(response, blob, range) {
  const received = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
  const requested = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!received || !requested) return false;
  const [start, end, size] = received.slice(1).map(Number);
  if (![start, end, size].every(Number.isSafeInteger) || end < start || end >= size ||
    blob.size !== end - start + 1) {
    return false;
  }
  const [, first, last] = requested;
  const wantedStart = first ? Number(first) : Math.max(0, size - Number(last));
  const wantedEnd = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start === wantedStart && end === wantedEnd;
}

export function createMistakeFilesApi(client, userId, {
  projectUrl = import.meta.env && import.meta.env.VITE_SUPABASE_URL,
  publishableKey = import.meta.env && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
} = {}) {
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
  function reserveAttachment(id, recordId, blob, attachmentRole, signal) {
    const validation = validateAttachment(blob);
    if (validation) throw new Error(validation);
    return command('mb_reserve_record_attachment', id, signal, {
      p_record_id: recordId, p_original_filename: blob.name, p_media_type: blob.type, p_expected_bytes: blob.size,
      ...(attachmentRole ? { p_attachment_role: attachmentRole } : {}),
    });
  }

  async function resumeDelete(file, signal) {
    const storage = await bucket(signal);
    const { error } = await storage.remove([file.object_key]);
    // A lost acknowledgement can follow a successful Storage delete.
    const result = await finishDelete(file.id, signal);
    if (error && result.state !== 'deleted') throw error;
    return result;
  }

  async function downloadSession(signal, refresh = false) {
    signal?.throwIfAborted();
    const { data, error } = await (refresh ? client.auth.refreshSession() : client.auth.getSession());
    signal?.throwIfAborted();
    if (error || !data?.session?.access_token || data.session.user?.id !== userId) throw downloadError(401);
    return data.session.access_token;
  }

  async function read(id, method, { signal, range } = {}) {
    if (typeof id !== 'string' || !fileId.test(id)) throw new TypeError('Invalid file ID');
    if (!projectUrl || !publishableKey) throw new Error('File download is not configured');
    const endpoint = new URL(`/functions/v1/mistake-file-download/${id}`, projectUrl);
    const request = token => fetch(endpoint, {
      method, signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { apikey: publishableKey, Authorization: `Bearer ${token}`,
        ...(range == null ? {} : { Range: range }) },
    });

    let response = await request(await downloadSession(signal));
    if (response.status === 401) {
      await response.body?.cancel();
      await downloadSession(signal);
      response = await request(await downloadSession(signal, true));
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw downloadError(response.status);
    }
    const expected = range == null ? 200 : 206;
    if (response.status !== expected) {
      await response.body?.cancel();
      throw downloadError(502);
    }
    const blob = method === 'GET' ? await response.blob() : null;
    if (expected === 206 && !validPartialResponse(response, blob, range)) throw downloadError(502);
    await downloadSession(signal);
    return { blob, status: response.status, headers: response.headers };
  }

  return {
    download(id, options) {
      return read(id, 'GET', options);
    },

    head(id, { signal } = {}) {
      return read(id, 'HEAD', { signal });
    },

    async readAttachment(file, signal) {
      const { blob } = await read(file.id, 'GET', { signal });
      if (blob.type !== file.media_type || blob.size !== file.expected_bytes ||
        !Object.hasOwn(attachmentTypes, blob.type) || blob.size > attachmentTypes[blob.type][1] * 1024 * 1024) {
        throw new Error('The downloaded file does not match the attachment.');
      }
      if (isImage(blob.type)) await validateImage(blob);
      signal.throwIfAborted();
      return blob;
    },

    async upload({ id, purpose, blob, recordId, attachmentRole, onPhase }, signal) {
      if (recordId && isImage(blob.type)) await validateImage(blob);
      onPhase?.('Reserving');
      const file = recordId ? await reserveAttachment(id, recordId, blob, attachmentRole, signal)
        : await command('mb_reserve_file', id, signal, { p_purpose: purpose, p_media_type: blob.type, p_expected_bytes: blob.size });
      if (file.state !== 'pending') return file;
      onPhase?.('Checking upload');
      const existing = await finalize(id, signal);
      if (existing.state === 'ready') return existing;
      if (Date.parse(existing.expires_at) <= Date.now()) {
        if (!recordId || !isImage(blob.type)) throw new Error('File reservation expired');
        onPhase?.('Renewing reservation');
        await command('mb_renew_record_image_reservation', id, signal);
      }

      const storage = await bucket(signal);
      onPhase?.('Uploading');
      const { error } = await storage.upload(file.object_key, blob, {
        upsert: false, contentType: file.media_type, cacheControl: '0',
      });
      onPhase?.('Finalizing');
      const result = await finalize(id, signal);
      if (result.state === 'ready') return result;
      throw error ?? new Error('Upload is awaiting verification');
    },

    listAttachments(recordId, signal) {
      return run(client.rpc('mb_record_attachments', { p_record_id: recordId }), signal);
    },

    listCaptureRecovery(signal) {
      return run(client.rpc('mb_record_attachments', { p_record_id: null }), signal);
    },

    listDeletedRecordFiles(signal) {
      return run(client.rpc('mb_deleted_record_files'), signal);
    },

    cancelImageIntent(id, signal) {
      return run(client.rpc('mb_cancel_image_intent', { p_id: id }), signal);
    },

    setImageRole(id, role, signal) {
      return command('mb_edit_record_image', id, signal, { p_role: role, p_neighbor: null, p_direction: null });
    },

    moveImage(id, { target, after }, signal) {
      return command('mb_move_record_image', id, signal, { p_target: target, p_after: after });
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
