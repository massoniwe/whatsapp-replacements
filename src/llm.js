import { STATUS_FOUND, STATUS_NEEDED, STATUS_OTHER, normalizeDate, makeKey, extractTime, stripTime } from './parser.js';

const SYSTEM = `Ты разбираешь сообщения из рабочего WhatsApp-чата учебного центра про замены тренеров (преподавателей).
Сообщения бывают в свободной форме, на русском или казахском, с опечатками.

Определи тип сообщения (kind):
- "needed" — тренеру нужна замена (ищут заменяющего);
- "found" — замена найдена/утверждена (назван заменяющий тренер или написано, что замена есть);
- "other" — всё остальное (болтовня, вопросы, отмена, обсуждение, "замена не нужна" и т.п.).

Верни ТОЛЬКО JSON без пояснений:
{
 "kind": "needed" | "found" | "other",
 "trainer": "ФИО тренера, которого нужно заменить, или \\"\\"",
 "substitute": "ФИО заменяющего тренера, или \\"\\"",
 "date": "дата замены в формате ДД.ММ.ГГГГ или \\"\\"",
 "branch": "филиал или \\"\\"",
 "subject": "предмет или \\"\\"",
 "reason": "причина или \\"\\"",
 "group": "группа или перечень уроков/классов кратко, БЕЗ времени (например: \\"Ро физ ент\\" или \\"Математика 7А, Физика 8Б\\")",
 "time": "общее время: начало ПЕРВОГО урока и конец ПОСЛЕДНЕГО в формате ЧЧ:ММ-ЧЧ:ММ (например \\"14:30-20:30\\"); промежуточные уроки не перечисляй; если времени нет — \\"\\"",
 "subject_kinds": массив из значений "физика", "математика" (включая алгебру, геометрию, логику), "информатика", "началка" (начальная школа), "география"; если предмет другой или неясен — пустой массив,
 "language": язык преподавания: "русский", "казахский", "английский" или "" (РО — русское отделение = русский, КО — казахское = казахский),
 "match": номер подходящей открытой заявки из списка (число) или null
}
Если года в дате нет, используй ближайший подходящий год относительно сегодняшней даты. Ничего не выдумывай: чего нет в тексте, оставляй пустой строкой.
Поле "match" заполняй только для kind="found" и только если сообщение явно относится к одной из открытых заявок (совпадают дата/филиал/тренер/время). Иначе null.`;

export function emptyRecord(type, status, fields = {}) {
  return {
    type,
    status,
    trainer: '',
    substitute: '',
    date: '',
    branch: '',
    subject: '',
    reason: '',
    group: '',
    time: '',
    ...fields,
    key: '',
  };
}

function today(tz) {
  return new Date().toLocaleDateString('ru-RU', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' });
}

function extractJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('LLM вернул не JSON');
  return JSON.parse(m[0]);
}

export function llmEnabled() {
  return Boolean(process.env.LLM_API_KEY);
}

export async function parseWithLlm(text, openRequests = []) {
  const base = (process.env.LLM_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const model = process.env.LLM_MODEL || 'deepseek/deepseek-v4.1-flash-1214';
  const tz = process.env.TZ_NAME || 'Asia/Almaty';

  const list = openRequests.length
    ? openRequests
        .map((r, i) => `${i + 1}. ${r.date} | ${r.time} | ${r.branch} | ${r.trainer} | ${r.group} | ${r.subject}`)
        .join('\n')
    : '(нет)';

  const body = {
    model,
    temperature: 0,
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: `Сегодня: ${today(tz)}\n\nОткрытые заявки (ждут замену):\n${list}\n\nСообщение:\n"""\n${text}\n"""`,
      },
    ],
  };
  if (process.env.LLM_REASONING) body.reasoning = { effort: process.env.LLM_REASONING };
  if (process.env.LLM_JSON_MODE !== '0') body.response_format = { type: 'json_object' };

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.LLM_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM вернул пустой ответ');
  const j = extractJson(content);

  if (j.kind !== 'needed' && j.kind !== 'found') return emptyRecord('other', STATUS_OTHER);

  const s = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  const record = {
    type: j.kind,
    status: j.kind === 'found' ? STATUS_FOUND : STATUS_NEEDED,
    trainer: s(j.trainer),
    substitute: s(j.substitute),
    date: normalizeDate(s(j.date)),
    branch: s(j.branch),
    subject: s(j.subject),
    reason: s(j.reason),
    group: stripTime(s(j.group)),
    time: extractTime(s(j.time)) || extractTime(s(j.group)),
    subjectKinds: Array.isArray(j.subject_kinds) ? j.subject_kinds.filter((x) => typeof x === 'string') : [],
    language: s(j.language),
    source: 'llm',
  };

  const matched = j.kind === 'found' && Number.isInteger(j.match) ? openRequests[j.match - 1] : null;
  if (matched) {
    for (const f of ['trainer', 'date', 'branch', 'subject', 'group', 'time']) record[f] ||= matched[f];
    record.key = matched.key;
  } else {
    record.key = makeKey(record);
  }
  return record;
}
