import 'dotenv/config';
import { parseMessage } from '../src/parser.js';
import { buildPayload } from '../src/sheets.js';

const mk = (head, extra, trainer, date, group) => `${head}
Тренер: ${trainer}${extra}
Дата: ${date}
Филиал: Мангилик ел
Предмет: математика
Группа
${group}`;

async function post(text, sender) {
  const payload = buildPayload(parseMessage(text), {
    chat: 'тест (цвета)',
    sender,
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

await post(mk('Нужна замена', '', 'Красный Тест', '22.12.2026', 'А-1 10:00-12:00'), 'Айдана');
await post(mk('Нужна замена', '', 'Жёлтый Тест', '25.12.2026', 'Б-2 15:00-17:00'), 'Айдана');
await post(mk('Нужна замена', '', 'Зелёный Тест', '23.12.2026', 'В-3 09:00-11:00'), 'Айдана');
await post(mk('Замена:', '\nЗаменяющий тренер: Иван Петров', 'Зелёный Тест', '23.12.2026', 'В-3 09:00-11:00'), 'Марат');
