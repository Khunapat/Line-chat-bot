/**
 * Blood-pressure log for a group chat that has it switched on ("@JaiJa เปิด
 * บันทึกความดัน", host only). Photos of the monitor are read by the AI and
 * each reading is kept as:
 *
 *   { id, sys, dia, pulse, irregular, takenAt, displayTime, person, userId,
 *     fileId, fileName, source: 'photo' | 'text' | 'app', status: 'ok' | 'check',
 *     ai?, rejected?, checkSince?, note, createdAt, updatedAt }
 *
 * `status: 'check'` is a photo without trusted numbers: it waits until
 * someone types them in chat, confirms the AI's guess, or fixes it in the app.
 *
 * Health data lives apart from the group's archive: the host's
 * `LineArchive/บันทึกความดัน/<group>/` folder (photos) and its `_data/bp.json`
 * (readings). The group folder can be shared by link ("แชร์ลิงก์โฟลเดอร์");
 * this one never is. Tenants.services provides it as `svc.health`; tests that
 * pass a plain svc use that svc directly.
 */
import { shortId } from './store.js';
import { validReading, bpGuess } from '../web/shared/bp.js';
import { zoned, zonedToUtc, isDayKey, validTime } from '../web/shared/dates.js';

const DOC = 'bp.json';
export const BP_FOLDER = 'บันทึกความดัน';
const MAX_READINGS = 5000;
const RESEND_MS = 2 * 60_000;
const CHECK_WINDOW_MS = 60 * 60_000;
const ATTACH_MS = 20 * 60_000;

/** Where a group's health data lives: its own Drive folder, not the shareable group folder. */
export function healthOf(svc) {
  return svc?.health || svc;
}

/** What the AI fills in for a photo. */
export const BP_SCHEMA = {
  type: 'object',
  properties: {
    is_bp_monitor: { type: 'boolean', description: 'true if the image shows the screen of a blood-pressure monitor' },
    stored_or_average: { type: 'boolean', description: 'true if the screen shows a stored or averaged value (M, MEM, a memory number, AVG, average) or an error code (E, Err) instead of a new measurement' },
    readable: { type: 'boolean', description: 'true only if systolic and diastolic are clearly legible' },
    systolic: { type: 'integer', description: 'SYS / upper number in mmHg, 0 if not legible' },
    diastolic: { type: 'integer', description: 'DIA / lower number in mmHg, 0 if not legible' },
    pulse: { type: 'integer', description: 'PULSE / PUL per minute, 0 if not shown or not legible' },
    irregular_heartbeat: { type: 'boolean', description: 'true only if the irregular-heartbeat mark (a heart with a wave or ~ inside, or the text IHB / IRR / Irregular / AFib) is shown; the plain or blinking heart next to the pulse does not count; false if unsure' },
    display_date: { type: 'string', description: 'date shown on the monitor as YYYY-MM-DD (Gregorian), or empty if none' },
    display_time: { type: 'string', description: 'time shown on the monitor as HH:MM (24 h), or empty if none' },
    confidence: { type: 'number', description: '0 to 1: how sure you are of systolic and diastolic' },
  },
  required: ['is_bp_monitor', 'stored_or_average', 'readable', 'systolic', 'diastolic', 'pulse', 'irregular_heartbeat', 'display_date', 'display_time', 'confidence'],
  additionalProperties: false,
};

export function bpPrompt(todayIso) {
  return `You read photos of home blood-pressure monitors. Today is ${todayIso}.
Copy the numbers exactly as the screen shows them: SYS (systolic, the top / largest number), DIA (diastolic, the middle number), PULSE (pulse per minute).
Seven-segment digits are easy to misread (1/7, 3/8, 5/6, 0/8): if SYS or DIA is unclear, set readable=false and confidence below 0.6; if only the pulse is unclear, set pulse=0. Never guess a number.
If the screen shows a stored or averaged value (M, MEM, a memory number, AVG, average) or an error code (E, Err) instead of a new measurement, set stored_or_average=true.
irregular_heartbeat is true ONLY when the screen shows the monitor's irregular-heartbeat mark (a heart with a wave or ~ inside it, or the text IHB, IRR, Irregular or AFib). The plain or blinking heart next to the pulse is NOT that mark. If you are not sure, set false.
Fill display_date / display_time only when the monitor shows them (convert to the Gregorian calendar). If the image is not a blood-pressure monitor screen, set is_bp_monitor=false and every number to 0.`;
}

export { bpGuess };

/**
 * Turn the AI's answer into reading fields:
 *   { kind: 'not_bp' } | { kind: 'stored' } (a memory / average / error screen,
 *   not a new measurement) | { kind: 'reading', fields }.
 * fields.status is 'check' when the numbers cannot be trusted. The time is the
 * monitor's clock when it shows a plausible one (within the last 36 hours),
 * else when the photo was sent. A confident SYS/DIA with an unreadable pulse
 * is kept, without the pulse.
 */
