# LINE personal assistant → Google Drive

A LINE Official Account that works like a friend-plus-secretary in one chat:

| Say / send | What happens |
| --- | --- |
| a photo, video, voice note, PDF, any file | saved to `My Drive/LineArchive/YYYY-MM-DD/`, reply is a card with an **เปิดไฟล์** button |
| a link | appended to that day's `notes.md` |
| `เก็บไฟล์ bookbank ให้หน่อย` | renames the file you just sent so it is easy to find |
| `ขอไฟล์ bookbank หน่อย` | finds it in Drive and sends the card back |
| `ช่วยจำ ที่จอดรถชั้น 3 B12` | remembers it |
| `จอดรถไว้ไหน` / `ขอเลขบัญชี X` | recalls it and tells you when it was saved |
| `เตือนกินยา 19.00` / `เตือนทุกเย็น 18.00 กินยา` | one-off or recurring reminder, card with **เปลี่ยนเวลา / ยกเลิก** |
| `พรุ่งนี้มีเตือนอะไรบ้าง` | lists reminders |
| `ลง calendar พรุ่งนี้ team dinner 18.09` | creates a Google Calendar event |
| `เตือนและลง calendar 15.00 โทรหาลูกค้า` | does both |
| a poster, PDF, or link for a competition, application, scholarship, course, or event | reads it, records title, deadline, dates, eligibility, cost, contact; replies with a card; alerts 7, 3 and 1 days before and on the deadline day; adds an all-day calendar entry; keeps `Opportunities.md` in Drive |
| a poster **and** a message or link about the same call | one record, not two: the new details are folded into the saved one (the model compares against the saved list; a poster and text sent together are read one after the other). The card offers **แยกเป็นอันใหม่** if it guessed wrong, or **รวมเลย** when something only looks related |
| `มีอะไรใกล้หมดเขตบ้าง` / menu **Deadline** | the deadline list: a date badge coloured by urgency, the countdown, a **ลบ** button per row (with **เอาคืน** to undo), tap a row for details. Applied and closed items sit at the bottom |
| `เตือน deadline ก่อน 10 5 2 1 วัน 20:00` | changes when deadline alerts go out (no AI needed); also **ตั้งเวลาเตือน** in the Deadline list, or per item via **ตั้งเตือนอันนี้** |
| **สมัครแล้ว หยุดเตือน** on a deadline or alert card | stops that item's remaining alerts (undo with **เตือนต่อ**) |
| `หา ใบเสร็จ` / `หา receipt` | searches files (names, captions, tags), memories and deadlines at once. Every photo and PDF gets a caption and tags when it arrives, and is renamed after the caption, so keyword search works even for photos |
| menu **ไฟล์/รูป** | recent files plus a link to the **gallery**: a private calendar page served by the bot, one tap per day to see that day's photos and files as thumbnails, with search. Links expire after 24 hours |
| anything else | chats back in casual Thai (or English if you write English) |

A rich menu at the bottom of the chat (Thai, or English for people who
choose English) leads with **ตั้งเตือน**, then **สิ่งที่จำไว้ · แกลเลอรี** and
**แจ้งเตือน · Deadline · ไฟล์/รูป · ของฉัน**.

**JaiJa web app** (`/app`, opened as a LIFF app inside LINE): วันนี้ (planner
with week strip and month view, reminders, deadlines, Calendar events, what
was saved each day), the reminder manager and editor, Deadlines (detail,
applied, alerts, split, delete/undo), คลัง (files, links and remembered
facts, personal or a group you belong to) and ของฉัน (account, counts, shared
AI usage, language ไทย/English, chat tone). Sign-in is checked with LINE on
the server. See `docs/canvas-implementation-handoff.md`.

Everything lives in **your own Google Drive**, nothing expires, and only your
LINE user ID is allowed to talk to the bot.

