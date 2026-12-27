import { useTranslation } from "../../locale/languageContext.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import { createMistakeRecordsApi } from '../../lib/mistakeBook/records.js';
import { supabase } from '../../lib/supabase.js';

function useDashboardCounts(userId) {
  const [state, setState] = useState({ loading: true });
  const request = useRef(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ loading: true });
    try {
      const counts = await createMistakeRecordsApi(supabase, userId).dashboardCounts(controller.signal);
      if (!controller.signal.aborted) setState({ counts });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({ error: ['PGRST202', '42883'].includes(error?.code)
        ? '错题统计尚未启用，请检查 202612230003_mistake_book_dashboard.sql 迁移。'
        : '无法加载错题统计，请检查网络后重试。' });
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      request.current?.abort();
    };
  }, [refresh]);
  return { ...state, refresh };
}

export default function MistakeProfile({ userId }) {
  const { t, language } = useTranslation();
  const { counts, loading, error, refresh } = useDashboardCounts(userId);
  return <section aria-label={t("错题统计")}>
    <div className="profile-nav">
      <h2>{t("错题本")}</h2>
      <button className="profile-refresh" onClick={refresh} disabled={loading}>
        {loading ? t("更新中…") : t("刷新统计")}
      </button>
    </div>
    {error && <div className="profile-error" role="alert">
      <span>{t(error)}</span><button onClick={refresh}>{t("重试")}</button>
    </div>}
    <div role="status" aria-atomic="true">
      {loading && <p className="profile-loading">{t("正在加载错题统计…")}</p>}
      {counts && <>
        <div className="profile-stat-grid profile-mistakes">
          <div className="profile-stat">
            <h3>{t("错误记录总数")}</h3><strong>{counts.total.toLocaleString(language)}</strong>
            <p>{t("包含已归档的记录")}</p>
          </div>
          <div className="profile-stat">
            <h3>{t("收件箱")}</h3><strong>{counts.inbox.toLocaleString(language)}</strong>
            <p>{t("等待分析的记录")}</p>
          </div>
        </div>
        {counts.total === 0 && <p className="mt-5 text-sm">{t("错题本还是空的。在首页选择「错误记录」即可开始记录。")}</p>}
      </>}
    </div>
  </section>;
}
