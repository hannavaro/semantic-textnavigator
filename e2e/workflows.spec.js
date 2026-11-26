import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const fixture = name => readFile(new URL('../fixtures/' + name, import.meta.url));
const row = (page, number) => page.getByRole('row').filter({ has: page.getByRole('button', { name: number, exact: true }) });
const payload = (name, content) => ({ name, buffer: Buffer.from(content), mimeType: 'text/plain' });
const sample = [
  'ДОГОВОР ПОСТАВКИ № DEMO-412', 'Дата: 01.02.2026', '', 'Поставщик: ООО «Кварц».', '',
  '1. Общая стоимость договора составляет 910 050,55 ₽.', '',
  '2. Срок поставки — 11.04.2026.',
].join('\n');

const diagnostics = new WeakMap();
test.beforeEach(async ({ page }) => {
  const faults = [];
  diagnostics.set(page, faults);
  page.on('pageerror', error => faults.push(error.message));
  page.on('console', message => { if (message.type() === 'error') faults.push(message.text()); });
  page.on('response', response => { if (response.status() >= 400) faults.push(response.status() + ' ' + response.url()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Добавьте документы' })).toBeVisible();
});
test.afterEach(async ({ page }) => {
  expect(diagnostics.get(page)).toEqual([]);
});

async function loadDemo(page) {
  await page.getByRole('button', { name: 'Учебный комплект', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Действующие договоры' })).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(4);
}

async function openUpload(page) {
  await page.locator('#open-upload').click();
  await expect(page.getByRole('dialog', { name: 'Комплект документов' })).toBeVisible();
}

async function applyFiles(page) {
  await page.getByRole('button', { name: 'Применить комплект' }).click();
  await expect(page.locator('#upload-dialog')).toBeHidden();
}

test('реестр, поиск, поставщик, статус и сортировка срока', async ({ page }) => {
  await loadDemo(page);
  await expect(row(page, 'STN-101')).toContainText('1 380 000 ₽');
  await expect(row(page, 'STN-102')).toContainText('840 000 ₽');
  await expect(row(page, 'STN-103')).toContainText('Нет данных');
  await page.getByRole('searchbox').fill('вектор');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(row(page, 'STN-101')).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить' }).click();
  await page.getByLabel('Поставщик', { exact: true }).selectOption('ООО «ПромСнаб Сервис»');
  await expect(row(page, 'STN-103')).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Сбросить' }).click();
  await page.getByLabel('Статус проверки').selectOption('missing');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(row(page, 'STN-103')).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить' }).click();
  await page.getByLabel('Статус проверки').selectOption('proposal');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: 'Сбросить' }).click();
  const heading = page.getByRole('button', { name: 'Срок поставки', exact: true });
  await heading.click();
  await expect(page.locator('tbody tr').first()).toContainText('STN-102');
  await heading.click();
  await expect(page.locator('tbody tr').last()).toContainText('STN-102');
  await page.getByLabel('Поставка до даты').fill('2026-04-01');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(row(page, 'STN-102')).toBeVisible();
});

test('таблица открывает точный источник, карточка показывает историю и проект', async ({ page }) => {
  await loadDemo(page);
  await row(page, 'STN-101').getByRole('button', { name: 'Источник: Срок поставки' }).click();
  const source = page.locator('#source-dialog');
  await expect(source.getByRole('heading')).toHaveText('02_amendment_signed.txt');
  const original = (await fixture('02_amendment_signed.txt')).toString('utf8');
  const quoted = original.split(/\r?\n/).find(line => line.startsWith('2. Пункт 3.1')).trim();
  await expect(source.locator('mark')).toHaveText(quoted);
  await expect(source.getByText(/Абзац \d+ · Символы/)).toBeVisible();
  await source.getByRole('button', { name: 'Закрыть' }).click();
  await row(page, 'STN-101').getByRole('button', { name: 'STN-101', exact: true }).click();
  const contract = page.getByRole('dialog', { name: 'Договор STN-101' });
  await expect(contract.getByRole('heading', { name: 'История изменений' })).toBeVisible();
  await expect(contract.getByText('1 200 000 ₽', { exact: true }).first()).toBeVisible();
  await expect(contract.getByText('1 450 000 ₽')).toBeVisible();
  await expect(contract.getByText('10.05.2026')).toBeVisible();
  await contract.getByRole('button', { name: '06_amendment_draft.txt' }).first().click();
  await expect(source.getByText('Проект соглашения', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(contract).toBeVisible();
});

test('четыре вопроса со ссылкой на источник и предупреждением о переносе', async ({ page }) => {
  await loadDemo(page);
  await page.getByRole('link', { name: 'Быстрые запросы' }).click();
  const button = page.getByRole('button', { name: 'Выполнить запрос' });
  const answer = page.locator('.query-result');
  await button.click();
  await expect(answer).toContainText('30.04.2026');
  await expect(answer.getByRole('button', { name: 'Источник: 02_amendment_signed.txt' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Договор', exact: true }).selectOption('STN-102');
  await page.getByRole('combobox', { name: 'Условие', exact: true }).selectOption('amount');
  await button.click();
  await expect(answer).toContainText('840 000 ₽');
  await page.getByRole('combobox', { name: 'Договор', exact: true }).selectOption('STN-103');
  await button.click();
  await expect(answer).toContainText('Нет данных');
  await answer.getByRole('button', { name: 'Источник: 04_contract.txt' }).click();
  const source = page.locator('#source-dialog');
  await expect(source.locator('mark')).toContainText('Общая стоимость определяется спецификацией');
  await source.getByRole('button', { name: 'Закрыть' }).click();
  await page.getByRole('combobox', { name: 'Запрос', exact: true }).selectOption('before');
  await page.getByLabel('Поставка раньше').fill('2026-04-01');
  await button.click();
  await expect(answer).toContainText('STN-102');
  await expect(answer).toContainText('20.03.2026');
  await expect(answer).toContainText('27.03.2026');
  await expect(answer).toContainText('Несогласовано');
  await expect(answer).not.toContainText('STN-101');
  await expect(answer).not.toContainText('STN-103');
});

test('изменение даты проверки скрывает будущие изменения и возвращает их обратно', async ({ page }) => {
  await loadDemo(page);
  const date = page.getByLabel('Дата проверки');
  await date.fill('2026-02-28');
  await expect(row(page, 'STN-101')).toContainText('1 200 000 ₽');
  await expect(row(page, 'STN-101')).toContainText('15.04.2026');
  await page.getByRole('link', { name: /Документы/ }).click();
  const am = page.getByRole('row').filter({ hasText: '02_amendment_signed.txt' });
  await expect(am).toContainText('Позже даты проверки');
  await date.fill('2026-03-10');
  await expect(am).toContainText('Применено');
});

test('файловый диалог, замена по имени, удаление и очищение комплекта', async ({ page }) => {
  await openUpload(page);
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Перетащите TXT/ }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles([
    payload('my-agreement.txt', sample),
    payload('other.txt', sample.replace('DEMO-412', 'DEMO-413').replace('Кварц', 'Алмаз')),
  ]);
  await expect(page.locator('#queue')).toContainText('my-agreement.txt');
  await expect(page.locator('#queue')).toContainText(/\d+\sБ/);
  await applyFiles(page);
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(row(page, 'DEMO-412')).toContainText('910 050,55 ₽');
  await openUpload(page);
  await page.locator('#file-input').setInputFiles(payload('my-agreement.txt', sample.replace('910 050,55', '965 000')));
  await page.getByRole('button', { name: 'Удалить other.txt' }).click();
  await applyFiles(page);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(row(page, 'DEMO-412')).toContainText('965 000 ₽');
  await openUpload(page);
  await page.getByRole('button', { name: 'Очистить набор' }).click();
  await applyFiles(page);
  await expect(page.getByRole('heading', { name: 'Добавьте документы' })).toBeVisible();
});

test('drag-and-drop и сообщения о неправильном расширении, пустом и повреждённом TXT', async ({ page }) => {
  await openUpload(page);
  const data = await page.evaluateHandle(text => {
    const data = new DataTransfer();
    data.items.add(new File([text], 'dragged.txt', { type: 'text/plain' }));
    data.items.add(new File(['content'], 'wrong.pdf', { type: 'application/pdf' }));
    data.items.add(new File([], 'empty.txt', { type: 'text/plain' }));
    data.items.add(new File([new Uint8Array([0xef, 0xbb, 0xbf, 0xff])], 'broken.txt', { type: 'text/plain' }));
    return data;
  }, sample);
  await page.locator('#drop-area').dispatchEvent('dragenter', { dataTransfer: data });
  await expect(page.locator('#drop-area')).toHaveClass(/drag-active/);
  await page.locator('#drop-area').dispatchEvent('drop', { dataTransfer: data });
  await expect(page.locator('#upload-feedback')).toContainText('Поддерживаются только файлы TXT.');
  await expect(page.locator('#upload-feedback')).toContainText('Файл пуст.');
  await applyFiles(page);
  await expect(row(page, 'DEMO-412')).toBeVisible();
  await expect(page.locator('#notice')).toContainText('broken.txt');
  await expect(page.locator('#notice')).toContainText('повреждённый текст');
});

test('документ без договора доступен для просмотра как исходный текст', async ({ page }) => {
  await openUpload(page);
  await page.locator('#file-input').setInputFiles(payload('single.txt', (await fixture('02_amendment_signed.txt')).toString('utf8') + '\n<b>Архив</b>'));
  await applyFiles(page);
  await expect(page.getByRole('heading', { name: 'Договоры не найдены' })).toBeVisible();
  await page.getByRole('link', { name: 'Открыть документы' }).click();
  await expect(page.getByRole('table')).toContainText('Основной договор для указанного номера не загружен.');
  await page.getByRole('button', { name: 'single.txt' }).click();
  const source = page.locator('#source-dialog');
  await expect(source).toContainText('<b>Архив</b>');
  await expect(source.locator('.original-text b')).toHaveCount(0);
});

test('длинный источник действительно прокручивается к точному абзацу', async ({ page }) => {
  const [top, bottom] = sample.split('\n2. ');
  const long = top + '\n' + Array.from({ length: 120 }, (_, i) => '\nСлужебное примечание ' + (i + 1) + '.').join('\n') + '\n\n2. ' + bottom;
  await openUpload(page);
  await page.locator('#file-input').setInputFiles(payload('long.txt', long));
  await applyFiles(page);
  await row(page, 'DEMO-412').getByRole('button', { name: 'Источник: Срок поставки' }).click();
  const mark = page.locator('#source-dialog mark');
  await expect(mark).toHaveText('2. Срок поставки — 11.04.2026.');
  await expect(mark).toBeInViewport();
  await expect.poll(() => page.locator('#source-content').evaluate(el => el.scrollTop)).toBeGreaterThan(100);
});

test('новая сессия не видит документы текущей', async ({ page, browser, baseURL }) => {
  await loadDemo(page);
  const different = await browser.newContext({ baseURL });
  try {
    const separate = await different.newPage();
    await separate.goto('/');
    await expect(separate.getByRole('heading', { name: 'Добавьте документы' })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(3);
  } finally {
    await different.close();
  }
});

for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [390, 844]]) {
  test('реестр помещается на экране ' + width + '×' + height + ', скриншот', async ({ page }) => {
    await page.setViewportSize({ width, height });
    await loadDemo(page);
    const geometry = await page.evaluate(() => {
      const action = document.querySelector('#open-upload').getBoundingClientRect();
      const table = document.querySelector('.table-scroll');
      return { documentWidth: document.documentElement.scrollWidth, actionRight: action.right,
        tableWidth: table.clientWidth, tableContent: table.scrollWidth };
    });
    expect(geometry.documentWidth).toBeLessThanOrEqual(width);
    expect(geometry.actionRight).toBeLessThanOrEqual(width);
    expect(geometry.tableContent).toBeLessThanOrEqual(geometry.tableWidth + 1);
    if (width === 390) {
      await expect(row(page, 'STN-101').getByText('30.04.2026')).toBeInViewport();
      await page.getByRole('combobox', { name: 'Сортировка договоров' }).selectOption('delivery:1');
      await expect(page.locator('tbody tr').first()).toContainText('STN-102');
      await page.getByRole('combobox', { name: 'Сортировка договоров' }).selectOption('number:1');
    }
    if (process.env.STN_SCREENSHOTS === '1') await page.screenshot({ path: 'docs/screenshots/registry-' + width + '.png' });
  });
}

test('скриншоты карточки и первоисточника', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemo(page);
  await row(page, 'STN-101').getByRole('button', { name: 'STN-101', exact: true }).click();
  await expect(page.locator('#contract-content')).toContainText('История изменений');
  if (process.env.STN_SCREENSHOTS === '1') await page.screenshot({ path: 'docs/screenshots/contract-1440.png' });
  await page.locator('#contract-content .conditions').getByRole('button', { name: 'Источник: 02_amendment_signed.txt' }).first().click();
  await expect(page.locator('#source-content mark')).toContainText('Общая стоимость поставки');
  if (process.env.STN_SCREENSHOTS === '1') await page.screenshot({ path: 'docs/screenshots/source-1440.png' });
});