```
My Drive/LineArchive/
├── 2026-09-08/
│   ├── notes.md                      ← links & text of the day
│   ├── 21-32-10_image_5501234.jpg
│   └── bookbank.pdf                  ← renamed via "เก็บไฟล์ bookbank"
├── _data/
│   ├── memory.json                   ← things you asked it to remember
│   ├── reminders.json
│   ├── opportunities.json            ← posters / links with deadlines
│   ├── files.json                    ← captions and tags for search
│   ├── settings.json                 ← deadline alert schedule
│   └── state.json
└── Opportunities.md                  ← readable deadline table
```

## How it works

```
Phone/PC ─LINE─▶ LINE Platform ─webhook─▶ Cloud Run (this app) ─▶ Google Drive / Calendar
                                    ▲                │
                        Cloud Scheduler (every min) ─┘  fires due reminders (push message)
                                                     └─▶ Gemini or Claude (intent + chat persona)
```

* `src/index.js` – Express webhook. Signature check, media download, tool handlers, postbacks, `/cron/reminders`.
* `src/brain.js` – the Thai "friend + secretary" persona and its tools
  (`remember`, `recall`, `find_file`, `name_last_file`, `set_reminder`, `add_calendar_event`, …).
* `assets/icons-src/icons.mjs` – hand-drawn card icons (SVG source); `npm run icons` renders them to `assets/public/icons`, which the app serves at `/static/icons`.
* `src/providers/gemini.js`, `src/providers/anthropic.js` – interchangeable
  model back-ends. Gemini has a free tier; Claude is paid and stronger.
* `src/drive.js` – Drive folders, uploads, search, rename, JSON documents.
* `src/store.js` – memory / reminders / per-user state persisted as JSON in Drive.
* `src/reminders.js` – scheduling, recurrence, Thai date phrases ("พรุ่งนี้ 10:15 น.").
* `src/calendar.js` – Google Calendar events.
* `src/opportunities.js` – reads posters / pages with the model (deadlines, captions, tags), deadline maths, `Opportunities.md`.
* `src/deadlines.js` – pure deadline logic: alert schedule, "is this the same call?" matching, merging two readings, list order.
* `src/deadlineService.js` – saving / merging / splitting deadlines, planning their alerts and calendar entries, delete with undo, "applied".
* `src/gallery.js` – the calendar gallery page and its API, signed expiring links, thumbnail proxy.
* `src/tenants.js`, `src/oauth.js` – one Drive per person or group; the "connect your Drive" flow.
* `src/flex.js` – the beige cards with olive buttons.
* `src/subscriptions.js`, `src/subscriptionService.js`, `src/chargeParse.js`, `src/moneyHook.js` – subscriptions and free trials: reminders before a trial ends, matching card charges from forwarded bank e-mails / SMS, questions about new ones. See [docs/subscriptions.md](docs/subscriptions.md).
* `web/shared/bp.js`, `src/bpService.js`, `web/app/js/views/bp.js` – a group's blood-pressure log: monitor photos read and filed, typed values, log and charts in the web app. See [docs/blood-pressure.md](docs/blood-pressure.md).
* `scripts/get-refresh-token.js` – one-time Google OAuth (Drive + Calendar scopes).
* `src/appApi.js`, `src/appAuth.js`, `src/webApp.js`, `web/app/` – the web app: LINE-verified sessions, the JSON API, the static page.
* `web/shared/` – `i18n.js` (every Thai/English string for app and bot), `dates.js`, `recurrence.js`; used by server and browser alike.
* `src/lang.js`, `src/prefs.js` – the language of the chat being handled; per-person language and tone.
* `scripts/setup-rich-menu.js` + `assets/richmenu.{th,en}.png` + `assets/richmenu-areas.{th,en}.json` – the bottom menus (source: `assets/richmenu-src/richmenu.html`, `npm run richmenu-image`).
* `scripts/preview-app.mjs`, `scripts/verify-app.mjs` – local preview of the web app with fictional data, and browser checks against it.
* `design/` – the Claude Design canvas source (31 boards) and its assets.

