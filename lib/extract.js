import { dates, evidence, money, paragraphs, sentences, unique } from './text.js';

export const TYPES = {
  contract: 'Договор поставки', signed: 'Подписанное соглашение',
  unsigned: 'Неподписанное соглашение', draft: 'Проект соглашения',
  amendment: 'Соглашение · статус неясен', email: 'Письмо поставщика',
  unknown: 'Неопределённый документ',
};

const TOTAL = /(?:общ\p{L}*|итогов\p{L}*|согласованн\p{L}*|нов\p{L}*)\s+(?:договорн\p{L}*\s+)?(?:стоимост\p{L}*|сумм\p{L}*|цен\p{L}*)|(?:стоимост\p{L}*|сумм\p{L}*|цен\p{L}*)\s+(?:договора|поставки)(?!\s+(?:единицы|партии))/giu;
const DELIVERY = /срок\p{L}*\s+(?:поставк\p{L}*|доставк\p{L}*)|дат\p{L}*\s+(?:поставк\p{L}*|доставк\p{L}*)|(?:обязуется|должен)\s+(?:поставить|доставить)|(?:поставка|доставка)\s+(?:осуществляется|производится|запланирована|состоится|не\s+позднее|до\b)|поставить/giu;
const OTHER_MONEY = /аванс|предоплат|бюджет|лимит|неустойк|штраф|пен[ия]|стоимость единиц|цена единиц|за\s+(?:одну\s+)?единицу|остат(?:ок|очная)\s+(?:платежа|оплаты|суммы)|отдельн\p{L}*\s+позиц|сумма ндс|на\s+сумму\s+ндс/giu;
const OTHER_DATES = /срок\p{L}*\s+оплат|дат\p{L}*\s+(?:оплат|при[её]мк|подписан)|вступа[ею]\p{L}*\s+в\s+силу|оплат\p{L}*\s+(?:производится|осуществляется)|при[её]мк\p{L}*\s+(?:производится|осуществляется)/giu;
const EXPLICIT_ABSENCE = /не\s+(?:указан|установлен|определ[её]н|входит)|приложен|спецификац|согласовывается|уточняется/i;
const NEGATED_TOTAL = /не\s+(?:является|составляет|представляет\s+собой)\s+(?:\p{L}+\s+){0,2}(?:стоимост|сумм|цен)/iu;
const NON_DELIVERY = /(?:а|но)\s+не\s+поставк|не\s+изменя\p{L}*\s+срок/iu;
const PROPOSAL = /предлага\p{L}*|предложен\p{L}*\s+перенос|просим\s+(?:перенести|изменить|согласовать)/iu;

function candidateValues(sentence, positive, negative, parser) {
  const markers = [...sentence.matchAll(positive)].map(match => ({ index: match.index, relevant: true }));
  markers.push(...[...sentence.matchAll(negative)].map(match => ({ index: match.index, relevant: false })));
  markers.sort((a, b) => a.index - b.index);
  return parser(sentence).filter(item => markers.findLast(marker => marker.index <= item.index)?.relevant);
}

function moneyIn(sentence) {
  if (NEGATED_TOTAL.test(sentence)) return [];
  const values = candidateValues(sentence, TOTAL, OTHER_MONEY, money);
  return values.filter((item, index) => {
    const before = sentence.slice(0, item.index);
    const after = sentence.slice(item.end);
    if (/(?:не\s+более|не\s+менее|до|от)\s*$/i.test(before) || /[-−]$/.test(before) || /^\s*[-–—]\s*\d/.test(after)) return false;
    if (index === 0 && values.length > 1 && /(?:^|\s)с\s*$/i.test(before)) {
      return !/\sна\s/i.test(sentence.slice(item.end, values[1].index));
    }
    return true;
  });
}

function deliveryIn(sentence) {
  if (NON_DELIVERY.test(sentence)) return [];
  const values = candidateValues(sentence, DELIVERY, OTHER_DATES, dates);
  return values.filter((item, index) => {
    if (index === 0 && values.length > 1 && /(?:^|\s)(?:с|от)\s*$/i.test(sentence.slice(0, item.index))) {
      return !/\sна\s/i.test(sentence.slice(item.end, values[1].index));
    }
    return true;
  });
}

export const FIELDS = {
  amount: {
    extract: moneyIn,
    mention: text => new RegExp(TOTAL).test(text) && EXPLICIT_ABSENCE.test(text) && !NEGATED_TOTAL.test(text),
    reason: 'В договоре есть ссылка на спецификацию или указание, что сумма отсутствует.',
    missing: 'В тексте нет однозначно указанной итоговой суммы в рублях.',
  },
  delivery: {
    extract: deliveryIn,
    mention: text => new RegExp(DELIVERY).test(text) && EXPLICIT_ABSENCE.test(text) && !NON_DELIVERY.test(text),
    reason: 'Текст указывает, что срок отсутствует или определяется отдельно.',
    missing: 'В тексте нет однозначно указанной календарной даты поставки.',
  },
};

