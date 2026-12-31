import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useRef, useState } from 'react';
import { AI_PROVIDERS, activeAISettings } from '../../lib/aiAssistant.js';
import { initialMistakeAISettings, requestMistakeAI } from '../../lib/mistakeBook/ai.js';
import { supabase } from '../../lib/supabase.js';

export default function AISettings({ settings, onSave, mistakeBookEnabled }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(settings);
  const savedMistake = settings.mistakeAI ?? initialMistakeAISettings();
  const [mistake, setMistake] = useState(savedMistake);
  const [showMistakeKey, setShowMistakeKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [message, setMessage] = useState(null);
  const [connection, setConnection] = useState(null);
  const [saving, setSaving] = useState(null);
  const testing = useRef(null);
  useEffect(() => () => testing.current?.abort(), []);
  const info = AI_PROVIDERS[draft.provider];
  const chosen = draft.providers[draft.provider];
  const mistakeInfo = AI_PROVIDERS[mistake.provider];
  const mistakeChoice = mistake.providers[mistake.provider];
  function editMistake(fields) {
    setMistake(previous => ({ ...previous, providers: { ...previous.providers,
      [previous.provider]: { ...previous.providers[previous.provider], ...fields },
    } }));
    setConnection(null);
  }
  async function persist(feature, source, { copied = false, clear = false } = {}) {
    if (saving) return;
    const isMistake = feature === 'mistakes';
    const setFeedback = isMistake ? setConnection : setMessage;
    const setForm = isMistake ? setMistake : setDraft;
    const provider = source.provider;
    let values;
    try {
      const valid = clear ? null : activeAISettings(source);
      values = { provider, model: valid?.model, apiKey: valid?.api_key ?? '' };
    } catch (error) {
      setFeedback({ error: true, text: error.message });
      return;
    }
    setFeedback(null);
    setSaving(feature);
    try {
      await onSave(feature, values, !clear);
      setForm(previous => ({ ...previous, provider, providers: { ...previous.providers,
        [provider]: { model: values.model ?? previous.providers[provider].model, apiKey: values.apiKey },
      } }));
      if (clear || copied) (isMistake ? setShowMistakeKey : setShowKey)(false);
      const text = clear ? '该服务的 API Key 已清除。' : copied ? 'Flashcard AI settings applied to Mistake Book.'
        : 'AI settings saved to your account.';
      setFeedback({ text });
    } catch {
      setFeedback({ error: true, text: 'Could not save AI settings to your account. Try again.' });
    } finally {
      setSaving(null);
    }
  }

  function pasteKey(event, feature, source) {
    const apiKey = event.clipboardData.getData('text/plain').trim();
    if (!apiKey) return;
    event.preventDefault();
    const next = { ...source, providers: { ...source.providers,
      [source.provider]: { ...source.providers[source.provider], apiKey },
    } };
    (feature === 'mistakes' ? setMistake : setDraft)(next);
    void persist(feature, next);
  }
  const update = (field, value) => {
    setDraft((previous) => ({ ...previous, providers: { ...previous.providers,
      [previous.provider]: { ...previous.providers[previous.provider], [field]: value } } }));
    setMessage(null);
  };
  async function testConnection() {
    if (testing.current || saving) return;
    const controller = new AbortController();
    testing.current = controller;
    setConnection({ busy: true });
    try {
      const reply = await requestMistakeAI(supabase, { action: 'test', ...activeAISettings(mistake) }, controller.signal);
      if (!reply?.ok) throw new Error('The provider did not pass the connection test.');
      if (!controller.signal.aborted) setConnection({ text: 'Connection, image input and JSON output verified.' });
    } catch (error) {
      if (!controller.signal.aborted) setConnection({ error: true, text: error.message });
    } finally { testing.current = null; }
  }
  return <section className="profile-ai-settings" aria-labelledby="ai-settings-title">
    <div className="profile-library-heading"><div><h2 id="ai-settings-title">{t("AI 助手")}</h2>
      <p>{t("用你自己的 API Key，为闪卡生成答案。")}</p></div>
      <span className="ai-settings-badge">{settings.providers[settings.provider].apiKey ? t("{} 已设置", AI_PROVIDERS[settings.provider].label) : t("尚未设置")}</span>
    </div>
    <form aria-label={t('Flashcard AI')} className="ai-settings-form"
      onSubmit={event => { event.preventDefault(); void persist('flashcards', draft); }}>
      <h3 className="col-span-full font-semibold">{t('Flashcard AI')}</h3>
      <label>{t("API 服务")}<select disabled={Boolean(saving)} value={draft.provider} onChange={(event) => {
        setDraft((previous) => ({ ...previous, provider: event.target.value })); setShowKey(false); setMessage(null);
      }}>{Object.entries(AI_PROVIDERS).map(([id, provider]) => <option key={id} value={id}>{provider.label}</option>)}</select></label>
      <label>{t("模型名称")}<input disabled={Boolean(saving)} value={chosen.model} onChange={(event) => update('model', event.target.value)}
        placeholder={info.model} required maxLength={100} spellCheck={false} autoCapitalize="none" /></label>
      <div className="ai-key-label"><label htmlFor="ai-api-key">{t("API Key")}</label><div className="ai-key-input">
        <input id="ai-api-key" type={showKey ? 'text' : 'password'} value={chosen.apiKey} onChange={(event) => update('apiKey', event.target.value)}
          onPaste={event => pasteKey(event, 'flashcards', draft)} disabled={Boolean(saving)}
          placeholder={t("粘贴该服务的 API Key")} required maxLength={4096} autoComplete="off" spellCheck={false} autoCapitalize="none" />
        <button type="button" aria-label={showKey ? t("隐藏 API Key") : t("显示 API Key")} aria-pressed={showKey}
          onClick={() => setShowKey(!showKey)}>{showKey ? t("隐藏") : t("显示")}</button>
      </div></div>
      <div className="ai-settings-meta"><span>{t("调用模式：")}{t(info.mode)}</span>
        <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">{t("获取")} {info.label} {t("API Key ↗")}</a></div>
      <p className="ai-settings-note">{t('Pasting a key saves this configuration to your account. Generating answers may incur API charges.')}</p>
      <div className="ai-settings-buttons"><button type="submit" disabled={Boolean(saving)} className="ai-primary-button">
        {t(saving === 'flashcards' ? 'Saving…' : '保存并启用')}</button>
        <button type="button" className="ai-secondary-button" disabled={Boolean(saving) ||
          !(chosen.apiKey || settings.providers[draft.provider].apiKey)}
          onClick={() => void persist('flashcards', draft, { clear: true })}>{t("清除 Key")}</button></div>
      {message && <p className={`ai-settings-message ${message.error ? 'is-error' : ''}`} role={message.error ? 'alert' : 'status'}>{t(message.text)}</p>}
    </form>
    {mistakeBookEnabled && <form aria-label={t('Mistake Book AI')} className="ai-settings-form mt-5"
      onSubmit={event => { event.preventDefault(); void persist('mistakes', mistake); }}>
      <div className="profile-library-heading col-span-full">
        <h3 className="font-semibold">{t('Mistake Book AI')}</h3>
        <span className="ai-settings-badge">{savedMistake.providers[savedMistake.provider].apiKey
          ? t("{} 已设置", AI_PROVIDERS[savedMistake.provider].label) : t("尚未设置")}</span>
      </div>
      <label>{t("API 服务")}<select value={mistake.provider} disabled={Boolean(saving) || connection?.busy} onChange={event => {
        setMistake({ ...mistake, provider: event.target.value }); setShowMistakeKey(false); setConnection(null);
      }}>{Object.entries(AI_PROVIDERS).map(([id, provider]) => <option key={id} value={id}>{provider.label}</option>)}</select></label>
      <label>{t("模型名称")}<input value={mistakeChoice.model} placeholder={mistakeInfo.model} required maxLength={100}
        spellCheck={false} autoCapitalize="none" disabled={Boolean(saving) || connection?.busy}
        onChange={event => editMistake({ model: event.target.value })} /></label>
      <div className="ai-key-label"><label htmlFor="mistake-ai-api-key">{t("API Key")}</label><div className="ai-key-input">
        <input id="mistake-ai-api-key" type={showMistakeKey ? 'text' : 'password'} value={mistakeChoice.apiKey}
          required maxLength={4096} autoComplete="off" spellCheck={false} autoCapitalize="none" disabled={Boolean(saving) || connection?.busy}
          onPaste={event => pasteKey(event, 'mistakes', mistake)}
          placeholder={t("粘贴该服务的 API Key")} onChange={event => editMistake({ apiKey: event.target.value })} />
        <button type="button" aria-label={showMistakeKey ? t("隐藏 API Key") : t("显示 API Key")} aria-pressed={showMistakeKey}
          onClick={() => setShowMistakeKey(!showMistakeKey)}>{showMistakeKey ? t("隐藏") : t("显示")}</button>
      </div></div>
      <p className="ai-settings-note">{t('Pasting a key saves this configuration to your account. Connection tests and diagnoses may incur API charges.')}</p>
      <div className="ai-settings-buttons">
        <button type="submit" disabled={Boolean(saving) || connection?.busy} className="ai-primary-button">
          {t(saving === 'mistakes' ? 'Saving…' : '保存并启用')}
        </button>
        <button type="button" disabled={Boolean(saving) || connection?.busy} className="ai-secondary-button"
          onClick={() => void persist('mistakes', draft, { copied: true })}>{t('Use Flashcard AI settings')}</button>
        <button type="button" className="ai-secondary-button"
          disabled={Boolean(saving) || !mistakeChoice.apiKey.trim() || connection?.busy}
          onClick={() => void testConnection()}>{t(connection?.busy ? "Testing connection…" : "Test Connection")}</button>
        <button type="button" className="ai-secondary-button" disabled={Boolean(saving) || connection?.busy ||
          !(mistakeChoice.apiKey || savedMistake.providers[mistake.provider].apiKey)}
          onClick={() => void persist('mistakes', mistake, { clear: true })}>{t("清除 Key")}</button>
      </div>
      {connection?.text && <p className="ai-settings-message" role={connection.error ? 'alert' : 'status'}>{t(connection.text)}</p>}
    </form>}
  </section>;
}
