import { getBranches, getLessons, getTeachers } from './alfa.js';
import { loadTeachers } from './teachers.js';
import {
  detectLanguage,
  detectSubjects,
  findConflict,
  normalizeLanguage,
  requestInterval,
  resolveBranch,
  sameTeacher,
} from './match.js';

const MAX_LISTED = 30;

function describe(record, branchName) {
  const lines = [];
  lines.push(`Заменить: ${record.trainer || 'тренер не указан'}`);
  lines.push(`${record.date}, ${record.time}${branchName || record.branch ? `, ${branchName || record.branch}` : ''}`);
  const what = [record.subject, record.group].filter(Boolean).join(' / ');
  if (what) lines.push(what);
  if (record.reason) lines.push(`Причина: ${record.reason}`);
  return lines;
}

// Возвращает текст для Telegram или null, если искать не нужно.
export async function buildSubstituteMessage(record, ctx = {}) {
  if (!record.date || !record.time) return null;
  const interval = requestInterval(record.date, record.time);
  if (!interval) return null;

  const branches = await getBranches();
  const branch = resolveBranch(record.branch, branches);
  const head = ['Нужна замена', ...describe(record, branch?.name)];
  if (ctx.chat) head.push(`Чат: ${ctx.chat}`);

  const subjects = record.subjectKinds?.length ? record.subjectKinds : detectSubjects(record.subject, record.group);
  if (!subjects.length) {
    return [...head, '', 'Не удалось определить предмет, подбор не сделан.'].join('\n');
  }
  const language = record.language ? normalizeLanguage(record.language) : detectLanguage(record.subject, record.group, record.branch);

  const table = await loadTeachers();
  const candidates = table.filter(
    (t) =>
      t.subjects.some((s) => subjects.includes(s)) &&
      (!language || t.languages.map(normalizeLanguage).includes(language)) &&
      !(record.trainer && sameTeacher(t.name, record.trainer)),
  );

  const crmTeachers = await getTeachers();
  const lessons = await getLessons(interval.iso);
  const byTeacher = new Map();
  for (const l of lessons) {
    for (const id of l.teacher_ids || []) {
      if (!byTeacher.has(id)) byTeacher.set(id, []);
      byTeacher.get(id).push(l);
    }
  }

  const free = [];
  const unknown = [];
  for (const t of candidates) {
    const crm = crmTeachers.find((c) => sameTeacher(c.name, t.name));
    if (!crm) {
      unknown.push(t);
      continue;
    }
    if (!findConflict(byTeacher.get(crm.id) || [], interval, branch?.id)) free.push(t);
  }

  const out = [...head];
  out.push(`Ищем: ${subjects.join(', ')}${language ? `, ${language}` : ', язык не указан'}`);
  out.push('');
  if (!lessons.length) {
    out.push(`В AlfaCRM на ${record.date} нет ни одного урока (каникулы или расписание ещё не создано), занятость не проверена.`);
    out.push('');
  }
  if (free.length) {
    out.push(`Свободны (${free.length}):`);
    for (const t of free.slice(0, MAX_LISTED)) out.push(`• ${t.name}${t.phone ? ` ${t.phone}` : ''}`);
    if (free.length > MAX_LISTED) out.push(`… и ещё ${free.length - MAX_LISTED}`);
  } else {
    out.push(`Свободных нет (подходят по предмету${language ? ' и языку' : ''}: ${candidates.length}).`);
  }
  if (unknown.length) {
    out.push('');
    out.push(`Не найдены в AlfaCRM, проверить вручную (${unknown.length}): ${unknown.slice(0, 8).map((t) => t.name).join(', ')}${unknown.length > 8 ? '…' : ''}`);
  }
  return out.join('\n');
}
