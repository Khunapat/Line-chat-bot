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
const LATIN_FILLER = /\b(?:blood\s*pressure|mmhg|bpm|bp|pulse|pul|sys|dia|hr|pr|p|morning|evening|tonight|today|latest|thanks|thank\s+you|ok(?:ay)?)\b/gi;
// Longer Thai phrases are removed anywhere: Thai runs words together
// ("ความดันแม่"). Short words that also sit inside names (ของ, วัด, เช้า) are
// only dropped as a word of their own here; matchPerson tries them off a name.
const THAI_FILLER = /(?:ความดัน(?:โลหิต)?|วัดได้|ชีพจร|หัวใจ|ครั้ง(?:\s*(?:\/|ต่อ)\s*นาที)?|ต่อ\s*นาที|วันนี้|เช้านี้|เย็นนี้|บ่ายนี้|คืนนี้|เมื่อเช้า(?:นี้)?|เมื่อกี้(?:นี้)?|ตอนเช้า|ตอนเย็น|ตอนบ่าย|ตอนค่ำ|ตอนกลางคืน|ตอนนี้|(?:ตอน|หลัง)?ตื่นนอน|หลังตื่น|ก่อนนอน|(?:ก่อน|หลัง)(?:อาหาร|กินข้าว)|(?:ก่อน|หลัง)กินยา|(?:ค่า)?ล่าสุด|ขอบคุณ(?:ครับ|ค่ะ|คะ|มาก)?|โอเค|อันนี้|รูปนี้|แก้เป็น)/g;
const LONE_WORDS = new Set(['ของ', 'วัด', 'ค่า', 'ผล', 'เช้า', 'เย็น', 'บ่าย', 'ค่ำ', 'ดึก', 'กลางคืน', 'นี้', 'ตอน', 'ใช่', 'night', 'am', 'pm', 'for', 'my']);
// Polite particles, also drawn out ("ครับบบ", "ค่าา").
const PARTICLE = '(?:นะครับผม|ครับผม|คับผม|คร้?ับ|คร้?าบ|ค้?าบ|คับ|ฮับ|ค่ะ|คะ|ค่า|นะ(?:คะ|ค่ะ|ครับ|คับ|จ๊ะ)?|จ้?า|จ้ะ|จ๊ะ|ฮะ|krub|kha|ka)';
const LONE_PARTICLE = new RegExp(`^${PARTICLE}$`, 'i');
// Stuck to a name only the unmistakable ones: not a bare นะ / จ้า ("มานะ", "จา" are names).
const TAIL_PARTICLE_SAFE = /(.)(?:นะครับผม|ครับผม|คับผม|คร้?ับ|คร้?าบ|ค้?าบ|คับ|ค่ะ|คะ|ค่า|นะ(?:คะ|ค่ะ|ครับ|คับ))$/;
/** A particle stuck to the end of a word, also drawn out ("แม่ค่าา"); a real double letter ("แนน") stays. */
function stripTail(w) {
  const d = drawnOut(w);
  return TAIL_PARTICLE_SAFE.test(d) ? d.replace(TAIL_PARTICLE_SAFE, '$1') : w;
}
const PUNCT = /[:=,.()!?~"“”/\\\-]/g;
const drawnOut = (w) => w.replace(/([\u0E00-\u0E7F])\1+$/u, '$1');
// Time words: they move the reading's time, they are not a name. Longest first.
const TIME_HINTS = [
  [/เมื่อวานซืน/, 'daybefore'],
  [/เมื่อคืน(?:นี้)?|last\s*night/i, 'lastnight'],
  [/เมื่อวาน(?:นี้)?(?:\s*ตอน)?\s*เช้า|yesterday\s+morning/i, 'yesterdaymorning'],
  [/เมื่อวาน(?:นี้)?(?:\s*ตอน)?\s*(?:เย็น|ค่ำ)|yesterday\s+evening/i, 'yesterdayevening'],
  [/เมื่อวาน(?:นี้)?(?:\s*ตอน)?(?:\s*บ่าย)?|yesterday(?:\s+night)?/i, 'yesterday'],
  [/เมื่อเช้า(?:นี้)?|เช้านี้|ตอนเช้า|this\s+morning/i, 'morning'],
];
// Words that say the message is about blood pressure (so a bare "120/80" from an unmentioned chat is a reading).
const BP_WORDS = /ความดัน|ชีพจร|หัวใจ|ครั้ง|\b(?:bp|sys\w*|dia\w*|pul(?:se)?|mmhg|bpm|blood\s*pressure)\b/i;
// Who people usually log for in a family group (an unmentioned message may name them).
export const KIN_WORDS = Object.freeze(['แม่', 'พ่อ', 'ยาย', 'ตา', 'ปู่', 'ย่า', 'ป้า', 'ลุง', 'น้า', 'อา', 'พี่', 'น้อง', 'mom', 'mum', 'dad', 'grandma', 'grandpa']);
// "Me": the reading is the sender's own.
const SELF_WORDS = new Set(['ผม', 'ฉัน', 'หนู', 'เรา', 'ดิฉัน', 'เค้า', 'เอง', 'ของผม', 'ของฉัน', 'me', 'mine', 'myself', 'i']);

function cleanRest(rest) {
  const words = rest.replace(/['’]s\b/gi, '').replace(/['’]/g, '').replace(PUNCT, ' ')
    .replace(LATIN_FILLER, ' ').replace(THAI_FILLER, ' ')
    .split(/\s+/).filter(Boolean)
    .filter((w) => !LONE_WORDS.has(w.toLowerCase()) && !LONE_PARTICLE.test(drawnOut(w)));
  return words.join(' ').trim();
}

/**
 * Values typed in chat: "128/82 72", "128/82 ชีพจร 72", "แม่ 135/88 p 80",
 * "SYS 128 DIA 82 PUL 72", "เมื่อคืน 140/90". Returns { sys, dia, pulse,
 * person, when: '' | 'morning' | 'yesterday' | 'yesterdaymorning' |
 * 'yesterdayevening' | 'lastnight' | 'daybefore', strict, signal }
 * or null. `strict` means the message is nothing but a reading and at most a
 * short name; `signal` means it says it is blood pressure (a pulse, a word
 * like ความดัน / SYS, or a typical home-reading shape). A group logs a message
 * without @JaiJa only when it is strict, has a signal and names someone known
 * (see matchPerson).
 */
export function parseBpText(text) {
  const raw = asciiDigits(text).trim();
  if (!raw || raw.length > 120) return null;
  let sys;
  let dia;
  let pulse = null;
  let rest = raw;
  const UNIT = '(?:bpm|\\/\\s*min(?:ute)?|per\\s*min(?:ute)?|ครั้ง(?:\\s*(?:\\/|ต่อ)\\s*นาที)?)';
  const LABEL = '(?:ชีพจร|หัวใจ|pul(?:se)?|p|pr|hr|bpm)';
  const slash = new RegExp(`(\\d{2,3})\\s*[/\\\\]\\s*(\\d{2,3})(?:\\s*mmhg)?(?:\\s*(?:[/\\\\,]|\\s)\\s*(?:${LABEL}\\s*[:=]?\\s*)?(\\d{2,3})(?:\\s*${UNIT})?)?(?!\\d)`, 'i').exec(raw);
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
    const p = new RegExp(`(?:ชีพจร|หัวใจ|\\bpul(?:se)?|\\bpr|\\bhr|\\bp|\\bbpm)\\s*[:=]?\\s*(\\d{2,3})(?:\\s*${UNIT})?|(\\d{2,3})\\s*${UNIT}`, 'i').exec(rest);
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
  const shape = sys >= 90 && dia >= 50 && sys - dia >= 20 && sys - dia <= 100;
  const signal = Boolean(pulse) || BP_WORDS.test(raw) || shape;
  return { sys, dia, pulse: pulse || null, person: short ? person : '', when, strict: short, signal };
}

const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, '');

