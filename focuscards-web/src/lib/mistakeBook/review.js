export function createMistakeReviewApi(client, userId) {
  async function authorization(signal) {
    const { data: { session }, error } = await client.auth.getSession();
    signal.throwIfAborted();
    if (error || session?.user.id !== userId) throw new Error('Account changed');
    return `Bearer ${session.access_token}`;
  }

  async function rpc(name, args, signal) {
    const token = await authorization(signal);
    const { data, error } = await client.rpc(name, args).setHeader('Authorization', token).abortSignal(signal);
    signal.throwIfAborted();
    if (error) throw error;
    return data;
  }

  return {
    evidence(exampleId, section, signal) {
      return rpc('mb_review_evidence', { p_example_id: exampleId, p_section: section }, signal);
    },
    queue({ kind, course, practice, sessionId, text, after }, signal) {
      return rpc('mb_review_queue', { p_kind: kind, p_course: course, p_practice: practice,
        p_session: sessionId, p_text: text, p_after_due: after?.due_at ?? null,
        p_after_target: after?.target_id ?? null }, signal);
    },
    examDate(course, date, signal) {
      return rpc('mb_set_course_exam_date', { p_id: course.id, p_revision: course.revision,
        p_exam_date: date || null }, signal);
    },
    async rate(body, signal) {
      const token = await authorization(signal);
      const { data, error } = await client.functions.invoke('mistake-review', {
        headers: { Authorization: token }, body, signal,
      });
      signal.throwIfAborted();
      if (!error) {
        if (data?.rating !== body.rating || !['scheduled', 'retry', 'practice'].includes(data.mode)) {
          throw new Error('Could not confirm the rating. Retry to confirm it.');
        }
        return data;
      }
      const response = error.context;
      if (response instanceof Response && [400, 404, 409, 413].includes(response.status)) {
        const failure = await response.json();
        throw Object.assign(new Error(failure.message || 'Review rating was rejected.'), { rejected: true });
      }
      throw new Error('Could not confirm the rating. Retry to confirm it.');
    },
  };
}
