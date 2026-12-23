import fs from 'node:fs';
import path from 'node:path';
import { STATUS_NEEDED } from './parser.js';

const PENDING = path.resolve('data', 'pending.jsonl');

export function buildPayload(record, meta) {
  const norm = (s = '') => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
  return {
    ...record,
    key2: `${norm(record.trainer)}|${record.date}`,
    statusNeeded: STATUS_NEEDED,
    chat: meta.chat,
    sender: meta.sender,
    senderPhone: meta.senderPhone || '',
    receivedAt: meta.receivedAt,
    text: meta.text,
  };
}

async function send(payload) {
  const url = process.env.SHEETS_URL;
  const token = process.env.SHEETS_TOKEN;
  if (!url || !token) throw new Error('SHEETS_URL / SHEETS_TOKEN не заданы в .env');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token, record: payload }),
    redirect: 'follow',
  });
  const body = await res.json();
  if (!body.ok) throw new Error(body.error || 'unknown sheets error');
  return body.action;
}

function readPending() {
  if (!fs.existsSync(PENDING)) return [];
  return fs.readFileSync(PENDING, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function writePending(items) {
  fs.mkdirSync(path.dirname(PENDING), { recursive: true });
  fs.writeFileSync(PENDING, items.map((i) => JSON.stringify(i)).join('\n') + (items.length ? '\n' : ''));
}

export async function saveRecord(payload, log) {
  try {
    const action = await send(payload);
    log.info(`Таблица: ${action} (${payload.trainer}, ${payload.date})`);
    refreshRecordsNow().catch(() => {});
  } catch (err) {
    log.error(`Не удалось записать в таблицу: ${err.message}. Сохранено в очередь.`);
    writePending([...readPending(), payload]);
  }
}

export async function flushPending(log) {
  const items = readPending();
  if (!items.length) return;
  const left = [];
  for (const item of items) {
    try {
      await send(item);
    } catch {
      left.push(item);
    }
  }
  writePending(left);
  log.info(`Очередь: отправлено ${items.length - left.length}, осталось ${left.length}`);
}

const RECORDS_CACHE_FILE = path.resolve('data', 'records-cache.json');
const CACHE_TTL_MS = 60_000;
let listCache = loadDiskCache();
let refreshInflight = null;

function loadDiskCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(RECORDS_CACHE_FILE, 'utf8'));
    if (Array.isArray(parsed?.rows)) return { at: parsed.at || 0, rows: parsed.rows };
  } catch {}
  return { at: 0, rows: [] };
}

function saveDiskCache(cache) {
  try {
    fs.mkdirSync(path.dirname(RECORDS_CACHE_FILE), { recursive: true });
    fs.writeFileSync(RECORDS_CACHE_FILE, JSON.stringify(cache));
  } catch {}
}

async function postAction(body) {
  const url = process.env.SHEETS_URL;
  const token = process.env.SHEETS_TOKEN;
  if (!url || !token) throw new Error('SHEETS_URL / SHEETS_TOKEN не заданы в .env');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token, ...body }),
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'unknown sheets error');
  return data;
}

function refreshRecordsNow() {
  if (refreshInflight) return refreshInflight;
  refreshInflight = (async () => {
    const data = await postAction({ action: 'list' });
    if (!Array.isArray(data.rows)) {
      throw new Error('Apps Script не вернул rows. Обновите развёртывание apps-script/Code.gs.');
    }
    listCache = { at: Date.now(), rows: data.rows };
    saveDiskCache(listCache);
    return { rows: listCache.rows, cached: false, updatedAt: listCache.at };
  })().finally(() => {
    refreshInflight = null;
  });
  return refreshInflight;
}

export async function fetchAllRecords(force = false) {
  if (force || !listCache.rows.length) {
    return refreshRecordsNow();
  }
  const stale = Date.now() - listCache.at >= CACHE_TTL_MS;
  if (stale) {
    refreshRecordsNow().catch(() => {});
  }
  return { rows: listCache.rows, cached: true, updatedAt: listCache.at };
}

export async function updateSheetRow({ rowIndex, key, updates }) {
  const data = await postAction({ action: 'updateRow', rowIndex, key, updates });
  listCache.at = 0;
  return data;
}
