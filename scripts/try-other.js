import 'dotenv/config';
import { buildPayload } from '../src/sheets.js';
import { emptyRecord } from '../src/llm.js';
import { STATUS_OTHER, STATUS_CHECK } from '../src/parser.js';

async function post(record, text) {
  const payload = buildPayload(record, {
    chat: 'тест (цвета)',
    sender: 'Тест',
    receivedAt: new Date().toLocaleString('ru-RU'),
    text,
  });
  const res = await fetch(process.env.SHEETS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: process.env.SHEETS_TOKEN, record: payload }),
  });
  console.log(await res.text());
}

await post(emptyRecord('other', STATUS_OTHER), 'Ребят, замена маркера в кабинете 5 не нужна');
await post(emptyRecord('check', STATUS_CHECK), 'Нужна замена завтра утром, кто может?');
