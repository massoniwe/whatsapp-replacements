import fs from 'node:fs';
import path from 'node:path';
import { alfaEnabled } from './alfa.js';
import { buildSubstituteMessage } from './substitutes.js';
import { sendTelegram, telegramEnabled } from './telegram.js';

const FILE = path.resolve('data', 'notified.json');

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

export async function notifySubstitutes(record, chat, log) {
  if (record.type !== 'needed' || !telegramEnabled() || !alfaEnabled()) return;
  if (!record.date || !record.time) {
    log.info('Подбор замены пропущен: в заявке нет даты или времени');
    return;
  }
  const sent = load();
  if (record.key && sent.has(record.key)) return;
  try {
    const text = await buildSubstituteMessage(record, { chat });
    if (!text) return;
    await sendTelegram(text);
    if (record.key) {
      sent.add(record.key);
      save(sent);
    }
    log.info('Варианты замены отправлены в Telegram');
  } catch (e) {
    log.error(`Подбор замены не удался: ${e.message}`);
  }
}
