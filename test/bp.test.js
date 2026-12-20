import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBpText, validReading, bpLevel, pulseLevel, summarize, dailySeries, trend } from '../web/shared/bp.js';
import { makeSvc } from './helpers/appFakes.js';
import * as bp from '../src/bpService.js';

const TZ = 'Asia/Bangkok';

test('typed readings: common shapes, Thai digits, a name in front', () => {
  const cases = [
    ['128/82 72', { sys: 128, dia: 82, pulse: 72, person: '' }],
    ['128/82 ชีพจร 72', { sys: 128, dia: 82, pulse: 72, person: '' }],
    ['แม่ 135/88 p 80', { sys: 135, dia: 88, pulse: 80, person: 'แม่' }],
    ['SYS 128 DIA 82 PUL 72', { sys: 128, dia: 82, pulse: 72, person: '' }],
    ['ความดัน 120/80', { sys: 120, dia: 80, pulse: null, person: '' }],
    ['๑๒๘/๘๒ ๗๒', { sys: 128, dia: 82, pulse: 72, person: '' }],
    ['ยายวัดเมื่อเช้า 150/95 ชีพจร 75 ครับ', { sys: 150, dia: 95, pulse: 75, person: 'ยายวัด' }], // matchPerson: ยาย
  ];
  for (const [text, want] of cases) {
    const r = parseBpText(text);
    assert.ok(r, text);
    for (const [k, v] of Object.entries(want)) assert.equal(r[k], v, `${k} in ${text}`);
    assert.equal(r.strict, true, text);
  }
});

test('typed readings: dates, phone numbers and impossible values are not readings', () => {
  for (const t of ['วันนี้ไปตลาด 2/3 ร้าน', 'เบอร์ 081/234 5678', '90/128', 'ประชุม 10/12 เวลา 14:00', '300/100', '120/80 999', 'hello', '']) {
    assert.equal(parseBpText(t), null, t);
  }
});

test('validation and levels', () => {
  assert.equal(validReading({ sys: 120, dia: 80 }), true);
  assert.equal(validReading({ sys: 120, dia: 80, pulse: 72 }), true);
  assert.equal(validReading({ sys: 80, dia: 120 }), false);
  assert.equal(validReading({ sys: 120, dia: 80, pulse: 10 }), false);
  assert.equal(validReading({ sys: '', dia: 80 }), false);
  assert.equal(bpLevel(118, 76), 'normal');
  assert.equal(bpLevel(132, 80), 'elevated');
  assert.equal(bpLevel(128, 92), 'high'); // diastolic alone decides
  assert.equal(bpLevel(182, 100), 'veryhigh');
  assert.equal(bpLevel(85, 55), 'low');
  assert.equal(bpLevel(null, 80), '');
  assert.equal(pulseLevel(45), 'low');
  assert.equal(pulseLevel(72), 'normal');
  assert.equal(pulseLevel(110), 'high');
  assert.equal(pulseLevel(null), '');
});

const r = (takenAt, sys, dia, pulse = 70, extra = {}) => ({ id: takenAt, takenAt, sys, dia, pulse, status: 'ok', ...extra });

test('summary, daily averages and the weekly trend', () => {
  const list = [
    r('2026-12-18T01:00:00Z', 130, 85, 70), // 08:00 Bangkok
    r('2026-12-18T12:00:00Z', 140, 90, 80), // 19:00
    r('2026-12-19T01:00:00Z', 120, 80, 60),
    r('2026-12-19T02:00:00Z', 0, 0, 0, { status: 'check', sys: null, dia: null }),
  ];
  const s = summarize(list, { timeZone: TZ });
  assert.equal(s.n, 3);
  assert.deepEqual([s.sys, s.dia, s.pulse], [130, 85, 70]);
  assert.equal(s.highest.sys, 140);
  assert.equal(s.lowest.sys, 120);
  assert.deepEqual([s.morning.n, s.morning.sys, s.evening.n, s.evening.sys], [2, 125, 1, 140]);
  assert.deepEqual(dailySeries(list, { timeZone: TZ }).map((d) => [d.day, d.sys, d.n]), [['2026-12-18', 135, 2], ['2026-12-19', 120, 1]]);
  const t = trend([...list, r('2026-12-10T01:00:00Z', 150, 95)], { now: new Date('2026-12-20T00:00:00Z'), days: 7 });
  assert.deepEqual([t.cur.sys, t.prev.sys, t.dSys, t.dDia], [130, 150, -20, -10]);
  assert.equal(trend([], { now: new Date() }).dSys, null);
});

