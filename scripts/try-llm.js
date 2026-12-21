import 'dotenv/config';
import { parseWithLlm } from '../src/llm.js';

const samples = [
  `Нужна замена
Филиал Қажымұқана
Дата:18.12
Уроки:
9:00-10:00 Математика 7А
10:15-11:15 Математика 7Б
13:00-14:30 Алгебра 8А`,
  `Нужна замена 
Тренер: Иванова Анна 
Дата; 24.12.2026
Филлиал: Мангилик ел 
Предмет: физика ент
Причина :  сессия 
Группа 
Ро физ ент 14;30-20:30`,
  `Замена: Петров Пётр Петрович
Мангилик ел, 24.12, физика ент 14:30-20:30`,
  `Ребят, у кого-нибудь есть замена маркера?`,
];

const open = [];
for (const text of samples) {
  const r = await parseWithLlm(text, open);
  console.log(JSON.stringify(r));
  if (r?.type === 'needed') open.push(r);
}
