import fs from 'node:fs';
import path from 'node:path';
import { findSubstitutes } from './substitutes.js';
import { alfaEnabled } from './alfa.js';
import { STATUS_NEEDED } from './parser.js';

const FILE = path.resolve('data', 'suggestions.json');
const TTL_MS = 30 * 60_000;
const MAX_ENTRIES = 200;

let store = null;
const inflight = new Map();

function loadStore() {
  if (store) return store;
  try {
    store = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!store || typeof store !== 'object') store = {};
  } catch {
    store = {};
  }
  return store;
}

function saveStore() {
  const data = loadStore();
  const entries = Object.entries(data);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => (b[1]?.cachedAt || 0) - (a[1]?.cachedAt || 0));
    store = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(store, null, 2));
}

export function suggestionKey(record = {}) {
  if (record.key) return String(record.key);
  return [record.trainer, record.date, record.time, record.branch, record.subject, record.group]
    .map((x) => String(x || '').trim().toLowerCase())
    .join('|');
}

export function getCachedSuggestions(record) {
  const key = suggestionKey(record);
  if (!key) return null;
  const entry = loadStore()[key];
  return entry || null;
}

export function saveSuggestions(record, result) {
  const key = suggestionKey(record);
  if (!key) return result;
  const entry = { ...result, cachedAt: Date.now() };
  loadStore()[key] = entry;
  saveStore();
  return entry;
}

export async function getOrComputeSuggestions(record, { force = false } = {}) {
  const key = suggestionKey(record);
  const existing = getCachedSuggestions(record);
  if (!force && existing) return existing;

  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    const result = await findSubstitutes(record);
    return saveSuggestions(record, result);
  })().finally(() => inflight.delete(key));

  inflight.set(key, p);
  return p;
}

let warming = false;

export async function warmOpenSuggestions(rows = [], log = console) {
  if (warming || !alfaEnabled()) return;
  const now = Date.now();
  const targets = rows.filter((r) => {
    if (r.status !== STATUS_NEEDED) return false;
    if (!r.date || !r.time) return false;
    const cached = getCachedSuggestions(r);
    return !cached || now - (cached.cachedAt || 0) > TTL_MS;
  });
  if (!targets.length) return;

  warming = true;
  try {
    for (const r of targets) {
      try {
        await getOrComputeSuggestions(r, { force: true });
      } catch (e) {
        log.warn?.(`Предподбор не удался (${r.trainer}, ${r.date}): ${e.message}`);
      }
    }
  } finally {
    warming = false;
  }
}