test('AI answers: trusted numbers, unclear numbers, not a monitor, the monitor clock', () => {
  const sentAt = new Date('2026-12-20T01:30:00Z'); // 08:30 Bangkok
  const base = { is_bp_monitor: true, readable: true, systolic: 128, diastolic: 82, pulse: 72, irregular_heartbeat: false, display_date: '', display_time: '', confidence: 0.92 };
  const ok = bp.readingFromAi(base, { sentAt, timeZone: TZ });
  assert.equal(ok.fields.status, 'ok');
  assert.equal(ok.fields.takenAt, sentAt.toISOString());
  const clock = bp.readingFromAi({ ...base, display_date: '2026-12-20', display_time: '08:05' }, { sentAt, timeZone: TZ });
  assert.equal(clock.fields.takenAt, '2026-12-20T01:05:00.000Z');
  // a monitor whose clock was never set keeps the time the photo was sent
  const old = bp.readingFromAi({ ...base, display_date: '2020-01-01', display_time: '00:00' }, { sentAt, timeZone: TZ });
  assert.equal(old.fields.takenAt, sentAt.toISOString());
  assert.equal(old.fields.displayTime, '2020-01-01T00:00');
  const unsure = bp.readingFromAi({ ...base, confidence: 0.4 }, { sentAt, timeZone: TZ });
  assert.equal(unsure.fields.status, 'check');
  assert.equal(unsure.fields.sys, null);
  assert.equal(bp.readingFromAi({ ...base, systolic: 82, diastolic: 128 }, { sentAt, timeZone: TZ }).fields.status, 'check');
  assert.equal(bp.readingFromAi({ ...base, is_bp_monitor: false }, { sentAt, timeZone: TZ }).kind, 'not_bp');
  assert.deepEqual(bp.BP_SCHEMA.required.slice().sort(), Object.keys(bp.BP_SCHEMA.properties).sort());
});

test('readings: save, resend is a duplicate, fix an unreadable photo, edit, delete', async () => {
  const svc = makeSvc({ id: 'C' + '1'.repeat(32), type: 'group' });
  const now = new Date('2026-12-20T01:30:00Z');
  const a = await bp.addReading(svc, { sys: 128, dia: 82, pulse: 72, person: 'แม่', userId: 'U1', source: 'text', takenAt: now.toISOString() }, { now });
  assert.ok(a.reading);
  const again = await bp.addReading(svc, { sys: 128, dia: 82, pulse: 72, person: 'แม่', userId: 'U1', takenAt: now.toISOString() }, { now });
  assert.equal(again.duplicate.id, a.reading.id);
  // the same numbers for someone else are their own reading
  assert.ok((await bp.addReading(svc, { sys: 128, dia: 82, pulse: 72, person: 'พ่อ', takenAt: now.toISOString() }, { now })).reading);
  await assert.rejects(bp.addReading(svc, { sys: 80, dia: 120 }, { now }), (e) => e.code === 'invalid');

  const photo = await bp.addReading(svc, { status: 'check', userId: 'U2', fileId: 'f1', source: 'photo', takenAt: now.toISOString() }, { now });
  assert.equal((await bp.pendingCheck(svc, 'U2', { now })).id, photo.reading.id);
  assert.equal(await bp.pendingCheck(svc, 'U1', { now }), null);
  assert.equal(await bp.pendingCheck(svc, 'U2', { now: new Date(now.getTime() + 2 * 3_600_000) }), null);
  const fixed = await bp.updateReading(svc, photo.reading.id, { sys: 141, dia: 92, pulse: 80 }, { now });
  assert.equal(fixed.status, 'ok');
  await assert.rejects(bp.updateReading(svc, photo.reading.id, { sys: 50 }, { now }), (e) => e.code === 'invalid');
  assert.equal((await bp.getReading(svc, photo.reading.id)).sys, 141, 'a refused edit changes nothing');
  assert.equal((await bp.updateReading(svc, a.reading.id, { person: '  แม่  ', pulse: '' }, { now })).pulse, null);
  assert.equal((await bp.listReadings(svc)).length, 3);
  assert.equal((await bp.deleteReading(svc, a.reading.id)).id, a.reading.id);
  assert.equal(await bp.deleteReading(svc, a.reading.id), null);
  assert.equal(await bp.updateReading(svc, 'nope', { sys: 120 }, { now }), null);
});

