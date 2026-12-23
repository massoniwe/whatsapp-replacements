import fs from 'node:fs';
import path from 'node:path';
import { alfaEnabled } from './alfa.js';
import { describeError } from './http.js';
import { buildSubstituteMessage, findSubstitutes } from './substitutes.js';
import { saveSuggestions } from './suggestions-cache.js';
import { sendTelegram, telegramEnabled } from './telegram.js';

const FILE = path.resolve('data', 'notified.json');
const ATTEMPTS = 3;

function load() {
  try {
    return new Set(JSON.parse(fs.readFileSync(FILE, 'utf8')));
  } catch {
    return new Set();
  }
}

function save(set) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify([...set].slice(-500)));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function wasNotified(record) {
  return Boolean(record.key && load().has(record.key));
}

export async function notifySubstitutes(record, chat, log) {
  if (record.type !== 'needed' || !telegramEnabled() || !alfaEnabled()) return;
  if (!record.date || !record.time) {
    log.info('Подбор замены пропущен: в заявке нет даты или времени');
    return;
  }
  if (wasNotified(record)) return;

  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const result = await findSubstitutes(record);
      saveSuggestions(record, result);
      const text = await buildSubstituteMessage(record, { chat }, result);
      if (!text) return;
      await sendTelegram(text);
      if (record.key) {
        const sent = load();
        sent.add(record.key);
        save(sent);
      }
      log.info('Варианты замены отправлены в Telegram');
      return;
    } catch (e) {
      lastError = e;
      log.warn(`Подбор замены, попытка ${attempt}/${ATTEMPTS}: ${describeError(e)}`);
      if (attempt < ATTEMPTS) await wait(10_000 * attempt);
    }
  }

  log.error(`Подбор замены не удался: ${describeError(lastError)}`);
  try {
    await sendTelegram(
      [
        'Пришла заявка на замену, но подобрать варианты не получилось.',
        `${record.trainer || 'тренер не указан'}, ${record.date}, ${record.time}${record.branch ? `, ${record.branch}` : ''}`,
        chat ? `Чат: ${chat}` : '',
        `Причина: ${describeError(lastError)}`,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  } catch (e) {
    log.error(`И сообщение об ошибке отправить не удалось: ${describeError(e)}`);
  }
}
