/**
 * Blood-pressure readings: checks, levels, typed values ("128/82 72") and the
 * numbers behind the dashboard. Shared by the server and the web app, so it
 * has no imports except the date helpers.
 *
 * A reading: { id, sys, dia, pulse (or null), irregular, takenAt (UTC ISO),
 *   person, status: 'ok' | 'check', ... } (see src/bpService.js).
 *
 * Levels are a rough guide for adults, the bands commonly used in Thailand
 * (Thai Hypertension Society): they describe a number, they do not diagnose.
 */
import { zoned } from './dates.js';

export const BP_RANGE = Object.freeze({ sys: [60, 260], dia: [30, 160], pulse: [30, 220] });

// mmHg. A reading takes the highest band its systolic OR diastolic reaches.
export const BP_BANDS = Object.freeze([
  { key: 'veryhigh', sys: 180, dia: 110 },
  { key: 'high', sys: 140, dia: 90 },
  { key: 'elevated', sys: 130, dia: 85 },
]);
export const BP_LOW = Object.freeze({ sys: 90, dia: 60 });
export const PULSE_BANDS = Object.freeze({ low: 50, high: 100 });

const int = (v) => (Number.isInteger(Number(v)) && String(v).trim() !== '' ? Number(v) : NaN);
const inRange = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;

/** Systolic and diastolic in range, systolic above diastolic; pulse optional. */
export function validReading({ sys, dia, pulse } = {}) {
  const s = int(sys);
  const d = int(dia);
  if (!inRange(s, BP_RANGE.sys) || !inRange(d, BP_RANGE.dia) || s <= d) return false;
  if (pulse === null || pulse === undefined || pulse === '' || pulse === 0) return true;
  return inRange(int(pulse), BP_RANGE.pulse);
}

/** 'low' | 'normal' | 'elevated' | 'high' | 'veryhigh' (or '' for no numbers). */
export function bpLevel(sys, dia) {
  const s = Number(sys);
  const d = Number(dia);
  if (!Number.isFinite(s) || !Number.isFinite(d) || !s || !d) return '';
  for (const b of BP_BANDS) if (s >= b.sys || d >= b.dia) return b.key;
  if (s < BP_LOW.sys || d < BP_LOW.dia) return 'low';
  return 'normal';
}

/** 'low' | 'normal' | 'high' | '' */
export function pulseLevel(p) {
  const n = Number(p);
  if (!Number.isFinite(n) || !n) return '';
  if (n < PULSE_BANDS.low) return 'low';
  if (n > PULSE_BANDS.high) return 'high';
  return 'normal';
}

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const asciiDigits = (s) => String(s || '').replace(/[๐-๙]/g, (c) => String(THAI_DIGITS.indexOf(c)));