// ------------------------------------------------------- review fixes

import { knownPerson, matchPerson, cleanName, bpQuestion, isRecent, homeAverageHigh, averageLevel, bpGuess } from '../web/shared/bp.js';

test('typed readings: names are not cut up, "bpm" is not a name, time words are hints', () => {
  const p = (t) => parseBpText(t);
  assert.equal(p('120/80 72 bpm').person, '');
  assert.equal(p('120/80 72 bpm').pulse, 72);
  for (const name of ['Chris', 'Diana', 'Pranee', 'มานะ', 'คะแนน']) assert.equal(p(`${name} 120/80`).person, name);
  assert.equal(p('แม่วัดได้120/80').person, 'แม่');
  assert.equal(p('ความดันแม่ 120/80').person, 'แม่');
  assert.equal(p('ครับผม 128/82 72').person, '');
  assert.equal(p('128/82 72 จ้ะ').person, '');
  assert.equal(p('แม่ 120/80 นะคะ').person, 'แม่');
  assert.deepEqual([p('เมื่อคืน 140/90').person, p('เมื่อคืน 140/90').when], ['', 'lastnight']);
  assert.equal(p('120/80 เมื่อวาน').when, 'yesterday');
  assert.equal(p('120/80/70').pulse, 70);
});

test('who an unmentioned message may name', () => {
  assert.equal(knownPerson('', {}), true);
  assert.equal(knownPerson('แม่', {}), true);
  assert.equal(knownPerson('Mom', {}), true);
  assert.equal(knownPerson('ป้าศรี', { people: ['ป้าศรี'] }), true);
  assert.equal(knownPerson('jai', { sender: 'Jai' }), true);
  assert.equal(knownPerson('บ้านเลขที่', { people: ['แม่'] }), false);
  assert.equal(knownPerson('ราคา บาท', {}), false);
});

test('recent readings, the home average, the AI guess', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  assert.equal(isRecent({ takenAt: '2026-12-20T08:00:00Z' }, now), true);
  assert.equal(isRecent({ takenAt: '2026-12-19T12:00:00Z' }, now), false);
  assert.equal(homeAverageHigh({ sys: 136, dia: 80 }), true);
  assert.equal(homeAverageHigh({ sys: 130, dia: 85 }), true);
  assert.equal(homeAverageHigh({ sys: 134, dia: 84 }), false);
  assert.equal(homeAverageHigh({ sys: 150, dia: 95, n: 2 }), false, 'two readings are not a home average yet');
  assert.equal(averageLevel({ sys: 137, dia: 80, n: 10 }), 'homehigh');
  assert.equal(averageLevel({ sys: 185, dia: 112, n: 10 }), 'veryhigh', 'a very high average keeps its label');
  assert.equal(averageLevel({ sys: 137, dia: 80, n: 3 }), 'elevated');
  assert.deepEqual(bpGuess({ sys: 138, dia: 88, pulse: 300 }), { sys: 138, dia: 88, pulse: null });
  assert.equal(bpGuess({ sys: 300, dia: 88 }), null);
  assert.equal(bpGuess(null), null);
});

test('AI: memory / average screens are not readings; a bad pulse alone keeps the reading; the irregular mark needs a clear read', () => {
  const sentAt = new Date('2026-12-20T01:30:00Z');
  const base = { is_bp_monitor: true, stored_or_average: false, readable: true, systolic: 128, diastolic: 82, pulse: 72, irregular_heartbeat: true, display_date: '', display_time: '', confidence: 0.92 };
  assert.equal(bp.readingFromAi({ ...base, stored_or_average: true }, { sentAt, timeZone: TZ }).kind, 'stored');
  const badPulse = bp.readingFromAi({ ...base, pulse: 7 }, { sentAt, timeZone: TZ }).fields;
  assert.deepEqual([badPulse.status, badPulse.sys, badPulse.pulse], ['ok', 128, null]);
  assert.equal(bp.readingFromAi(base, { sentAt, timeZone: TZ }).fields.irregular, true);
  assert.equal(bp.readingFromAi({ ...base, confidence: 0.3 }, { sentAt, timeZone: TZ }).fields.irregular, false);
  assert.match(bp.bpPrompt('2026-12-20'), /plain or blinking heart next to the pulse is NOT/);
  assert.deepEqual(bp.BP_SCHEMA.required.slice().sort(), Object.keys(bp.BP_SCHEMA.properties).sort());
});

