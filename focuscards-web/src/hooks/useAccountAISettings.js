import { useEffect, useState } from 'react';
import { AI_PROVIDERS, initialAISettings } from '../lib/aiAssistant.js';
import { supabase } from '../lib/supabase.js';

function settingsFromRows(rows) {
  const settings = initialAISettings();
  settings.mistakeAI = initialAISettings();
  for (const row of rows) {
    if (!Object.hasOwn(AI_PROVIDERS, row.provider)) continue;
    const feature = row.feature === 'mistakes' ? settings.mistakeAI : settings;
    feature.providers[row.provider] = {
      model: row.model ?? AI_PROVIDERS[row.provider].model,
      apiKey: row.api_key ?? '',
    };
    if (row.active) feature.provider = row.provider;
  }
  return settings;
}

export function useAccountAISettings(userId) {
  const [settings, setSettings] = useState(initialAISettings);
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error } = await supabase.rpc('get_account_ai_settings', { p_user_id: userId })
          .abortSignal(controller.signal);
        if (error) throw error;
        if (controller.signal.aborted) return;
        setSettings(settingsFromRows(data));
        setStatus('ready');
      } catch {
        if (!controller.signal.aborted) setStatus('error');
      }
    }
    void load();
    return () => controller.abort();
  }, [userId, attempt]);

  function retry() {
    setStatus('loading');
    setAttempt(previous => previous + 1);
  }

  async function save(feature, { provider, model, apiKey }, activate) {
    const { error } = await supabase.rpc('save_account_ai_provider', {
      p_user_id: userId, p_feature: feature, p_provider: provider,
      p_model: model ?? null, p_api_key: apiKey, p_activate: activate,
    });
    if (error) throw error;
    setSettings(previous => {
      const current = feature === 'mistakes' ? previous.mistakeAI : previous;
      const next = {
        ...current,
        provider: activate ? provider : current.provider,
        providers: { ...current.providers, [provider]: { model: model ?? current.providers[provider].model, apiKey } },
      };
      return feature === 'mistakes' ? { ...previous, mistakeAI: next } : next;
    });
  }

  return { settings, status, retry, save };
}
