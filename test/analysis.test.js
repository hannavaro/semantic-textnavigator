import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { analyse } from '../lib/resolve.js';
import { extractDocument } from '../lib/extract.js';
import { dates, validDate } from '../lib/text.js';
import { readUpload } from '../lib/upload.js';

const fixtureRoot = new URL('../fixtures/', import.meta.url);
const originalInputs = readdirSync(fixtureRoot).map(name => readUpload(name, readFileSync(new URL(name, fixtureRoot))));
const input = (name, text) => readUpload(name, Buffer.from(text));
const baseText = [
  'ДОГОВОР ПОСТАВКИ № MK-415', 'Дата: 01.02.2026', 'Статус: подписан обеими сторонами 01.02.2026.', '',
  'Покупатель: ООО «Рынок». Поставщик: АО «Маяк».', '',
  '2.1. Итоговая стоимость договора — 920 000,50 ₽, включая налоги.',
  '3.1. Срок поставки: до 21 марта 2026 года.',
].join('\r\n');
const base = input('independent.txt', baseText);

function amendment({
  number = 1, ref = 'MK-415', signing = 'подписано обеими сторонами 02.03.2026',
  effective = '05.03.2026', terms = 'Новая стоимость договора составляет 950 000 рублей.',
  supplier = 'АО «Маяк»', name = 'agreement.txt', date = '02.03.2026',
} = {}) {
  return input(name, [
    'ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № ' + number + ' К ДОГОВОРУ ' + ref,
    'Дата: ' + date, 'Статус: ' + signing + '.', 'Поставщик: ' + supplier + '.', '',
    '1. ' + terms, '', effective ? '2. Соглашение вступает в силу ' + effective + '.' : '',
  ].join('\n'));
}

const values = results => results.contracts.map(row => [row.number, row.supplier, row.current.amount.value, row.current.delivery.value]);
const caseByNumber = (data, number) => data.contracts.find(row => row.number === number);

test('три договора на 10 марта, сумма в копейках и действующий срок', () => {
  assert.deepEqual(values(analyse(originalInputs)), [
    ['STN-101', 'ООО «Вектор Прибор»', 138000000, '2026-04-30'],
    ['STN-102', 'ООО «Контур Электро»', 84000000, '2026-03-20'],
    ['STN-103', 'ООО «ПромСнаб Сервис»', null, '2026-04-30'],
  ]);
});

test('типы документов определяются по содержимому', () => {
  assert.deepEqual(analyse(originalInputs).documents.map(doc => doc.type), ['contract', 'signed', 'contract', 'contract', 'email', 'draft']);
  assert.equal(extractDocument(input('договор.txt', 'Информационный текст без договора.')).type, 'unknown');
  assert.equal(extractDocument(amendment({ signing: 'не подписано обеими сторонами' })).type, 'unsigned');
  assert.equal(extractDocument(amendment({ signing: 'подписано' })).type, 'amendment');
});

test('несогласованные изменения отделены, а аванс, бюджет и дата оплаты проигнорированы', () => {
  const data = analyse(originalInputs);
  const first = caseByNumber(data, 'STN-101');
  const second = caseByNumber(data, 'STN-102');
  const third = caseByNumber(data, 'STN-103');
  assert.equal(first.initial.amount.value, 120000000);
  assert.equal(first.initial.delivery.value, '2026-04-15');
  assert.equal(first.proposals[0].fields.amount.value, 145000000);
  assert.equal(first.proposals[0].fields.delivery.value, '2026-05-10');
  assert.equal(second.proposals[0].fields.delivery.value, '2026-03-27');
  assert.equal(second.current.amount.value, 84000000);
  assert.equal(second.current.delivery.value, '2026-03-20');
  assert.equal(third.current.amount.state, 'missing');
  assert.match(third.current.amount.sources[0].quote, /спецификацией/);
  assert.deepEqual(data.contracts.filter(row => row.current.delivery.value < '2026-04-01').map(row => row.number), ['STN-102']);
});

test('смещения и цитаты совпадают с декодированным оригиналом, включая CRLF', () => {
  const result = analyse([...originalInputs, base]);
  for (const contract of result.contracts) {
    const fields = [...Object.values(contract.initial), ...Object.values(contract.current),
      ...contract.proposals.flatMap(proposal => Object.values(proposal.fields))];
    const sources = [...fields.flatMap(field => field.sources), contract.supplierSource, contract.numberSource];
    for (const source of sources) {
      const doc = result.documents.find(item => item.id === source.documentId);
      assert.equal(doc.text.slice(source.start, source.end), source.quote);
      assert.equal(doc.paragraphs.find(item => item.id === source.id).quote, source.quote);
      assert.equal(source.filename, doc.name);
    }
  }
});