export function readingFromAi(raw, { sentAt, timeZone }) {
  if (!raw || typeof raw !== 'object' || !raw.is_bp_monitor) return { kind: 'not_bp' };
  if (raw.stored_or_average) return { kind: 'stored' };
  const ai = { sys: Number(raw.systolic) || 0, dia: Number(raw.diastolic) || 0, pulse: Number(raw.pulse) || 0, confidence: Number(raw.confidence) || 0 };
  const guess = bpGuess(ai);
  const ok = raw.readable !== false && ai.confidence >= 0.6 && Boolean(guess);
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
      sys: ok ? guess.sys : null, dia: ok ? guess.dia : null, pulse: ok ? guess.pulse : null,
      // The irregular mark is a guess too: only trusted on a reading the AI read clearly.
      irregular: ok && Boolean(raw.irregular_heartbeat), takenAt, displayTime, status: ok ? 'ok' : 'check',
      ai,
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

// ----------------------------------------------------------------- photos

/** Keep a monitor photo in the group's health folder. */
export async function savePhoto(svc, { name, mimeType, body, date }) {
  return healthOf(svc).drive.uploadToRoot({ name, mimeType, body, date });
}

/** A thumbnail of a reading's photo (for the members-only app route). */
export async function photoOf(svc, fileId, size) {
  return healthOf(svc).drive.thumbnail(fileId, size);
}

async function trashPhoto(svc, fileId) {
  if (!fileId) return;
  try {
    await healthOf(svc).drive.trash(fileId);
  } catch (err) {
    console.warn('trashing a bp photo failed', err?.code || err?.status || err?.name || 'error');
  }
}

// ------------------------------------------------------------------- data

const sortNewest = (list) => [...list].sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : 0));
const store = (svc) => healthOf(svc).store;

export async function listReadings(svc) {
  return sortNewest(structuredClone(await store(svc).read(DOC, [])));
}

export async function getReading(svc, id) {
  const r = (await store(svc).read(DOC, [])).find((x) => x.id === id);
  return r ? structuredClone(r) : null;
}