// Words around typed values that say nothing about whose reading it is.
// Latin words only as whole words (so "Chris" keeps its "hr"), longest first.
const LATIN_FILLER = /\b(?:blood\s*pressure|mmhg|bpm|bp|pulse|pul|sys|dia|hr|pr|p)\b/gi;
// Thai phrases can sit inside a run of Thai text, so they are removed anywhere.
const THAI_FILLER = /(?:ความดัน(?:โลหิต)?|วัดได้|วัด|ชีพจร|หัวใจ|ครั้ง\/นาที|ครั้งต่อนาที|ครั้ง|วันนี้|เช้านี้|เย็นนี้|คืนนี้|ตอนเช้า|ตอนเย็น|ตอนนี้|เมื่อเช้า|เมื่อกี้|อันนี้|รูปนี้|แก้เป็น|ของ)/g;
// Polite particles only at the end ("มานะ" stays a name).
const END_PARTICLES = /(?:^|\s)(?:ครับผม|นะครับ|นะคะ|นะค่ะ|ครับ|คับ|ค่ะ|คะ|นะ|จ้า|จ้ะ|จ๊ะ|ฮะ)$/;
const LEAD_WORDS = /^(?:ค่า|ผล)\s*/;
const PUNCT = /[:=,.()!?~"'“”]/g;
// Time words: they move the reading's time, they are not a name.
const TIME_HINTS = [[/เมื่อคืน|last\s*night/i, 'lastnight'], [/เมื่อวาน|yesterday/i, 'yesterday'], [/ก่อนนอน/i, ''], [/หลังตื่น(?:นอน)?/i, '']];
// Who people usually log for in a family group (an unmentioned message may name them).
export const KIN_WORDS = Object.freeze(['แม่', 'พ่อ', 'ยาย', 'ตา', 'ปู่', 'ย่า', 'ป้า', 'ลุง', 'น้า', 'อา', 'พี่', 'น้อง', 'ผม', 'ฉัน', 'หนู', 'เรา', 'mom', 'mum', 'dad', 'grandma', 'grandpa', 'me']);

function cleanRest(rest) {
  let r = rest.replace(PUNCT, ' ').replace(LATIN_FILLER, ' ').replace(THAI_FILLER, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3 && END_PARTICLES.test(r); i++) r = r.replace(END_PARTICLES, '').trim();
  r = r.replace(LEAD_WORDS, '').trim();
  return r;
}

/**
 * Values typed in chat: "128/82 72", "128/82 ชีพจร 72", "แม่ 135/88 p 80",
 * "SYS 128 DIA 82 PUL 72", "เมื่อคืน 140/90". Returns { sys, dia, pulse,
 * person, when: '' | 'yesterday' | 'lastnight', strict } or null. `strict`
 * means the message is nothing but a reading and at most a short name, so a
 * group may log it without mentioning the bot (the caller still checks the name).
 */
export function parseBpText(text) {
  const raw = asciiDigits(text).trim();
  if (!raw || raw.length > 120) return null;
  let sys;
  let dia;
  let pulse = null;
  let rest = raw;
  const slash = /(\d{2,3})\s*[/\\]\s*(\d{2,3})(?:\s*(?:[/\\,]|\s)\s*(?:(?:ชีพจร|หัวใจ|pul(?:se)?|p|pr|hr)\s*[:=]?\s*)?(\d{2,3})(?:\s*(?:bpm|ครั้ง(?:\/นาที)?))?)?(?!\d)/i.exec(raw);
  if (slash) {
    [sys, dia] = [Number(slash[1]), Number(slash[2])];
    if (slash[3]) pulse = Number(slash[3]);
    rest = raw.slice(0, slash.index) + ' ' + raw.slice(slash.index + slash[0].length);
  } else {
    const s = /\bsys\w*\s*[:=]?\s*(\d{2,3})/i.exec(raw);
    const d = /\bdia\w*\s*[:=]?\s*(\d{2,3})/i.exec(raw);
    if (!s || !d) return null;
    sys = Number(s[1]);
    dia = Number(d[1]);
    rest = raw.replace(s[0], ' ').replace(d[0], ' ');
  }
  if (pulse === null) {
    const p = /(?:ชีพจร|หัวใจ|\bpul(?:se)?|\bpr|\bhr|\bp)\s*[:=]?\s*(\d{2,3})(?:\s*(?:bpm|ครั้ง(?:\/นาที)?))?|(\d{2,3})\s*(?:bpm|ครั้ง(?:\/นาที)?)/i.exec(rest);
    if (p) {
      pulse = Number(p[1] || p[2]);
      rest = rest.replace(p[0], ' ');
    }
  }
  if (!validReading({ sys, dia, pulse })) return null;
  let when = '';
  for (const [re, key] of TIME_HINTS) {
    if (re.test(rest)) { when = when || key; rest = rest.replace(re, ' '); }
  }
  const person = cleanRest(rest);
  if (/\d/.test(person)) return null; // other numbers: not just a reading
  const short = person.length <= 20 && person.split(' ').length <= 2;
  return { sys, dia, pulse: pulse || null, person: short ? person : '', when, strict: short };
}

/** Whether `person` is someone this group already logs for, a family word, or the sender. */
export function knownPerson(person, { people = [], sender = '' } = {}) {
  if (!person) return true;
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, '');
  const p = norm(person);
  return people.some((x) => norm(x) === p) || norm(sender) === p || KIN_WORDS.includes(p);
}

