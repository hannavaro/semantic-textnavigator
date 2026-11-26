import { DEFAULT_DATE, LIMITS } from './config.js';
import { h, icon, button, option, status, FIELDS, TYPES, dateText, valueText, sizeText } from './ui.js';

const $ = selector => document.querySelector(selector);
const content = $('#page-content');
const dateControl = $('#as-of');
const uploadDialog = $('#upload-dialog');
const contractDialog = $('#contract-dialog');
const sourceDialog = $('#source-dialog');
const labels = {
  registry: ['Договоры', 'Реестр договоров', 'Действующие условия поставок на выбранную дату проверки.'],
  documents: ['Документы', 'Документы', 'Исходные файлы, связи с договорами и результаты обработки.'],
  queries: ['Быстрые запросы', 'Быстрые запросы', 'Проверьте отдельное условие или найдите поставки до заданной даты.'],
};
const state = {
  files: [], queue: [], data: { asOf: DEFAULT_DATE, contracts: [], documents: [], issues: [] },
  filters: { search: '', supplier: '', filter: '', before: '', sort: 'number', dir: 1 },
  query: { mode: 'field', number: '', field: 'delivery', before: '' },
  busy: false, uploadErrors: [],
};
dateControl.value = DEFAULT_DATE;

function getDocument(id) {
  return state.data.documents.find(item => item.id === id);
}

function sourceButton(source, label, compact = false) {
  return button(compact ? null : label ?? source.filename, () => openSource(source.documentId, source), {
    glyph: 'link', className: compact ? 'icon-button source-icon' : 'text-button',
    'aria-label': 'Источник: ' + (label ?? source.filename), title: source.filename,
  });
}

function fileButton(id, label = getDocument(id)?.name) {
  return button(label || 'Открыть документ', () => openSource(id), { className: 'text-button file-link', glyph: 'file' });
}

function valueWithSources(key, field, compact = false) {
  const sources = compact ? field.sources.slice(0, 1) : field.sources;
  return h('div', { class: 'field-value ' + field.state },
    h('span', { class: 'field-text', title: field.reason }, valueText(key, field)),
    sources.map(source => sourceButton(source, FIELDS[key], compact)));
}

function fieldDetails(key, field) {
  const sources = field.sources.map(source => sourceButton(source));
  const options = field.state === 'review' && field.candidates?.length
    ? h('ul', { class: 'candidate-list' }, field.candidates.map(item =>
      h('li', {}, item.value == null ? 'Без значения' : valueText(key, { state: 'known', value: item.value }),
        sourceButton(item.source, item.source.filename, true))))
    : null;
  return h('div', { class: 'field-details' },
    h('strong', { class: 'field-text ' + field.state }, valueText(key, field)),
    h('p', { class: 'explanation' }, field.reason),
    options ?? h('div', { class: 'source-links' }, sources));
}

function openSource(id, selected = null) {
  const doc = getDocument(id);
  if (!doc) return;
  const viewer = $('#source-content');
  $('#source-title').textContent = doc.name;
  const signing = doc.signState === 'signed' ? 'Подписано обеими сторонами'
    : doc.signState === 'unsigned' ? 'Подписание не подтверждено' : 'Подписание требует проверки';
  const metadata = ['contract', 'signed', 'unsigned', 'draft', 'amendment'].includes(doc.type)
    ? [
      doc.amendmentNumber && h('span', {}, 'Соглашение № ' + doc.amendmentNumber),
      h('span', {}, signing, doc.signedAt && ' · ' + dateText(doc.signedAt), doc.sources.signed && sourceButton(doc.sources.signed, 'Подписание', true)),
      doc.effectiveAt && h('span', {}, 'Вступает в силу ' + dateText(doc.effectiveAt), doc.sources.effective && sourceButton(doc.sources.effective, 'Дата вступления в силу', true)),
    ] : [];
  $('#source-meta').replaceChildren(
    h('div', { class: 'source-tags' }, status(doc.processing), h('span', {}, TYPES[doc.type]), h('span', {}, doc.encoding.toUpperCase())),
    h('div', { class: 'source-facts' }, metadata),
    selected ? h('p', {}, 'Абзац ' + selected.id.slice(1) + ' · Символы ' + (selected.start + 1) + '–' + selected.end)
      : h('p', {}, doc.processingReason ?? 'Полный текст исходного файла'));
  let focus = null;
  const lines = [];
  let end = 0;
  for (const paragraph of doc.paragraphs) {
    lines.push(doc.text.slice(end, paragraph.start));
    const highlighted = paragraph.id === selected?.id;
    const node = h(highlighted ? 'mark' : 'span', { 'data-paragraph': paragraph.id }, doc.text.slice(paragraph.start, paragraph.end));
    if (highlighted) focus = node;
    lines.push(node);
    end = paragraph.end;
  }
  lines.push(doc.text.slice(end));
  viewer.replaceChildren(h('pre', { class: 'original-text' }, lines));
  if (!sourceDialog.open) sourceDialog.showModal();
  viewer.scrollTop = 0;
  if (focus) requestAnimationFrame(() => focus.scrollIntoView({ block: 'center', inline: 'nearest' }));
}

