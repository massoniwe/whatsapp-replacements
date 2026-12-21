const KZ = { қ: 'к', ұ: 'у', ү: 'у', ә: 'а', і: 'и', ң: 'н', ғ: 'г', ө: 'о', һ: 'х', ы: 'и', э: 'е', й: 'и' };

export function normText(s = '') {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[құүәіңғөһыэй]/g, (c) => KZ[c])
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const tokens = (s) => normText(s).split(' ').filter(Boolean);

function lev(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

const tokenEq = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && lev(a, b) <= 1);

// Одно и то же лицо: все слова более короткого ФИО (минимум два) есть в более длинном.
export function sameTeacher(a, b) {
  let ta = tokens(a);
  let tb = tokens(b);
  if (ta.length > tb.length) [ta, tb] = [tb, ta];
  if (ta.length < 2) return false;
  return ta.every((x) => tb.some((y) => tokenEq(x, y)));
}

const SUBJECT_RULES = [
  ['физика', /^физ/],
  ['математика', /^(мат|алгебр|геометр|логик)/],
  ['информатика', /^(информ|програм|python|питон|кодинг)/],
  ['началка', /^(начал|начальн|нач)/],
  ['география', /^географ/],
];

export function detectSubjects(...texts) {
  const found = new Set();
  for (const t of tokens(texts.filter(Boolean).join(' '))) {
    for (const [kind, re] of SUBJECT_RULES) if (re.test(t)) found.add(kind);
  }
  return [...found];
}

export function detectLanguage(...texts) {
  const t = tokens(texts.filter(Boolean).join(' '));
  if (t.some((x) => x === 'ро' || x.startsWith('рус'))) return 'русский';
  if (t.some((x) => x === 'ко' || x.startsWith('каз'))) return 'казахский';
  if (t.some((x) => x.startsWith('англ') || x === 'english')) return 'английский';
  return '';
}

export const normalizeLanguage = (s = '') => detectLanguage(s) || normText(s);

export function resolveBranch(text, branches) {
  const req = tokens(text).filter((t) => t.length >= 4);
  let best = null;
  for (const b of branches) {
    const bt = tokens(b.name).filter((t) => t.length >= 4 && t !== 'онлайн' && t !== 'под');
    if (!bt.length) continue;
    const hit = bt.filter((x) => req.some((r) => tokenEq(x, r) || (lev(x, r) <= 2 && Math.min(x.length, r.length) >= 6))).length;
    if (!hit) continue;
    const score = hit - (bt.length - hit) * 0.1;
    if (!best || score > best.score) best = { id: b.id, name: b.name, score };
  }
  return best;
}

// Филиалы «через дорогу» считаются одной локацией.
export const locationOf = (branchId) => (branchId === 2 || branchId === 5 ? 'mangilik' : String(branchId));

const BUFFER_MS = 30 * 60_000;

export function parseLocal(str) {
  const m = String(str).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
}

export function requestInterval(date, time) {
  const d = String(date).match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  const t = String(time).match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!d || !t) return null;
  const start = Date.UTC(+d[3], +d[2] - 1, +d[1], +t[1], +t[2]);
  const end = Date.UTC(+d[3], +d[2] - 1, +d[1], +t[3], +t[4]);
  return end > start ? { start, end, iso: `${d[3]}-${d[2]}-${d[1]}` } : null;
}

// Занят ли учитель: пересечение с уроком, между разными локациями нужен перерыв 30 минут.
export function findConflict(lessons, interval, requestBranchId) {
  const reqLoc = requestBranchId ? locationOf(requestBranchId) : null;
  for (const l of lessons) {
    if (l.status === 2) continue;
    const ls = parseLocal(l.time_from);
    const le = parseLocal(l.time_to);
    if (Number.isNaN(ls) || Number.isNaN(le)) continue;
    const buf = reqLoc && locationOf(l.branch_id) === reqLoc ? 0 : BUFFER_MS;
    if (ls < interval.end + buf && le > interval.start - buf) return l;
  }
  return null;
}
