export function paragraphs(text) {
  const result = [];
  let start = null;
  let end = 0;
  function flush() {
    if (start === null) return;
    result.push({ id: 'p' + (result.length + 1), start, end, quote: text.slice(start, end) });
    start = null;
  }
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    const line = match[0].trimEnd();
    const content = line.trimStart();
    if (!content) {
      flush();
      continue;
    }
    const boundary = /^(?:\d{1,3}(?:\.\d{1,3})*\.[ \t]+|(?:дата(?: проекта| подписания| вступления в силу)?|статус(?: подписания)?|покупатель|поставщик|от|кому|тема)\s*:)/i;
    if (boundary.test(content)) flush();
    if (start === null) start = match.index + line.length - content.length;
    end = match.index + line.length;
    if (start === 0 || boundary.test(content) && !/^\d/.test(content)) flush();
  }
  flush();
  return result;
}

const MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const DATE_PATTERN = '\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[./-]\\d{1,2}[./-]\\d{4}|\\d{1,2}[ \\t\\u00a0]+(?:' + MONTHS.join('|') + ')[ \\t\\u00a0]+\\d{4})(?!\\d)';

export function dates(text) {
  const result = [];
  for (const match of text.matchAll(new RegExp(DATE_PATTERN, 'gi'))) {
    const parts = match[0].toLowerCase().split(/[./\s-]+/);
    const [year, month, day] = parts[0].length === 4
      ? parts
      : [parts[2], /^\d+$/.test(parts[1]) ? parts[1] : MONTHS.indexOf(parts[1]) + 1, parts[0]];
    const value = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
    if (validDate(value)) result.push({ value, index: match.index, end: match.index + match[0].length });
  }
  return result;
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

const CASH = /(?<![\d.,])(?:\d{1,3}(?:[ \t\u00a0\u202f]\d{3})+|\d+)(?:[,.]\d{1,2})?(?=\s*(?:\([^()\r\n]{1,220}\)\s*)?(?:руб(?:л(?:ей|я|ь))?\.?(?![а-яё])|₽|RUB\b))/gi;

export function money(text) {
  const values = [];
  for (const match of text.matchAll(CASH)) {
    const [rubles, cents = ''] = match[0].replace(/\s/g, '').split(/[,.]/);
    const value = Number(rubles) * 100 + Number(cents.padEnd(2, '0'));
    if (Number.isSafeInteger(value)) values.push({ value, index: match.index, end: match.index + match[0].length });
  }
  return values;
}

export function sentences(text) {
  return text.split(/(?<=[!?])\s+|(?<!руб)(?<!\d)\.\s+(?=[А-ЯЁA-Z«])|\r?\n(?=\s*(?:\d{1,3}\.|статус\s*:))/);
}

export function evidence(doc, paragraph) {
  return paragraph ? { documentId: doc.id, filename: doc.name, type: doc.type, ...paragraph } : null;
}

export function unique(values) {
  return [...new Set(values)];
}