function openContract(row) {
  $('#contract-title').textContent = 'Договор ' + row.number;
  const fields = Object.entries(FIELDS);
  const changes = fields.flatMap(([key, label]) => row.history[key].map(change =>
    h('li', { class: 'list-item' },
      h('strong', {}, label),
      h('p', { class: 'change-values' }, valueText(key, change.before), icon('arrow'), valueText(key, change.after)),
      h('p', { class: 'explanation' }, 'Действует с ' + dateText(change.date), ' · ', change.after.reason),
      h('div', { class: 'source-links' }, change.after.sources.map(source => sourceButton(source))))));
  const parties = h('div', { class: 'contract-meta' },
    h('p', {}, h('span', { class: 'muted' }, 'Поставщик'), h('strong', {}, row.supplier || 'Нет данных'),
      row.supplierSource && sourceButton(row.supplierSource, 'Поставщик', true)),
    h('p', {}, h('span', { class: 'muted' }, 'Покупатель'), h('strong', {}, row.buyer || 'Нет данных'),
      row.buyerSource && sourceButton(row.buyerSource, 'Покупатель', true)),
    h('p', {}, h('span', { class: 'muted' }, 'Дата проверки'), h('strong', {}, dateText(state.data.asOf))));
  const basics = h('div', { class: 'contract-overview' },
    h('div', { class: 'contract-overview-head' }, status(row.status),
      row.numberSource && sourceButton(row.numberSource, 'Номер договора', true)), parties);
  const grid = h('div', { class: 'conditions' }, fields.map(([key, label]) =>
    h('div', { class: 'condition' }, h('div', { class: 'eyebrow' }, label),
      fieldDetails(key, row.current[key]), h('div', { class: 'initial' }, h('p', { class: 'muted' }, 'Первоначальное условие'),
        fieldDetails(key, row.initial[key])))));
  $('#contract-content').replaceChildren(
    basics,
    section('Условия договора', grid),
    section('История изменений', changes.length ? h('ul', { class: 'item-list' }, changes) : emptyLine('На выбранную дату изменения не применялись.')),
    section('Несогласованные изменения', proposalList(row)),
    section('Документы', h('ul', { class: 'item-list' },
      row.originalIds.map(id => h('li', { class: 'list-item' }, fileButton(id), status(getDocument(id).processing))),
      row.documents.map(doc => h('li', { class: 'list-item' }, fileButton(doc.id), status(doc.status), h('p', { class: 'explanation' }, doc.reason))))),
    row.issues.length ? section('Требуется проверка', h('ul', { class: 'item-list' }, row.issues.map(item => h('li', { class: 'list-item' }, item)))) : '');
  if (!contractDialog.open) contractDialog.showModal();
  contractDialog.querySelector('.dialog-body').scrollTop = 0;
}

function section(title, body) {
  return h('section', { class: 'detail-section' }, h('h3', {}, title), body);
}

function emptyLine(message) {
  return h('p', { class: 'muted empty-line' }, message);
}

