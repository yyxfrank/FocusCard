import { calculateNextReview } from '../../../focuscards-web/src/utils/srsEngine.js';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'private, no-store',
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ratings = ['Familiar', 'Unfamiliar', 'Forgotten'];

function normalize(input) {
  const id = value => typeof value === 'string' && uuid.test(value) ? value.toLowerCase() : null;
  const text = (value, length) => typeof value === 'string' && value.length <= length ? value.trim() : null;
  const revision = (value, min = 1) => Number.isInteger(value) && value >= min && value <= 2147483647;
  const requestId = id(input?.request_id);
  const sessionId = id(input?.session_id);
  const targetId = id(input?.target_id);
  const courseId = id(input?.course_id);
  const exampleId = id(input?.example_id);
  const answer = text(input?.answer, 8000);
  if (!requestId || !sessionId || !targetId || !exampleId || !answer
    || !['pattern', 'occurrence'].includes(input.kind) || (input.kind === 'occurrence') !== Boolean(courseId)
    || !['scheduled', 'practice'].includes(input.mode) || !ratings.includes(input.rating)
    || !revision(input.attempt_no) || !revision(input.content_revision) || !revision(input.example_revision)
    || !revision(input.example_record_revision) || !revision(input.schedule_revision, 0)) return null;

  const raw = input.assessment;
  const assessment = {
    met: raw?.met === true, new_question: raw?.new_question === true,
    evidence: text(raw?.evidence, 4000), prompt: text(raw?.prompt, 8000),
    expected: text(raw?.expected, 4000), reference: text(raw?.reference, 400),
  };
  return {
    request_id: requestId, session_id: sessionId, target_id: targetId, kind: input.kind,
    course_id: courseId, example_id: exampleId, mode: input.mode, rating: input.rating,
    attempt_no: input.attempt_no, content_revision: input.content_revision,
    example_revision: input.example_revision, example_record_revision: input.example_record_revision,
    schedule_revision: input.schedule_revision, answer, assessment,
  };
}

function json(body, status = 200) {
  return Response.json(body, { status, headers });
}

export function createReviewHandler({ url, publicKey, secretKey }, transport = fetch) {
  const privileged = { apikey: secretKey, 'Content-Type': 'application/json' };
  if (!secretKey.startsWith('sb_secret_')) privileged.Authorization = `Bearer ${secretKey}`;
  return async function review(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return json({ message: 'Method unavailable' }, 405);
    const authorization = request.headers.get('authorization');
    if (!/^Bearer \S+$/i.test(authorization)) return json({ message: 'Sign in to review mistakes' }, 401);
    const options = { redirect: 'error', cache: 'no-store', signal: request.signal };
    const rpc = (name, body) => transport(`${url}/rest/v1/rpc/${name}`, {
      ...options, method: 'POST', headers: privileged, body: JSON.stringify(body),
    });
    try {
      const auth = await transport(`${url}/auth/v1/user`, { ...options, headers: { apikey: publicKey, authorization } });
      if (!auth.ok) return json({ message: 'Could not verify the account' }, auth.status >= 500 ? 503 : 401);
      const user = await auth.json();
      if (typeof user.id !== 'string' || !uuid.test(user.id) || user.role !== 'authenticated') {
        return json({ message: 'Sign in to review mistakes' }, 401);
      }

      const body = await request.text();
      if (body.length > 110_000) return json({ message: 'Review response is too long' }, 413);
      let input;
      try { input = normalize(JSON.parse(body)); } catch { /* Invalid JSON. */ }
      if (!input) return json({ message: 'Invalid review response' }, 400);

      let state, next;
      if (input.mode === 'scheduled' && input.attempt_no === 1) {
        const lookup = await rpc('mb_review_rating_state', { p_owner: user.id, p_kind: input.kind,
          p_target: input.target_id, p_session: input.session_id, p_request: input.request_id });
        if (!lookup.ok) return json({ message: 'Could not read review schedule' }, 503);
        state = await lookup.json();
        if (!state.already_rated && state.revision === input.schedule_revision) {
          next = calculateNextReview(state.interval_days, state.ease_factor, input.rating);
        }
      }
      const saved = await rpc('mb_submit_review_rating', { p_owner: user.id, p_input: input,
        p_calculated_revision: state?.revision ?? null, p_interval_days: next?.intervalDays ?? null,
        p_ease_factor: next?.easeFactor ?? null });
      if (saved.ok) return json(await saved.json());
      const failure = await saved.json();
      const status = { '22023': 400, '23505': 409, '40001': 409, P0002: 404 }[failure.code];
      return status ? json({ message: failure.message, code: failure.code }, status)
        : json({ message: 'Could not save the review rating. Retry to confirm it.' }, 503);
    } catch {
      return json({ message: 'Could not save the review rating. Retry to confirm it.' }, 503);
    }
  };
}
