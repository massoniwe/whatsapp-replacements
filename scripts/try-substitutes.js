import 'dotenv/config';
import { buildSubstituteMessage } from '../src/substitutes.js';
const rec = { type: 'needed', trainer: 'Иванов Иван', date: process.argv[2] || '21.12.2026', time: '19:00-20:30', branch: 'Мангилик ел', subject: 'физика ент', group: 'Ро физ ент', reason: 'сессия' };
console.log(await buildSubstituteMessage(rec, { chat: 'КАФЕДРА МАТЕМАТИКИ И ФИЗИКИ' }));