test('resends by source; a second measurement a few minutes later is kept', () => {
  const t = '2026-12-20T01:00:00.000Z';
  const list = [{ id: 'a', status: 'ok', sys: 120, dia: 80, pulse: null, person: 'แม่', userId: 'U1', takenAt: t, createdAt: t, fileId: 'f1', displayTime: '2026-12-20T08:00' }];
  const e = (over) => ({ sys: 120, dia: 80, pulse: null, person: 'แม่', userId: 'U1', createdAt: '2026-12-20T01:01:00.000Z', source: 'text', ...over });
  assert.equal(bp.findResend(list, e({}))?.id, 'a', 'same person, same numbers, 1 minute');
  assert.equal(bp.findResend(list, e({ createdAt: '2026-12-20T01:04:00.000Z' })), null, 'a real second measurement');
  assert.equal(bp.findResend(list, e({ userId: 'U2' })), null);
  assert.equal(bp.findResend(list, e({ source: 'photo', userId: 'U2', fileId: 'f1' }))?.id, 'a');
  assert.equal(bp.findResend(list, e({ source: 'photo', userId: 'U2', displayTime: '2026-12-20T08:00', createdAt: '2026-12-20T03:00:00.000Z' }))?.id, 'a');
  assert.equal(bp.findResend(list, e({ source: 'app', takenAt: t }))?.id, 'a');
  assert.equal(bp.findResend(list, e({ source: 'app', takenAt: '2026-12-20T01:02:00.000Z' })), null);
});

test('a photo of a typed reading attaches to it; "wrong" keeps the photo and waits; delete trashes the photo', async () => {
  const svc = makeSvc({ id: 'C' + '2'.repeat(32), type: 'group' });
  const now = new Date('2026-12-20T01:30:00Z');
  const typed = (await bp.addReading(svc, { sys: 131, dia: 84, pulse: 70, userId: 'U1', person: 'แม่', source: 'text', takenAt: now.toISOString() }, { now })).reading;
  const later = new Date(now.getTime() + 3 * 60_000);
  const att = await bp.attachPhotoToTyped(svc, { sys: 131, dia: 84, pulse: 70, takenAt: later.toISOString(), fileId: 'p1', fileName: 'x.jpg' }, { userId: 'U1', now: later });
  assert.equal(att.id, typed.id);
  assert.equal(att.fileId, 'p1');
  assert.equal(await bp.attachPhotoToTyped(svc, { sys: 131, dia: 84, pulse: 70, takenAt: later.toISOString(), fileId: 'p2' }, { userId: 'U1', now: later }), null, 'already has a photo');

  const muchLater = new Date(now.getTime() + 3 * 3_600_000);
  const reset = await bp.resetToCheck(svc, typed.id, { userId: 'U9', now: muchLater });
  assert.deepEqual([reset.status, reset.sys, reset.fileId, reset.rejected.sys, reset.ai], ['check', null, 'p1', 131, undefined]);
  assert.equal(bp.bpGuess(reset.ai), null, 'the numbers called wrong are not offered again');
  assert.equal((await bp.pendingCheck(svc, 'U9', { now: new Date(muchLater.getTime() + 60_000) })).id, typed.id, 'waits for the person who said it was wrong');
  assert.equal((await bp.deleteReading(svc, typed.id)).id, typed.id);
  assert.deepEqual(svc.drive.trashed, ['p1']);
  assert.deepEqual(await bp.people(svc), []);
});

