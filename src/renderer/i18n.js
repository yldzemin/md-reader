import tr from '../i18n.json';
let lang = 'en';
export const setLang = (l) => { lang = l; document.documentElement.lang = l; document.body.dataset.drop = t('Drop to open'); };
export const getLang = () => lang;
/** The English text is the key. */
export const t = (s, ...a) => ((lang === 'tr' && tr[s]) || s).replace(/\{(\d)\}/g, (_m, i) => a[i]);
