// Собирает отчёт по истории заявок (data/history/_results.json) и создаёт отдельную Google Таблицу через Apps Script.
// Использование: node scripts/build-report.js [--send] [--from=21.12.2026] [--to=26.12.2026]
// Заявка на несколько дат («Даты: 21, 23, 25 декабря») раскладывается на отдельные строки по датам.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { requestInterval, normText } from '../src/match.js';

const arg = (name, def) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] || def;
const FROM = arg('from', '21.12.2026');
const TO = arg('to', '26.12.2026');

const dir = path.resolve('data', 'history');
const results = JSON.parse(fs.readFileSync(path.join(dir, '_results.json'), 'utf8'));

const COLORS = { green: '#b7e1cd', red: '#f4c7c3', yellow: '#fff2cc' };
const URGENT_HOURS = 24;
const MONTHS = { января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6, июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12 };

const toMs = (iso, time) => {
  const [y, m, d] = iso.split('-').map(Number);
  const [hh, mm] = (time || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm);
};
const fmt = (iso) => iso.split('-').reverse().join('.');
const isoOf = (dmy) => dmy.split('.').reverse().join('-');
const pad = (n) => String(n).padStart(2, '0');
const validDay = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && new Date(Date.UTC(y, m - 1, d)).getUTCMonth() === m - 1;

const nowStr = new Date().toLocaleString('sv-SE', { timeZone: process.env.TZ_NAME || 'Asia/Almaty' });
const nowMs = toMs(nowStr.slice(0, 10), nowStr.slice(11, 16));
const nowLabel = `${fmt(nowStr.slice(0, 10))} ${nowStr.slice(11, 16)}`;

