import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMistakeAIHandler } from '../supabase/functions/mistake-ai/handler.mjs';
import { parseUniqueJSON, validateDiagnosis } from '../supabase/functions/mistake-ai/provider.mjs';
import { png } from './local-storage/file-fixtures.mjs';

const owner = crypto.randomUUID(), foreignOwner = crypto.randomUUID(), record = crypto.randomUUID();
const ids = ['question', 'attempt', 'solution'].map(() => crypto.randomUUID());
const key = 'sample-byok-key';
const url = 'https://fixture.supabase.co';
const expectedVersion = 'a'.repeat(64);
const proposal = {
  version: 1, summary: 'The original work omitted the domain restriction.', evidence_status: 'supported',
  pattern_title: 'Omitting a domain restriction',
  evidence_refs: ['attempt.text'], missing_information: [], limitations: [], knowledge_gaps: [],
  fields: { wrong_step: 'Applied the formula for x = 0.', evidence: 'The original work substitutes zero.',
    category: 'condition_omission', cause: 'The denominator was not checked.', correction: 'Use x ≠ 0.',
    rule_trigger: 'Before division', rule_action: 'Identify excluded values', rule_verification: 'Check each answer' },
};
const providerOutput = value => ({ status: 'completed', output: [{ type: 'message',
  content: [{ type: 'output_text', text: typeof value === 'string' ? value : JSON.stringify(value) }] }],
usage: { input_tokens: 12, output_tokens: 8 } });

function fixture() {
  const calls = [];
  const files = ['question', 'attempt', 'solution'].map((role, index) => ({
    id: ids[index], role, type: 'image/png', size: png.length, name: `${role}.png`,
  }));
  const options = { context: { revision: 2, attachment_version: expectedVersion, occurrence: null,
    question: { capture: 'Question text' }, attempt: 'Attempt text', solution: 'Solution text', files } };
  const handler = createMistakeAIHandler({ url, publicKey: 'fixture', secretKey: 'sb_secret_fixture' }, async (target, init) => {
    const address = new URL(target);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ address, init, body });
    if (address.pathname === '/auth/v1/user') return Response.json({ id: init.headers.authorization.endsWith('foreign') ? foreignOwner : owner,
      role: 'authenticated' });
    if (address.pathname.endsWith('/mb_ai_context')) return Response.json(init.headers.authorization.endsWith('foreign') ? null : options.context);
    if (address.pathname.endsWith('/mb_resolve_file_download')) {
      const file = files.find(file => file.id === body.p_id);
      return Response.json([{ object_key: `${owner}/${file.id}/original.png`, media_type: file.type, expected_bytes: file.size }]);
    }
    if (address.pathname.startsWith('/storage/')) return options.missing ? new Response(null, { status: 404 }) : new Response(png);
    if (address.pathname.endsWith('/mb_apply_ai_diagnosis')) return Response.json({ id: record, user_id: owner, revision: 3 });
    if (address.hostname === 'generativelanguage.googleapis.com') {
      const value = body.generationConfig.responseJsonSchema.properties.ok ? { ok: true } : options.output ?? proposal;
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] });
    }
    if (address.hostname === 'api.deepseek.com') {
      const value = body.messages[0].content.includes('Return ok true') ? { ok: true } : options.output ?? proposal;
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] });
    }
    assert.equal(address.href, 'https://api.openai.com/v1/responses');
    if (options.providerStatus) return Response.json({ error: { code: options.providerCode, message: key } }, { status: options.providerStatus });
    return Response.json(providerOutput(body.text.format.name === 'connection_check' ? { ok: true } : options.output ?? proposal));
  });
  const send = (input, token = 'Bearer owner') => handler(new Request(`${url}/functions/v1/mistake-ai`, {
    method: 'POST', headers: token ? { Authorization: token } : {}, body: JSON.stringify(input),
  }));
  const analyze = { action: 'analyze', consent: true, record, revision: 2, target: null, target_revision: null,
    attachment_version: expectedVersion, images: ids, model: 'gpt-5-mini', api_key: key };
  return { calls, options, send, analyze };
}

test('connection checks authentication, capabilities and safe provider errors without mistake evidence', async () => {
  const { calls, options, send } = fixture();
  const input = { action: 'test', api_key: key, model: 'gpt-5-mini' };
  assert.equal((await send(input, null)).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await send({ ...input, provider: 'unknown' })).status, 400);
  assert.ok(calls.every(call => call.address.pathname === '/auth/v1/user'));
  assert.equal((await send({ ...input, api_key: '' })).status, 400);
  const success = await (await send(input)).json();
  assert.equal(success.ok, true);
  const request = calls.at(-1);
  assert.equal(request.init.headers.Authorization, 'Bearer ' + key);
  assert.equal(request.body.store, false);
  assert.equal(request.body.input[0].content.some(part => part.type === 'input_image'), true);
  assert.equal(JSON.stringify(request.body).includes(key), false);
  assert.equal(calls.some(call => call.address.pathname.includes('mb_ai_context')), false);
  for (const [status, code, message] of [[401, 'invalid_api_key', /rejected the API key/], [429, 'insufficient_quota', /credits/],
    [429, 'rate_limit', /rate limit/], [404, 'model_not_found', /model is unavailable/]]) {
    Object.assign(options, { providerStatus: status, providerCode: code });
    const response = await send(input);
    const raw = await response.text();
    assert.equal(response.status, 502);
    assert.match(raw, message);
    assert.equal(raw.includes(key), false);
  }
});

