/**
 * Blood-pressure log for a group chat that has it switched on ("@JaiJa เปิด
 * บันทึกความดัน"). Photos of the monitor go to their own Drive folder
 * (`<group folder>/บันทึกความดัน/`), the numbers are read by the AI, and each
 * reading is kept in the group's `_data/bp.json`:
 *
 *   { id, sys, dia, pulse, irregular, takenAt, displayTime, person, userId,
 *     fileId, fileName, source: 'photo' | 'text' | 'app', status: 'ok' | 'check',
 *     note, createdAt, updatedAt }
 *
 * `status: 'check'` is a photo the AI could not read with confidence: the
 * numbers are empty until someone types them in chat or fixes them in the app.
 * Only the group's members see any of it (checked by the app API).
 */
import { shortId } from './store.js';
import { validReading } from '../web/shared/bp.js';
import { zoned, zonedToUtc, isDayKey, validTime } from '../web/shared/dates.js';

const DOC = 'bp.json';
export const BP_FOLDER = 'บันทึกความดัน';
const MAX_READINGS = 5000;
const DUP_WINDOW_MS = 20 * 60_000;
const CHECK_WINDOW_MS = 60 * 60_000;

/** What the AI fills in for a photo. */
export const BP_SCHEMA = {
  type: 'object',
  properties: {
    is_bp_monitor: { type: 'boolean', description: 'true if the image shows the screen of a blood-pressure monitor with a measurement' },
    readable: { type: 'boolean', description: 'true only if systolic and diastolic are clearly legible' },
    systolic: { type: 'integer', description: 'SYS / upper number in mmHg, 0 if not legible' },
    diastolic: { type: 'integer', description: 'DIA / lower number in mmHg, 0 if not legible' },
    pulse: { type: 'integer', description: 'PULSE / PUL / heart rate per minute, 0 if not shown' },
    irregular_heartbeat: { type: 'boolean', description: 'true if the irregular-heartbeat symbol or text is shown' },
    display_date: { type: 'string', description: 'date shown on the monitor as YYYY-MM-DD (Gregorian), or empty if none' },
    display_time: { type: 'string', description: 'time shown on the monitor as HH:MM (24 h), or empty if none' },
    confidence: { type: 'number', description: '0 to 1: how sure you are of the three numbers' },
  },
  required: ['is_bp_monitor', 'readable', 'systolic', 'diastolic', 'pulse', 'irregular_heartbeat', 'display_date', 'display_time', 'confidence'],
  additionalProperties: false,
};

export function bpPrompt(todayIso) {
  return `You read photos of home blood-pressure monitors. Today is ${todayIso}.
Copy the numbers exactly as the screen shows them: SYS (systolic, the top / largest number), DIA (diastolic, the middle number), PULSE (pulse per minute, often next to a heart symbol).
Seven-segment digits are easy to misread (1/7, 3/8, 5/6, 0/8): if any of the three numbers is unclear, set readable=false and confidence below 0.6. Never guess a number.
Fill display_date / display_time only when the monitor shows them (convert to the Gregorian calendar). If the image is not a blood-pressure monitor screen, set is_bp_monitor=false and every number to 0.`;
}

/**
 * Turn the AI's answer into reading fields. Returns { kind: 'not_bp' } or
 * { kind: 'reading', fields } where fields.status is 'check' when the
 * numbers cannot be trusted. The time is the monitor's clock when it shows a
 * plausible one (within the last 36 hours), else when the photo was sent.
 */
export function readingFromAi(raw, { sentAt, timeZone }) {
  if (!raw || typeof raw !== 'object' || !raw.is_bp_monitor) return { kind: 'not_bp' };
  const sys = Number(raw.systolic) || 0;
  const dia = Number(raw.diastolic) || 0;
  const pulse = Number(raw.pulse) || 0;
  const ok = raw.readable !== false && Number(raw.confidence) >= 0.6 && validReading({ sys, dia, pulse: pulse || null });
  let takenAt = sentAt.toISOString();
  let displayTime = '';
  if (isDayKey(String(raw.display_date || '')) && validTime(String(raw.display_time || ''))) {
    displayTime = `${raw.display_date}T${raw.display_time}`;
    const t = Date.parse(zonedToUtc(raw.display_date, raw.display_time, timeZone));
    if (t <= sentAt.getTime() + 10 * 60_000 && t >= sentAt.getTime() - 36 * 3_600_000) takenAt = new Date(t).toISOString();
  }
  return {
    kind: 'reading',
    fields: {
      sys: ok ? sys : null, dia: ok ? dia : null, pulse: ok && pulse ? pulse : null,
      irregular: Boolean(raw.irregular_heartbeat), takenAt, displayTime, status: ok ? 'ok' : 'check',
      ai: { sys, dia, pulse, confidence: Number(raw.confidence) || 0 },
    },
  };
}