function cleanPerson(p) {
  return String(p || '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

const sameNumbers = (a, b) => a.sys === b.sys && a.dia === b.dia && (a.pulse || null) === (b.pulse || null);

/**
 * The saved reading a new one repeats, if any. What counts as a resend
 * depends on where it came from, so a real second measurement a minute
 * later (or the same numbers for someone else) is still logged:
 *   photo: the same photo file, the same monitor clock with the same numbers,
 *          or the same numbers from the same sender within 2 minutes
 *   text:  the same numbers for the same person, from the same sender, for
 *          the same time, within 2 minutes
 *   app:   the same numbers, person and minute
 */
export function findResend(list, e) {
  const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= RESEND_MS;
  return list.find((r) => {
    if (r.status !== 'ok' || !sameNumbers(r, e)) return false;
    if (e.source === 'app') return r.takenAt === e.takenAt && cleanPerson(r.person) === cleanPerson(e.person);
    if (e.fileId && r.fileId === e.fileId) return true;
    if (e.displayTime && r.displayTime === e.displayTime) return true;
    if (!e.userId || r.userId !== e.userId || !near(r.createdAt || r.takenAt, e.createdAt)) return false;
    if (e.source === 'photo') return Boolean(r.fileId);
    return cleanPerson(r.person) === cleanPerson(e.person) && near(r.takenAt, e.takenAt || e.createdAt);
  }) || null;
}

/**
 * The typed reading a monitor photo shows, if it has no photo yet: the same
 * numbers (a typed reading may leave out the pulse), typed by the same sender
 * or for them (`person` is the photo sender's name), and either typed in the
 * last 20 minutes or measured within 20 minutes of the monitor's clock. A
 * reading typed with a time word ("เมื่อคืน") also needs the monitor clock to
 * be within a few hours of it, so today's photo never joins yesterday's value.
 */
export function typedMatch(list, fields, { now = new Date(), userId = '', person = '' } = {}) {
  const t = Date.parse(fields.takenAt);
  const within = (a, b, ms = ATTACH_MS) => Math.abs(a - b) <= ms;
  return sortNewest(list).find((x) => {
    if (x.status !== 'ok' || x.fileId || x.sys !== fields.sys || x.dia !== fields.dia) return false;
    if (x.pulse && fields.pulse && x.pulse !== fields.pulse) return false;
    if (!(userId && x.userId === userId) && !(person && cleanPerson(x.person) === cleanPerson(person))) return false;
    const typedAt = Date.parse(x.createdAt || x.takenAt);
    const takenAt = Date.parse(x.takenAt);
    if (within(takenAt, t)) return true;
    const timeWord = !within(takenAt, typedAt);
    return within(typedAt, now.getTime()) && (!timeWord || within(takenAt, t, 3 * 3_600_000));
  }) || null;
}

/** Save a reading. Returns { reading } or { duplicate } when it repeats one (see findResend). */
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
  return store(svc).update(DOC, [], (list) => {
    if (entry.status === 'ok') {
      const dup = findResend(list, entry);
      if (dup) return { duplicate: structuredClone(dup), reading: null };
    }
    list.push(entry);
    if (list.length > MAX_READINGS) list.splice(0, list.length - MAX_READINGS);
    return { duplicate: null, reading: structuredClone(entry) };
  });
}

/** Attach a monitor photo to the typed reading it shows (see typedMatch). Returns that reading, or null. */
export async function attachPhotoToTyped(svc, fields, { now = new Date(), userId = '', person = '' } = {}) {
  return store(svc).update(DOC, [], (list) => {
    const hit = typedMatch(list, fields, { now, userId, person });
    const r = hit && list.find((x) => x.id === hit.id);
    if (!r) return null;
    Object.assign(r, { fileId: fields.fileId, fileName: fields.fileName || '', displayTime: fields.displayTime || r.displayTime || '', updatedAt: now.toISOString() });
    if (!r.pulse && fields.pulse) r.pulse = fields.pulse;
    if (fields.irregular) r.irregular = true;
    return structuredClone(r);
  });
}

/** Give a reading that has no photo yet this photo. Returns the reading, or null. */
export async function attachPhoto(svc, id, { fileId, fileName = '' }, { now = new Date() } = {}) {
  return store(svc).update(DOC, [], (list) => {
    const r = list.find((x) => x.id === id && !x.fileId);
    if (!r) return null;
    Object.assign(r, { fileId, fileName, updatedAt: now.toISOString() });
    return structuredClone(r);
  });
}

/**
 * "Not a monitor photo": the reading leaves the log and its photo becomes an
 * ordinary group photo (moved into the group's own archive). Returns the
 * removed reading, or null when it is gone or not waiting for numbers.
 */
export async function releasePhoto(svc, id) {
  const removed = await store(svc).update(DOC, [], (list) => {
    const i = list.findIndex((x) => x.id === id && x.status === 'check');
    return i === -1 ? null : list.splice(i, 1)[0];
  });
  if (removed?.fileId && svc.health) {
    try {
      removed.file = await svc.drive.adoptFile(removed.fileId);
    } catch (err) {
      console.warn('moving a photo to the group folder failed', err?.code || err?.status || err?.name || 'error');
    }
  }
  return removed;
}

/** Put a photo nobody needs (a resend saved a moment too early) in the Drive trash. */
export async function dropPhoto(svc, fileId) {
  await trashPhoto(svc, fileId);
}

/**
 * Change a reading. Numbers must make a valid reading (a 'check' reading
 * becomes 'ok' once they do). Returns the updated reading or null.
 */
export async function updateReading(svc, id, patch, { now = new Date() } = {}) {
  return store(svc).update(DOC, [], (list) => {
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

/**
 * "These numbers are wrong" on a photo reading: keep the photo, clear the
 * numbers and wait for the right ones from the person who said so. The
 * rejected numbers are kept in `rejected`, never offered again as a guess.
 * Returns the reading, or null.
 */
export async function resetToCheck(svc, id, { userId, now = new Date() } = {}) {
  return store(svc).update(DOC, [], (list) => {
    const r = list.find((x) => x.id === id);
    if (!r) return null;
    if (r.status === 'ok' && r.sys) r.rejected = { sys: r.sys, dia: r.dia, pulse: r.pulse || null };
    delete r.ai;
    Object.assign(r, { sys: null, dia: null, pulse: null, irregular: false, status: 'check', userId: userId || r.userId, checkSince: now.toISOString(), updatedAt: now.toISOString() });
    return structuredClone(r);
  });
}

/** Delete a reading; its photo goes to the Drive trash (recoverable there for 30 days). */
export async function deleteReading(svc, id) {
  const removed = await store(svc).update(DOC, [], (list) => {
    const i = list.findIndex((x) => x.id === id);
    return i === -1 ? null : list.splice(i, 1)[0];
  });
  if (removed?.fileId) await trashPhoto(svc, removed.fileId);
  return removed;
}

/** The newest photo this person was asked to give numbers for in the last hour. */
export async function pendingCheck(svc, userId, { now = new Date() } = {}) {
  const list = await store(svc).read(DOC, []);
  const since = (r) => Date.parse(r.checkSince || r.createdAt);
  const mine = list.filter((r) => r.status === 'check' && r.userId === userId && now.getTime() - since(r) <= CHECK_WINDOW_MS);
  return mine.length ? structuredClone(mine.sort((a, b) => since(b) - since(a))[0]) : null;
}

/** The names this group logs for (for the person filter and for unmentioned messages). */
export async function people(svc) {
  return [...new Set((await store(svc).read(DOC, [])).map((r) => r.person).filter(Boolean))];
}
