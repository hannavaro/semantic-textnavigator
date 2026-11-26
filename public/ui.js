const ICONS = {
  grid: ['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  files: ['M8 3h8l4 4v12H8z M16 3v5h4 M5 6H4v15h12v-1 M11 12h6 M11 15h6'],
  file: ['M5 2h9l5 5v15H5z M14 2v6h5 M8 13h8 M8 17h8'],
  search: ['M21 21l-4.3-4.3', 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'],
  shield: ['M12 22s7-3.7 7-10V5l-7-3-7 3v7c0 6.3 7 10 7 10z M9 12l2 2 4-4'],
  chevron: ['m9 18 6-6-6-6'],
  upload: ['M12 16V3 m-5 5 5-5 5 5 M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5'],
  flask: ['M9 3h6m-5 0v6l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3 M8 14h8'],
  close: ['m6 6 12 12 M18 6 6 18'],
  trash: ['M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v6 M14 10v6'],
  link: ['M13 5h6v6 M19 5l-8 8 M10 5H5v14h14v-5'],
  check: ['m5 12 4 4L19 6'],
  alert: ['m12 3 9 16H3z M12 9v4 M12 16h.01'],
  clock: ['M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'],
  sort: ['m8 9 4-4 4 4 M8 15l4 4 4-4'],
  up: ['m6 15 6-6 6 6'],
  down: ['m6 9 6 6 6-6'],
  arrow: ['M4 12h15m-6-6 6 6-6 6'],
  filter: ['M4 7h16 M7 12h10 M10 17h4'],
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const props = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.65, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  for (const [key, value] of Object.entries(props)) svg.setAttribute(key, value);
  for (const value of ICONS[name]) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', value);
    svg.append(path);
  }
  return svg;
}

export function h(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) node.append(child);
  }
  return node;
}

export const FIELDS = { amount: 'Сумма договора', delivery: 'Срок поставки' };
const rubles = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const dateText = value => value ? value.split('-').reverse().join('.') : '';
export function valueText(key, field) {
  if (field.state === 'review') return 'Требуется проверка';
  if (field.state === 'missing') return 'Нет данных';
  return key === 'amount' ? rubles.format(field.value / 100) + '\u00a0₽' : dateText(field.value);
}
export function sizeText(size) {
  return size < 1024 ? size + ' Б' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(size / 1024) + ' КиБ';
}

export const TYPES = {
  contract: 'Договор поставки', signed: 'Подписанное соглашение', unsigned: 'Неподписанное соглашение',
  draft: 'Проект соглашения', amendment: 'Соглашение', email: 'Письмо поставщика', unknown: 'Неопределённый документ',
};

const STATUS = {
  ok: ['green', 'Проверено'], base: ['green', 'Основной'],
  applied: ['green', 'Применено'], proposal: ['amber', 'Несогласовано'],
  future: ['gray', 'Позже даты проверки'], review: ['amber', 'Требуется проверка'],
  uncertain: ['amber', 'Требуется проверка'], missing: ['gray', 'Нет данных'],
};
export function status(key) {
  const [tone, label] = STATUS[key] ?? STATUS.review;
  return h('span', { class: 'badge ' + tone }, h('span', { class: 'dot', 'aria-hidden': 'true' }), label);
}
export function button(label, handler, options = {}) {
  const { glyph, className = 'button', ...attributes } = options;
  return h('button', { type: 'button', class: className, onclick: handler, ...attributes }, glyph && icon(glyph), label);
}
export function option(value, label) {
  return h('option', { value }, label);
}
