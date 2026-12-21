import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLanguage,
  detectSubjects,
  findConflict,
  requestInterval,
  resolveBranch,
  sameTeacher,
} from '../src/match.js';

test('ФИО: таблица и CRM', () => {
  assert.equal(sameTeacher('Абдирова Акбота', 'Абдирова Акбота Армановна'), true);
  assert.equal(sameTeacher('Акбота Абдирова', 'Абдирова Акбота Армановна'), true);
  assert.equal(sameTeacher('Абдыкадыр Мейирим', 'Абдикадыр Мейирим Ерболұлы'), true);
  assert.equal(sameTeacher('Иванов Иван', 'Петров Иван'), false);
  assert.equal(sameTeacher('Иванов', 'Иванов Иван'), false);
});

test('предмет и язык из текста заявки', () => {
  assert.deepEqual(detectSubjects('физика ент', 'Ро физ ент'), ['физика']);
  assert.deepEqual(detectSubjects('алгебра и информатика'), ['математика', 'информатика']);
  assert.equal(detectLanguage('Ро физ ент'), 'русский');
  assert.equal(detectLanguage('КО математика'), 'казахский');
  assert.equal(detectLanguage('физика'), '');
});

const branches = [
  { id: 1, name: 'Туран' },
  { id: 2, name: 'Мангилик' },
  { id: 5, name: 'Отандастар (Мангилик)' },
  { id: 7, name: 'Кажымукана' },
];

test('филиал по названию из чата', () => {
  assert.equal(resolveBranch('Мангилик ел', branches).id, 2);
  assert.equal(resolveBranch('мангилк ел', branches).id, 2);
  assert.equal(resolveBranch('Қажымұқана', branches).id, 7);
  assert.equal(resolveBranch('Отандастар', branches).id, 5);
  assert.equal(resolveBranch('Неизвестный', branches), null);
});

const interval = requestInterval('22.12.2026', '14:00-16:00');
const lesson = (from, to, branch_id, status = 1) => ({
  time_from: `2026-12-22 ${from}:00`,
  time_to: `2026-12-22 ${to}:00`,
  branch_id,
  status,
});

test('занятость и перерыв 30 минут между разными филиалами', () => {
  assert.ok(findConflict([lesson('15:00', '17:00', 2)], interval, 2));
  assert.equal(findConflict([lesson('16:00', '17:00', 2)], interval, 2), null);
  assert.ok(findConflict([lesson('16:00', '17:00', 1)], interval, 2));
  assert.equal(findConflict([lesson('16:30', '17:30', 1)], interval, 2), null);
  assert.equal(findConflict([lesson('16:00', '17:00', 5)], interval, 2), null);
  assert.equal(findConflict([lesson('15:00', '17:00', 2, 2)], interval, 2), null);
  assert.ok(findConflict([lesson('16:10', '17:00', 5)], interval, 1));
});
