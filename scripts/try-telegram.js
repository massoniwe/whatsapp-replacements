import 'dotenv/config';
import { buildSubstituteMessage } from '../src/substitutes.js';
import { sendTelegram } from '../src/telegram.js';
const rec = { type: 'needed', trainer: 'Иванов Иван', date: '22.12.2026', time: '19:00-20:30', branch: 'Мангилик ел', subject: 'физика ент', group: 'Ро физ ент', reason: 'сессия' };
const text = await buildSubstituteMessage(rec, { chat: 'ТЕСТ (КАФЕДРА МАТЕМАТИКИ И ФИЗИКИ)' });
await sendTelegram('ТЕСТОВОЕ СООБЩЕНИЕ\n\n' + text);
console.log('sent', text.length, 'chars');
