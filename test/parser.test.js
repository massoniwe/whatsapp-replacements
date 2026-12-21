import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage } from '../src/parser.js';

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

test('нужна замена', () => {
  const r = parseMessage(needed);
  assert.equal(r.type, 'needed');
  assert.equal(r.trainer, 'Иванова Анна');
  assert.equal(r.date, '24.12.2026');
  assert.equal(r.branch, 'Мангилик ел');
  assert.equal(r.subject, 'физика ент');
  assert.equal(r.reason, 'сессия');
  assert.equal(r.group, 'Ро физ ент');
  assert.equal(r.time, '14:30-20:30');
  assert.equal(r.substitute, '');
});

test('замена найдена', () => {
  const r = parseMessage(found);
  assert.equal(r.type, 'found');
  assert.equal(r.substitute, 'Петров Пётр Петрович');
  assert.equal(r.trainer, 'Иванова Анна');
});

test('ключ одинаковый у заявки и подтверждения', () => {
  assert.equal(parseMessage(needed).key, parseMessage(found).key);
});

test('обычные сообщения игнорируются', () => {
  assert.equal(parseMessage('Привет всем, как дела?'), null);
  assert.equal(parseMessage(''), null);
});

test('группа в одной строке с двоеточием', () => {
  const r = parseMessage('Нужна замена\nТренер: Иванов\nДата: 1/2/26\nГруппа: А-1 10:00');
  assert.equal(r.group, 'А-1 10:00');
  assert.equal(r.time, '');
  assert.equal(r.date, '01.02.2026');
});

test('несколько уроков: начало первого и конец последнего', () => {
  const r = parseMessage('Нужна замена\nТренер: Иванов\nДата: 1.2.2026\nГруппа\n9:00-10:00 А-1\n10:15-11:15 Б-2\n14;30-16:00 В-3');
  assert.equal(r.time, '09:00-16:00');
});
