import 'dotenv/config';
import fs from 'node:fs';
import { exec } from 'node:child_process';
import pino from 'pino';
import QRCode from 'qrcode';
import qrcode from 'qrcode-terminal';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  normalizeMessageContent,
  Browsers,
} from '@whiskeysockets/baileys';
import { parseMessage } from './parser.js';
import { buildPayload, saveRecord, flushPending } from './sheets.js';
import { parseWithLlm, llmEnabled, emptyRecord } from './llm.js';
import { STATUS_CHECK } from './parser.js';
import { listOpen, trackRecord } from './open.js';
import { notifySubstitutes } from './notify.js';
import { startWebServer } from './web.js';

const log = pino({ level: process.env.LOG_LEVEL || 'info' });
const quiet = pino({ level: 'silent' });

const norm = (s = '') => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
const list = (v = '') => v.split(',').map(norm).filter(Boolean);

const GROUPS = list(process.env.GROUP_NAMES);
const COMMUNITIES = list(process.env.COMMUNITY_NAMES);

const groupMeta = new Map();
let refreshTimer = null;
const seen = new Set();
let qrOpened = false;

const fmtDate = (ts) =>
  new Date(ts * 1000).toLocaleString('ru-RU', {
    timeZone: process.env.TZ_NAME || 'Asia/Almaty',
    dateStyle: 'short',
    timeStyle: 'short',
  });

function formatPhoneFromJid(jid = '') {
  const m = String(jid).match(/^(\d{10,15})(?::\d+)?@s\.whatsapp\.net$/);
  return m ? `+${m[1]}` : '';
}

function extractSenderPhone(msg, sock) {
  if (msg.key.fromMe) return formatPhoneFromJid(sock.user?.id);
  return (
    formatPhoneFromJid(msg.key.participantAlt) ||
    formatPhoneFromJid(msg.key.participant) ||
    ''
  );
}

function extractText(message) {
  const m = normalizeMessageContent(message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  );
}

const toMeta = (g) => ({
  id: g.id,
  subject: g.subject || '',
  parent: g.linkedParent || '',
  isCommunity: Boolean(g.isCommunity),
});

async function getMeta(sock, jid) {
  if (groupMeta.has(jid)) return groupMeta.get(jid);
  const meta = toMeta(await sock.groupMetadata(jid));
  groupMeta.set(jid, meta);
  return meta;
}

function isWatched(meta) {
  const subject = norm(meta.subject);
  if (GROUPS.some((g) => subject.includes(g))) return true;
  if (COMMUNITIES.some((c) => subject.includes(c))) return true;
  const parent = meta.parent && groupMeta.get(meta.parent);
  return Boolean(parent && COMMUNITIES.some((c) => norm(parent.subject).includes(c)));
}

async function refreshGroups(sock, verbose = false) {
  const all = await sock.groupFetchAllParticipating();
  for (const g of Object.values(all)) groupMeta.set(g.id, toMeta(g));
  const watched = [...groupMeta.values()].filter(isWatched);
  if (verbose || watched.length !== refreshGroups.last) {
    log.info(`Слежу за чатами (${watched.length}): ${watched.map((m) => m.subject).join(' | ')}`);
  }
  refreshGroups.last = watched.length;
  if (!watched.length) log.warn('Ни один чат не подходит под COMMUNITY_NAMES / GROUP_NAMES');
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: quiet,
    browser: Browsers.windows('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      log.info('Отсканируйте QR: WhatsApp → Связанные устройства → Привязка устройства');
      qrcode.generate(qr, { small: true });
      try {
        fs.mkdirSync('data', { recursive: true });
        const img = await QRCode.toDataURL(qr, { width: 400 });
        fs.writeFileSync(
          'data/qr.html',
          `<meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>WhatsApp QR</title><body style="text-align:center;font-family:sans-serif"><h3>WhatsApp → Связанные устройства → Привязка устройства</h3><img src="${img}">`,
        );
        if (process.platform === 'win32' && !qrOpened) {
          qrOpened = true;
          exec('start "" "data\\qr.html"');
        }
      } catch (e) {
        log.warn(`QR-картинку создать не удалось: ${e.message}`);
      }
    }
    if (connection === 'open') {
      log.info('WhatsApp подключён');
      try {
        await refreshGroups(sock, true);
        clearInterval(refreshTimer);
        refreshTimer = setInterval(() => refreshGroups(sock).catch(() => {}), 10 * 60_000);
      } catch (e) {
        log.warn(`Не удалось получить список групп: ${e.message}`);
      }
      flushPending(log);
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log.error('Сессия завершена. Удалите папку auth и запустите заново.');
        process.exit(1);
      }
      log.warn(`Соединение закрыто (${code}), переподключаюсь...`);
      setTimeout(start, 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
      try {
        const jid = msg.key.remoteJid;
        if (!jid?.endsWith('@g.us')) continue;
        const age = Date.now() / 1000 - Number(msg.messageTimestamp || 0);
        log.debug(`upsert type=${type} fromMe=${msg.key.fromMe} age=${Math.round(age)}s keys=${Object.keys(msg.message || {}).join(',')}`);
        if (type !== 'notify' && age > 120) continue;
        if (!msg.message) continue;
        if (msg.message.protocolMessage) continue;

        const id = `${jid}:${msg.key.id}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const meta = await getMeta(sock, jid);
        if (meta.parent && !groupMeta.has(meta.parent)) await getMeta(sock, meta.parent).catch(() => {});
        if (!isWatched(meta)) continue;
        const name = meta.subject;

        const text = extractText(msg.message);
        if (!/замен/i.test(text)) continue;

        let record = null;
        if (llmEnabled()) {
          for (let attempt = 1; attempt <= 2 && !record; attempt++) {
            try {
              record = await parseWithLlm(text, listOpen());
            } catch (e) {
              log.warn(`LLM не ответил (попытка ${attempt}): ${e.message}`);
            }
          }
        }
        if (!record) {
          const fallback = parseMessage(text);
          record = emptyRecord('check', STATUS_CHECK, fallback ? { ...fallback, type: 'check', status: STATUS_CHECK } : {});
        }
        log.info(`Сообщение в «${name}»: ${record.status} | ${text.slice(0, 60).replace(/\n/g, ' / ')}`);
        if (record.type === 'needed' || record.type === 'found') trackRecord(record);

        log.info(`Распознано: ${record.status} — ${record.trainer}, ${record.date}`);
        const payload = buildPayload(record, {
          chat: name,
          sender: msg.pushName || (msg.key.participant || '').split('@')[0],
          senderPhone: extractSenderPhone(msg, sock),
          receivedAt: fmtDate(Number(msg.messageTimestamp) || Date.now() / 1000),
          text,
        });
        await saveRecord(payload, log);
        notifySubstitutes(record, name, log);
      } catch (e) {
        log.error(e, 'Ошибка обработки сообщения');
      }
    }
  });
}

setInterval(() => flushPending(log), 60_000);
if (process.env.WEB_PORT) startWebServer(Number(process.env.WEB_PORT), log);
start();
