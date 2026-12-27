import { en, zh } from './catalog.js';

const dictionaries = { en, 'zh-CN': zh };
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const templates = Object.fromEntries(Object.entries(dictionaries).map(([language, dictionary]) =>
  [language, Object.entries(dictionary).filter(([key]) => key.includes('{}') && key.replaceAll('{}', '').trim().length > 3)
    .map(([key, translation]) => [
      new RegExp('^' + key.split('{}').map(escapeRegExp).join('([\\s\\S]*?)') + '$'), translation,
    ])]));

function interpolate(message, values) {
  let index = 0;
  return message.replace(/\{\}/g, () => String(values[index++] ?? ''));
}

export function translate(language, message, ...values) {
  if (typeof message !== 'string' || !message) return message;
  const dictionary = dictionaries[language];
  if (!dictionary) return interpolate(message, values);
  if (Object.hasOwn(dictionary, message)) return interpolate(dictionary[message], values);
  if (values.length) return interpolate(message, values);
  if (message.includes('\n')) return message.split('\n').map(line => translate(language, line)).join('\n');
  if (message.includes('\n')) return message.split('\n').map(line => translate(language, line)).join('\n');
  for (const [pattern, translation] of templates[language]) {
    const match = message.match(pattern);
    if (match) return interpolate(translation, match.slice(1));
  }
  return message;
}