/** A reading is "current" for urgent advice when it was taken in the last few hours. */
export function isRecent(r, now = new Date(), hours = 6) {
  const t = Date.parse(r?.takenAt);
  return Number.isFinite(t) && now.getTime() - t <= hours * 3_600_000 && t <= now.getTime() + 10 * 60_000;
}

/** The AI's numbers, when they make a reading worth offering as "is it this?": pulse dropped if it alone is off. */
export function bpGuess(ai) {
  if (!ai || !validReading({ sys: ai.sys, dia: ai.dia, pulse: null })) return null;
  const pulse = ai.pulse && validReading({ sys: ai.sys, dia: ai.dia, pulse: ai.pulse }) ? ai.pulse : null;
  return { sys: ai.sys, dia: ai.dia, pulse };
}

// Home readings are judged on their average: 135/85 or above counts as high.
export const HOME_AVG_HIGH = Object.freeze({ sys: 135, dia: 85 });
export function homeAverageHigh(avg) {
  return Boolean(avg && (avg.sys >= HOME_AVG_HIGH.sys || avg.dia >= HOME_AVG_HIGH.dia));
}

// ---------------------------------------------------------------- stats

const mean = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
export const usable = (r) => r && r.status !== 'check' && validReading(r);

/** Averages, lowest / highest, and morning (before 12:00) vs afternoon-evening. */
export function summarize(readings, { timeZone } = {}) {
  const rs = readings.filter(usable);
  const pick = (k, list = rs) => list.map((r) => Number(r[k])).filter((n) => Number.isFinite(n) && n > 0);
  const am = rs.filter((r) => Number(zoned(r.takenAt, timeZone).hm.slice(0, 2)) < 12);
  const pm = rs.filter((r) => !am.includes(r));
  const part = (list) => ({ n: list.length, sys: mean(pick('sys', list)), dia: mean(pick('dia', list)), pulse: mean(pick('pulse', list)) });
  const hi = rs.reduce((m, r) => (!m || r.sys > m.sys || (r.sys === m.sys && r.dia > m.dia) ? r : m), null);
  const lo = rs.reduce((m, r) => (!m || r.sys < m.sys || (r.sys === m.sys && r.dia < m.dia) ? r : m), null);
  return {
    ...part(rs),
    highest: hi ? { sys: hi.sys, dia: hi.dia, takenAt: hi.takenAt, id: hi.id } : null,
    lowest: lo ? { sys: lo.sys, dia: lo.dia, takenAt: lo.takenAt, id: lo.id } : null,
    morning: part(am),
    evening: part(pm),
    levels: rs.reduce((m, r) => { const l = bpLevel(r.sys, r.dia); m[l] = (m[l] || 0) + 1; return m; }, {}),
  };
}

/** One point per day: averages of that day's readings, oldest first. */
export function dailySeries(readings, { timeZone } = {}) {
  const days = new Map();
  for (const r of readings.filter(usable)) {
    const k = zoned(r.takenAt, timeZone).key;
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(r);
  }
  return [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, list]) => ({
    day, n: list.length,
    sys: mean(list.map((r) => r.sys)), dia: mean(list.map((r) => r.dia)),
    pulse: mean(list.map((r) => Number(r.pulse)).filter((n) => n > 0)),
  }));
}

/**
 * The last `days` days against the `days` before them: average systolic /
 * diastolic now, then, and the change (null when either side has no readings).
 */
export function trend(readings, { now = new Date(), days = 7 } = {}) {
  const end = now.getTime();
  const span = days * 86_400_000;
  const inWin = (r, a, b) => { const t = Date.parse(r.takenAt); return t > a && t <= b; };
  const rs = readings.filter(usable);
  const cur = rs.filter((r) => inWin(r, end - span, end));
  const prev = rs.filter((r) => inWin(r, end - 2 * span, end - span));
  const avg = (list) => (list.length ? { n: list.length, sys: mean(list.map((r) => r.sys)), dia: mean(list.map((r) => r.dia)) } : null);
  const c = avg(cur);
  const p = avg(prev);
  return { cur: c, prev: p, dSys: c && p ? c.sys - p.sys : null, dDia: c && p ? c.dia - p.dia : null };
}