/** Ways a typed name may be written: as is, then without "คุณ" / "my", particles or time words stuck to it. */
function nameVariants(person) {
  const out = [person];
  // Only pieces that are never part of a name: "ยายเย็น" stays a name, "ยายวัดเย็น" is ยาย.
  const strip = (w) => stripTail(stripTail(w))
    .replace(/^(?:คุณ|ของ|ค่า|ผล)(?=.)/, '')
    .replace(/(?<=.)(?:วัด(?:ตอน)?(?:เช้า|เย็น|บ่าย|ค่ำ)?|ตอน(?:เช้า|เย็น|บ่าย|ค่ำ)|นี้)$/, '')
    .replace(/(?<=.)(?:ผม|หนู|เรา|ฉัน|ดิฉัน|เค้า)$/, '');
  const words = person.split(' ').filter((w) => !/^(?:my|for|of)$/i.test(w));
  out.push(words.map(strip).filter(Boolean).join(' '));
  return [...new Set(out)];
}

/**
 * Whose reading a typed name means: '' for the sender (no name, "ผม", "me",
 * or the sender's own name), the stored spelling of someone this group logs
 * for, a family word, or null when it is not a name the group knows.
 */
export function matchPerson(person, { people = [], sender = '' } = {}) {
  if (!person) return '';
  const known = new Map(people.filter(Boolean).map((p) => [norm(p), p]));
  for (const v of nameVariants(person)) {
    const n = norm(v);
    if (!n || SELF_WORDS.has(n)) return '';
    if (known.has(n)) return known.get(n);
    if (sender && norm(sender) === n) return '';
    if (KIN_WORDS.includes(n)) return v.trim(); // as written ("Mom")
  }
  return null;
}