test('переименование и перестановка входов сохраняют значения и историю', () => {
  const names = ['m.txt', '2.txt', 'a.txt', '1.txt', 'x.txt', 'b.txt'];
  const data = analyse(originalInputs.map((doc, index) => input(names[index], doc.text)).reverse());
  assert.deepEqual(values(data), values(analyse(originalInputs)));
  assert.equal(caseByNumber(data, 'STN-101').history.amount[0].date, '2026-03-01');
  assert.equal(caseByNumber(data, 'STN-101').current.amount.sources[0].filename, '2.txt');
});

test('новый номер, новый поставщик, рубли с копейками и дата словами', () => {
  assert.deepEqual(values(analyse([base])), [['MK-415', 'АО «Маяк»', 92000050, '2026-03-21']]);
});

test('правка суммы и срока в документе пересчитывает вывод', () => {
  const edited = input('independent.txt', baseText.replace('920 000,50', '913 020,01').replace('21 марта 2026', '2026-04-23'));
  assert.deepEqual(values(analyse([edited])), [['MK-415', 'АО «Маяк»', 91302001, '2026-04-23']]);
});

test('подписанное частичное изменение сохраняет другое поле', () => {
  const row = analyse([base, amendment()]).contracts[0];
  assert.equal(row.current.amount.value, 95000000);
  assert.equal(row.current.delivery.value, '2026-03-21');
  assert.equal(row.history.amount[0].before.value, 92000050);
  assert.equal(row.history.delivery.length, 0);
});

test('будущее соглашение исключается до даты действия и включается в сам день', () => {
  const future = amendment({ effective: '25.03.2026' });
  assert.equal(analyse([base, future], '2026-03-24').contracts[0].current.amount.value, 92000050);
  const result = analyse([base, future], '2026-03-25');
  assert.equal(result.contracts[0].current.amount.value, 95000000);
  assert.equal(result.documents.find(doc => doc.id === future.id).processing, 'applied');
});

test('при выборе даты до исходного подписанного соглашения видны исходные условия', () => {
  const row = caseByNumber(analyse(originalInputs, '2026-02-28'), 'STN-101');
  assert.equal(row.current.amount.value, 120000000);
  assert.equal(row.current.delivery.value, '2026-04-15');
  assert.equal(row.proposals.length, 0);
});

test('последовательность трёх соглашений строится по дате действия отдельно для полей', () => {
  const first = amendment({ name: 'z.txt' });
  const second = amendment({ number: 2, name: 'a.txt', effective: '06.03.2026', terms: 'Срок поставки изменён на 04.04.2026.' });
  const third = amendment({ number: 3, name: 'c.txt', effective: '08.03.2026', terms: 'Стоимость договора составляет 1 002 005 рублей.' });
  const row = analyse([second, third, base, first]).contracts[0];
  assert.equal(row.current.amount.value, 100200500);
  assert.equal(row.current.delivery.value, '2026-04-04');
  assert.deepEqual(row.history.amount.map(change => [change.date, change.before.value, change.after.value]),
    [['2026-03-05', 92000050, 95000000], ['2026-03-08', 95000000, 100200500]]);
});

test('соглашения с одной датой и разными значениями дают конфликт', () => {
  const conflicting = amendment({ name: 'later-name.txt', number: 9, terms: 'Сумма договора составляет 777 000 рублей.' });
  const row = analyse([base, amendment(), conflicting]).contracts[0];
  assert.equal(row.current.amount.state, 'review');
  assert.equal(row.current.amount.value, null);
  assert.equal(row.current.amount.candidates.length, 2);
  assert.equal(row.current.delivery.state, 'known');
});

test('одинаковое условие у соглашений одной даты сохраняет все основания', () => {
  const same = amendment({ name: 'same.txt', number: 9 });
  const row = analyse([base, amendment(), same]).contracts[0];
  assert.equal(row.current.amount.state, 'known');
  assert.equal(row.current.amount.sources.length, 2);
});

test('противоречащие значения в одном основном договоре требуют проверки', () => {
  const multiple = input('several.txt', baseText + '\r\n2.2. Цена договора составляет 900 000 руб.');
  assert.equal(analyse([multiple]).contracts[0].current.amount.state, 'review');
});

test('две версии основного договора не выбираются по названию файла', () => {
  const alternate = input('alt.txt', baseText.replace('920 000,50', '910 000'));
  const row = analyse([alternate, base]).contracts[0];
  assert.equal(row.current.amount.state, 'review');
  assert.match(row.issues[0], /несколько/);
});