test('round 2: how people really type readings', () => {
  const p = (t) => parseBpText(t);
  const who = (t, opts = {}) => matchPerson(p(t).person, { people: ['แม่', 'ยายมะลิ', 'ของขวัญ'], sender: 'Nok', ...opts });
  // time words: longer forms first, and none of them becomes a name
  for (const [t, when] of [['เมื่อคืนนี้ 140/90', 'lastnight'], ['เมื่อวานเย็น 140/90', 'yesterdayevening'], ['เมื่อวานซืน 140/90', 'daybefore'], ['เมื่อเช้านี้ 130/80', 'morning'], ['ตอนเย็น 130/80', ''], ['เย็น 130/80', ''], ['morning 128/82', ''], ['แม่ 140/90 หลังอาหาร', '']]) {
    assert.equal(p(t).when, when, t);
    assert.notEqual(who(t), null, t);
  }
  // units and slashes
  for (const t of ['SYS/DIA/PUL 128/82/72', '128/82 72/min', '128/82 mmHg 72', '128/82 bpm 72', '128/82 72 ครั้งต่อนาที', '128/82 72 ครั้ง ต่อ นาที']) {
    assert.deepEqual([p(t).sys, p(t).dia, p(t).pulse, p(t).person], [128, 82, 72, ''], t);
  }
  // particles, honorifics, possessives
  for (const [t, name] of [['แม่ค่ะ 128/82', 'แม่'], ['140/90 ค่ะ แม่', 'แม่'], ['คุณแม่ 128/82', 'แม่'], ['my mom 128/82', 'mom'], ["Mom's 128/82", 'Mom'], ['ของแม่ 128/82', 'แม่'], ['ค่าา 120/80', ''], ['120/80 ครับบบ', ''], ['ยายมะลิ 120/80 นะคะ', 'ยายมะลิ'], ['ยายวัดเมื่อเช้า 150/95', 'ยาย'], ['ผม 130/85', ''], ['Nok 130/85', '']]) {
    assert.equal(who(t), name, t);
  }
  assert.equal(who('ของขวัญ 120/80'), 'ของขวัญ', 'a known name is matched as written first');
  assert.equal(who('มานะ 120/80'), null, 'an unknown name is not a family word');
  assert.equal(cleanName('มานะ'), 'มานะ');
  assert.equal(cleanName('น้องมิวค่ะ'), 'น้องมิว');
  // a bare pair needs something that says blood pressure before it is logged unmentioned
  assert.equal(p('99/45').signal, false);
  assert.equal(p('120/80').signal, true);
  assert.equal(p('ความดัน 95/45').signal, true);
  assert.equal(p('95/45 60').signal, true);
  // a question goes to the AI
  assert.equal(bpQuestion('140/90 สูงไหม'), true);
  assert.equal(bpQuestion('แม่ 140/90'), false);
});