/** Whether `person` is someone this group already logs for, a family word, or the sender. */
export function knownPerson(person, opts) {
  return matchPerson(person, opts) !== null;
}

/** A new name typed to the bot, tidied: "น้องมิวค่ะ" → "น้องมิว" ("มานะ" stays). */
export function cleanName(person) {
  return String(person || '').split(' ').map(stripTail).join(' ').trim();
}

/** A question about a reading ("140/90 สูงไหม"), for the AI to answer rather than a value to log. */
export function bpQuestion(text) {
  // Question words at the end ("สูงไหมคะ"), not a nickname in front ("ไหม 120/80") or "ปกติดี".
  const t = String(text || '').trim();
  return /[?？]/.test(t) || /ทำไม|ยังไง|อย่างไร|^(?:is|are|should|why|what|how)\b/i.test(t)
    || /(?:ไหม|มั้ย|มั๊ย|หรือเปล่า|รึเปล่า|หรือยัง|ป่าว|เท่าไหร่|เท่าไร)\s*(?:ครับ|ค่ะ|คะ|คับ|จ๊ะ|นะ)?\s*$/.test(t);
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

// Home readings are judged on their average over several days: 135/85 or
// above counts as high. A couple of readings are not an average yet.
export const HOME_AVG_HIGH = Object.freeze({ sys: 135, dia: 85 });
export const HOME_AVG_MIN = 6;
export function homeAverageHigh(avg) {
  return Boolean(avg && (avg.n ?? HOME_AVG_MIN) >= HOME_AVG_MIN && (avg.sys >= HOME_AVG_HIGH.sys || avg.dia >= HOME_AVG_HIGH.dia));
}

/** The level to show for an average: its band, or 'homehigh' when only the home rule (135/85) makes it high. */
export function averageLevel(avg) {
  const l = bpLevel(avg?.sys, avg?.dia);
  return homeAverageHigh(avg) && l !== 'high' && l !== 'veryhigh' ? 'homehigh' : l;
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
