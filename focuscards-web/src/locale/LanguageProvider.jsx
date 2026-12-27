import { useEffect, useMemo, useState } from 'react';
import { translate } from './messages.js';
import { LanguageContext, useTranslation } from './languageContext.js';

const preferenceKey = 'focuscards.language';
const initialLanguage = () => {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === 'en' || saved === 'zh-CN') return saved;
  } catch { /* The browser may disable storage. */ }
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
};

export function LanguageProvider({ children }) {
  const [language, setLanguage] = useState(initialLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = translate(language, 'FocusCards');
    try { localStorage.setItem(preferenceKey, language); } catch { /* The browser may disable storage. */ }
  }, [language]);
  useEffect(() => {
    function sync(event) {
      if (event.key === preferenceKey && ['en', 'zh-CN'].includes(event.newValue)) setLanguage(event.newValue);
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const value = useMemo(() => ({
    language, setLanguage, t: (message, ...values) => translate(language, message, ...values),
  }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function LanguageSwitch() {
  const { language, setLanguage, t } = useTranslation();
  return <select className="language-switch" value={language} onChange={event => setLanguage(event.target.value)}
    aria-label={t('Interface language')} title={t('Interface language')}>
    <option value="zh-CN" lang="zh-CN">简体中文</option>
    <option value="en" lang="en">English</option>
  </select>;
}
