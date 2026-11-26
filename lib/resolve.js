import { extractDocument, FIELDS, fieldResult } from './extract.js';
import { unique } from './text.js';
import { DEFAULT_DATE } from '../public/config.js';

const order = (a, b) => a.localeCompare(b, 'ru', { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);
const canonicalParty = value => value.toLowerCase().replace(/[\s«»"'„“”.,]/g, '');
const entries = Object.entries;

function candidates(field) {
  return field.candidates ?? field.sources.map(source => ({ value: field.value, source }));
}

function review(reason, fields) {
  return {
    state: 'review', value: null, reason,
    sources: [...new Map(fields.flatMap(field => field.sources)
      .map(source => [source.documentId + ':' + source.id, source])).values()],
    candidates: fields.flatMap(candidates),
  };
}

function resolveField(key, base, applied, uncertain) {
  let current = base;
  const history = [];
  const groups = Map.groupBy(applied.filter(doc => doc.fields[key].state !== 'missing'), doc => doc.effectiveAt);
  for (const [date, docs] of groups) {
    const next = fieldResult(docs.flatMap(doc => candidates(doc.fields[key])), 'Условие изменено действующим подписанным соглашением.');
    if (next.state === 'review') next.reason = 'Действующие положения с одной датой вступления в силу противоречат друг другу.';
    history.push({ date, before: current, after: next, documentIds: docs.map(doc => doc.id) });
    current = next;
  }
  const pending = uncertain.filter(doc => doc.fields[key].state !== 'missing' &&
    (!doc.effectiveAt || !history.length || doc.effectiveAt >= history.at(-1).date));
  if (pending.length) current = review('Есть соглашение, для которого нельзя подтвердить применимость этого изменения.',
    [current, ...pending.map(doc => doc.fields[key])]);
  return { current, history };
}

function relatedStatus(doc, base, asOf) {
  if (doc.refs.length !== 1) return ['review', 'В документе указано несколько номеров договора.'];
  const mismatch = ['supplier', 'buyer'].some(key => doc[key] && base?.[key] &&
    canonicalParty(doc[key]) !== canonicalParty(base[key]));
  if (mismatch) return ['review', 'Название стороны расходится с основным договором.'];
  if (doc.type === 'unknown' || doc.type === 'contract') return ['review', 'Тип документа требует проверки.'];
  if (doc.date && doc.date > asOf) return ['future', 'Документ датирован позже даты проверки.'];
  if (doc.type === 'email') return ['proposal', 'Письмо поставщика содержит предложение.'];
  if (doc.type === 'draft') return ['proposal', 'Проект соглашения не применяется.'];
  if (doc.type === 'unsigned') return ['proposal', 'Подписание обеими сторонами не подтверждено.'];
  if (doc.signedAt && doc.signedAt > asOf) return ['future', 'Дата подписания позже даты проверки.'];
  if (doc.effectiveAt && doc.effectiveAt > asOf) return ['future', 'Соглашение ещё не вступило в силу.'];
  if (doc.type !== 'signed') return ['uncertain', 'Нельзя подтвердить подписание обеими сторонами.'];
  if (!doc.effectiveAt) return ['uncertain', 'Дата вступления в силу отсутствует или неоднозначна.'];
  if (doc.signedAt && doc.effectiveAt < doc.signedAt) return ['uncertain', 'Дата вступления в силу раньше подписания.'];
  if (Object.values(doc.fields).every(field => field.state === 'missing')) {
    return ['review', 'В соглашении не удалось извлечь изменение суммы или срока.'];
  }
  if (!base) return ['review', 'Нужен однозначный основной договор.'];
  return ['applied', 'Подписано обеими сторонами и действует на дату проверки.'];
}

function resolveContract(number, originals, related, asOf) {
  const active = originals.filter(doc => !doc.date || doc.date <= asOf);
  const base = active.length === 1 ? active[0] : null;
  const available = active.length ? active : originals;
  const supplierNames = unique(available.map(doc => doc.supplier).filter(Boolean));
  const issues = [];
  if (active.length > 1) issues.push('Есть несколько разных основных договоров с этим номером.');
  if (!active.length) issues.push('Основной договор датирован позже даты проверки.');
  if (base?.signState === 'unsigned') issues.push('В основном договоре явно указано, что он не подписан.');
  if (!supplierNames.length) issues.push('Поставщик не найден в тексте основного договора.');
  if (supplierNames.length > 1) issues.push('В основных договорах указаны разные поставщики.');

  const initial = base?.fields ?? Object.fromEntries(Object.keys(FIELDS).map(key => [key,
    active.length > 1 ? review(issues[0], active.map(doc => doc.fields[key]))
      : fieldResult([], 'На дату проверки в комплекте нет однозначного основного договора.')]));
  const documents = related.map(doc => {
    const [status, reason] = relatedStatus(doc, base, asOf);
    return { id: doc.id, status, reason };
  });
  const statuses = new Map(documents.map(doc => [doc.id, doc]));
  const groups = Map.groupBy(related, doc => statuses.get(doc.id).status);
  const applied = (groups.get('applied') ?? []).sort((a, b) => order(a.effectiveAt, b.effectiveAt) || order(a.name, b.name));
  const uncertain = groups.get('uncertain') ?? [];
  const resolved = entries(FIELDS).map(([key]) => [key, resolveField(key, initial[key], applied, uncertain)]);
  const proposals = (groups.get('proposal') ?? []).map(doc => ({
    id: doc.id,
    fields: Object.fromEntries(entries(doc.fields).filter(([, item]) => item.state !== 'missing')),
    reason: statuses.get(doc.id).reason,
  }));
  for (const doc of related) {
    const result = statuses.get(doc.id);
    if (['review', 'uncertain'].includes(result.status)) issues.push(doc.name + ' · ' + result.reason);
  }
  const current = Object.fromEntries(resolved.map(([key, value]) => [key, value.current]));
  const hasReview = issues.length || Object.values(current).some(item => item.state === 'review');
  const hasMissing = Object.values(current).some(item => item.state === 'missing');
  return {
    number, supplier: supplierNames.length === 1 ? supplierNames[0] : null,
    supplierSource: available.find(doc => doc.supplier === supplierNames[0])?.sources.supplier ?? null,
    numberSource: available[0].sources.number, buyer: base?.buyer ?? null, buyerSource: base?.sources.buyer ?? null,
    originalIds: originals.map(doc => doc.id), documents, initial, current, proposals, issues,
    status: hasReview ? 'review' : hasMissing ? 'missing' : proposals.length ? 'proposal' : 'ok',
    history: Object.fromEntries(resolved.map(([key, value]) => [key, value.history])),
  };
}

export function analyse(inputs, asOf = DEFAULT_DATE) {
  const issues = [];
  const byContent = new Map();
  for (const input of [...inputs].sort((a, b) => order(a.name, b.name) || order(a.id, b.id))) {
    const text = input.text.replace(/\r\n?|\n/g, '\n').trim();
    if (byContent.has(text)) {
      issues.push({ filename: input.name, message: 'Дубликат текста. Уже добавлен файл «' + byContent.get(text).name + '».' });
      continue;
    }
    byContent.set(text, input);
  }
  const documents = [...byContent.values()].map(extractDocument);
  const validBase = doc => doc.type === 'contract' && doc.contractNumber;
  const bases = Map.groupBy(documents.filter(validBase), doc => doc.contractNumber);
  const related = documents.filter(doc => !validBase(doc));
  const contracts = [...bases].sort(([a], [b]) => order(a, b))
    .map(([number, docs]) => resolveContract(number, docs, related.filter(doc => doc.refs.includes(number)), asOf));
  const processed = new Map(contracts.flatMap(contract => contract.documents.map(item => [item.id, item])));
  for (const doc of documents) {
    if (validBase(doc)) {
      const baseCount = bases.get(doc.contractNumber).filter(item => !item.date || item.date <= asOf).length;
      doc.processing = doc.date && doc.date > asOf ? 'future' : baseCount > 1 ? 'review' : 'base';
      doc.processingReason = doc.processing === 'future' ? 'Договор датирован позже даты проверки.'
        : doc.processing === 'review' ? 'Есть несколько разных основных договоров с этим номером.' : null;
      continue;
    }
    const linked = processed.get(doc.id);
    doc.processing = linked?.status ?? 'review';
    doc.processingReason = linked?.reason ?? (doc.type === 'unknown' ? 'Тип документа не определён.'
      : !doc.refs.length ? 'В тексте отсутствует явный номер договора.'
      : 'Основной договор для указанного номера не загружен.');
  }
  return { asOf, contracts, documents, issues };
}
