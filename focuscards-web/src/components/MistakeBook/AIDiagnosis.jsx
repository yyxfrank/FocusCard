import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../locale/languageContext.js';
import { supabase } from '../../lib/supabase.js';
import { AI_PROVIDERS } from '../../lib/aiAssistant.js';
import { loadMistakeAIScope, mistakeAISettings, requestMistakeAI } from '../../lib/mistakeBook/ai.js';
import { errorCategories } from './classificationOptions.js';

const button = 'rounded-md border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-gray-600';
const control = 'block w-full rounded-md border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900';
const primary = 'rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50';
const roles = { question: 'Original Question', attempt: 'Original Work', solution: 'Correct Solution' };
const statuses = { supported: 'Supported by evidence', inferred: 'Inference', insufficient_evidence: 'Insufficient evidence' };

function AIDraft({ result, fieldLabels, files, disabled, save, close, onReviewPattern }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const [values, setValues] = useState(result.proposal.fields);
  const [includePattern, setIncludePattern] = useState(false);
  const [selected, setSelected] = useState({});
  const { proposal, existing, usage } = result;
  const selectable = Object.keys(values).filter(key => values[key]?.trim() && values[key].trim() !== (existing?.[key] ?? '').trim());
  const approved = Object.fromEntries(selectable.filter(key => selected[key]).map(key => [key, values[key].trim()]));
  const evidenceLabel = ref => {
    const [section, type, id] = ref.split('.');
    if (type === 'image') return t(roles[section]) + ' · ' + (files.find(file => file.id === id)?.name ?? id);
    if (ref === 'existing_diagnosis') return t('Existing diagnosis');
    if (ref === 'question.capture') return t('Original capture');
    if (ref === 'question.source') return t('Question source');
    return t(roles[section]);
  };
  const acceptedValue = key => key === 'category'
    ? t(errorCategories.find(category => category.id === existing?.category)?.name ?? '')
    : existing?.[key];

  return <fieldset disabled={disabled} className="space-y-3 rounded-md border border-gray-300 p-3 dark:border-gray-600">
    <legend className="px-1 font-semibold">{t('AI Draft')}</legend>
    <p className="text-sm font-medium">{t(statuses[proposal.evidence_status])}</p>
    <p className="whitespace-pre-wrap break-words text-sm">{proposal.summary}</p>
    {proposal.pattern_title && <div className="space-y-1 text-sm">
      <p>{t('Suggested Pattern')} · {proposal.pattern_title}</p>
      {existing ? <button type="button" className={button}
        onClick={() => onReviewPattern(existing.id, proposal.pattern_title)}>{t('Review suggested Pattern')}</button>
        : <label className="inline-flex items-center gap-2"><input type="checkbox" checked={includePattern}
          onChange={event => setIncludePattern(event.target.checked)} />{t('Keep this suggestion for confirmation')}</label>}
    </div>}
    {proposal.evidence_refs.length > 0 && <p className="break-words text-sm">{t('Evidence references')} · {proposal.evidence_refs.map(evidenceLabel).join(', ')}</p>}
    {[[proposal.limitations, 'Analysis limitations'], [proposal.missing_information, 'Missing information'],
      [proposal.knowledge_gaps, 'Possible knowledge gaps']].map(([items, label]) => items.length > 0 && <div key={label} className="text-sm">
      <p className="font-medium">{t(label)}</p>
      <ul className="list-disc break-words pl-5">{items.map((value, index) => <li key={index}>{value}</li>)}</ul>
    </div>)}
    {Number.isInteger(usage?.input_tokens) && Number.isInteger(usage?.output_tokens) &&
      <p className="text-xs">{t('{} input tokens · {} output tokens', usage.input_tokens, usage.output_tokens)}</p>}
    {fieldLabels.map(([key, label]) => <div key={key} className="rounded border border-gray-200 p-2 text-sm dark:border-gray-700">
      <label className="block font-medium" htmlFor={`${fieldId}-${key}`}>{t(label)}</label>
      {key === 'category' ? <select id={`${fieldId}-${key}`} className={control} value={values[key] ?? ''}
        onChange={event => setValues({ ...values, [key]: event.target.value })}>
          <option value="">{t('Unresolved')}</option>
          {errorCategories.map(category => <option key={category.id} value={category.id}>{t(category.name)}</option>)}
        </select> : <textarea id={`${fieldId}-${key}`} className={control} maxLength={4000} rows={2} value={values[key] ?? ''}
          onChange={event => setValues({ ...values, [key]: event.target.value })} />}
      {existing && <p className="mt-1 whitespace-pre-wrap break-words text-xs">{t('Current value')} · {acceptedValue(key) || t('Empty')}</p>}
      <label className="mt-1 inline-flex items-center gap-2"><input type="checkbox" checked={Boolean(selected[key]) && selectable.includes(key)}
        disabled={!selectable.includes(key)} onChange={event => setSelected({ ...selected, [key]: event.target.checked })} />
        {t('Accept this change')}</label>
    </div>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={!selectable.length}
        onClick={() => setSelected(Object.fromEntries(selectable.map(key => [key, true])))}>{t('Select all changes')}</button>
      <button type="button" className={primary} disabled={!Object.keys(approved).length}
        onClick={() => void save(approved, includePattern ? proposal.pattern_title : null)}>
        {t('Save approved diagnosis')}
      </button>
      <button type="button" className={button} onClick={close}>{t('Discard AI Draft')}</button>
    </div>
  </fieldset>;
}

export default function AIDiagnosis({ record, items, attachmentVersion, ai, fieldLabels, locked, needsSave, save, onReviewPattern }) {
  const { t, language } = useTranslation();
  const config = mistakeAISettings(ai.settings);
  const providerName = AI_PROVIDERS[config.provider].label;
  const configured = Boolean(config.api_key);
  const [scope, setScope] = useState(null);
  const [scopeError, setScopeError] = useState('');
  const [retry, setRetry] = useState(0);
  const [excluded, setExcluded] = useState({});
  const [target, setTarget] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(null);
  const eligible = items.filter(item => !item.voided_at);
  const targetId = target ?? (eligible.length === 1 ? eligible[0].id : '');
  const existing = eligible.find(item => item.id === targetId) ?? null;
  const { id, revision } = record;
  const scopeKey = `${id}/${revision}/${attachmentVersion}/${retry}`;
  const currentScope = scope?.key === scopeKey ? scope.data : null;
  const files = currentScope?.files ?? [];
  const selection = files.filter(file => !excluded[file.id]);
  const originalWorkMissing = currentScope && !currentScope.attempt?.trim() && !selection.some(file => file.role === 'attempt');
  const draftStale = result && (result.revision !== revision || result.attachmentVersion !== attachmentVersion);

  useEffect(() => {
    if (!configured) return;
    const controller = new AbortController();
    loadMistakeAIScope(supabase, id, controller.signal).then(data => {
      if (!controller.signal.aborted) setScope({ key: scopeKey, data });
    }).catch(error => {
      if (!controller.signal.aborted) setScopeError(error.message);
    });
    return () => controller.abort();
  }, [configured, id, scopeKey]);
  useEffect(() => () => active.current?.abort(), []);

  async function analyze() {
    if (active.current || locked || needsSave || !currentScope || (targetId && !existing)) return;
    if (currentScope.revision !== revision) {
      setError('The saved mistake changed. Reload the record before analyzing.');
      return;
    }
    if (result && !window.confirm(t('Replace this AI Draft and its unsaved edits with a new analysis?'))) return;
    if (!ai.consent.current.has(config.provider)) {
      if (!window.confirm(t('Send the selected mistake evidence, including screenshots, to {} for analysis? This may incur API charges.', providerName))) return;
      ai.consent.current.add(config.provider);
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const reply = await requestMistakeAI(supabase, {
        ...config, action: 'analyze', consent: true, record: id, revision, language,
        target: existing?.id ?? null, target_revision: existing?.revision ?? null,
        attachment_version: currentScope.attachment_version, images: selection.map(file => file.id),
      }, controller.signal);
      if (!reply?.proposal?.fields || typeof reply.ticket !== 'string') throw new Error('Could not read the AI draft. Try again.');
      if (!controller.signal.aborted) setResult({ ...reply, existing, revision, attachmentVersion, files: selection });
    } catch (error) {
      if (!controller.signal.aborted) {
        const file = selection.find(file => error.message.includes(file.id));
        setError(file ? error.message.replace(file.id, file.name) : error.message);
      }
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  async function saveApproved(fields, patternTitle) {
    if (active.current || saving || locked || needsSave || draftStale) return;
    setSaving(true);
    setError('');
    try {
      if (await save({ action: 'apply', approved: true, ticket: result.ticket, fields }, patternTitle)) setResult(null);
    } finally { setSaving(false); }
  }

  return <div className="space-y-2 rounded-md border border-gray-200 p-3 dark:border-gray-700">
    <div className="flex flex-wrap items-center gap-2">
      {configured ? <button type="button" className={primary}
        disabled={locked || needsSave || !currentScope || busy || saving || (targetId && !existing)}
        onClick={() => void analyze()}>{t(busy ? 'Analyzing…' : result ? 'Regenerate analysis' : 'Analyze with AI')}</button>
        : <button type="button" className={primary} disabled={locked} onClick={ai.openSettings}>{t('Analyze with AI')}</button>}
      {busy && <button type="button" className={button} onClick={() => {
        active.current?.abort();
        active.current = null;
        setBusy(false);
      }}>{t('Cancel analysis')}</button>}
      {!configured && <span className="text-sm">{t('Set an API key in AI Settings to analyze this mistake.')}</span>}
    </div>
    {configured && <>
      {eligible.length > 0 && <label className="block text-sm">{t('Diagnosis target')}
        <select className={control} disabled={busy || saving || locked || !!result} value={existing?.id ?? ''}
          onChange={event => setTarget(event.target.value)}>
          <option value="">{t('New mistake instance draft')}</option>
          {eligible.map((item, index) => <option key={item.id} value={item.id}>
            {item.wrong_step || t('Mistake instance {}', index + 1)}
          </option>)}
        </select>
      </label>}
      <details className="text-sm">
        <summary className="cursor-pointer">{t('{} evidence scope · {} selected images', providerName, selection.length)}</summary>
        <p>{t('Saved Original Question, Original Work and Correct Solution, plus the selected images and target diagnosis.')}</p>
        {files.map(file => <label key={file.id} className="flex items-start gap-2 break-all">
          <input type="checkbox" disabled={busy || saving} checked={!excluded[file.id]}
            onChange={event => setExcluded({ ...excluded, [file.id]: !event.target.checked })} />
          <span>{t(roles[file.role])} · {file.name}</span>
        </label>)}
      </details>
      {needsSave && <p className="text-sm">{t('Save your evidence edits before starting an AI analysis.')}</p>}
      {originalWorkMissing && <p className="text-sm">{t('Original Work is unavailable. Any proposed root cause is a hypothesis.')}</p>}
      {!currentScope && scopeError && <p role="alert" className="text-sm">{t(scopeError)}{' '}
        <button type="button" className="underline" onClick={() => { setScopeError(''); setRetry(value => value + 1); }}>{t('Retry')}</button>
      </p>}
    </>}
    {error && <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{t(error)}</p>}
    {draftStale && <p role="status" className="text-sm">{t('Evidence or diagnosis changed. Regenerate before saving this draft.')}{' '}
      <button type="button" className="underline" onClick={() => setResult(null)}>{t('Discard AI Draft')}</button>
    </p>}
    {result && <AIDraft key={result.ticket} result={result} fieldLabels={fieldLabels} files={result.files}
      disabled={busy || saving || locked || needsSave || draftStale} save={saveApproved} close={() => setResult(null)}
      onReviewPattern={onReviewPattern} />}
  </div>;
}
