import { fetchRetry } from './http.js';

export const telegramEnabled = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

export async function sendTelegram(text) {
  const ids = process.env.TELEGRAM_CHAT_ID.split(',').map((s) => s.trim()).filter(Boolean);
  for (const chat_id of ids) {
    const res = await fetchRetry(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id, text: text.slice(0, 4000), disable_web_page_preview: true }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`Telegram: ${j.description || res.status}`);
  }
}
