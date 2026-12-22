import { normText } from './match.js';
import { fetchRetry } from './http.js';

let cache = { at: 0, value: [] };

const split = (s = '') => s.split(/[,;]/).map((x) => normText(x)).filter(Boolean);

function parseSheet(values) {
  const header = (values[0] || []).map((h) => String(h).toLowerCase().trim());
  const col = (re) => header.findIndex((h) => re.test(h));
  const iName = col(/^фио/);
  const iPhone = col(/телефон/);
  const iSubj = col(/предмет/);
  const iLang = col(/язык/);
  if (iName < 0 || iSubj < 0) return [];
  return values
    .slice(1)
    .filter((r) => (r[iName] || '').trim())
    .map((r) => ({
      name: r[iName].trim(),
      phone: iPhone >= 0 ? (r[iPhone] || '').trim() : '',
      subjects: split(r[iSubj]),
      languages: split(iLang >= 0 ? r[iLang] : ''),
    }));
}

export async function loadTeachers() {
  if (Date.now() - cache.at < 10 * 60_000 && cache.value.length) return cache.value;
  const res = await fetchRetry(process.env.SHEETS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: process.env.SHEETS_TOKEN, action: 'teachers' }),
    signal: AbortSignal.timeout(60_000),
  });
  const j = await res.json();
  if (!j.ok) throw new Error(`таблица учителей: ${j.error || 'ошибка'}`);
  const list = j.sheets.flatMap((s) => parseSheet(s.values));
  const seen = new Set();
  const unique = list.filter((t) => !seen.has(normText(t.name)) && seen.add(normText(t.name)));
  cache = { at: Date.now(), value: unique };
  return unique;
}
