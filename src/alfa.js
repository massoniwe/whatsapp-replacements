const host = () => process.env.ALFA_HOST;
const base = () => `https://${host()}/v2api`;

let token = null;
let tokenAt = 0;
const cache = new Map();

export const alfaEnabled = () => Boolean(process.env.ALFA_HOST && process.env.ALFA_EMAIL && process.env.ALFA_KEY);

async function post(path, body = {}, auth = true, retry = true) {
  if (auth && (!token || Date.now() - tokenAt > 45 * 60_000)) await login();
  const res = await fetch(`${base()}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(auth ? { 'X-ALFACRM-TOKEN': token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if ((res.status === 401 || res.status === 403) && auth && retry) {
    token = null;
    return post(path, body, auth, false);
  }
  if (!res.ok) throw new Error(`AlfaCRM ${path}: HTTP ${res.status}`);
  return res.json();
}

async function login() {
  const j = await post('/auth/login', { email: process.env.ALFA_EMAIL, api_key: process.env.ALFA_KEY }, false);
  if (!j.token) throw new Error('AlfaCRM: не удалось войти (нет token)');
  token = j.token;
  tokenAt = Date.now();
}

async function allPages(path, body = {}) {
  const items = [];
  for (let page = 0; page < 40; page++) {
    const j = await post(path, { ...body, page });
    items.push(...(j.items || []));
    if (!j.items?.length || items.length >= (j.total ?? 0)) break;
  }
  return items;
}

async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export const getBranches = () =>
  cached('branches', 60 * 60_000, async () => (await post('/branch/index', {})).items || []);

export const getTeachers = () =>
  cached('teachers', 60 * 60_000, async () => {
    const branches = (await getBranches()).filter((b) => b.is_active);
    const byId = new Map();
    for (const b of branches) {
      for (const t of await allPages(`/${b.id}/teacher/index`)) byId.set(t.id, t);
    }
    return [...byId.values()];
  });

// Уроки на дату (YYYY-MM-DD) по всем активным филиалам.
export const getLessons = (date) =>
  cached(`lessons:${date}`, 2 * 60_000, async () => {
    const branches = (await getBranches()).filter((b) => b.is_active);
    const out = [];
    // Без явного status API отдаёт только проведённые уроки, поэтому запланированные (1) и проведённые (3) берём отдельно.
    for (const b of branches) {
      for (const status of [1, 3]) {
        const items = await allPages(`/${b.id}/lesson/index`, { date_from: date, date_to: date, status });
        for (const l of items) out.push({ ...l, branch_id: l.branch_id ?? b.id });
      }
    }
    return out;
  });
