<div align="center">
  <a href="https://nufabase.web.app">
    <img src="https://avatars.githubusercontent.com/u/255634825?v=4" alt="nufabase" width="30%">
  </a>

# SMK NURUL FALAH: THE GLIMPSE OF FUTURE

**Real-time notification and communication hub for SMK Nurul Falah.**
A cyberpunk-themed web app built with vanilla JavaScript, Firebase, and OneSignal. No framework, no build step.

[![Live Demo](https://img.shields.io/badge/🔗%20Live%20Demo-nufabase.web.app-00ff41?style=for-the-badge&logo=firebase)](https://nufabase.web.app/)
[![Blog](https://img.shields.io/badge/📖%20Blog%20&%20Changelog-Journal-00f0ff?style=for-the-badge)](https://nufabase.web.app/blog)
[![License](https://img.shields.io/badge/License-BSD%202--Clause-1f4788?style=for-the-badge)](LICENSE)

</div>

---

## About

Nufabase is a school communication hub: a public live chat, class-based chat rooms, push notifications, a photo gallery, and a development journal, all in one cyberpunk-styled site.

The whole project was designed, debugged, and deployed **from a mobile phone** (Xiaomi Redmi A8 Pro, 3 GB RAM / 32 GB ROM) in a mobile browser, with Claude as the AI coding partner. That constraint is why the code is plain, modular vanilla JS instead of a heavy toolchain.

## Features

| Feature | What it does |
|---|---|
| **Global Live Chat** | Anonymous real-time chat on the home page. Syncs across tabs through `BroadcastChannel`, with throttled push (10 s anti-spam) and retry with exponential backoff. |
| **Chat per Kelas** *(beta)* | Google sign-in, Public and Announcement rooms (admin-only write), plus 6 class rooms. Access is request → admin approval in `/dashmin`, enforced in `firestore.rules`, not just the UI. |
| **Voice Notes** | WhatsApp-style recording (Opus, max 30 s) with preview, re-record, and lazy playback. Details below. |
| **Offline-first** | Messages queue in IndexedDB while offline and replay through Background Sync when the connection returns. |
| **Push Notifications** | OneSignal web push (foreground and background) through the `/api/notify` endpoint. |
| **Admin Dashboard** | `/dashmin`: approve or reject class access, manage admins. |
| **Gallery** | Lazy-loaded grid with a lightbox (prev/next), grayscale-to-color hover. |
| **Journal** | `/blog`: timeline of updates, filterable by tag (UPDATE, DESAIN, FEATURE, etc.). |
| **Cyberpunk UI** | Matrix rain canvas, glitch text, neon palette, glassmorphism, music toggle, theme switch. Responsive on mobile and desktop. |

### Voice Notes

Record, preview, and send voice messages from the chat composer (home panel and `/chat`), with no Firebase Storage and no extra service.

- **Recording:** `MediaRecorder` with Opus (`webm`/`ogg`, `audio/mp4` fallback), mono 48 kHz, 64 kbps, echo cancellation, noise suppression, auto gain, max 30 s.
- **Live level meter:** a Web Audio `AnalyserNode` drives the recording bar. Background music pauses while recording and resumes after.
- **Draft before send:** play/pause preview, seekable slider, re-record, or cancel.
- **Transport:** `Blob` → Base64 → one Firestore document in `voice_notes` (`{ d, m, s, ts }`). The chat message only carries a small token: `[🎤 0:12]{voice:<20-char-id>}`.
- **Lazy playback:** audio is fetched only when the user taps play (a single `get()` by ID), decoded, and cached per ID. One player is active at a time.
- **Light chat stream:** the 50-message live listener never downloads audio, so scrolling and notifications stay cheap on low-end phones.
- **Needs a connection:** sending is blocked offline (not queued in the outbox), with a 20 s upload timeout.

| Guardrail | Client (`voice-note.js`) | Server (`firestore.rules`) |
|---|---|---|
| Duration | ≤ 30 s | `s` int, 1–31 |
| Size | blob 800 B – 340 KB | `d` Base64 string ≤ 480,000 chars |
| Format | Opus / AAC via `MediaRecorder` | `m` matches `audio/*`, ≤ 60 chars |
| Fields | `d`, `m`, `s`, `ts` | `keys().hasOnly(['d','m','s','ts'])`, `ts == request.time` |
| Access | lazy read by ID | `get` by 20-char ID only; `list`, `update`, `delete` denied |

---

## Tech Stack

| Technology | Purpose |
|---|---|
| **HTML / CSS / JavaScript** | Pure frontend, no build step |
| **Firebase Firestore** | Real-time database and chat sync |
| **OneSignal** | Cross-device push notifications |
| **Service Worker** | Network-first with cache fallback, background sync, push handling |
| **BroadcastChannel API** | Instant tab-to-tab communication |
| **MediaRecorder + Web Audio API** | Voice note recording and live level meter |

**Why vanilla JavaScript?** Zero build step (ship as-is), no framework overhead (direct DOM and event delegation), and a setup that works on a low-end phone. Logic is split into modules under `assets/logic/`.

## Architecture

```
┌──────────────────────────────────────────────────────┐
│  BROWSER FRONTEND (index.html, chat.html, dashmin)   │
│  Matrix rain · neon UI · live chat · voice notes     │
│  Gallery + lightbox · music toggle · theme control   │
└──────────────────────────────────────────────────────┘
                          ↕
┌──────────────────────────────────────────────────────┐
│  FIREBASE FIRESTORE                                  │
│  global_chat · voice_notes (Base64 Opus, get-by-ID)  │
│  rooms · room_members · polls · profiles (/chat)     │
└──────────────────────────────────────────────────────┘
                          ↕
┌──────────────────────────────────────────────────────┐
│  ONESIGNAL PUSH                                      │
│  Web push · 10 s throttle · retry with backoff       │
└──────────────────────────────────────────────────────┘
                          ↕
┌──────────────────────────────────────────────────────┐
│  SERVICE WORKER (sw.js)                              │
│  Offline queue (IndexedDB) · background sync         │
│  Network-first + cache fallback · push handler       │
└──────────────────────────────────────────────────────┘
```

## Project Structure

```
SMKNUFAGWT/
├── index.html          Main app (home + anonymous Global Live Chat)
├── chat.html           /chat: room per kelas (Google login, admin approval)
├── dashmin.html        /dashmin: admin dashboard
├── 404.html            Custom error page
├── privacy.html, terms.html, tentang.html, terima-kasih.html   Legal, about and thank-you pages
├── blog/index.html     Development journal and roadmap
├── api/notify.js       OneSignal push endpoint (Vercel serverless)
├── assets/
│   ├── audio/          BGM and scene audio
│   ├── logic/          JS modules (see below)
│   └── style/          main, variable, dashmin, voice-note, legal, cyber-loader CSS
├── images/             Open Graph preview images
├── sw.js               Service worker (cache, push, offline sync)
├── manifest.json       PWA manifest
├── .github/workflows/  CI: deploy, manual deploy (nufabase), notify-cron
├── firebase.json, .firebaserc            Firebase Hosting config
├── firestore.rules, firestore.indexes.json   Security rules and indexes
├── vercel.json         Vercel config (mirror deployment)
├── .env.example        Environment variables template
├── robots.txt, sitemap.xml   SEO
├── LICENSE             BSD 2-Clause "Simplified"
└── SECURITY.md         Vulnerability reporting policy
```

**`assets/logic/` modules:**

- `auth-helper`: Google sign-in (popup, redirect fallback)
- `chat-app`: router and thread view for `/chat`
- `chat-format`, `chat-prefs`, `chat-feature`: message format and embeds, display preferences, feature-request form (GitHub Issue / email)
- `dashmin-app`: approve or reject class access, manage admins
- `voice-note`, `gallery`, `blog`
- `headline`, `scramble-engine`, `chat-beta-scrambler`, `online-blink`, `footer-fx`, `page-transition`, `site-fx`, `earth-func`, `fit-text`: visual effects and visitor counter
- `theme-sync`, `cookie-notice`: shared theme colors and cookie notice for static pages
- `notify-throttle`, `sw-register`: push and service worker

---

## Quick Start

**Live demo:** [nufabase.web.app](https://nufabase.web.app/)

### Run locally

```bash
git clone https://github.com/smknufagwt/SMKNUFAGWT.git
cd SMKNUFAGWT

# any static server works
python -m http.server 8000
# or: npx http-server

# open http://localhost:8000
```

### Environment setup

1. Copy the template and fill in your values:
   ```bash
   cp .env.example .env
   ```

2. Variables (see `.env.example`):

   | Variable | Used for |
   |---|---|
   | `FIREBASE_API_KEY`, `FIREBASE_DATABASE_URL` | Firebase client config (injected into the HTML at deploy time) |
   | `ACCESS_CODE_B64` | Gallery upload access code (Base64) |
   | `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY` | OneSignal push (`/api/notify`) |
   | `NOTIFY_SECRET` | Shared secret for `/api/notify` (`x-notify-secret` header) |
   | `VERCEL_NOTIFY_URL` | Notify endpoint called by the cron workflow |
   | `ALLOWED_ORIGINS` *(optional)* | Extra CORS origins for `/api/notify`, comma-separated |

3. The HTML/JS files contain placeholders such as `%%FIREBASE_API_KEY%%`, `%%NOTIFY_SECRET%%`, and `%%ACCESS_CODE_B64%%`. GitHub Actions replaces them with repository **Secrets** at deploy time. A plain local run shows the UI, but Firebase and notify features need real values.

### Deployment

| Branch | Target | How |
|---|---|---|
| `nufabase` | Firebase Hosting → [nufabase.web.app](https://nufabase.web.app/) | `nufabase-manual-deploy.yml`: runs when `.github/workflows/version` changes, or manually (`workflow_dispatch`) |
| `main` | Vercel → [smknufa-bdp.vercel.app](https://smknufa-bdp.vercel.app/) | `deploy.yml` on every push to `main` (injects secrets, then `vercel --prod`) |

`/api/notify` is a Vercel serverless function, so only the Vercel deployment serves it (Firebase Hosting ignores `api/**`). Pages on `nufabase.web.app` call it cross-origin; allowed origins are listed in `api/notify.js`.

---

## How It Works

**Firebase real-time sync**
```javascript
db.collection('global_chat')
  .orderBy('ts', 'desc')
  .limit(50)
  .onSnapshot(snapshot => {
    snapshot.docs.forEach(doc => addChatMessage(doc.data()));
  });
```

**Service worker offline queue**
```javascript
// Offline: queue the message in IndexedDB and register a sync
await SyncModule.enqueue({ ip, text, ts });
await self.registration.sync.register('nufa-sync-chat');

// Online: replay pending messages, delete only the ones that were sent
const pending = await SyncModule.getAllWithKeys();   // [{ key, value }]
const sent = [];
for (const { key, value } of pending) {
  if (await sendToFirestore(value)) sent.push(key);
}
await SyncModule.deleteKeys(sent);
if (sent.length < pending.length) throw new Error('sync-incomplete'); // browser retries
```
The queue and Firebase project ID persist in IndexedDB (they survive SW restarts). Only successfully sent messages are removed, and failures are retried by the browser, so there are no duplicates.

**BroadcastChannel cross-tab sync**
```javascript
const bc = new BroadcastChannel('nufa-realtime');
bc.postMessage({ type: 'NEW_CHAT_MESSAGE', payload: msg });          // tab A

bc.onmessage = (event) => {                                          // tab B
  if (event.data.type === 'NEW_CHAT_MESSAGE') addChatMessage(event.data.payload);
};
```

**Voice note transport (Opus → Base64 → Firestore)**
```
mic ─► MediaRecorder (Opus 64 kbps, ≤30 s) ─► Blob ─► preview / re-record
                                                │ send
                                                ▼
                        FileReader → Base64 ─► Firestore voice_notes/{id} { d, m, s, ts }
                                                │
       chat message = "[🎤 0:12]{voice:<id>}" ◄─┘  (normal chat send path)
                                                │
 receiver renders token as player ─(tap)─► get(id) → atob → Blob → objectURL → <audio>
```
```javascript
// Send: encode once, store as a single create-only document
const d = await blobToB64(blob);
const ref = db.collection('voice_notes').doc();
await ref.set({ d, m: mime, s: seconds, ts: firebase.firestore.FieldValue.serverTimestamp() });
deliver('[🎤 ' + fmt(seconds) + ']{voice:' + ref.id + '}');

// Play: lazy fetch on tap, no listener, cached per ID
const { d, m } = (await db.collection('voice_notes').doc(id).get()).data();
const u8 = Uint8Array.from(atob(d), c => c.charCodeAt(0));
const url = URL.createObjectURL(new Blob([u8], { type: m }));
```
`voice-note.js` plugs into the existing chat by wrapping `ChatFormat.toHtml` (token → player markup) and `toPlain`/`toPlainText` (token → `🎤 Pesan suara`), so no chat renderer was rewritten.

---

## Customize

- **Colors:** edit the CSS variables in `assets/style/main.css` (`:root`; shared tokens also live in `assets/style/variable.css`).
  ```css
  :root {
    --neon: #0f0;
    --glitch-red: #ff003c;
    --glitch-blue: #00f0ff;
    --bg-color: #050505;
  }
  ```
- **Firebase config:** replace the config in `index.html`, `chat.html`, and `dashmin.html` (`apiKey` is the `%%FIREBASE_API_KEY%%` placeholder filled in by CI).
  ```javascript
  const FIREBASE_CONFIG = {
    apiKey: "YOUR_API_KEY",
    authDomain: "your-project.firebaseapp.com",
    projectId: "your-project-id",
    // ...
  };
  ```
- **Chat message display:** markup lives in `assets/logic/chat-format.js` (`ChatFormat`). The global panel renderer is `GlobalChat` in `index.html`, and `/chat` is driven by `assets/logic/chat-app.js`.
- **New pages:** add a `.html` file in the root and link it from the header nav.

---

## Security & Privacy

- Firebase client keys are public (browser API). Real protection comes from `firestore.rules`.
- `/api/notify` is protected by the `x-notify-secret` header (constant-time check, sanitized input, 8 s upstream timeout) and a CORS allowlist (`nufabase.web.app`, `smknufa-bdp.vercel.app`, plus optional `ALLOWED_ORIGINS`).
- Client-side values are not secrets. `NOTIFY_SECRET` and the gallery upload code are injected into browser JS at deploy time, so treat them as a light spam/UX gate, not authentication.
- Chat content is escaped before rendering (`ChatFormat`) and user-supplied URLs are validated.
- Voice notes are create-only and readable per ID only (no listing). Size, duration, MIME type, and field set are validated in `firestore.rules`.
- User IPs are logged for moderation (can be disabled).
- HTTPS is enforced on production (Vercel / Firebase Hosting). The service worker scope is limited to `/`.

Found a vulnerability? See [SECURITY.md](SECURITY.md) and report it privately by email, not through a public issue.

---

## Status

| Component | Status |
|---|---|
| Main app | ✅ Stable, production |
| Real-time chat | ✅ Stable |
| Chat per Kelas (`/chat`) | 🧪 Beta: Google sign-in + admin-approved access |
| Admin dashboard (`/dashmin`) | ✅ Live |
| Notifications | ✅ Stable, throttled |
| Offline sync | ✅ Stable |
| Voice notes | ✅ Live: Opus → Base64, ≤ 30 s |
| Blog / Journal | ✅ Active |
| Mobile UI | ✅ Responsive, touch-optimized |

## Contributing

Found a bug or have a feature idea? [Open an issue](https://github.com/smknufagwt/SMKNUFAGWT/issues) or [submit a PR](https://github.com/smknufagwt/SMKNUFAGWT/pulls). Please include a clear description, steps to reproduce (for bugs), and screenshots (for UI changes).

## Learning Resources

- [Firestore realtime listeners](https://firebase.google.com/docs/firestore/query-data/listen)
- [Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)
- [Background Sync API](https://developer.chrome.com/docs/capabilities/web-apis/background-sync/)
- [BroadcastChannel API](https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel)
- [MediaRecorder API](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder)
- [OneSignal Web Push](https://onesignal.com/webpush)

## License

**BSD 2-Clause "Simplified"**: see [LICENSE](LICENSE). Use commercially, modify, and distribute, but keep the license and copyright notice. No warranty or liability.

---

<div align="center">

## Creator & Contact

**Arlingga Ainul Yakin**
Fullstack Dev Engineer | Backend | DevOps | Frontend | AI Engineering

📧 [smknufagwt@gmail.com](mailto:smknufagwt@gmail.com) · 🐙 [GitHub Issues](https://github.com/smknufagwt/SMKNUFAGWT/issues) · 
*Dedicated to the entire SMK Nurul Falah family: built with integrity, technical rigor, and a touch of cyberpunk imagination.*

### 🚀 **[Visit Live Demo](https://nufabase.web.app/)**

*SMK Nurul Falah, Gedung Wani Timur, Margatiga, Lampung Timur, Indonesia*

</div>
