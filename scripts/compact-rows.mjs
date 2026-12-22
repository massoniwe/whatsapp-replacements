import 'dotenv/config';
const res = await fetch(process.env.SHEETS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: process.env.SHEETS_TOKEN, action: 'compactRows' }), signal: AbortSignal.timeout(120000) });
console.log(await res.text());
