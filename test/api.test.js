import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LIMITS } from '../public/config.js';

let child;
let baseUrl;
const project = new URL('../', import.meta.url);

test.before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL('server.js', project))], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  baseUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('HTTP-сервер не запустился.')), 5000);
    child.once('error', reject);
    child.once('exit', code => { if (!baseUrl) reject(new Error('Сервер завершился с кодом ' + code)); });
    child.stdout.on('data', chunk => {
      const url = chunk.toString('utf8').match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) {
        clearTimeout(timeout);
        resolve(url);
      }
    });
  });
});

test.after(() => child?.kill());

function append(form, name, bytes) {
  form.append('files', new Blob([bytes], { type: 'text/plain' }), name);
}

function post(form, options = {}) {
  return fetch(baseUrl + '/api/analyse', { method: 'POST', body: form, ...options });
}

test('health, статические файлы и байты учебных документов', async () => {
  const health = await fetch(baseUrl + '/health');
  assert.deepEqual(await health.json(), { status: 'ok' });
  const html = await fetch(baseUrl + '/');
  assert.match(html.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await html.text(), /Semantic TextNavigator/);
  const catalog = await fetch(baseUrl + '/api/demo').then(response => response.json());
  assert.equal(catalog.files.length, 6);
  for (const name of catalog.files) {
    const file = await fetch(baseUrl + '/api/demo/' + encodeURIComponent(name));
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), await readFile(new URL('fixtures/' + name, project)));
  }
  assert.equal((await fetch(baseUrl + '/api/demo/nonexistent.txt')).status, 404);
});

test('POST сохраняет русское имя и возвращает отдельно ошибку файла', async () => {
  const form = new FormData();
  const filename = 'Договор № 1.txt';
  append(form, filename, await readFile(new URL('fixtures/01_contract.txt', project)));
  append(form, 'empty.txt', '');
  const response = await post(form);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json();
  assert.equal(result.contracts[0].current.amount.value, 120000000);
  assert.equal(result.contracts[0].current.amount.sources[0].filename, filename);
  assert.equal(result.documents.length, 1);
  assert.equal(result.issues[0].filename, 'empty.txt');
});

test('API отклоняет неправильную дату, метод и формат', async () => {
  const invalidDate = new FormData();
  invalidDate.append('asOf', '2026-02-30');
  assert.equal((await post(invalidDate)).status, 400);
  assert.equal((await post('text')).status, 415);
  const disallowed = await fetch(baseUrl + '/api/analyse');
  assert.equal(disallowed.status, 405);
  assert.equal(disallowed.headers.get('allow'), 'POST');
});

test('проверяет размер отдельного файла, всего тела и количество файлов', async () => {
  const huge = new FormData();
  append(huge, 'large.txt', Buffer.alloc(LIMITS.fileBytes + 1, 'a'));
  const fileResult = await post(huge).then(response => response.json());
  assert.match(fileResult.issues[0].message, /1 МиБ/);
  const tooMany = new FormData();
  for (let i = 0; i <= LIMITS.files; i++) append(tooMany, 'file-' + i + '.txt', 'Text');
  assert.equal((await post(tooMany)).status, 413);
  const total = new FormData();
  for (let i = 0; i < 9; i++) append(total, 'file-' + i + '.txt', Buffer.alloc(LIMITS.fileBytes, 'a'));
  assert.equal((await post(total)).status, 413);
});

test('параллельные запросы не разделяют комплект документов', async () => {
  const first = new FormData();
  const second = new FormData();
  append(first, 'one.txt', await readFile(new URL('fixtures/01_contract.txt', project)));
  append(second, 'two.txt', await readFile(new URL('fixtures/03_contract.txt', project)));
  const results = await Promise.all([post(first), post(second)].map(async response => (await response).json()));
  assert.deepEqual(results.map(result => result.contracts.map(contract => contract.number)), [['STN-101'], ['STN-102']]);
});
