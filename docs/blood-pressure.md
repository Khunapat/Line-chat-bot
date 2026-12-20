# Blood-pressure log (LINE group)

A LINE group can keep a blood-pressure log: send a photo of the monitor's
screen and JaiJa reads the numbers, keeps the photo in its own Drive folder,
and adds the reading to a log and charts in the web app. Only the group's
members can see it.

## Switching it on

1. Add JaiJa to the group and make sure the group has a host (someone taps
   "ใช้ Drive ของฉัน" the first time JaiJa joins).
2. The host types `@JaiJa เปิดบันทึกความดัน` in the group. Only the host can
   switch it on or off, because the photos go to the host's Drive and to the
   AI. `@JaiJa ปิดบันทึกความดัน` switches it off again; saved readings stay.

## In the group

| Send | What happens |
| --- | --- |
| A photo of the monitor screen | The AI reads SYS, DIA, pulse, the irregular-heartbeat mark and the monitor's clock. The photo goes to the group's private health folder (below), and the group gets a card with the reading, its level, who and when, a "see chart" button and a "numbers are wrong" link. |
| A photo the AI can't read clearly | The photo is kept and JaiJa asks for the numbers, offering its guess as a "yes" button. The next values that person types fill it in: with `@JaiJa`, or without it when the message is just the numbers and a few words (not a question). "Not a monitor photo" takes it out of the log and files it with the group's other photos. |
| "Numbers are wrong" on a photo reading | The numbers are cleared, the photo stays, and the next values the person types fill it in. The wrong numbers are not offered again. A typed reading is deleted instead. |
| A photo of a memory or average screen (M, MEM, AVG) or an error | Not logged: it is not a new measurement. |
| `128/82 72`, `แม่ค่ะ 135/88 80`, `คุณพ่อ 140/90`, `SYS 128 DIA 82 PUL 72` | Logged without mentioning the bot when the message is just the numbers, or the numbers and a name the group already logs for (or แม่ / พ่อ / ยาย …, also with คุณ or a polite ending, or the sender; ผม / หนู / me mean the sender), and it looks like blood pressure (a pulse, a word like ความดัน / SYS, or a typical home reading). Anything else, like `บ้านเลขที่ 99/45` or `99/45`, is left alone unless it mentions `@JaiJa`. With `@JaiJa`, a new one-word name is taken as given (`@JaiJa น้องมิว 120/80`); a longer sentence goes to the AI. |
| `เมื่อคืน 140/90`, `120/80 เมื่อวาน`, `เมื่อวานเช้า / เมื่อวานเย็น`, `เมื่อเช้า 130/85`, `เมื่อวานซืน 130/85` | Logged at last night (21:00), this time yesterday, yesterday morning (07:30) or evening (19:00), this morning (07:30, when typed after 11:00), or this time the day before. Words like ตอนเย็น / ก่อนนอน / หลังอาหาร / หลังกินยา are not taken as a name. |
| `@JaiJa ความดัน` | The latest reading, the 7-day average (flagged when an average of 6 or more home readings is 135/85 or above) and the change against the 7 days before. |
| `@JaiJa 140/90 สูงไหม` | A question: answered by the AI, not logged. |
| Any other photo | Archived like any group photo (not logged). |

A reading counts as a resend, and is logged once, when it is the same photo or
the same screen (same numbers and monitor clock), the same photo numbers from the
same sender within 2 minutes, or the same typed numbers for the same person and
time within 2 minutes. A real second measurement a few minutes later, or the
same numbers for someone else, is kept. A monitor photo of numbers the same sender typed, or someone typed for
the sender, in the last 20 minutes (or measured within 20 minutes of the monitor's
clock) is attached to that reading instead of being logged twice, and fills in
its pulse. A value typed with a time word ("เมื่อคืน") only takes a photo whose
monitor clock is within a few hours of it.
A resend is not uploaded. If the monitor shows a date and time within the last
36 hours, that is the reading's time; otherwise it is when the photo was sent
(many monitors' clocks were never set).

With `AUTO_SCAN=off` (or no AI configured) photos are not read: every photo is an
ordinary group photo, and readings come from typed values. When the AI fails for
one photo (a quota or an error), the photo waits for typed numbers.

## In the web app

Group members open the card's "ดูกราฟ" button, or **ของฉัน › บันทึกความดัน**:

- **บันทึก (Log)**: the latest reading with its photo, photos still waiting
  for numbers, then every reading by day. Filter by person.
- **กราฟ (Charts)**: 7 / 30 / 90 days or all; average, highest, lowest,
  count, change against the period before, systolic/diastolic and pulse charts
  by date (one point per reading, or per day when there are many), morning vs
  afternoon-evening averages, how readings spread over the levels, and a daily
  table.
- **A reading**: the photo (open it larger on the page), and its numbers, time, person,
  note and irregular-heartbeat flag, which anyone in the group can correct or
  delete. Deleting moves the photo to the Drive trash (restorable for 30 days).

## Levels

Single readings use the office categories used in Thailand: ปกติค่อนข้างสูง
(high-normal) from 130/85, high from 140/90, very high from 180/110, low below
90/60; pulse below 50 or above 100 is marked. Averages of home readings are also
checked against 135/85, the usual home cut-off. Levels describe a number and are
not a diagnosis. A very high reading from the last few hours tells people to sit,
measure again and contact a doctor today, and to call 1669 at once with warning
symptoms; an older one only suggests seeing a doctor. The bands live in
`web/shared/bp.js` (`BP_BANDS`, `BP_LOW`, `PULSE_BANDS`, `HOME_AVG_HIGH`).

## Privacy

- Photos and readings live in `LineArchive/บันทึกความดัน/<group> (<last 6 of the group id>)/`
  (readings in its `_data/bp.json`) in the host's Google Drive, one folder per
  group even when two groups share a name. That folder is separate from the
  group's own folder, which the host may share by link, and JaiJa never shares
  it. Nothing of it is in the gallery, the library or the chat's file tools
  (recent files, file search, "name the last file"), which only see the chat's
  own archive folder.
- The web app shows the log only to the host and current members of the group,
  checked with LINE on each request. Photos are fetched with the signed-in
  session and are not cached; there is no public link to them. A personal chat
  has no log.
- Photos are read by the same AI as the chat (Gemini or Claude). Typed values
  never use the AI. The log never writes readings or the AI's text to the
  server logs.

## Files

- `web/shared/bp.js`: typed values, validation, levels, averages, trend.
- `src/bpService.js`: the AI schema and prompt, saving and editing readings.
- `src/index.js`: the group flow (`handleBpPhoto`, `handleBpText`, `bp_*` buttons).
- `src/appApi.js`: `/api/app/bp` (group members only).
- `web/app/js/views/bp.js`, `web/app/js/bpChart.js`: the log, the editor and the charts.
