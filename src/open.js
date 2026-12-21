import fs from 'node:fs';
import path from 'node:path';

const FILE = path.resolve('data', 'open.json');
const MAX = 50;

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return [];
  }
}

function save(items) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(items.slice(-MAX), null, 2));
}

export function listOpen() {
  return load();
}

export function trackRecord(record) {
  const items = load().filter((i) => i.key !== record.key);
  if (record.type === 'needed') items.push(record);
  save(items);
}
