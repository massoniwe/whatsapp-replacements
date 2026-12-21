const FIELDS = [
  ['substitute', /^заменя[юе]щ\S*\s+тренер/i],
  ['trainer', /^тренер/i],
  ['date', /^дата/i],
  ['branch', /^фил+[иі]ал/i],
  ['subject', /^предмет/i],
  ['reason', /^причина/i],
  ['group', /^групп\S*/i],
];

export const STATUS_NEEDED = 'Ищем замену';
export const STATUS_FOUND = 'Замена найдена';
export const STATUS_OTHER = 'Не замена';
export const STATUS_CHECK = 'Проверить';

const clean = (s) => s.replace(/\s+/g, ' ').trim();

function detectType(text, fields) {
  if (fields.substitute) return 'found';
  if (/нужн[аы]\s+замен/i.test(text)) return 'needed';
  if (/^\s*замена\b/im.test(text)) return 'found';
  return null;
}

export function normalizeDate(raw = '') {
  const m = raw.match(/(\d{1,2})\s*[.,;:\/-]\s*(\d{1,2})\s*[.,;:\/-]\s*(\d{2,4})/);
  if (!m) return clean(raw);
  const [, d, mo, y] = m;
  const year = y.length === 2 ? `20${y}` : y;
  return `${d.padStart(2, '0')}.${mo.padStart(2, '0')}.${year}`;
}

const TIME_RE = /(\d{1,2})\s*[:;.]\s*(\d{2})\s*[-–—]\s*(\d{1,2})\s*[:;.]\s*(\d{2})/g;

const pad = (h, m) => `${h.padStart(2, '0')}:${m}`;

// Начало первого и конец последнего интервала времени в тексте.
export function extractTime(raw = '') {
  const all = [...raw.matchAll(TIME_RE)];
  if (!all.length) return '';
  const first = all[0];
  const last = all[all.length - 1];
  return `${pad(first[1], first[2])}-${pad(last[3], last[4])}`;
}

export function stripTime(raw = '') {
  return clean(raw.replace(TIME_RE, ' '));
}

const norm = (s = '') =>
  s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');

export function makeKey(r) {
  return [r.trainer, r.date, r.branch, r.subject, r.group, r.time].map(norm).join('|');
}

export function parseMessage(text) {
  if (!text) return null;
  const fields = {};
  let current = null;

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let matched = null;
    for (const [name, re] of FIELDS) {
      const m = trimmed.match(re);
      if (m) {
        matched = { name, rest: trimmed.slice(m[0].length) };
        break;
      }
    }

    if (matched) {
      current = matched.name;
      const value = matched.rest.replace(/^\s*[:;\-–—]?\s*/, '');
      fields[current] = value ? clean(value) : '';
    } else if (current) {
      fields[current] = clean(`${fields[current]} ${trimmed}`);
    }
  }

  const type = detectType(text, fields);
  if (!type || !fields.trainer) return null;

  const record = {
    type,
    status: type === 'found' ? STATUS_FOUND : STATUS_NEEDED,
    trainer: fields.trainer || '',
    substitute: fields.substitute || '',
    date: normalizeDate(fields.date || ''),
    branch: fields.branch || '',
    subject: fields.subject || '',
    reason: fields.reason || '',
    group: stripTime(fields.group || ''),
    time: extractTime(fields.group || ''),
  };
  record.key = makeKey(record);
  return record;
}