/** Ask the AI to read a monitor photo. */
export async function readBpPhoto(provider, { mimeType, base64 }, { sentAt = new Date(), timeZone } = {}) {
  const raw = await provider.extract({
    system: bpPrompt(zoned(sentAt, timeZone).key),
    parts: [{ inlineData: { mimeType, data: base64 } }, { text: 'Read this blood-pressure monitor.' }],
    schema: BP_SCHEMA,
  });
  return readingFromAi(raw, { sentAt, timeZone });
}

// ------------------------------------------------------------------- data

const sortNewest = (list) => [...list].sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : 0));

export async function listReadings(svc) {
  return sortNewest(structuredClone(await svc.store.read(DOC, [])));
}

export async function getReading(svc, id) {
  const r = (await svc.store.read(DOC, [])).find((x) => x.id === id);
  return r ? structuredClone(r) : null;
}

function cleanPerson(p) {
  return String(p || '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

/**
 * Save a reading. A reading with the same numbers within 20 minutes of
 * another one is a resend: returns { duplicate: existing } instead.
 */
export async function addReading(svc, fields, { now = new Date() } = {}) {
  const entry = {
    id: shortId(),
    sys: fields.sys ?? null, dia: fields.dia ?? null, pulse: fields.pulse ?? null,
    irregular: Boolean(fields.irregular),
    takenAt: fields.takenAt || now.toISOString(),
    displayTime: fields.displayTime || '',
    person: cleanPerson(fields.person),
    userId: fields.userId || '',
    fileId: fields.fileId || '', fileName: fields.fileName || '',
    source: fields.source || 'text',
    status: fields.status === 'check' ? 'check' : 'ok',
    note: String(fields.note || '').slice(0, 200),
    ...(fields.ai ? { ai: fields.ai } : {}),
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  };
  if (entry.status === 'ok' && !validReading(entry)) throw Object.assign(new Error('invalid reading'), { code: 'invalid' });
  return svc.store.update(DOC, [], (list) => {
    if (entry.status === 'ok') {
      const t = Date.parse(entry.takenAt);
      const dup = list.find((r) => r.status === 'ok' && r.sys === entry.sys && r.dia === entry.dia && (r.pulse || null) === (entry.pulse || null)
        && cleanPerson(r.person) === entry.person && Math.abs(Date.parse(r.takenAt) - t) <= DUP_WINDOW_MS);
      if (dup) return { duplicate: structuredClone(dup), reading: null };
    }
    list.push(entry);
    if (list.length > MAX_READINGS) list.splice(0, list.length - MAX_READINGS);
    return { duplicate: null, reading: structuredClone(entry) };
  });
}

/**
 * Change a reading. Numbers must make a valid reading (a 'check' reading
 * becomes 'ok' once they do). Returns the updated reading or null.
 */
export async function updateReading(svc, id, patch, { now = new Date() } = {}) {
  return svc.store.update(DOC, [], (list) => {
    const r = list.find((x) => x.id === id);
    if (!r) return null;
    const next = { ...r };
    for (const k of ['sys', 'dia']) if (patch[k] !== undefined) next[k] = patch[k] === null ? null : Number(patch[k]);
    if (patch.pulse !== undefined) next.pulse = patch.pulse === null || patch.pulse === '' || Number(patch.pulse) === 0 ? null : Number(patch.pulse);
    if (patch.irregular !== undefined) next.irregular = Boolean(patch.irregular);
    if (patch.takenAt !== undefined) next.takenAt = patch.takenAt;
    if (patch.person !== undefined) next.person = cleanPerson(patch.person);
    if (patch.note !== undefined) next.note = String(patch.note || '').slice(0, 200);
    const valid = validReading(next);
    if (!valid && (next.status === 'ok' || patch.sys !== undefined || patch.dia !== undefined)) {
      throw Object.assign(new Error('invalid reading'), { code: 'invalid' });
    }
    next.status = valid ? 'ok' : 'check';
    next.updatedAt = now.toISOString();
    Object.assign(r, next);
    return structuredClone(r);
  });
}

export async function deleteReading(svc, id) {
  return svc.store.update(DOC, [], (list) => {
    const i = list.findIndex((x) => x.id === id);
    return i === -1 ? null : list.splice(i, 1)[0];
  });
}

/** The newest unreadable photo this person sent in the last hour, waiting for typed numbers. */
export async function pendingCheck(svc, userId, { now = new Date() } = {}) {
  const list = await svc.store.read(DOC, []);
  const mine = list.filter((r) => r.status === 'check' && r.userId === userId && now.getTime() - Date.parse(r.createdAt) <= CHECK_WINDOW_MS);
  return mine.length ? structuredClone(sortNewest(mine)[0]) : null;
}
