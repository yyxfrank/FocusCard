import { createDownloadHandler } from '../mistake-file-download/handler.mjs';
import { AIError, approvedFields, asImage, asText, callProvider, credentials, decode, parseUniqueJSON,
  readBytes, validateDiagnosis } from './provider.mjs';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const json = (data, status = 200) => Response.json(data, { status, headers });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const roles = { question: 'Original Question', attempt: 'Original Work', solution: 'Correct Solution' };
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const maxImage = 4 * 1024 * 1024;
const maxImages = 8;
const maxTotalImage = 12 * 1024 * 1024;
const encoder = new TextEncoder();
const stale = () => new AIError('Evidence or diagnosis changed. Reload the saved record and analyze it again.', 409);
const validUuid = value => typeof value === 'string' && uuid.test(value);

function toBase64(bytes) {
  let value = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(value);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function signTicket(key, data) {
  const payload = toBase64(encoder.encode(JSON.stringify(data)));
  const signature = await crypto.subtle.sign('HMAC', await key, encoder.encode(`mistake-ai/v1.${payload}`));
  return `${payload}.${toBase64(new Uint8Array(signature))}`;
}

async function verifyTicket(key, value, user) {
  try {
    if (typeof value !== 'string' || value.length > 4096) throw new Error();
    const parts = value.split('.');
    if (parts.length !== 2) throw new Error();
    const [payload, signature] = parts;
    if (!await crypto.subtle.verify('HMAC', await key, fromBase64(signature), encoder.encode(`mistake-ai/v1.${payload}`))) throw new Error();
    const ticket = JSON.parse(decode(fromBase64(payload)));
    if (ticket.owner !== user || Date.parse(ticket.generated_at) + 60 * 60 * 1000 < Date.now()) throw new Error();
    return ticket;
  } catch {
    throw new AIError('This diagnosis proposal is invalid or expired. Analyze the record again.', 409);
  }
}

async function prepare(context, imageIds, fetchImage) {
  const requested = new Set(imageIds);
  const files = context.files.filter(file => requested.has(file.id));
  if (files.length !== requested.size) throw new AIError('A selected attachment is unavailable for this mistake.', 409);
  if (files.some(file => !imageTypes.includes(file.type) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > maxImage)
    || files.reduce((total, file) => total + file.size, 0) > maxTotalImage) {
    throw new AIError('Selected images exceed the AI limit of 4 MiB each and 12 MiB total. Exclude images and retry.', 413);
  }

  const references = new Set();
  const text = [];
  function addText(ref, value) {
    if (typeof value !== 'string' || !value.trim()) return;
    references.add(ref);
    text.push({ ref, value });
  }
  addText('question.capture', context.question.capture);
  addText('question.description', context.question.description);
  addText('question.source', context.question.source);
  addText('attempt.text', context.attempt);
  addText('solution.text', context.solution);
  const accepted = context.occurrence ? Object.fromEntries(Object.entries(context.occurrence)
    .filter(([key]) => !['id', 'revision'].includes(key))) : null;
  if (accepted) addText('existing_diagnosis', JSON.stringify(accepted));
  if (encoder.encode(JSON.stringify(text)).length > 64000) {
    throw new AIError('The saved text exceeds the AI limit of 64 KB. Reduce the evidence before retrying.', 413);
  }
  if (!text.some(item => !['existing_diagnosis', 'question.source'].includes(item.ref)) && !files.length) {
    throw new AIError('Save some original evidence or select an image before analyzing.');
  }

  const input = [];
  for (const [role, label] of Object.entries(roles)) {
    input.push(asText(label));
    const section = text.filter(item => item.ref.startsWith(`${role}.`));
    for (const { ref, value } of section) input.push(asText(JSON.stringify({ ref, value })));
    const images = files.filter(file => file.role === role);
    if (!section.length && !images.length) input.push(asText('No evidence available in this section.'));
    for (const file of images) {
      const ref = `${role}.image.${file.id}`;
      const bytes = await fetchImage(file);
      references.add(ref);
      input.push(asText(JSON.stringify({ ref })), asImage(`data:${file.type};base64,${toBase64(bytes)}`));
    }
  }
  if (accepted) input.push(asText(JSON.stringify({ ref: 'existing_diagnosis', value: accepted })));
  return { input, references };
}

export function createMistakeAIHandler(config, transport = fetch) {
  const { url, publicKey, secretKey } = config;
  const download = createDownloadHandler(config, transport);
  const signingKey = crypto.subtle.importKey('raw', encoder.encode(secretKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const privileged = { apikey: secretKey };
  if (!secretKey.startsWith('sb_secret_')) privileged.Authorization = `Bearer ${secretKey}`;

  return async function mistakeAI(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return json({ message: 'Method unavailable.' }, 405);
    const authorization = request.headers.get('authorization');
    if (!/^Bearer \S+$/i.test(authorization)) return json({ message: 'Sign in to use mistake diagnosis.' }, 401);
    const caller = { apikey: publicKey, authorization };
    const timeout = AbortSignal.timeout(70000);
    const signal = AbortSignal.any([request.signal, timeout]);
    const options = { redirect: 'error', cache: 'no-store', signal };
    const rpc = (name, body, credentials) => transport(`${url}/rest/v1/rpc/${name}`, {
      ...options, method: 'POST', headers: { ...credentials, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    try {
      const auth = await transport(`${url}/auth/v1/user`, { ...options, headers: caller });
      if (!auth.ok) {
        await auth.body?.cancel();
        throw new AIError('Could not verify the signed-in account.', auth.status >= 500 ? 503 : 401);
      }
      const user = await auth.json();
      if (!validUuid(user.id) || user.role !== 'authenticated') throw new AIError('Sign in to use mistake diagnosis.', 401);

      let input;
      try { input = parseUniqueJSON(decode(await readBytes(request.body, 100000))); }
      catch (error) {
        if (error instanceof AIError) throw error;
        throw new AIError('Invalid AI request.');
      }
      if (input?.action === 'test') return json(await callProvider(transport, credentials(input), signal));
      if (input?.action === 'apply') {
        if (input.approved !== true) throw new AIError('Explicit approval is required to save the diagnosis.');
        const ticket = await verifyTicket(signingKey, input.ticket, user.id);
        const result = await rpc('mb_apply_ai_diagnosis', {
          p_owner: user.id, p_ticket: ticket, p_fields: approvedFields(input.fields),
        }, privileged);
        if (result.ok) return json({ ...await result.json(), occurrence_id: ticket.target ?? ticket.request });
        const error = await result.json();
        if (['40001', 'P0001', 'P0002'].includes(error.code)) throw stale();
        if (error.code === '23505') throw new AIError('This proposal was already applied. Reload the diagnosis.', 409);
        if (['22023', '23514', '23502'].includes(error.code)) {
          throw new AIError('The approved values do not meet the diagnosis requirements. Review the selected fields.');
        }
        throw new AIError('Could not confirm the diagnosis save. Retry to check its result.', 503);
      }
      if (input?.action !== 'analyze' || input.consent !== true || !validUuid(input.record)
        || (input.target !== null && !validUuid(input.target)) || !Number.isInteger(input.revision)
        || !/^[0-9a-f]{64}$/.test(input.attachment_version ?? '') || !Array.isArray(input.images)
        || !input.images.every(validUuid) || new Set(input.images).size !== input.images.length) {
        throw new AIError('Invalid analysis request. Review the evidence scope and consent.');
      }
      if (input.images.length > maxImages) throw new AIError('Select up to eight images for analysis.', 413);
      const provider = credentials(input);
      const lookup = await rpc('mb_ai_context', { p_record: input.record, p_occurrence: input.target }, caller);
      if (!lookup.ok) {
        await lookup.body?.cancel();
        throw new AIError('Could not load mistake evidence. Retry after checking the database setup.', 503);
      }
      const context = await lookup.json();
      if (!context) throw new AIError('Mistake or diagnosis is unavailable.', 404);
      if (context.revision !== input.revision || context.attachment_version !== input.attachment_version
        || (context.occurrence?.revision ?? null) !== input.target_revision) throw stale();

      const { input: evidence, references } = await prepare(context, input.images, async file => {
        try {
          const response = await download(new Request(`${url}/functions/v1/mistake-file-download/${file.id}`, {
            headers: { authorization }, signal,
          }));
          if (response.ok && response.headers.get('Content-Type') === file.type) {
            const bytes = await readBytes(response.body, file.size);
            if (bytes.length === file.size) return bytes;
          } else await response.body?.cancel();
        } catch (error) {
          if (signal.aborted) throw error;
        }
        // Report the stable ID so the client can display the affected file.
        throw new AIError(`Could not retrieve image ${file.id}. Retry or exclude it before analysis.`, 422);
      });
      const { raw, usage } = await callProvider(transport, provider, signal, evidence, input.language);
      const proposal = validateDiagnosis(raw, references, provider.key);
      if (!context.attempt?.trim() && ![...references].some(ref => ref.startsWith('attempt.image.'))) {
        if (proposal.evidence_status === 'supported' && proposal.fields.cause) proposal.evidence_status = 'inferred';
      }
      const generated_at = new Date().toISOString();
      const ticket = await signTicket(signingKey, {
        owner: user.id, record: input.record, target: input.target, target_revision: input.target_revision,
        revision: context.revision, attachment_version: context.attachment_version, request: crypto.randomUUID(),
        provider: provider.provider, model: provider.model, generated_at,
      });
      return json({ proposal, ticket, usage, generated_at });
    } catch (error) {
      if (timeout.aborted) return json({ message: 'The AI request timed out. Reduce the evidence scope or retry.' }, 504);
      if (error instanceof AIError) return json({ message: error.message }, error.status);
      return json({ message: 'Could not reach the AI or evidence service. Retry in a moment.' }, 502);
    }
  };
}