test('Gemini and DeepSeek probe and analyze through their own hosts and preserve provider provenance', async () => {
  for (const [provider, model, endpoint] of [
    ['gemini', 'custom-gemini-model', 'https://generativelanguage.googleapis.com/v1beta/models/custom-gemini-model:generateContent'],
    ['deepseek', 'deepseek-flash', 'https://api.deepseek.com/chat/completions'],
  ]) {
    const { calls, send, analyze } = fixture();
    const input = { ...analyze, provider, model, language: 'zh-CN' };
    assert.equal((await send({ ...input, consent: false })).status, 400);
    assert.equal(calls.some(call => call.address.href === endpoint), false);
    assert.deepEqual(await (await send({ action: 'test', provider, model, api_key: key })).json(), { ok: true, usage: {} });
    const response = await send(input);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.proposal, proposal);
    const request = calls.at(-1);
    assert.equal(request.address.href, endpoint);
    assert.equal(JSON.stringify(request.body).includes(key), false);
    assert.match(JSON.stringify(request.body), /Simplified Chinese/);
    if (provider === 'gemini') {
      assert.equal(request.init.headers['x-goog-api-key'], key);
      assert.deepEqual(request.body.contents[0].parts.filter(part => part.inlineData).map(part => part.inlineData.data),
        Array(3).fill(png.toString('base64')));
    } else {
      assert.equal(request.init.headers.Authorization, 'Bearer ' + key);
      assert.deepEqual(request.body.messages[1].content.filter(part => part.type === 'image_url').map(part => part.image_url.url),
        Array(3).fill('data:image/png;base64,' + png.toString('base64')));
    }
    assert.equal((await send({ action: 'apply', approved: true, ticket: result.ticket, fields: { cause: 'Approved' } })).status, 200);
    assert.equal(calls.at(-1).body.p_ticket.provider, provider);
  }
});

test('analysis scopes evidence and sends separate text and image sections, with no writes until approval', async () => {
  const { calls, options, send, analyze } = fixture();
  assert.equal((await send(analyze, 'Bearer foreign')).status, 404);
  assert.equal((await send({ ...analyze, images: [crypto.randomUUID()] })).status, 409);
  assert.equal((await send({ ...analyze, revision: 1 })).status, 409);
  assert.equal((await send({ ...analyze, attachment_version: 'b'.repeat(64) })).status, 409);
  assert.equal((await send({ ...analyze, consent: false })).status, 400);
  assert.ok(calls.every(call => call.address.hostname !== 'api.openai.com'));
  const response = await send(analyze);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.proposal, proposal);
  assert.equal(JSON.stringify(result).includes(key), false);
  const provider = calls.at(-1).body.input[0].content;
  const roleOrder = provider.filter(item => item.type === 'input_text').map(item => item.text);
  assert.match(roleOrder.join('|'), /Original Question.*Question text.*Original Work.*Attempt text.*Correct Solution.*Solution text/);
  assert.equal(provider.filter(item => item.type === 'input_image').length, 3);
  assert.equal(provider.some(item => item.image_url?.startsWith('https://')), false);
  assert.equal(calls.some(call => call.address.pathname.endsWith('/mb_apply_ai_diagnosis')), false);

  options.providerStatus = 503;
  const unavailable = await send(analyze);
  assert.equal(unavailable.status, 502);
  assert.equal(calls.some(call => call.address.pathname.endsWith('/mb_apply_ai_diagnosis')), false);
  options.providerStatus = null;
  const apply = { action: 'apply', ticket: result.ticket, approved: true, fields: { cause: 'Edited cause' } };
  assert.equal((await send({ ...apply, approved: false })).status, 400);
  assert.equal((await send(apply, 'Bearer foreign')).status, 409);
  assert.equal((await send({ ...apply, ticket: result.ticket + 'invalid' })).status, 409);
  assert.equal((await send({ ...apply, fields: { pattern_id: record } })).status, 400);
  assert.equal((await send(apply)).status, 200);
  assert.equal(calls.at(-1).body.p_owner, owner);
  assert.deepEqual(calls.at(-1).body.p_fields, apply.fields);

  options.context.question = {};
  options.context.attempt = null;
  options.context.solution = null;
  options.output = { ...proposal, evidence_refs: [`question.image.${ids[0]}`] };
  const imageOnly = await send({ ...analyze, images: [ids[0]] });
  assert.equal(imageOnly.status, 200);
  assert.equal((await imageOnly.json()).proposal.evidence_status, 'inferred');

  options.missing = true;
  const missing = await send({ ...analyze, images: [ids[0]] });
  assert.equal(missing.status, 422);
  assert.match((await missing.json()).message, new RegExp(ids[0]));
  assert.ok(calls.at(-1).address.pathname.startsWith('/storage/'));
});

test('rejects duplicate JSON keys, invalid categories and forged evidence without accepting any response fields', () => {
  const valid = JSON.stringify(proposal);
  assert.deepEqual(parseUniqueJSON('{"text":"a \\"quoted key\\": b","x":[{"y":1}]}'), { text: 'a "quoted key": b', x: [{ y: 1 }] });
  for (const output of [valid.replace('"version":1', '"version":1,"versi\\u006fn":1'),
    valid.replace('"cause":', '"cause":"fake","cause":'), valid.slice(1), valid.replace('condition_omission', 'arithmetic'),
    valid.replace('attempt.text', 'foreign.record'), valid.replace('"fields":', '"pattern_id":"x","fields":'),
    valid.replace('Use x ≠ 0.', 'DROP TABLE records'), valid.replace('Use x ≠ 0.', 'a'.repeat(4001))]) {
    assert.throws(() => validateDiagnosis(output, new Set(['attempt.text']), key), /invalid structured diagnosis/);
  }
});