function proposalList(row, key = null) {
  const entries = row.proposals.filter(proposal => !key || proposal.fields[key]);
  if (!entries.length) return emptyLine('Несогласованных предложений' + (key ? ' по этому условию' : '') + ' нет.');
  return h('ul', { class: 'item-list' }, entries.map(proposal => h('li', { class: 'list-item proposal-item' },
    h('div', { class: 'list-head' }, fileButton(proposal.id), status('proposal')),
    h('p', { class: 'explanation' }, proposal.reason),
    Object.entries(proposal.fields).filter(([name]) => !key || key === name).map(([name, field]) =>
      h('div', { class: 'proposal-field' }, h('span', { class: 'muted' }, FIELDS[name]), valueWithSources(name, field, true),
        field.state === 'review' && fieldDetails(name, field))),
    Object.keys(proposal.fields).length === 0 && h('p', { class: 'explanation' }, 'Предложенное значение требует ручной проверки.'))));
}

function emptyState(title, message, actions = []) {
  return h('div', { class: 'empty-state' }, h('span', { class: 'empty-icon' }, icon('files')),
    h('h2', {}, title), h('p', {}, message), h('div', { class: 'empty-actions' }, actions));
}

function noFiles() {
  return emptyState('Добавьте документы', 'Загрузите договоры, письма и соглашения в TXT, чтобы сверить действующие условия.',
    [button('Загрузить документы', openUpload, { glyph: 'upload', className: 'button primary' }),
      button('Загрузить учебный комплект', loadDemo, { glyph: 'flask', disabled: state.busy })]);
}

function table(head, rows, label) {
  const caption = h('caption', { class: 'sr-only' }, label);
  return h('div', { class: 'table-scroll', tabindex: '0', 'aria-label': label },
    h('table', {}, caption, h('thead', {}, h('tr', {}, head)), h('tbody', {}, rows)));
}

function contractLink(row) {
  return button(row.number, () => openContract(row), { className: 'text-button contract-link' });
}

function header(label, sortKey, redraw) {
  if (!sortKey) return h('th', { scope: 'col' }, label);
  const { sort, dir } = state.filters;
  const glyph = sort !== sortKey ? 'sort' : dir === 1 ? 'up' : 'down';
  const aria = sort === sortKey ? (dir === 1 ? 'ascending' : 'descending') : 'none';
  const sortButton = button(label, event => {
    state.filters.dir = sort === sortKey ? -dir : 1;
    state.filters.sort = sortKey;
    redraw(sortKey);
  }, { className: 'sort-button', 'data-sort': sortKey });
  sortButton.append(icon(glyph));
  return h('th', { scope: 'col', 'aria-sort': aria }, sortButton);
}

