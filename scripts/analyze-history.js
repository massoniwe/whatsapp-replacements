// Разбор выгруженной истории чатов (data/history/*.json) тем же разбором, что и у бота. Ничего никуда не отправляет.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parseWithLlm } from '../src/llm.js';

const dir = path.resolve('data', 'history');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_'));

const seen = new Set();
const messages = [];
for (const f of files) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const m of j.matches || []) {
    const id = `${m.iso}|${m.time}|${m.sender}|${m.text.slice(0, 80)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    messages.push({ ...m, chat: j.title || f });
  }
}
messages.sort((a, b) => `${a.iso} ${a.time}`.localeCompare(`${b.iso} ${b.time}`));
console.log(`сообщений со словом «замен»: ${messages.length}`);

const open = [];
const results = [];
for (const m of messages) {
  let r = null;
  for (let i = 0; i < 2 && !r; i++) {
    try {
      r = await parseWithLlm(m.text, open);
    } catch (e) {
      console.log('LLM error', e.message);
    }
  }
  const row = { ...m, kind: r?.type || 'error', record: r };
  results.push(row);
  if (r?.type === 'needed') {
    const i = open.findIndex((o) => o.key === r.key);
    if (i >= 0) open.splice(i, 1);
    open.push(r);
  } else if (r?.type === 'found') {
    const i = open.findIndex((o) => o.key === r.key);
    if (i >= 0) open.splice(i, 1);
  }
}

fs.writeFileSync(path.join(dir, '_results.json'), JSON.stringify(results, null, 1));

const count = (arr, f) => arr.reduce((acc, x) => ((acc[f(x)] = (acc[f(x)] || 0) + 1), acc), {});
console.log('по типам сообщений:', JSON.stringify(count(results, (r) => r.kind)));

const needed = results.filter((r) => r.kind === 'needed');
const found = results.filter((r) => r.kind === 'found');
const requests = new Map();
for (const r of results.filter((x) => x.record && (x.kind === 'needed' || x.kind === 'found'))) {
  const k = r.record.key;
  if (!requests.has(k)) requests.set(k, { rec: r.record, first: r, needed: 0, found: 0 });
  requests.get(k)[r.kind]++;
}
console.log(`уникальных заявок (по ключу): ${requests.size}; из них с подтверждением замены: ${[...requests.values()].filter((x) => x.found).length}`);
console.log('сообщений «нужна замена»:', needed.length, ' «замена найдена»:', found.length);
console.log('по дням (дата сообщения):', JSON.stringify(count(results.filter((r) => r.kind === 'needed' || r.kind === 'found'), (r) => r.iso)));
console.log('по чатам:', JSON.stringify(count(results, (r) => r.chat)));

for (const [, x] of requests) {
  const r = x.rec;
  console.log(`${x.first.iso} | ${r.date || '?'} ${r.time || ''} | ${r.branch || '?'} | ${r.trainer || '?'} | ${r.subject || ''} | ${x.found ? 'замена: ' + (r.substitute || 'да') : 'без подтверждения'} | сообщений: ${x.needed + x.found}`);
}