export function fieldResult(values, reason, missingEvidence = []) {
  const distinct = unique(values.map(item => item.value));
  const sources = [...new Map(values.map(item => [item.source.documentId + ':' + item.source.id, item.source])).values()];
  if (distinct.length === 1) return { state: 'known', value: distinct[0], sources, reason };
  if (distinct.length > 1) return { state: 'review', value: null, sources, candidates: values, reason: 'Найдены противоречащие значения.' };
  return { state: 'missing', value: null, sources: missingEvidence, reason };
}

function findFields(doc) {
  const isProposal = ['email', 'draft', 'unsigned'].includes(doc.type);
  return Object.fromEntries(Object.entries(FIELDS).map(([key, rule]) => {
    const values = [];
    const missing = [];
    for (const paragraph of doc.paragraphs) {
      const source = evidence(doc, paragraph);
      for (const sentence of sentences(paragraph.quote)) {
        if (doc.type === 'email' && !PROPOSAL.test(sentence)) continue;
        for (const match of rule.extract(sentence)) values.push({ value: match.value, source });
        if (!isProposal && rule.mention(sentence)) missing.push(source);
      }
    }
    return [key, fieldResult(values, values.length ? 'Значение указано в документе.' : missing.length ? rule.reason : rule.missing, missing)];
  }));
}

const ID = '[\\p{L}\\d][\\p{L}\\d_./–—-]{0,63}';
const CONTRACT_REF = new RegExp('(?<!\\p{L})договор(?:а|у|ом|е)?\\s+(?:поставки\\s+)?(№\\s*|N[°ºo]?\\s+|#\\s*)?(' + ID + ')', 'giu');
const normalizeId = id => id.replace(/[.,;:]+$/, '').replace(/[–—]/g, '-').toUpperCase();

function contractNumbers(input) {
  const matches = [];
  for (const paragraph of input) {
    for (const match of paragraph.quote.matchAll(CONTRACT_REF)) {
      if (!match[1] && !/\d/.test(match[2])) continue;
      if (dates(match[2]).length || !normalizeId(match[2])) continue;
      matches.push({ value: normalizeId(match[2]), paragraph });
    }
  }
  return matches;
}

function party(input, labels) {
  const label = new RegExp('(?:^|[^\\p{L}])(?:' + labels + ')\\s*:\\s*([^\\r\\n]+)', 'iu');
  for (const paragraph of input) {
    const match = paragraph.quote.match(label);
    if (!match) continue;
    const name = match[1]
      .split(/\s+(?:покупатель|поставщик|кому|от|ИНН|ОГРН)\s*:/i)[0]
      .replace(/[.,;\s]+$/, '').trim();
    if (name) return { value: name, paragraph };
  }
  return null;
}

const NEGATIVE_SIGN = /не\s+(?:был[оиа]?\s+)?подписан|подписание\s+не\s+состоялось|подпис\p{L}*\s+(?:пока\s+)?отсутству|подписан\p{L}*\s+только|одной\s+стороной|(?:будет|должн[оаы]? быть|планируется)\s+подписан|на\s+подписании/iu;
const AFFIRMATIVE_SIGN = /подписан[оыа]?\s+(?:обеими\s+сторонами|покупателем\s+и\s+поставщиком|поставщиком\s+и\s+покупателем)|(?:обе\s+стороны|покупатель\s+и\s+поставщик|поставщик\s+и\s+покупатель)\s+подписали/i;

function signing(input, explicitDate, allowSignatureBlock) {
  const signLines = input.filter(p => /^(?:\d+(?:\.\d+)*\.\s+)?(?:статус(?: подписания)?\s*:|подписано?\s|подписали\s|обе стороны подписали|(?:(?:настоящее\s+)?соглашение|договор)\s+(?:(?:не|было|будет)\s+)?подписан)/i.test(p.quote));
  const negative = signLines.find(p => NEGATIVE_SIGN.test(p.quote));
  const positive = signLines.find(p => !NEGATIVE_SIGN.test(p.quote) &&
    !/(?:если|когда|после того как|при условии,? что)\s[^.]{0,60}подписан/iu.test(p.quote) && AFFIRMATIVE_SIGN.test(p.quote));
  if (negative && positive) return { state: 'review', date: null, paragraph: negative };
  if (negative) return { state: 'unsigned', date: null, paragraph: negative };
  const block = allowSignatureBlock && input.find(p => !NEGATIVE_SIGN.test(p.quote) && /(?:подпис[ьи]|подписано)\s+сторон/i.test(p.quote) && /покупател\p{L}*\s*[:–-]\s*[^\n]*подписан/iu.test(p.quote) && /поставщик\p{L}*\s*[:–-]\s*[^\n]*подписан/iu.test(p.quote));
  const proof = positive || block;
  if (proof) {
    const candidates = unique([...(explicitDate ? [explicitDate.value] : []), ...dates(proof.quote).map(d => d.value)]);
    if (candidates.length > 1) return { state: 'review', date: null, paragraph: proof };
    return { state: 'signed', date: candidates[0] ?? null, paragraph: proof };
  }
  return { state: 'review', date: null, paragraph: signLines[0] ?? null };
}