The chat brain needs one API key. **Gemini** is free for personal use: get a
key at <https://aistudio.google.com/apikey> and set `GEMINI_API_KEY`. Or set
`ANTHROPIC_API_KEY` to use Claude (paid). Without either key the bot still
archives everything and understands the keyword commands (`ขอไฟล์ …`,
`เก็บไฟล์ …`, `ช่วยจำ …`, `ขอ … หน่อย`), but reminders, calendar and free chat
are off.

## Sharing with family and friends

Out of the box the bot serves only the LINE user ids in `ALLOWED_USER_IDS`,
using the Drive you connected at setup. To let other people use it **with
their own Google Drive**:

1. In the Cloud Console, **Google Auth Platform → Clients → Create client**,
   type **Web application**. Under *Authorised redirect URIs* add
   `https://<your Cloud Run URL>/oauth/callback`. Copy the client id and secret.
2. Put them in `.env` as `GOOGLE_WEB_CLIENT_ID` / `GOOGLE_WEB_CLIENT_SECRET`
   (the setup script asks for them), optionally set `INVITE_CODE`, and re-run
   `./scripts/setup.sh`.
3. Anyone who adds the bot now gets a **เชื่อม Google Drive** button (after
   typing the invite code, if you set one). After consenting, everything they
   send goes to `LineArchive/` in *their* Drive: files, memory, reminders,
   deadlines, gallery, and calendar entries. Your Drive is never touched.
   They can disconnect from ตั้งค่า at any time.

**Groups.** Invite the bot into a LINE group. It asks for a host; a member
who has connected their Drive taps **ใช้ Drive ของฉันเป็นที่เก็บของกลุ่ม**.
From then on photos, files and links posted in the group are archived to
`LineArchive/Groups/<group name>` in the host's Drive, deadline posters are
recorded, and reminders are posted to the group. The bot answers text in a
group only when mentioned or addressed by name (`@JaiJa เตือน...`). The host
can tap **แชร์ลิงก์โฟลเดอร์ให้กลุ่ม** to post an anyone-with-the-link view
link to the folder.

Where things are stored: each person's tokens live in the owner's Drive at
`LineArchive/_data/tenants.json`. Treat that file as private.

## Fastest setup: one script in Cloud Shell

You still have to create two things in a browser (a LINE channel and a Google
OAuth client, steps A and B below). After that, one script does everything
else: Drive/Calendar permission, Cloud Run deploy, reminder scheduler, rich
menu, and registering the webhook with LINE.

1. Open <https://shell.cloud.google.com> (a terminal in your browser, already
   logged in to your Google account, with gcloud and Node.js installed).
2. Paste:

   ```bash
   git clone -b claude/line-chatbot-drive-archiver-vbygyl https://github.com/Khunapat/Line-chat-bot.git
   cd Line-chat-bot
   ./scripts/setup.sh
   ```

3. Answer the prompts (LINE secret, token, your user ID, Google client ID and
   secret, Gemini key, bot name). For the Google permission step it prints
   a URL: open it, approve, then paste the address the browser lands on
   (starting with `http://localhost:53682/?code=`) back into the terminal.
4. When it finishes, flip **Use webhook** on in the LINE Developers Console
   (Messaging API tab). That switch is the one thing LINE does not let a
   script change.

Re-run `./scripts/setup.sh` to redeploy after updating the code. Settings are
kept in `.env` inside Cloud Shell (which persists your home directory).

## Manual setup

