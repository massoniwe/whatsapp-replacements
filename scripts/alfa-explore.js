import 'dotenv/config';

const host = process.env.ALFA_HOST;
const base = `https://${host}/v2api`;

async function call(path, body = {}, token) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { 'X-ALFACRM-TOKEN': token } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { _status: res.status, _raw: text.slice(0, 300) };
  }
}

const auth = await call('/auth/login', { email: process.env.ALFA_EMAIL, api_key: process.env.ALFA_KEY });
if (!auth.token) {
  console.log('AUTH FAILED', JSON.stringify(auth));
  process.exit(1);
}
const token = auth.token;
console.log('auth ok');

const branches = await call('/branch/index', {}, token);
console.log('branches:', JSON.stringify(branches.items?.map((b) => ({ id: b.id, name: b.name, is_active: b.is_active })) ?? branches));

const branchId = process.env.ALFA_BRANCH || branches.items?.[0]?.id || 1;
const teachers = await call(`/${branchId}/teacher/index`, { page: 0 }, token);
console.log('teachers total:', teachers.total, 'count:', teachers.count);
console.log('teacher sample:', JSON.stringify(teachers.items?.slice(0, 2)));

const subjects = await call(`/${branchId}/subject/index`, { page: 0 }, token);
console.log('subjects total:', subjects.total);
console.log('subjects:', JSON.stringify(subjects.items?.slice(0, 40).map((s) => ({ id: s.id, name: s.name }))));

const today = new Date().toISOString().slice(0, 10);
const lessons = await call(`/${branchId}/lesson/index`, { date_from: today, date_to: today, page: 0 }, token);
console.log('lessons today total:', lessons.total);
console.log('lesson sample:', JSON.stringify(lessons.items?.slice(0, 2)));