// Все даты из строк «Дата…» / «Даты…» и строк, состоящих только из дат.
function extractDates(text, msgIso) {
  const out = new Set();
  const year = Number(msgIso.slice(0, 4));
  const msgMonth = Number(msgIso.slice(5, 7));
  for (const line of text.split('\n')) {
    const isDateLine = /дат/i.test(line) || /^[\s\d.,;/()-]+$/.test(line);
    if (!isDateLine) continue;
    for (const m of line.matchAll(/(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?/g)) {
      const d = +m[1];
      const mo = +m[2];
      const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : year;
      if (validDay(y, mo, d)) out.add(`${y}-${pad(mo)}-${pad(d)}`);
    }
    for (const m of line.matchAll(/(\d{1,2}(?:\s*,\s*\d{1,2})+|\d{1,2})\s*(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)/gi)) {
      for (const d of m[1].split(',').map((x) => +x.trim())) {
        if (validDay(year, MONTHS[m[2].toLowerCase()], d)) out.add(`${year}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(d)}`);
      }
    }
    for (const m of line.matchAll(/дат[аы]?\s*[:;]?\s*(\d{1,2})(?!\d|[.:])\b/gi)) {
      if (validDay(year, msgMonth, +m[1])) out.add(`${year}-${pad(msgMonth)}-${pad(+m[1])}`);
    }
  }
  return out;
}

// Опечатка в месяце (10.11 вместо 10.12): дата сильно раньше сообщения -> ставим месяц сообщения.
function fixDate(iso, msgIso) {
  if (iso < msgIso && (toMs(msgIso) - toMs(iso)) / 86400000 > 3) {
    return { iso: `${msgIso.slice(0, 7)}-${iso.slice(8, 10)}`, typo: true };
  }
  return { iso, typo: false };
}

const startOf = (time) => (time || '').split('-')[0];
const entries = new Map();

for (const r of results) {
  if (!r.record || (r.kind !== 'needed' && r.kind !== 'found')) continue;
  const rec = r.record;
  const found = r.kind === 'found';

  const raw = new Set(extractDates(r.text, r.iso));
  if (rec.date) raw.add(isoOf(rec.date));
  const dates = new Map();
  for (const iso of raw) {
    const f = fixDate(iso, r.iso);
    dates.set(f.iso, f.typo ? `дата в сообщении ${fmt(iso)}, считаю ${fmt(f.iso)} (опечатка)` : '');
  }

  for (const [iso, note] of dates) {
    if (iso < isoOf(FROM) || iso > isoOf(TO)) continue;
    const who = normText(rec.trainer) || normText(`${rec.branch} ${rec.subject}`);
    const key = `${who}|${iso}|${startOf(rec.time)}`;
    let e = entries.get(key);
    if (!e) {
      e = { iso, first: r, rec: { ...rec }, found: false, substitute: '', notes: new Set(), msgs: 0 };
      entries.set(key, e);
    }
    e.msgs++;
    if (note) e.notes.add(note);
    if (dates.size > 1) e.notes.add('заявка на несколько дат');
    for (const f of ['trainer', 'time', 'branch', 'subject', 'group', 'reason']) if (!e.rec[f] && rec[f]) e.rec[f] = rec[f];
    if (found) {
      e.found = true;
      if (rec.substitute) e.substitute = rec.substitute;
    }
  }
}

const rows = [];
for (const e of entries.values()) {
  const { rec, first } = e;
  const date = fmt(e.iso);
  const iv = rec.time ? requestInterval(date, rec.time) : null;
  const lessonStart = iv ? iv.start : toMs(e.iso, '09:00');
  const notes = [...e.notes];
  if (!rec.time) notes.push('время не указано, считаю 09:00');

  const untilH = (lessonStart - nowMs) / 3600000;
  const postedH = (lessonStart - toMs(first.iso, first.time)) / 3600000;
  const urgent = untilH < URGENT_HOURS;
  const urgency = e.found ? 'замена найдена' : untilH < 0 ? 'урок уже прошёл' : urgent ? 'срочная (до урока меньше суток)' : 'не срочная (до урока больше суток)';
  const color = e.found ? COLORS.green : urgent ? COLORS.red : COLORS.yellow;

  rows.push({
    sortKey: lessonStart,
    color,
    found: e.found,
    urgent,
    cells: [
      date,
      rec.time || '',
      rec.branch || '',
      rec.trainer || '',
      rec.subject || '',
      rec.group || '',
      rec.reason || '',
      e.substitute || (e.found ? 'да (имя не указано)' : ''),
      e.found ? 'Замена найдена' : 'Без подтверждения',
      urgency,
      untilH < 0 ? 'прошёл' : `${Math.round(untilH * 10) / 10} ч`,
      fmt(first.iso),
      first.time,
      first.chat,
      first.sender,
      `${Math.round(postedH * 10) / 10} ч`,
      notes.join('; '),
      e.msgs,
      first.text.replace(/\s*\n\s*/g, ' / ').replace(/(\s*\/\s*)+/g, ' / ').slice(0, 500),
    ],
  });
}
rows.sort((a, b) => a.sortKey - b.sortKey);

const headers = [
  'Дата урока', 'Время урока', 'Филиал', 'Тренер (кого заменить)', 'Предмет', 'Группа / уроки', 'Причина', 'Заменяющий тренер', 'Статус',
  'Срочность', 'До урока (на момент отчёта)', 'Дата сообщения', 'Время сообщения', 'Чат', 'Кто написал', 'За сколько до урока написали',
  'Примечание', 'Сообщений по заявке', 'Текст первого сообщения',
];

const total = rows.length;
const found = rows.filter((r) => r.found).length;
const red = rows.filter((r) => !r.found && r.urgent).length;
const yellow = total - found - red;
const summary = [
  ['Уроки с даты', `${FROM} по ${TO} включительно`],
  ['Всего заявок (по датам уроков)', total],
  ['Замена найдена (зелёный)', found],
  ['Срочные, без подтверждения (красный)', red],
  ['Не срочные, без подтверждения (жёлтый)', yellow],
  ['', ''],
  ['Правила цветов', `посчитаны на ${nowLabel}`],
  ['Зелёный', 'в чате названа заменяющий тренер'],
  ['Красный', 'замена не подтверждена, до урока меньше 24 часов (или урок уже прошёл)'],
  ['Жёлтый', 'замена не подтверждена, до урока больше 24 часов'],
  ['Важно', 'Цвета в этой таблице статичные (на момент создания). «Без подтверждения» значит, что в чатах не нашлось сообщения с заменой: её могли подтвердить голосом или в личке. Заявка на несколько дат разложена на отдельные строки'],
];

const payload = { title: `Заявки на замену, уроки ${FROM.slice(0, 5)}–${TO}`, headers, rows: rows.map((r) => r.cells), colors: rows.map((r) => r.color), summary };
fs.writeFileSync(path.join(dir, '_report-payload.json'), JSON.stringify(payload, null, 1));
console.log({ from: FROM, to: TO, now: nowLabel, total, found, red, yellow });

if (process.argv.includes('--send')) {
  const res = await fetch(process.env.SHEETS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: process.env.SHEETS_TOKEN, action: 'createReport', report: payload }),
    signal: AbortSignal.timeout(120_000),
  });
  console.log(await res.text());
}
