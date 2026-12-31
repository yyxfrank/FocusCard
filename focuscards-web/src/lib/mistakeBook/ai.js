import { initialAISettings } from '../aiAssistant.js';

export function initialMistakeAISettings() {
  const config = initialAISettings();
  config.providers.openai.model = 'gpt-5-mini';
  return config;
}

export function mistakeAISettings(settings) {
  const config = settings?.mistakeAI ?? initialMistakeAISettings();
  return {
    provider: config.provider,
    model: config.providers[config.provider].model.trim(),
    api_key: config.providers[config.provider].apiKey.trim(),
  };
}

export async function requestMistakeAI(client, input, signal) {
  const { data, error } = await client.functions.invoke('mistake-ai', { body: input, signal, timeout: 78000 });
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (!error) return data;
  let message = 'Could not connect to Mistake Book AI. Check the deployment and try again.';
  if (error.context instanceof Response) {
    if (error.context.status === 404) message = 'The AI function or requested mistake is unavailable.';
    try {
      const body = await error.context.json();
      if (typeof body?.message === 'string') message = body.message;
    } catch { /* Preserve the connection error. */ }
  }
  throw new Error(input.api_key ? message.split(input.api_key).join('[API key]') : message);
}

export async function loadMistakeAIScope(client, record, signal) {
  const { data, error } = await client.rpc('mb_ai_context', { p_record: record, p_occurrence: null }).abortSignal(signal);
  if (error || !data || !Array.isArray(data.files)) throw new Error('Could not load the AI evidence scope. Check the database setup and retry.');
  return data;
}