test('отрицание подписания оставляет условие в предложениях', () => {
  const row = analyse([base, amendment({ signing: 'не подписано обеими сторонами' })]).contracts[0];
  assert.equal(row.current.amount.value, 92000050);
  assert.equal(row.proposals[0].fields.amount.value, 95000000);
});

test('будущее или условное подписание не меняет цену договора', () => {
  const next = amendment({ signing: 'будет подписано обеими сторонами' });
  assert.equal(analyse([base, next]).contracts[0].current.amount.value, 92000050);
  assert.equal(extractDocument(next).type, 'unsigned');
  const conditional = amendment({ signing: 'если подписано обеими сторонами' });
  assert.equal(analyse([base, conditional]).contracts[0].current.amount.state, 'review');
});

test('неясный статус или отсутствующая дата действия требуют проверки затронутого поля', () => {
  for (const doc of [amendment({ signing: 'подписано' }), amendment({ effective: '' })]) {
    const row = analyse([base, doc]).contracts[0];
    assert.equal(row.current.amount.state, 'review');
    assert.equal(row.current.delivery.state, 'known');
  }
});

test('формулировка с даты подписания использует подтверждённую дату', () => {
  const data = analyse([base, amendment({ effective: 'с даты подписания обеими сторонами' })]);
  assert.equal(data.contracts[0].history.amount[0].date, '2026-03-02');
});

test('не применяет соглашение до указанного подписания или при конфликте дат', () => {
  const doc = amendment({ signing: 'подписано обеими сторонами 12.03.2026' });
  assert.equal(analyse([base, doc]).contracts[0].current.amount.value, 92000050);
  assert.equal(analyse([base, doc], '2026-03-12').contracts[0].current.amount.state, 'review');
});

test('отсутствующий договор, чужая сторона и несколько ссылок требуют проверки', () => {
  const orphan = amendment({ ref: 'OR-77' });
  assert.equal(analyse([orphan]).documents[0].processing, 'review');
  assert.equal(analyse([base, orphan]).contracts[0].documents.length, 0);
  const mismatch = analyse([base, amendment({ supplier: 'ООО «Другая сторона»' })]).contracts[0];
  assert.equal(mismatch.current.amount.value, 92000050);
  assert.match(mismatch.issues[0], /расходится/);
  const ambiguous = amendment({ terms: 'Новая сумма договора — 999 000 рублей по договору OR-77.' });
  assert.equal(analyse([base, ambiguous]).contracts[0].documents[0].status, 'review');
});

test('дубликаты дают уведомление и не участвуют в разрешении', () => {
  const duplicate = input('copy.txt', baseText.replace(/\r\n/g, '\n'));
  const result = analyse([base, duplicate]);
  assert.equal(result.documents.length, 1);
  assert.equal(result.contracts[0].current.amount.state, 'known');
  assert.match(result.issues[0].message, /Дубликат/);
});

test('валидирует абсолютные даты, сохраняет исходные позиции и пропускает несуществующие даты', () => {
  assert.equal(validDate('2026-02-29'), false);
  assert.equal(validDate('2028-02-29'), true);
  assert.deepEqual(dates('до 31.02.2026, затем 3 апреля 2026').map(x => x.value), ['2026-04-03']);
});

test('принимает UTF-8 BOM, UTF-16 с BOM и типичные русские однобайтные кодировки', () => {
  const label = 'Договор поставки';
  assert.equal(readUpload('utf8.txt', Buffer.from('\ufeff' + label)).text, label);
  assert.equal(readUpload('utf16.txt', Buffer.concat([Buffer.from([255, 254]), Buffer.from(label, 'utf16le')])).text, label);
  for (const encoding of ['windows-1251', 'ibm866', 'koi8-r']) {
    const alphabet = [...new TextDecoder(encoding).decode(Uint8Array.from({ length: 256 }, (_, i) => i))];
    const encoded = Buffer.from([...label].map(letter => alphabet.indexOf(letter)));
    const decoded = readUpload('legacy.txt', encoded);
    assert.equal(decoded.text, label);
    assert.equal(decoded.encoding, encoding);
  }
});

test('отклоняет пустой текст, повреждённый файл, пути, расширение и превышение размера', () => {
  assert.throws(() => readUpload('empty.txt', Buffer.alloc(0)), /пуст/);
  assert.throws(() => input('whitespace.txt', '\n \t'), /пуст/);
  assert.throws(() => readUpload('broken.txt', Buffer.from([0xef, 0xbb, 0xbf, 0xff])), /поврежд/);
  assert.throws(() => input('../bad.txt', baseText), /имя/);
  assert.throws(() => input('bad.docx', baseText), /TXT/);
  assert.throws(() => readUpload('huge.txt', Buffer.alloc(1024 * 1024 + 1)), /МиБ/);
});