function oneDate(lines) {
  const candidates = lines.flatMap(paragraph => dates(paragraph.quote).map(match => ({ value: match.value, paragraph })));
  const distinct = unique(candidates.map(item => item.value));
  return { value: distinct.length === 1 ? distinct[0] : null, paragraph: candidates[0]?.paragraph ?? lines[0],
    conflicting: distinct.length > 1 };
}

export function extractDocument(input) {
  const parts = paragraphs(input.text);
  const headline = parts[0]?.quote ?? '';
  const isDraft = /проект.{0,30}дополнительн\p{L}*\s+соглашен/iu.test(headline);
  const isAmendment = /дополнительн\p{L}*\s+соглашен|доп\.?\s*соглашен/iu.test(headline);
  const isEmail = /^\s*(?:письмо\b|письмо\s|электронное письмо|e-?mail\s)|(?:^|\n)от\s*:[^\n]+[\s\S]{0,200}(?:\r?\nкому\s*:|\r?\nтема\s*:)/i.test(headline + '\n' + input.text.slice(0, 500));
  const isContract = /^\s*договор\s+(?:поставки|№|#|N\s)/i.test(headline);

  const documentDate = oneDate(parts.filter(p => /^дата(?: проекта| документа)?\s*:/i.test(p.quote)));
  const signedDate = oneDate(parts.filter(p => /^дата подписания\s*:/i.test(p.quote)));
  const status = signing(parts, signedDate.value ? signedDate : null, isAmendment);
  if (signedDate.conflicting) {
    status.state = 'review';
    status.date = null;
  }
  const effective = oneDate(parts.filter(p =>
    /дата\s+вступления\s+в\s+силу|вступа[ею]т\s+в\s+силу|вступит\s+в\s+силу|действует\s+с\s+\d/i.test(p.quote) &&
    !/изменения\s+условий\s+действуют\s+после/i.test(p.quote)));
  const effectiveFromSigning = !effective.value && !effective.conflicting && parts.find(p =>
    /вступа[ею]т\s+в\s+силу\s+(?:с\s+(?:даты|момента)|со\s+дня)\s+(?:его\s+)?подписания\s+(?:обеими\s+)?сторонами/i.test(p.quote));
  const draftStatus = parts.some(p => /^статус(?: подписания)?\s*:[^\n]*проект/i.test(p.quote));
  const type = isDraft || isAmendment && draftStatus ? 'draft'
    : isAmendment ? ({ signed: 'signed', unsigned: 'unsigned', review: 'amendment' })[status.state]
    : isEmail ? 'email' : isContract ? 'contract' : 'unknown';

  const references = contractNumbers(parts);
  const headerRefs = contractNumbers(parts.slice(0, 1));
  const links = type === 'contract' ? (headerRefs.length ? headerRefs : references) : references;
  const linkValues = unique(links.map(item => item.value));
  const linked = linkValues.length === 1 ? links[0] : null;
  const suffix = headline.match(/(?:соглашени[ея]|доп\.?\s*соглашение)\s*(?:№|#|N\s)\s*([\p{L}\d._/-]+)/iu)?.[1];
  const supplier = party(parts, type === 'email' ? 'поставщик|от' : 'поставщик');
  const buyer = party(parts, type === 'email' ? 'покупатель|кому' : 'покупатель');
  const doc = { ...input, paragraphs: parts, type, refs: linkValues, contractNumber: linked?.value ?? null,
    amendmentNumber: suffix ? normalizeId(suffix) : null, date: documentDate.value,
    supplier: supplier?.value ?? null, buyer: buyer?.value ?? null,
    signState: status.state, signedAt: status.date, effectiveAt: effective.value ?? (effectiveFromSigning ? status.date : null) };
  doc.sources = {
    number: evidence(doc, linked?.paragraph), supplier: evidence(doc, supplier?.paragraph),
    buyer: evidence(doc, buyer?.paragraph), date: evidence(doc, documentDate.paragraph),
    signed: evidence(doc, status.paragraph), effective: evidence(doc, effective.paragraph || effectiveFromSigning),
  };
  doc.fields = findFields(doc);
  return doc;
}