function registry() {
  const { contracts, documents } = state.data;
  if (!documents.length) return noFiles();
  if (!contracts.length) return emptyState('Договоры не найдены', 'Проверьте результаты обработки загруженных файлов.',
    [h('a', { class: 'button', href: '#documents' }, 'Открыть документы')]);
  const filters = state.filters;
  const results = h('div', { class: 'result-area' });
  const suppliers = [...new Set(contracts.map(row => row.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
  const summaryData = [
    ['Договоры', contracts.length, 'grid', ''], ['Документы', documents.length, 'files', ''],
    ['С предложениями', contracts.filter(row => row.proposals.length).length, 'clock', 'proposal'],
    ['Требуют проверки', contracts.filter(row => row.status === 'review' || row.status === 'missing').length, 'alert', 'issues'],
  ];
  const summaries = h('div', { class: 'summary' }, summaryData.map(([name, count, glyph, filter]) =>
    filter ? h('button', { type: 'button', class: 'summary-card', 'data-summary': filter, onclick: () => {
      filters.filter = filters.filter === filter ? '' : filter;
      filterSelect.value = filters.filter;
      redraw();
    } }, h('span', {}, icon(glyph), name), h('strong', {}, count))
      : h('div', { class: 'summary-card' }, h('span', {}, icon(glyph), name), h('strong', {}, count))));
  const search = h('input', { type: 'search', placeholder: 'Номер договора или поставщик', 'aria-label': 'Поиск по договору или поставщику',
    oninput: event => { filters.search = event.target.value; redraw(); } });
  search.value = filters.search;
  const supplierSelect = h('select', { 'aria-label': 'Поставщик',
    onchange: event => { filters.supplier = event.target.value; redraw(); } },
  option('', 'Все поставщики'), suppliers.map(item => option(item, item)));
  if (!suppliers.includes(filters.supplier)) filters.supplier = '';
  supplierSelect.value = filters.supplier;
  const beforeInput = h('input', { type: 'date', 'aria-label': 'Поставка до даты', min: '1000-01-01', max: '9999-12-31',
    onchange: event => { if (event.target.reportValidity()) { filters.before = event.target.value; redraw(); } } });
  beforeInput.value = filters.before;
  const mobileSort = h('select', { 'aria-label': 'Сортировка договоров', class: 'mobile-sort', onchange: event => {
    const [key, direction] = event.target.value.split(':');
    filters.sort = key; filters.dir = Number(direction); redraw();
  } }, [['number', 'Договор'], ['supplier', 'Поставщик'], ['delivery', 'Срок поставки']]
    .flatMap(([key, label]) => [option(key + ':1', label + ' ↑'), option(key + ':-1', label + ' ↓')]));
  const filterOptions = [['', 'Все статусы'], ['proposal', 'Есть предложения'], ['missing', 'Есть пропуски'],
    ['review', 'Требуется проверка'], ['issues', 'Проверка или пропуски'], ['ok', 'Проверено']];
  const filterSelect = h('select', { 'aria-label': 'Статус проверки',
    onchange: event => { filters.filter = event.target.value; redraw(); } }, filterOptions.map(item => option(...item)));
  filterSelect.value = filters.filter;
  const reset = button('Сбросить', () => {
    filters.search = ''; filters.supplier = ''; filters.filter = ''; filters.before = '';
    search.value = ''; supplierSelect.value = ''; filterSelect.value = ''; beforeInput.value = '';
    redraw();
  }, { className: 'button button-quiet filter-reset' });

  function redraw(focusKey) {
    const query = filters.search.trim().toLocaleLowerCase('ru');
    const rows = contracts.filter(row => {
      const hasMissing = Object.values(row.current).some(field => field.state === 'missing');
      const matchingFilter = { proposal: row.proposals.length > 0, missing: hasMissing,
        review: row.status === 'review', issues: row.status === 'review' || hasMissing, ok: row.status === 'ok' };
      return (row.number + ' ' + (row.supplier ?? '')).toLocaleLowerCase('ru').includes(query) &&
        (!filters.supplier || row.supplier === filters.supplier) && (!filters.filter || matchingFilter[filters.filter]) &&
        (!filters.before || row.current.delivery.state === 'known' && row.current.delivery.value < filters.before);
    });
    const sortable = row => filters.sort === 'delivery' ? row.current.delivery.value : row[filters.sort];
    rows.sort((left, right) => {
      const a = sortable(left), b = sortable(right);
      if (a == null || b == null) return a == null && b == null ? 0 : a == null ? 1 : -1;
      return a.localeCompare(b, 'ru', { numeric: true }) * filters.dir;
    });
    const headings = [['Договор', 'number'], ['Поставщик', 'supplier'], ['Сумма'], ['Срок поставки', 'delivery'],
      ['Документы'], ['Предложения'], ['Статус']].map(([label, key]) => header(label, key, redraw));
    const body = rows.map(row => h('tr', {},
      h('td', {}, contractLink(row),
        h('div', { class: 'mobile-row-meta' },
          h('span', {}, row.supplier ?? 'Нет данных'), status(row.status))),
      h('td', {}, row.supplier || h('span', { class: 'muted' }, 'Нет данных')),
      h('td', {}, valueWithSources('amount', row.current.amount, true)),
      h('td', {}, valueWithSources('delivery', row.current.delivery, true)),
      h('td', {}, button(String(row.documents.length + row.originalIds.length), () => openContract(row), {
        glyph: 'files', className: 'count-button', 'aria-label': 'Документы договора ' + row.number,
      })),
      h('td', {}, row.proposals.length ? button(String(row.proposals.length), () => openContract(row), {
        glyph: 'clock', className: 'count-button count-proposal', 'aria-label': 'Предложения по договору ' + row.number,
      }) : h('span', { class: 'muted' }, '—')),
      h('td', {}, status(row.status))));
    reset.hidden = !(query || filters.supplier || filters.filter || filters.before);
    mobileSort.value = filters.sort + ':' + filters.dir;
    summaries.querySelectorAll('[data-summary]').forEach(card => card.setAttribute('aria-pressed', String(card.dataset.summary === filters.filter)));
    results.replaceChildren(rows.length ? table(headings, body, 'Действующие договоры')
      : emptyState('Договоры по этим условиям не найдены', 'Измените поиск или фильтры.'),
    h('p', { class: 'table-foot', 'aria-live': 'polite' }, 'Показано ' + rows.length + ' из ' + contracts.length));
    if (focusKey) results.querySelector('[data-sort="' + focusKey + '"]')?.focus();
  }
  redraw();
  const toolbar = h('div', { class: 'toolbar' }, h('div', { class: 'toolbar-search' }, icon('search'), search),
    h('div', { class: 'toolbar-filters' }, supplierSelect, filterSelect,
      h('label', { class: 'filter-date' }, 'Поставка до', beforeInput), mobileSort, reset));
  return h('div', {}, summaries, h('section', { class: 'surface registry-surface', 'aria-label': 'Фильтры и результаты' }, toolbar, results));
}

function documentsPage() {
  const { documents } = state.data;
  if (!documents.length) return noFiles();
  const rows = documents.map(doc => h('tr', {},
    h('td', {}, fileButton(doc.id), h('div', { class: 'subline' }, sizeText(doc.size) + ' · ' + doc.encoding.toUpperCase())),
    h('td', {}, TYPES[doc.type]), h('td', {}, doc.contractNumber || (doc.refs.length ? doc.refs.join(', ') : '—')),
    h('td', {}, dateText(doc.date) || '—'),
    h('td', {}, status(doc.processing), doc.processingReason && h('div', { class: 'subline' }, doc.processingReason))));
  const columns = ['Файл', 'Тип документа', 'Договор', 'Дата документа', 'Результат'];
  return h('section', { class: 'surface' }, table(columns.map(label => h('th', { scope: 'col' }, label)), rows, 'Загруженные документы'),
    h('p', { class: 'table-foot' }, 'Документов в наборе: ' + documents.length));
}

function queriesPage() {
  const contracts = state.data.contracts;
  if (!contracts.length) return state.data.documents.length
    ? emptyState('Договоры не найдены', 'Добавьте основной договор, чтобы выполнить запрос.', [button('Загрузить документы', openUpload)])
    : noFiles();
  const query = state.query;
  if (!contracts.some(row => row.number === query.number)) query.number = contracts[0].number;
  const mode = h('select', { id: 'query-mode' }, option('field', 'Условие по договору'), option('before', 'Поставки до даты'));
  const number = h('select', { id: 'query-number' }, contracts.map(row => option(row.number, row.number + (row.supplier ? ' · ' + row.supplier : ''))));
  const field = h('select', { id: 'query-field' }, Object.entries(FIELDS).map(([key, label]) => option(key, label)));
  const before = h('input', { id: 'query-before', type: 'date', min: '1000-01-01', max: '9999-12-31', required: true });
  mode.value = query.mode; number.value = query.number; field.value = query.field; before.value = query.before;
  const result = h('div', { class: 'query-result', 'aria-live': 'polite' });
  const numberLabel = h('label', { class: 'form-field' }, 'Договор', number);
  const fieldLabel = h('label', { class: 'form-field' }, 'Условие', field);
  const beforeLabel = h('label', { class: 'form-field' }, 'Поставка раньше', before);

  function update() {
    query.mode = mode.value;
    numberLabel.hidden = fieldLabel.hidden = query.mode !== 'field';
    beforeLabel.hidden = before.disabled = query.mode !== 'before';
    result.replaceChildren();
  }
  mode.addEventListener('change', update);
  number.addEventListener('change', () => { query.number = number.value; result.replaceChildren(); });
  field.addEventListener('change', () => { query.field = field.value; result.replaceChildren(); });
  before.addEventListener('change', () => { query.before = before.value; result.replaceChildren(); });
  update();
  const form = h('form', { class: 'query-form', onsubmit: event => {
    event.preventDefault();
    if (query.mode === 'field') {
      const row = contracts.find(item => item.number === number.value);
      const key = field.value;
      result.replaceChildren(h('article', { class: 'surface query-answer' },
        h('div', { class: 'list-head' }, h('h2', {}, FIELDS[key]), contractLink(row)),
        fieldDetails(key, row.current[key]), section('Несогласованные изменения', proposalList(row, key))));
      return;
    }
    query.before = before.value;
    const matches = contracts.filter(row => row.current.delivery.state === 'known' && row.current.delivery.value < query.before)
      .sort((a, b) => a.current.delivery.value.localeCompare(b.current.delivery.value));
    const uncertain = contracts.filter(row => row.current.delivery.state !== 'known').length;
    const answers = matches.map(row => h('article', { class: 'query-delivery' },
      h('div', { class: 'list-head' }, contractLink(row), row.supplier ?? null),
      fieldDetails('delivery', row.current.delivery), proposalList(row, 'delivery')));
    result.replaceChildren(h('section', { class: 'surface query-answer' },
      h('h2', {}, 'Поставки раньше ' + dateText(query.before)),
      uncertain ? h('p', { class: 'explanation' }, 'Договоров без подтверждённой даты поставки: ' + uncertain + '.') : '',
      answers.length ? answers : emptyLine('Договоров с подтверждённым сроком в этом периоде нет.')));
  } }, h('label', { class: 'form-field' }, 'Запрос', mode), numberLabel, fieldLabel, beforeLabel,
  h('button', { type: 'submit', class: 'button primary' }, icon('search'), 'Выполнить запрос'));
  return h('div', {}, h('section', { class: 'surface' }, form), result);
}

function render() {
  const requestedPage = location.hash.slice(1);
  const page = Object.hasOwn(labels, requestedPage) ? requestedPage : 'registry';
  const [crumb, title, description] = labels[page];
  $('#crumb-page').textContent = crumb;
  $('#page-title').textContent = title;
  $('#page-description').textContent = description;
  for (const link of document.querySelectorAll('[data-page]')) {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#nav-count').hidden = state.data.documents.length === 0;
  $('#nav-count').textContent = state.data.documents.length;
  content.replaceChildren(({ registry, documents: documentsPage, queries: queriesPage })[page]());
}

function feedback(target, entries) {
  target.replaceChildren(entries.length ? h('ul', { class: 'feedback-list' },
    entries.map(item => h('li', {}, icon('alert'), h('span', {}, item.filename ? item.filename + ' · ' : '', item.message)))) : '');
}

function renderQueue() {
  feedback($('#upload-feedback'), state.uploadErrors);
  $('#clear-queue').disabled = state.busy || !state.queue.length;
  $('#analyse-queue').disabled = state.busy || !(state.queue.length || state.files.length);
  $('#analyse-queue').textContent = state.busy ? 'Обработка…' : 'Применить комплект';
  $('#drop-area').disabled = state.busy;
  $('#queue').replaceChildren(state.queue.length ? h('ul', { class: 'queue' }, state.queue.map((file, index) =>
    h('li', {}, icon('file'), h('div', {}, h('strong', {}, file.name), h('span', {}, sizeText(file.size))),
      button(null, () => { state.queue.splice(index, 1); renderQueue(); },
        { glyph: 'close', className: 'icon-button', 'aria-label': 'Удалить ' + file.name, disabled: state.busy })))) : '');
}

function addFiles(files) {
  if (state.busy) return;
  const problems = [];
  const queued = new Map(state.queue.map(file => [file.name, file]));
  let bytes = state.queue.reduce((sum, file) => sum + file.size, 0);
  for (const file of files) {
    const earlier = queued.get(file.name);
    const nextBytes = bytes + file.size - (earlier?.size ?? 0);
    const message = !/\.txt$/i.test(file.name) ? 'Поддерживаются только файлы TXT.'
      : file.size === 0 ? 'Файл пуст.'
      : file.size > LIMITS.fileBytes ? 'Файл больше 1 МиБ.'
      : !earlier && queued.size >= LIMITS.files ? 'В комплект можно добавить до 30 файлов.'
      : nextBytes > LIMITS.totalBytes ? 'Размер комплекта превышает 8 МиБ.' : '';
    if (message) problems.push({ filename: file.name, message });
    else {
      queued.set(file.name, file);
      bytes = nextBytes;
    }
  }
  state.queue = [...queued.values()];
  state.uploadErrors = problems;
  renderQueue();
}

function openUpload() {
  if (state.busy) return;
  state.queue = [...state.files];
  state.uploadErrors = [];
  renderQueue();
  uploadDialog.showModal();
}

function setBusy(value) {
  state.busy = value;
  for (const control of [$('#demo-top'), $('#open-upload'), dateControl]) control.disabled = value;
  content.setAttribute('aria-busy', String(value));
  renderQueue();
}

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new Error(details?.error ?? 'Сервер не ответил на запрос.');
  }
  return response;
}

async function runAnalysis(provideFiles, closeUpload = false) {
  if (state.busy || !dateControl.reportValidity()) return;
  setBusy(true);
  const notice = $('#notice');
  notice.replaceChildren(h('p', { class: 'processing' }, 'Обработка документов…'));
  try {
    const files = await provideFiles();
    const form = new FormData();
    form.append('asOf', dateControl.value);
    for (const file of files) form.append('files', file, file.name);
    const response = await request('/api/analyse', { method: 'POST', body: form });
    state.data = await response.json();
    state.files = files;
    feedback(notice, state.data.issues);
    if (closeUpload && uploadDialog.open) uploadDialog.close();
  } catch (error) {
    dateControl.value = state.data.asOf;
    const issues = [{ message: error instanceof TypeError ? 'Не удалось связаться с приложением. Повторите попытку.' : error.message }];
    feedback(notice, issues);
    if (uploadDialog.open) state.uploadErrors = issues;
  } finally {
    setBusy(false);
    render();
  }
}

function loadDemo() {
  if (state.files.length && !window.confirm('Заменить текущий комплект учебными файлами?')) return;
  return runAnalysis(async () => {
    const response = await request('/api/demo');
    const { files } = await response.json();
    return Promise.all(files.map(async name => {
      const fixture = await request('/api/demo/' + encodeURIComponent(name));
      return new File([await fixture.arrayBuffer()], name, { type: 'text/plain' });
    }));
  });
}

for (const node of document.querySelectorAll('[data-icon]')) node.append(icon(node.dataset.icon));
for (const close of document.querySelectorAll('[data-close]')) close.addEventListener('click', () => close.closest('dialog').close());
$('#open-upload').addEventListener('click', openUpload);
$('#demo-top').addEventListener('click', loadDemo);
$('#clear-queue').addEventListener('click', () => { state.queue = []; state.uploadErrors = []; renderQueue(); });
$('#analyse-queue').addEventListener('click', () => runAnalysis(() => [...state.queue], true));
const fileInput = $('#file-input');
const drop = $('#drop-area');
drop.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, event => {
  event.preventDefault();
  drop.classList.add('drag-active');
});
drop.addEventListener('dragleave', event => {
  if (!drop.contains(event.relatedTarget)) drop.classList.remove('drag-active');
});
drop.addEventListener('drop', event => {
  event.preventDefault();
  drop.classList.remove('drag-active');
  addFiles(event.dataTransfer.files);
});
dateControl.addEventListener('change', () => runAnalysis(() => [...state.files]));
window.addEventListener('hashchange', render);
render();
