import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { analyse } from './lib/resolve.js';
import { validDate } from './lib/text.js';
import { InputError, readUpload } from './lib/upload.js';
import { DEFAULT_DATE, LIMITS } from './public/config.js';

const web = new URL('./public/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const files = new Map(Object.entries({
  '/': ['index.html', 'text/html'],
  '/styles.css': ['styles.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/ui.js': ['ui.js', 'text/javascript'],
  '/config.js': ['config.js', 'text/javascript'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
}));
const demoFiles = (await readdir(fixtures)).filter(name => /^[\w.-]+\.txt$/i.test(name)).sort();
const bodyLimit = LIMITS.totalBytes + 64 * 1024;
const drainLimit = bodyLimit + 2 * LIMITS.fileBytes;

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=UTF-8' });
  response.end(JSON.stringify(value));
}

async function upload(request, rawType) {
  if (!/^multipart\/form-data;\s*boundary=/i.test(rawType)) {
    throw new InputError('Ожидается запрос multipart/form-data.', 415);
  }
  const declared = Number(request.headers['content-length']);
  if (declared > drainLimit) {
    throw new InputError('Размер комплекта превышает 8 МиБ.', 413);
  }
  const chunks = [];
  let byteCount = 0;
  let tooLarge = declared > bodyLimit;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    byteCount += chunk.length;
    if (byteCount > drainLimit) throw new InputError('Размер комплекта превышает 8 МиБ.', 413);
    if (byteCount > bodyLimit) tooLarge = true;
    if (tooLarge) chunks.length = 0;
    else chunks.push(chunk);
  }
  if (tooLarge) throw new InputError('Размер комплекта превышает 8 МиБ.', 413);
  try {
    return await new Response(Buffer.concat(chunks, byteCount), { headers: { 'Content-Type': rawType } }).formData();
  } catch {
    throw new InputError('Не удалось прочитать загружаемые данные.');
  }
}

const server = createServer({ maxHeaderSize: 8192, requestTimeout: 30_000, headersTimeout: 10_000 }, async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  response.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname;
    if (request.method === 'GET' && path === '/health') return json(response, 200, { status: 'ok' });
    if (request.method === 'GET' && path === '/api/demo') return json(response, 200, { files: demoFiles });
    if (request.method === 'GET' && path.startsWith('/api/demo/')) {
      const name = path.slice('/api/demo/'.length);
      if (!demoFiles.includes(name)) return json(response, 404, { error: 'Учебный файл не найден.' });
      const content = await readFile(new URL(name, fixtures));
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      return response.end(content);
    }
    if (request.method === 'GET' && files.has(path)) {
      const [name, type] = files.get(path);
      const content = await readFile(new URL(name, web));
      response.writeHead(200, { 'Content-Type': type + '; charset=UTF-8' });
      return response.end(content);
    }
    if (path === '/api/analyse') {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return json(response, 405, { error: 'Используйте POST для анализа документов.' });
      }
      if (request.headers['sec-fetch-site'] === 'cross-site') throw new InputError('Сторонний запрос отклонён.', 403);
      const form = await upload(request, request.headers['content-type'] ?? '');
      const asOf = form.get('asOf') ?? DEFAULT_DATE;
      if (!validDate(asOf)) throw new InputError('Укажите корректную дату проверки.');
      const items = form.getAll('files');
      if (items.length > LIMITS.files) throw new InputError('В комплект можно добавить до 30 файлов.', 413);
      const total = items.reduce((sum, item) => sum + (item instanceof File ? item.size : 0), 0);
      if (total > LIMITS.totalBytes) throw new InputError('Размер комплекта превышает 8 МиБ.', 413);
      const inputs = [];
      const rejected = [];
      for (const item of items) {
        if (!(item instanceof File)) throw new InputError('Некорректное поле файла.');
        try {
          inputs.push(readUpload(item.name, Buffer.from(await item.arrayBuffer())));
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
          rejected.push({ filename: item.name, message: error.message });
        }
      }
      const result = analyse(inputs, asOf);
      return json(response, 200, { ...result, issues: [...rejected, ...result.issues] });
    }
    return json(response, 404, { error: 'Страница не найдена.' });
  } catch (error) {
    if (response.headersSent) return response.destroy();
    if (error instanceof InputError) {
      if (!request.complete) response.setHeader('Connection', 'close');
      return json(response, error.status, { error: error.message });
    }
    console.error('Request failed:', error.code ?? error.name);
    return json(response, 500, { error: 'Обработка прервана. Попробуйте повторить запрос.' });
  }
});

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 8080);
server.listen(port, host, () => console.log('Semantic TextNavigator http://' + host + ':' + server.address().port));
