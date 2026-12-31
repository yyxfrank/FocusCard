import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useState } from 'react';
import Attachments from './Attachments.jsx';

function DeletedRecordCleanup({ api }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function clean() {
      let remaining = false;
      try {
        const files = await api.listDeletedRecordFiles(signal);
        for (const { id } of files) {
          if (signal.aborted) return;
          try {
            const result = await api.recover(id, signal);
            if (result.state !== 'deleted') remaining = true;
          } catch { remaining = true; }
        }
      } catch { remaining = true; }
      if (!signal.aborted) setPending(remaining);
    }
    void clean();
    return () => controller.abort();
  }, [api, attempt]);
  return pending && <p role="status" className="mt-3 text-sm">
    {t('Some attachments from deleted records still need cleanup.')} {' '}
    <button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>{t('Retry attachment cleanup')}</button>
  </p>;
}

export default function CaptureRecovery({ api, userId, version, onRecovered }) {
  const { t } = useTranslation();
  const [groups, setGroups] = useState([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState({});

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const current = await api.listCaptureRecovery(signal);
        const ready = [];
        const remaining = new Map();
        for (const file of current) {
          if (file.state !== 'awaiting_reservation') {
            try {
              const result = await api.recover(file.id, signal);
              if (result.state === 'ready') { ready.push(file.id); continue; }
              if (result.state === 'deleted') continue;
            } catch {
              if (signal.aborted) return;
            }
          }
          const group = remaining.get(file.record_id) ?? [];
          group.push(file);
          remaining.set(file.record_id, group);
        }
        if (signal.aborted) return;
        setGroups([...remaining]);
        setFailed(false);
        if (ready.length) onRecovered(ready);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [api, version, attempt, onRecovered]);

  return <><DeletedRecordCleanup api={api} />
    {(groups.length > 0 || failed) && <section aria-labelledby="capture-recovery-title" className="mt-4 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
    <h2 id="capture-recovery-title" className="font-semibold">{t("Pending image uploads")}</h2>
    {failed && <p role="alert" className="text-sm">{t("Couldn’t check for pending uploads.")}</p>}
    <p className="mb-2 text-sm">{t("Choose the original file to resume. Clipboard images need to be saved as files before you can reselect them.")}</p>
    <button type="button" className="text-sm underline" onClick={() => setAttempt(value => value + 1)}>{t("Check pending uploads")}</button>
    {groups.map(([id, pending]) => <details key={id} className="mt-2"
      onToggle={event => { const open = event.currentTarget.open; setOpened(previous => ({ ...previous, [id]: open })); }}>
      <summary className="cursor-pointer wrap-anywhere text-sm">
        {pending[0].original_filename}{pending.length > 1 && t(" and {} more", pending.length - 1)}
      </summary>
      {opened[id] && <Attachments userId={userId} recordId={id} recovery onChanged={onRecovered} />}
    </details>)}
  </section>}</>;
}
