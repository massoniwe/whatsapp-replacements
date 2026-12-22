// Повторно отправляет варианты замены для открытых заявок, по которым в Telegram ещё ничего не уходило.
import 'dotenv/config';
import { listOpen } from '../src/open.js';
import { notifySubstitutes, wasNotified } from '../src/notify.js';

const log = {
  info: (m) => console.log(m),
  warn: (m) => console.log('WARN', m),
  error: (m) => console.log('ERROR', m),
};

const today = new Date().toISOString().slice(0, 10);
const iso = (d) => d.split('.').reverse().join('-');

for (const record of listOpen()) {
  if (record.type !== 'needed' || wasNotified(record)) continue;
  if (!record.date || iso(record.date) < today) continue;
  console.log('->', record.trainer || '(без тренера)', record.date, record.time, record.branch);
  await notifySubstitutes(record, 'повторная отправка', log);
}
