import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchAllRecords, updateSheetRow } from './sheets.js';
import { getCachedSuggestions, getOrComputeSuggestions, warmOpenSuggestions } from './suggestions-cache.js';
import { loadTeachers } from './teachers.js';
import { listOpen, trackRecord } from './open.js';
import { STATUS_FOUND, STATUS_NEEDED } from './parser.js';
import { alfaEnabled, getBranches } from './alfa.js';
import { resolveBranch } from './match.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_HTML = path.resolve(__dirname, '..', 'public', 'index.html');

const fmtNow = () =>
  new Date().toLocaleString('ru-RU', {
    timeZone: process.env.TZ_NAME || 'Asia/Almaty',
    dateStyle: 'short',
    timeStyle: 'short',
  });

function parseLessonStart(dateStr = '', timeStr = '') {
  const dm = String(dateStr).match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!dm) return null;
  const tm = String(timeStr).match(/^(\d{2}):(\d{2})/);
  const [, d, m, y] = dm;
  const hh = tm ? tm[1] : '00';
  const mm = tm ? tm[2] : '00';
  // Asia/Almaty is UTC+5
  const iso = `${y}-${m}-${d}T${hh}:${mm}:00+05:00`;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? null : ts;
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function checkAuth(req) {
  const pass = process.env.WEB_PASSWORD;
  if (!pass) return true;
  const token = req.headers['x-web-password'] || '';
  return token === pass;
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/auth/status' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, required: Boolean(process.env.WEB_PASSWORD) });
  }

  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    const body = await readBody(req);
    const pass = process.env.WEB_PASSWORD;
    if (!pass || body.password === pass) return sendJson(res, 200, { ok: true });
    return sendJson(res, 401, { ok: false, error: 'Неверный пароль' });
  }

  if (!checkAuth(req)) {
    return sendJson(res, 401, { ok: false, error: 'Требуется авторизация' });
  }

  if (url.pathname === '/api/replacements' && req.method === 'GET') {
    const force = url.searchParams.get('refresh') === '1';
    try {
      const [{ rows, cached, updatedAt }, branches] = await Promise.all([
        fetchAllRecords(force),
        alfaEnabled() ? getBranches().catch(() => []) : Promise.resolve([]),
      ]);
      const now = Date.now();
      const enriched = rows
        .map((r) => {
          const startTs = parseLessonStart(r.date, r.time);
          const isUrgent =
            r.status === STATUS_NEEDED && startTs !== null && startTs - now < 24 * 60 * 60 * 1000;
          const resolved = branches.length ? resolveBranch(r.branch || r.chat, branches) : null;
          const canonicalBranch = resolved?.name || (r.branch || '').trim();
          const suggestions = r.status === STATUS_NEEDED ? getCachedSuggestions(r) : null;
          return { ...r, canonicalBranch, startTs, isUrgent, suggestions };
        })
        .reverse();
      warmOpenSuggestions(enriched).catch(() => {});
      return sendJson(res, 200, {
        ok: true,
        rows: enriched,
        cached,
        updatedAt,
        alfaEnabled: alfaEnabled(),
      });
    } catch (e) {
      return sendJson(res, 200, {
        ok: false,
        error: e.message,
        fallbackOpen: listOpen(),
        alfaEnabled: alfaEnabled(),
      });
    }
  }

  if (url.pathname === '/api/teachers' && req.method === 'GET') {
    try {
      const teachers = await loadTeachers();
      return sendJson(res, 200, { ok: true, teachers });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  if (url.pathname === '/api/suggestions' && req.method === 'POST') {
    if (!alfaEnabled()) {
      return sendJson(res, 200, {
        ok: false,
        error: 'AlfaCRM не настроена в .env (ALFA_HOST / ALFA_EMAIL / ALFA_KEY)',
        free: [],
        unknown: [],
      });
    }
    const record = await readBody(req);
    try {
      const result = await getOrComputeSuggestions(record, { force: Boolean(record.force) });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (e) {
      return sendJson(res, 200, { ok: false, error: e.message, free: [], unknown: [] });
    }
  }

  if (url.pathname === '/api/replacements/close' && req.method === 'POST') {
    const body = await readBody(req);
    const substitute = String(body.substitute || '').trim();
    const foundBy = String(body.foundBy || '').trim();
    const foundByPhone = String(body.foundByPhone || '').trim();
    const note = String(body.note || '').trim();
    if (!substitute) {
      return sendJson(res, 400, { ok: false, error: 'Укажите заменяющего тренера' });
    }
    try {
      const result = await updateSheetRow({
        rowIndex: body.rowIndex,
        key: body.key,
        updates: {
          status: STATUS_FOUND,
          substitute,
          foundBy,
          foundByPhone,
          confirmText: note || 'Закрыто вручную на сайте',
          updatedAt: fmtNow(),
        },
      });
      if (body.key) trackRecord({ key: body.key, type: 'found' });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  if (url.pathname === '/api/replacements/reopen' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const result = await updateSheetRow({
        rowIndex: body.rowIndex,
        key: body.key,
        updates: {
          status: STATUS_NEEDED,
          substitute: '',
          foundBy: '',
          foundByPhone: '',
          confirmText: '',
          updatedAt: fmtNow(),
        },
      });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: 'Not found' });
}

export function startWebServer(port = Number(process.env.WEB_PORT) || 3000, log = console) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(req, res, url);
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        const html = fs.readFileSync(PUBLIC_HTML, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (e) {
      log.error?.(`Web error: ${e.message}`) ?? console.error(e);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: e.message });
    }
  });

  server.listen(port, () => {
    const msg = `Веб-панель замен запущена: http://localhost:${port}`;
    if (log.info) log.info(msg);
    else console.log(msg);
    const syncNow = () =>
      fetchAllRecords(true)
        .then(({ rows }) => warmOpenSuggestions(rows, log))
        .catch(() => {});
    syncNow();
    loadTeachers().catch(() => {});
    if (alfaEnabled()) getBranches().catch(() => {});
    setInterval(syncNow, 2 * 60_000);
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startWebServer();
}