You need: a LINE account, a Google account, a Gemini API key
(<https://aistudio.google.com/apikey>, free), the
[gcloud CLI](https://cloud.google.com/sdk/docs/install), and Node.js 20+ on
your computer for the two one-time scripts.

### A. LINE channel

1. <https://developers.line.biz/console/> → create a **Provider** → **Create a Messaging API channel**.
2. **Basic settings** tab → copy **Channel secret** → `LINE_CHANNEL_SECRET`.
3. **Messaging API** tab → **Issue** a long-lived channel access token → `LINE_CHANNEL_ACCESS_TOKEN`.
4. Scan the QR code on that tab to add the bot as a friend.
5. In [LINE Official Account Manager](https://manager.line.biz/) → Settings → Response settings: turn **off** *Auto-response messages* and *Greeting message* (the bot sends its own).

### B. Google OAuth client

1. <https://console.cloud.google.com/> → new project (e.g. `line-assistant`).
2. **APIs & Services → Library** → enable **Google Drive API** and **Google Calendar API**.
3. **OAuth consent screen** → External → app name + your email → add yourself under *Test users*.
   Then click **Publish app**. (In "Testing" mode Google expires refresh tokens after 7 days.)
4. **Credentials → Create credentials → OAuth client ID** → type **Desktop app** →
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

### C. Refresh token (once, on your computer)

```bash
git clone <this repo> && cd line-chat-bot
npm install
GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... npm run get-token
```

Open the printed URL, sign in, accept Drive + Calendar access. Copy the printed
`GOOGLE_REFRESH_TOKEN=...`.

### D. Deploy to Cloud Run

```bash
gcloud auth login
gcloud config set project <your-project-id>
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com

gcloud run deploy line-assistant \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --memory 512Mi --timeout 300 \
  --min-instances 0 --max-instances 1 \
  --set-env-vars "LINE_CHANNEL_SECRET=...,LINE_CHANNEL_ACCESS_TOKEN=...,GOOGLE_CLIENT_ID=...,GOOGLE_CLIENT_SECRET=...,GOOGLE_REFRESH_TOKEN=...,GEMINI_API_KEY=...,CRON_SECRET=<random string>,TIMEZONE=Asia/Bangkok,BOT_NAME=JaiJa,USER_NAME=<your nickname>"
```

`--max-instances 1` matters: state is a JSON file in Drive, and two containers
must not write it at the same time. `--allow-unauthenticated` is required so
LINE can reach the webhook; the app rejects anything without a valid LINE
signature.

The command prints a **Service URL** like `https://line-assistant-xxxx.a.run.app`.

Back in the LINE Developers Console → Messaging API tab:

1. **Webhook URL** = `https://line-assistant-xxxx.a.run.app/webhook` → Update → **Verify**.
2. Turn **Use webhook** on.

### E. Lock the bot to you

Send any message. The bot replies with your LINE user ID (starts with `U`):

```bash
gcloud run services update line-assistant --region asia-southeast1 \
  --update-env-vars ALLOWED_USER_IDS=Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

### F. Reminders (Cloud Scheduler, every minute)

```bash
gcloud scheduler jobs create http line-assistant-reminders \
  --location asia-southeast1 \
  --schedule "* * * * *" \
  --uri "https://line-assistant-xxxx.a.run.app/cron/reminders" \
  --http-method GET \
  --headers "X-Cron-Secret=<the CRON_SECRET you set above>"
```

Reminders are delivered as push messages. The free LINE plan includes a
monthly push quota (a few hundred), which is plenty for personal reminders;
every other reply the bot sends uses free reply tokens.

### G. Rich menu (bottom buttons)

```bash
LINE_CHANNEL_ACCESS_TOKEN=... npm run rich-menu
```

Uploads the Thai and English menus, names them with the aliases the bot uses
to switch a person's menu when they pick a language (`jaija-th`, `jaija-en`)
and makes Thai the default. With `LIFF_ID` set, **ของฉัน** opens the web app.
To change the artwork edit `assets/richmenu-src/richmenu.html`, run
`npm run richmenu-image`, then upload again.

### H. Web app (LIFF), optional

1. In the LINE Developers Console, in the **same provider** as the Messaging
   API channel (so user IDs match), create a **LINE Login** channel and add a
   LIFF app: size Full, endpoint `https://<service>/app`, scopes `openid` and
   `profile`.
2. Set `LIFF_ID` on Cloud Run (the LINE Login channel id is its first part;
   or set `LINE_LOGIN_CHANNEL_ID`). Optionally `APP_SESSION_SECRET`.
3. Re-run `npm run rich-menu` so **ของฉัน** opens the app.

## Configuration

| Variable | Description |
| --- | --- |
| `LINE_CHANNEL_SECRET` / `LINE_CHANNEL_ACCESS_TOKEN` | From the LINE Developers Console |
| `ALLOWED_USER_IDS` | Comma-separated LINE user IDs. Empty = "tell me my ID" mode |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REFRESH_TOKEN` | OAuth for your Google account |
| `GOOGLE_CALENDAR_ID` | Calendar to write to (default `primary`) |
| `DRIVE_ROOT_FOLDER_NAME` | Top-level Drive folder (default `LineArchive`) |
| `TIMEZONE` | IANA zone for folders, reminders, calendar (default `Asia/Bangkok`) |
| `GEMINI_API_KEY` | Enables the chat brain with Gemini (free tier). Optional |
| `GEMINI_MODEL` | Default `gemini-3.6-flash`. Comma-separated list = fallbacks when a model's daily free quota is spent (quota is per model) |
| `ANTHROPIC_API_KEY` | Enables the chat brain with Claude (paid). Optional |
| `CLAUDE_MODEL` / `CLAUDE_EFFORT` | Default `claude-opus-5`, effort `low` |
| `LLM_PROVIDER` | Force `gemini`, `anthropic` or `none`; auto-detected from keys when unset |
| `GALLERY_SECRET` | Signs gallery links. Optional; falls back to `CRON_SECRET` |
| `PUBLIC_URL` | Base URL of the service for gallery links. Optional; learned from the first webhook |
| `GOOGLE_WEB_CLIENT_ID` / `GOOGLE_WEB_CLIENT_SECRET` | "Web application" OAuth client; enables other people connecting their own Drive |
| `INVITE_CODE` | Word new people must send before they can connect. Optional |
| `AUTO_SCAN` | `always` (default): read every poster and link and record deadlines; `ask`: offer a button first; `off`. In a group with the blood-pressure log on, monitor photos are read unless this is `off` (then every photo is an ordinary photo and readings come from typed values). |
| `BOT_NAME` / `USER_NAME` | How the bot refers to itself and to you |
| `CRON_SECRET` | Shared secret for `/cron/reminders` |
| `LIFF_ID` | LIFF app id for the web app (`/app`). Optional; without it the app shows "not set up" |
| `LINE_LOGIN_CHANNEL_ID` | LINE Login channel that issues LIFF ID tokens. Default: the first part of `LIFF_ID` |
| `APP_SESSION_SECRET` | Signs web-app sessions. Optional; falls back to `GALLERY_SECRET` / `CRON_SECRET` |
| `RICH_MENU_ALIAS_TH` / `RICH_MENU_ALIAS_EN` | Rich menu aliases (default `jaija-th` / `jaija-en`) |
| `PORT` | Set by Cloud Run automatically |

## Running locally

```bash
cp .env.example .env   # fill in values
npm install
npm test
node --env-file=.env src/index.js
```

Preview the web app with fictional data and no external calls:
`npm run preview` → <http://127.0.0.1:8090/app> (browser checks:
`node scripts/verify-app.mjs`).

Expose the port with a tunnel (`ngrok http 8080`) and point the LINE webhook
URL at `https://<tunnel>/webhook`. Fire reminders by hand with
`curl -H "X-Cron-Secret: ..." localhost:8080/cron/reminders`.

## Cost

* Cloud Run and Cloud Scheduler free tiers cover personal use.
* Gemini free tier covers a personal bot. If you use Claude instead, each chat turn is a small request, typically well under a cent.
* Files use your normal Google Drive storage.

## Not built yet

* Group chats (reminders that tag friends, fetching files sent in a group).
* Reminders from a photo of a schedule (designed as a draft-and-confirm flow, not built).
* Weekday multi-select repeats; editing a reminder's text from the web app.
* To-do list view.
