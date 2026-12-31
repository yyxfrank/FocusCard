import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useState } from 'react';
import { CardContent } from '../Preview/PreviewPane.jsx';

const reviewModes = { scheduled: 'Scheduled review', retry: 'Session retry', practice: 'Early practice' };
const diagnosisLabels = {
  wrong_step: 'First wrong step', category: 'Error category', evidence: 'Mistake evidence', cause: 'Cause',
  correction: 'Corrected reasoning', rule_trigger: 'Rule trigger', rule_action: 'Rule action', rule_verification: 'Rule verification',
};
const date = value => value && new Date(value).toLocaleString();

function Schedule({ value }) {
  const { t } = useTranslation();
  const transition = (before, after) => before === after || before == null ? after : `${before} → ${after}`;
  return <dl className="grid gap-2 sm:grid-cols-2">
    <div><dt className="font-medium">{t("Next review")}</dt>
      <dd>{transition(date(value.due_at_before), date(value.due_at))}</dd></div>
    <div><dt className="font-medium">{t("Interval (days)")}</dt>
      <dd>{transition(value.interval_days_before, value.interval_days)}</dd></div>
    <div><dt className="font-medium">{t("Ease factor")}</dt>
      <dd>{transition(value.ease_factor_before, value.ease_factor)}</dd></div>
    {value.mastery && <div><dt className="font-medium">{t("Mastery")}</dt>
      <dd className="capitalize">{transition(value.mastery_before, value.mastery)}</dd></div>}
  </dl>;
}

function SavedMaterial({ material, assessment }) {
  const { t } = useTranslation();
  const hasTransferPrompt = !!assessment?.prompt;
  const question = material?.question_md || material?.captured_text;
  return <>
    {hasTransferPrompt && <div>
      <h4 className="font-medium">{t("Transfer question")}</h4>
      <CardContent content={assessment.prompt} />
      {assessment.reference && <p>{assessment.reference}</p>}
      {assessment.expected && <div><h4 className="font-medium">{t("Expected answer or rubric")}</h4><CardContent content={assessment.expected} /></div>}
    </div>}
    {!material ? <p>{t("This review predates question snapshots.")}</p> : <>
      {material.pattern_title && <p className="font-medium">{material.pattern_title}</p>}
      {material.shared_cause && <p className="whitespace-pre-wrap">{material.shared_cause}</p>}
      {material.rule && <p className="whitespace-pre-wrap">{material.rule}</p>}
      {question && <div><h4 className="font-medium">{t("Original question")}</h4><CardContent content={question} /></div>}
      {material.question_source && <p>{material.question_source}</p>}
      {material.corrected_solution_md && <div><h4 className="font-medium">{t("Corrected solution")}</h4><CardContent content={material.corrected_solution_md} /></div>}
      {Object.entries(diagnosisLabels).some(([key]) => material.diagnosis?.[key]) && <dl className="grid gap-2 sm:grid-cols-2">
        {Object.entries(diagnosisLabels).map(([key, label]) => material.diagnosis[key] && <div key={key}>
          <dt className="font-medium">{t(label)}</dt><dd className="whitespace-pre-wrap">{material.diagnosis[key]}</dd>
        </div>)}
      </dl>}
      {!!material.images?.length && <p>{t("Images:")} {material.images.map(image => `${image.name} (${image.role})`).join(', ')}</p>}
      {!!material.sources?.length && <ul aria-label={t("Saved evidence sources")}>
        {material.sources.map((source, index) => <li key={index}>{[source.title, source.page && `Page ${source.page}`,
          source.question && `Question ${source.question}`, source.note].filter(Boolean).join(' · ')}</li>)}
      </ul>}
    </>}
  </>;
}

function HistoryEntry({ item, openRecord }) {
  const { t } = useTranslation();
  const value = item.detail;
  return <li className="rounded-md border border-gray-200 p-3 wrap-anywhere dark:border-gray-700">
    <details>
      <summary className="cursor-pointer">
        <span className="font-medium">{item.type === 'reassessment' ? t("Reassessment requested") : `${t(reviewModes[value.mode])} · ${t(value.rating)}`}</span>
        {' · '}<time dateTime={item.at}>{date(item.at)}</time>
      </summary>
      <div className="mt-3 space-y-3">
        {item.type === 'reassessment' ? <>
          <p>{t("New mistake on")} <time dateTime={value.observed_at}>{date(value.observed_at)}</time>.</p>
          {openRecord && <button type="button" className="underline" onClick={() => openRecord(value.record_id)}>{t("Open causing record")}</button>}
          <Schedule value={{ ...value, mastery: 'retained' }} />
        </> : <>
          <Schedule value={value.schedule} />
          {value.material?.record_deleted ? <p>{t("The mistake used in this review was deleted.")}</p> : <>
            <div><h4 className="font-medium">{t("Submitted answer")}</h4><p className="whitespace-pre-wrap">{value.input.answer}</p></div>
            {value.input.assessment?.evidence && <div><h4 className="font-medium">{t("Supporting evidence")}</h4>
              <p className="whitespace-pre-wrap">{value.input.assessment.evidence}</p></div>}
            <SavedMaterial material={value.material} assessment={value.input.assessment} />
          </>}
        </>}
      </div>
    </details>
  </li>;
}

function HistoryEntries({ api, kind, target, openRecord }) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [request, setRequest] = useState({ cursor: null });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.reviewHistory(kind, target, request.cursor, signal).then(result => {
      if (signal.aborted) return;
      setEntries(previous => request.cursor ? [...previous, ...result.entries] : result.entries);
      setHasMore(result.has_more);
      setPending(result.reassessment_pending);
    }).catch(() => { if (!signal.aborted) setFailed(true); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, kind, target, request]);

  function load(cursor) {
    setFailed(false);
    setLoading(true);
    setRequest({ cursor });
  }

  return <div className="mt-2 space-y-2">
    {pending && <p role="status">{t("Reassessment pending.")}</p>}
    {loading && <p role="status">{t("Loading review history…")}</p>}
    {failed && <p role="alert">{t("Could not load review history.")} <button type="button" className="underline"
      onClick={() => load(request.cursor)}>{t("Retry")}</button></p>}
    {!loading && !failed && !entries.length && <p>{t("No review history yet.")}</p>}
    {!!entries.length && <ul aria-label={t("Review history entries")} className="space-y-2">
      {entries.map(item => <HistoryEntry key={`${item.type}/${item.id}`} item={item} openRecord={openRecord} />)}
    </ul>}
    {hasMore && !failed && <button type="button" className="underline disabled:opacity-50" disabled={loading}
      onClick={() => load(entries.at(-1))}>{t("Load older reviews")}</button>}
  </div>;
}

export default function ReviewHistory({ api, kind, target, openRecord }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{t("Review history")}</summary>
    {open && <HistoryEntries key={`${kind}/${target}`} api={api} kind={kind} target={target} openRecord={openRecord} />}
  </details>;
}