test('round 2: resends by person; a photo joins the reading typed for it', async () => {
  const t = '2026-12-20T01:00:00.000Z';
  const typed = { id: 'm', status: 'ok', sys: 120, dia: 80, pulse: null, person: 'แม่', userId: 'U1', takenAt: t, createdAt: t, fileId: '', source: 'text' };
  const e = (over) => ({ sys: 120, dia: 80, pulse: null, person: 'แม่', userId: 'U1', createdAt: '2026-12-20T01:01:00.000Z', source: 'text', ...over });
  assert.equal(bp.findResend([typed], e({}))?.id, 'm');
  assert.equal(bp.findResend([typed], e({ person: 'พ่อ' })), null, 'the same numbers for another person');
  assert.equal(bp.findResend([typed], e({ takenAt: '2026-12-19T01:01:00.000Z' })), null, 'yesterday\'s value typed after today\'s');
  assert.equal(bp.findResend([typed], e({ source: 'photo', person: 'Nok' })), null, 'a photo is not a resend of a typed reading');

  // typed last night's value a minute ago; the monitor clock says 22:10 yesterday
  const svc = makeSvc({ id: 'C' + '3'.repeat(32), type: 'group' });
  const now = new Date('2026-12-20T01:30:00Z');
  const lastNight = '2026-12-19T14:00:00.000Z';
  const r = (await bp.addReading(svc, { sys: 131, dia: 84, userId: 'U1', person: 'แม่', source: 'text', takenAt: lastNight }, { now })).reading;
  const soon = new Date(now.getTime() + 60_000);
  const photo = { sys: 131, dia: 84, pulse: 70, takenAt: '2026-12-19T15:10:00.000Z' };
  assert.equal(bp.typedMatch(await bp.listReadings(svc), photo, { now: soon, userId: 'U1' })?.id, r.id, 'matched by when it was typed');
  assert.equal(bp.typedMatch(await bp.listReadings(svc), photo, { now: soon, userId: 'U2', person: 'พ่อ' }), null, 'someone else\'s photo with the same numbers');
  assert.equal(bp.typedMatch(await bp.listReadings(svc), photo, { now: soon, userId: 'U2', person: 'แม่' })?.id, r.id, 'the photo of the person it was typed for');
  assert.equal(bp.typedMatch(await bp.listReadings(svc), { ...photo, takenAt: soon.toISOString() }, { now: soon, userId: 'U1' }), null, 'today\'s photo never joins last night\'s value');
  const att = await bp.attachPhotoToTyped(svc, { ...photo, fileId: 'p9' }, { now: soon, userId: 'U1' });
  assert.deepEqual([att.id, att.fileId, att.pulse], [r.id, 'p9', 70], 'the photo fills in the pulse');
  // much later, by another member, with a different clock: a new reading
  assert.equal(bp.typedMatch(await bp.listReadings(svc), { ...photo, takenAt: now.toISOString() }, { now: new Date(now.getTime() + 3_600_000), userId: 'U1' }), null);
  // a photo a resend made unnecessary goes to the trash
  await bp.dropPhoto(svc, 'p10');
  assert.deepEqual(svc.drive.trashed, ['p10']);
  assert.equal((await bp.attachPhoto(svc, r.id, { fileId: 'p11' }, { now })), null, 'already has a photo');
});

test('round 3: names stay whole, questions are questions, time of day', () => {
  const p = (t) => parseBpText(t);
  const who = (t) => matchPerson(p(t).person, { people: ['แม่'], sender: 'Nok' });
  assert.equal(who('ยายเย็น 130/80'), null, 'เย็น is a name, not "evening"');
  assert.equal(who('พี่จา 130/80'), null, 'จา is a nickname, not a particle');
  assert.equal(who('ยายวัดตอนเย็น 130/80'), 'ยาย');
  assert.equal(who('แม่ผม 130/80'), 'แม่');
  assert.equal(who('แม่ คร้าบ 130/80'), 'แม่');
  assert.equal(p('Min 120/80').person, 'Min');
  assert.equal(p('แม่ หลังกินยา 140/90').person, 'แม่');
  assert.equal(p('ล่าสุด 128/82').person, '');
  assert.equal(cleanName('น้องแนน'), 'น้องแนน', 'a real double letter stays');
  assert.equal(cleanName('น้องมิวค่าา'), 'น้องมิว');
  assert.equal(bpQuestion('ไหม 120/80'), false, 'ไหม is a nickname here');
  assert.equal(bpQuestion('แม่ 128/82 ปกติดี'), false);
  assert.equal(bpQuestion('140/90 ปกติไหมคะ'), true);
  assert.equal(p('เมื่อวานเช้า 130/80').when, 'yesterdaymorning');
  assert.equal(p('this morning 130/80').when, 'morning');
});

test('round 3: "not a monitor photo" gives the photo to the group archive', async () => {
  const svc = makeSvc({ id: 'C' + '4'.repeat(32), type: 'group' });
  const moved = [];
  svc.health = { drive: svc.drive, store: svc.store };
  svc.drive.adoptFile = async (id) => { moved.push(id); return { id, name: 'x_bp.jpg' }; };
  const now = new Date('2026-12-20T01:30:00Z');
  const c = (await bp.addReading(svc, { status: 'check', userId: 'U1', fileId: 'f7', source: 'photo' }, { now })).reading;
  const ok = (await bp.addReading(svc, { sys: 120, dia: 80, userId: 'U1', source: 'text' }, { now })).reading;
  assert.equal(await bp.releasePhoto(svc, ok.id), null, 'only a photo waiting for numbers');
  const r = await bp.releasePhoto(svc, c.id);
  assert.deepEqual([r.id, r.file.id, moved], [c.id, 'f7', ['f7']]);
  assert.equal(await bp.getReading(svc, c.id), null);
});
