import 'dotenv/config';
import { parseMessage } from '../src/parser.js';
import { buildPayload } from '../src/sheets.js';

const needed = `Нужна замена
Тренер: Иванова Анна
Дата; 24.12.2026
Филлиал: Мангилик ел
Предмет: физика ент
Причина :  сессия
Группа
Ро физ ент 14;30-20:30`;

const found = `Замена:
Тренер: Иванова Анна
Заменяющий тренер: Петров Пётр Петрович
Дата; 24.12.2026
Филлиал: Мангилик ел
Предмет: физика ент
Причина :  сессия
Группа
Ро физ ент 14;30-20:30`;

async function post(text) {
  const payload = buildPayload(parseMessage(text), {
    chat: 'тест (скрипт)',
    sender: 'try-sheet',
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

await post(needed);
await post(found);
