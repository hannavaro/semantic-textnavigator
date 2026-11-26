import { createHash } from 'node:crypto';
import { LIMITS } from '../public/config.js';

const ALPHABET = /[А-ЯЁа-яё]/g;
const WORDS = /договор|соглашени|постав|подпис|стоимост|покупател|срок|рубл|содерж|документ|текст|привет/gi;
const COMMON = /ст|но|то|ен|на|ов|ни|ра|во|ко|ро|по|ре|ос|ли|ал|ер|те|ет|пр|ис|не|ел/gi;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/u;

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function assertText(text) {
  if (CONTROL.test(text)) throw new InputError('Файл содержит двоичные данные или повреждённый текст.');
  if (!text.trim()) throw new InputError('Файл пуст.');
  return text;
}

function encodingScore(text) {
  if (CONTROL.test(text)) return -1000;
  return (text.match(WORDS)?.length ?? 0) * 15 + (text.match(COMMON)?.length ?? 0)
    - (text.match(/[а-яё][А-ЯЁ]/g)?.length ?? 0) * 5 - (text.match(/[┐-╿]/g)?.length ?? 0) * 8;
}

export function decode(bytes) {
  let encoding = 'utf-8';
  const [first, second, third] = bytes;
  if (first === 0xff && second === 0xfe) encoding = 'utf-16le';
  if (first === 0xfe && second === 0xff) encoding = 'utf-16be';
  try {
    return { text: assertText(new TextDecoder(encoding, { fatal: true }).decode(bytes)), encoding };
  } catch (error) {
    if (error instanceof InputError) throw error;
    if (encoding !== 'utf-8' || first === 0xef && second === 0xbb && third === 0xbf) {
      throw new InputError('Файл содержит повреждённый текст в объявленной кодировке.');
    }
  }
  const alternatives = ['windows-1251', 'ibm866', 'koi8-r'].map(label => {
    const text = new TextDecoder(label).decode(bytes);
    return { text, encoding: label, score: encodingScore(text) };
  }).sort((a, b) => b.score - a.score);
  const best = alternatives[0];
  if (best.score < 2 || best.score === alternatives[1].score || (best.text.match(ALPHABET)?.length ?? 0) < 3) {
    throw new InputError('Кодировку не удалось определить. Сохраните документ в UTF-8.');
  }
  return { text: assertText(best.text), encoding: best.encoding };
}

export function readUpload(name, bytes) {
  if (typeof name !== 'string' || !name.trim() || /[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name) || name.length > 180) {
    throw new InputError('Недопустимое имя файла.');
  }
  if (!/\.txt$/i.test(name)) throw new InputError('Поддерживаются только файлы TXT.');
  if (!bytes.length) throw new InputError('Файл пуст.');
  if (bytes.length > LIMITS.fileBytes) throw new InputError('Файл больше 1 МиБ.', 413);
  const data = decode(bytes);
  const id = createHash('sha256').update(name).update('\0').update(bytes).digest('hex').slice(0, 24);
  return { id, name, size: bytes.length, ...data };
}
