# Ace — your pocket buddy 👋

Ace is a personal assistant app for Android. He lives on your phone as an animated chibi buddy, greets you
according to the time of day, reacts to hand gestures through your front camera, nudges you to drink water,
remembers up to five work reminders for you, and — new in **v1.1** — **chats with you** and does small tasks
from text. Everything works **on-device and offline** out of the box; if you want a smarter brain you can
optionally plug in **your own cloud AI key** (OpenAI, OpenRouter, Groq, Gemini, a local Ollama, or any
OpenAI-compatible server).

The APK is built and ready to install: **[`Ace.apk`](Ace.apk)** (also at `dist/Ace.apk`).

**Website:** [arisef286-glitch.github.io/ace-buddy](https://arisef286-glitch.github.io/ace-buddy/) · **Source:** [github.com/arisef286-glitch/ace-buddy](https://github.com/arisef286-glitch/ace-buddy)

**Direct download (works for anyone, no GitHub account needed):**
[**Ace.apk — v1.1 release**](https://github.com/arisef286-glitch/ace-buddy/releases/download/v1.1/Ace.apk)
· [all releases](https://github.com/arisef286-glitch/ace-buddy/releases)

| Home | Chat | Reminders | New reminder |
| --- | --- | --- | --- |
| ![Home](docs/screenshots/home.png) | ![Chat](docs/screenshots/chat.png) | ![Reminders](docs/screenshots/reminders.png) | ![New reminder](docs/screenshots/new-reminder.png) |

| Settings | Ace's brain | Chat with a cloud brain | Gesture Cam |
| --- | --- | --- | --- |
| ![Settings](docs/screenshots/settings.png) | ![Ace's brain](docs/screenshots/brain.png) | ![Cloud chat](docs/screenshots/chat-cloud.png) | ![Gesture Cam](docs/screenshots/gesture-cam.png) |

*(Screenshots were captured from the web build in Chrome; the Gesture Cam shot uses Chrome's green test
camera. The cloud chat shot uses a mocked reply to show the "OpenAI · gpt-4o-mini" label and tool cards.)*

---

## Install

**Requirements:** Android 8.0 (API 26) or newer, arm or x86.

**Option A — copy the file to your phone**

1. Copy `Ace.apk` to the phone (USB cable, Drive, or any file transfer).
2. Tap the APK in the Files app. If asked, allow *Install unknown apps* for the Files app.
3. Tap **Install**, then **Open**. The launcher shows the amber **A** icon named **Ace**.

**Option B — with adb**

```powershell
adb install -r Ace.apk
```

The APK is signed with a local release key (kept in `android/keystore/ace-release.jks`). Use the same key
for future builds so updates install over the existing app.

---

## What's new in v1.1

- **Chat tab** — a fourth tab with a text box, a mini animated Ace, a typewriter speech bubble, emoji
  reactions, sparkle bursts, rich result cards and one-tap **View** buttons that jump to the right tab.
- **Two brains, one chat:**
  - **Local brain (default, offline, always ready)** — understands commands and questions about Ace,
    reminders, water, settings, tabs, the camera, quick math and chit-chat. Nothing leaves your phone.
  - **Cloud brain (optional, your API key)** — connect OpenAI, OpenRouter, Groq, Google Gemini, a local
    Ollama server or any OpenAI-compatible endpoint. The cloud model can call Ace's tools (set reminders,
    log water, do actions, open tabs…) and falls back to the offline brain with a clear note if anything
    goes wrong.
- **Ace's brain card** in Settings — pick a provider, paste a key (stored only on this device), tweak the
  base URL/model, **Test connection**, or **Clear chat history**.
- Reminders, water, settings, animations and navigation can all be driven from chat.

---

## What Ace can do

### Animated character with 9 sprite animations
Ace is built from your nine sprite sheets — `standing`, `waving`, `high five`, `shooting`, `walking`,
`jump`, `angry`, `frontflip`, `backflip` — extracted into clean, transparent WebP frames.

- **Time-based greetings:** morning, afternoon, evening and night wishes. Ace waves, says a line for the
  time of day, and the subtitle under his name shows the greeting. Tap *Replay greeting* in Settings any
  time.
- **Action buttons (Home tab):**
  - **Walk** — starts and stops a looping stroll across the stage.
  - **Jump** — a full jump cycle with dust puffs.
  - **Angry** — anger animation with steam/anger marks and a little shake.
  - **Front flip** / **Back flip** — full flip arcs with motion lines and a ring burst.
  - **Quick reactions:** **Wave**, **High five**, **Shoot** (finger-gun pose).
- Each action has its own speech-bubble lines and can be spoken aloud by Ace (voice toggle in Settings).

### Chat with Ace (new in v1.1)
Open the **Chat** tab and type to Ace. A mini Ace lives at the top of the tab and reacts while you talk:
he thinks (dots + thinking pill), talks, gets happy, waves, flips and sparks when a task succeeds. His
reply is typed out in the speech bubble and rendered below in the chat log as a bubble with an emoji
reaction, a source label (**Local brain · offline**, **OpenAI · gpt-4o-mini**, or the amber **Offline
brain · cloud unavailable** when a cloud call fell back locally), optional result cards and a **View**
button. Suggestion chips under the log fill in common requests.

**Things you can say (local brain, offline):**

| Try saying | What happens |
| --- | --- |
| `hello`, `who are you?`, `tell me a joke`, `what time is it?` | Friendly chat, identity, a joke, the current time/date |
| `what can you do?` | Quick tour of Ace's abilities |
| `what is 12 * (3 + 4)`, `20% of 150` | Safe quick arithmetic (no `eval`) |
| `do a backflip`, `wave`, `high five`, `jump`, `angry`, `front flip`, `shoot`, `walk`, `stop` | Runs the real Home animation and offers **View Home** |
| `remind me to call mom at 6pm` | Creates a reminder (asks for a time if you left it out, e.g. reply `in 20 minutes`) |
| `remind me every day to stand up at 11am` | Creates a daily reminder |
| `show my reminders`, `pause …`, `resume …`, `mark … as done`, `delete the … reminder`, `delete all reminders` | Lists and manages your work reminders (5-task limit respected) |
| `I drank water`, `log water`, `how much water did I drink?`, `water status` | Logs a glass or reports your intake / next sip |
| `remind me about water every 30 minutes`, `pause water reminders`, `turn my water reminders back on`, `water reminders from 9am to 9pm` | Changes water reminder settings |
| `turn off voice`, `turn haptics off`, `turn greetings back on` | Flips the matching Settings switch |
| `open settings`, `open reminders`, `go to home` | Switches tabs |
| `start the camera`, `start gesture cam`, `stop the camera` | Starts/stops Gesture Cam |
| `status` | Summarises reminders, water and brain state |

Anything outside that (open-ended questions like *"why is the sky blue?"*) gets an honest reply that the
offline brain doesn't know — and a pointer to connect a cloud brain for full conversations.

### Ace's brain — optional cloud AI (new in v1.1)
In **Settings → Ace's brain**, choose a provider:

| Provider | Default base URL | Default model | API key |
| --- | --- | --- | --- |
| **Local brain** | — | — | not needed (offline) |
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o-mini` | required |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` | required |
| **Groq** | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | required |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.0-flash` | required |
| **Ollama (your computer)** | `http://127.0.0.1:11434/v1` | `llama3.2` | not needed |
| **Custom (OpenAI-compatible)** | — | — | optional |

- **Base URL & model** are editable (the model field suggests common models per provider, and you can
  type any model name). Remote URLs must be **https://**; plain `http://` is allowed only for localhost /
  `127.0.0.1` / `10.0.2.2` (for Ollama or a LAN/emulator-hosted server).
- **API key:** paste it, **Save**, and optionally **Test connection** (sends a tiny "reply with a single
  word" prompt). **Show/Hide** reveals the key while you type. The key is stored **only on this device**
  in the app's local storage (`ace_state_v1`) and is sent only to the provider you chose.
- **What the cloud model can do:** Ace sends a system prompt (personality + current local time + a live
  snapshot of your reminders, water and settings), your recent messages and a list of tool definitions.
  The model answers naturally and can call Ace's tools — `do_action`, `add_reminder`, `list_reminders`,
  `delete_reminder`, `delete_all_reminders`, `set_reminder_enabled`, `complete_reminder`, `log_water`,
  `water_status`, `set_water_reminder`, `start_camera`, `stop_camera`, `open_tab`, `set_setting`,
  `get_status` — up to 4 tool rounds per message. Tool results come back as cards with a reaction emoji and
  a **View** button, just like the local brain.
- **Resilience:** if the provider is unreachable, times out (15 s connect / 90 s read), rejects the key
  (HTTP 401/403), rate-limits (429) or returns a server error, Ace answers with his **local brain** and
  appends a clear note explaining what went wrong — nothing is lost. Providers/models that reject
  function calling (HTTP 400/422) are retried automatically in plain chat mode.
- **History:** the last 60 messages are kept on-device (`ace_state_v1`) and restored on reload; the last
  12 are sent as context to the cloud model. **Clear chat history** wipes them.
- **Local Ollama:** run Ollama on your computer with an OpenAI-compatible endpoint (`/v1`). On a USB
  connection use `adb reverse tcp:11434 tcp:11434` so the phone's `127.0.0.1:11434` reaches your PC; in
  the Android emulator use `http://10.0.2.2:11434/v1`. The app allows cleartext HTTP only for those
  loopback hosts.

### Gesture Cam (front camera)
Tap **Start camera** in the *Gesture Cam* card on the Home tab and show your hand to the front camera.
Ace watches your hand entirely on-device (MediaPipe Gesture Recognizer bundled in the APK) and reacts:

| Your hand | What Ace does |
| --- | --- |
| Open palm, held still for about half a second | **High five** ✋ |
| Open palm moving side to side | **Wave** 👋 |
| Index finger + thumb out, other fingers curled (finger gun), held briefly | **Shoot** 🔫 |

Tips: hold your hand about an arm's length away in decent light, palm facing the screen, one hand in
frame. Ace draws a small skeleton over your hand and shows what he sees ("Open palm", "Finger gun", …).
The camera preview only appears while Gesture Cam is on; stop it with the round button in the corner or by
leaving the tab/app. The first start takes a few seconds while Ace's "eyes" (the model) wake up.

### Water reminders
- On/off switch, interval of **30 / 60 / 90 / 120 minutes**, and active hours (start 5 AM–12 PM, end
  6 PM–12 AM). Outside the active window Ace stays quiet and resumes at the start hour.
- Daily glass counter with a filling glass and 8 dots (goal: 8 glasses a day). **I drank water** adds a
  glass; the counter resets automatically each day.
- On Android, reminders arrive as notifications even when Ace is closed. The notification has a **Drank**
  action: tap it to reset the timer right away, and the glass is added to Ace's counter next time you open
  him. Tapping the notification opens Ace on the Reminders tab.

### Work reminders (up to 5)
- Add, edit, pause/resume and delete up to **five** reminders. Titles are limited to 60 characters.
- Each reminder is **Once** (pick a date and time) or **Every day** (pick a time). Past dates/times are
  rejected with a clear message.
- A once reminder removes itself after it fires; a daily one reschedules itself for the next day.
- Reminders fire as Android notifications with a **Done** / **Got it** action, and survive app restarts
  and phone reboots. The Reminders tab badge and the "Next: …" chip on Home show what's coming up.
- The Home header bell jumps to the Reminders tab.

### Settings
- **Ace's brain** — local or cloud AI, API key, base URL, model, test connection, clear chat history.
- **Voice** — Ace speaks his wishes and reactions (Android text-to-speech), with *Test voice*.
- **Time greetings** — turn the automatic greeting on/off, with *Replay greeting*.
- **Haptics** — a tiny vibration on taps and reactions.
- **Reminders & permissions** — live status for Notifications, Exact timing ("Alarms & reminders") and
  Camera, with one-tap shortcuts to the right Android settings when something is off.

---

## Permissions & privacy

| Permission | Why Ace asks for it | When |
| --- | --- | --- |
| Internet | **Only** used when you connect a cloud AI brain (or test its connection). Requests go straight from the app to the provider you configured. | Only while the cloud brain is selected and configured |
| Camera | Gesture Cam only. Frames are processed in memory and never saved or uploaded. | When you first tap *Start camera* |
| Notifications | Water and work reminders. | After a couple of seconds on first launch, or when you tap the prompt |
| Alarms & reminders (exact alarms) | So reminders arrive on time. Optional — without it Ace still reminds you, Android may just delay it slightly. | Optional, via Settings → *Exact timing* |
| Vibrate | Haptic feedback. | Automatically granted |
| Receive boot completed | Re-arms your reminders after a restart. | Automatically granted |

- **Offline by default.** The web UI, MediaPipe runtime, gesture model and sprite frames are all bundled
  inside the APK and served to an internal WebView from a virtual `https://ace.local` origin. With the
  default **Local brain**, no request ever leaves the app — and every v1 feature (animations, gestures,
  water, reminders) stays completely offline even if you later add a cloud brain.
- **What the cloud brain sends.** Only when you choose a cloud provider and save a key: the messages you
  type in Chat (plus the last 12 messages of chat history), a short system prompt with the current time
  and a summary of your reminders/water/settings, and the tool definitions. That request goes directly to
  the base URL you configured (for example `api.openai.com`) using the app's own HTTP bridge — no proxy,
  no analytics, no Ace server. If the request fails, the local brain answers instead and nothing is sent
  anywhere else.
- **Your API key** lives only in the app's local storage on this device. It is sent only as the
  `Authorization: Bearer …` header to the provider base URL you configured. It is never logged, never
  included in chat history, and never leaves the device in any other way. **Clear chat history** removes
  the conversation; switching back to *Local brain* stops all network use.
- **Transport security:** the manifest sets `usesCleartextTraffic="false"` with a network security config
  that allows plain `http://` **only** to localhost (`127.0.0.1`, `::1`, `10.0.2.2`) for Ollama/custom
  local servers. Everything else must be HTTPS.
- App state (reminders, water count, settings, chat history, brain settings) lives in local storage on the
  device; the reminder alarm mirror lives in the app's private `SharedPreferences`. No accounts, no
  tracking, no ads.

---

## Why this architecture (WebView + Python instead of Godot)?

The original idea was Godot + Python. Godot is great for games, but Ace needs a **real-time hand-gesture
pipeline** (MediaPipe Gesture Recognizer: WASM + GPU/CPU delegate on a live camera feed) and crisp HTML/CSS
UI. On Android, MediaPipe's supported path is native Java/Kotlin or WebView/JS — not Godot, and Godot's
WebView/Android plugin ecosystem is heavy and fragile. Exporting from Godot also means keeping the Godot
editor in the loop for every build.

So Ace uses a **local web app inside a tiny native Android shell**, and **Python is the build tool**:

- The UI, animations, chat, camera loop, AI brain and gesture recognition are HTML/CSS/ES modules plus
  MediaPipe Tasks Vision (the same engine that powers the official web gesture demo), running in the
  system WebView.
- A small Java shell (`MainActivity`, `AceNative`, `ReminderScheduler`, `ReminderReceiver`, `BootReceiver`)
  adds what the web can't do offline on Android: text-to-speech, haptics, permissions, notifications,
  exact alarms, boot rescheduling — and a small HTTP bridge so the cloud brain can reach providers without
  browser CORS restrictions.
- `python scripts/build_apk.py` builds the whole APK in one command with the Android SDK command-line
  tools and a JDK — no Gradle, no Godot, no Android Studio project. Python is what turns the sources and
  your sprite sheets into an installable APK.

---

## Rebuild from source

```powershell
python scripts/build_apk.py
```

This regenerates icons, stages the web assets, compiles/links resources with `aapt2`, compiles Java with
`javac`, dexes with `d8`, zipaligns, signs with `apksigner`, verifies the signature and writes
`dist/Ace.apk` plus a copy at `Ace.apk`.

**What you need**

- Windows, macOS or Linux with Python 3.10+ and Pillow (`pip install pillow`) — only for icon generation.
- Android SDK with a platform (`android-36` or newer) and build-tools (`36.x` with `aapt2`, `zipalign`,
  `lib/d8.jar`, `lib/apksigner.jar`).
- JDK 17+ (for `javac`, `keytool` and running `d8` / `apksigner`).

The script looks for the SDK via `ANDROID_HOME` / `ANDROID_SDK_ROOT` or the default
`%LOCALAPPDATA%\Android\Sdk` location, and for the JDK via `JAVA_HOME` or `%LOCALAPPDATA%\Android\jdk-17`.
If your SDK/JDK live elsewhere, set those environment variables. Useful flag: `--skip-icons`.

**Regenerating the sprite frames** (only needed if you change your artwork):

```powershell
pip install pillow numpy scipy opencv-python
python scripts/extract_sprites.py
```

The extractor inpaints the watermark sparkle that appears on each sheet, finds each pose as a connected
component, removes neighbouring poses, crops every animation into a shared slot-centred box (so Ace stays
centred and jump/flip arcs are preserved), and writes WebP frames to `web/assets/frames/` plus the
manifest `web/assets/frames.js`. `make_icons.py` regenerates the launcher icons, `icon-192.png` and
`icon-512.png`.

---

## Project layout

```
Ace.apk                      installable signed APK (copy of dist/Ace.apk)
dist/Ace.apk                 build output
docs/index.html              GitHub Pages landing page (SEO metadata, sitemap, robots.txt)
docs/screenshots/            screenshots used in this README and the website
scripts/
  build_apk.py               one-command APK builder (aapt2 → javac → d8 → zipalign → apksigner)
  extract_sprites.py         turns the 9 source JPGs into WebP animation frames + frames.js
  make_icons.py              generates launcher icons
web/                         the offline app (staged into assets/web)
  index.html, styles.css, app.js
  js/core.js                 state, helpers, time math, native bridge, speech, toast, chat sanitizer
  js/animations.js           sprite player, actions, greetings, particle FX, bubble typewriter
  js/reminders.js            water + work reminders UI, native sync and chat helper API
  js/camera.js               Gesture Cam lifecycle and permission flow
  js/brain.js                AI brain: tool registry, offline intent engine, OpenAI-compatible cloud client
  js/chat.js                 Chat tab UI, mini Ace, cards, and the "Ace's brain" settings card
  gesture.js                 MediaPipe GestureEngine + gesture heuristics
  assets/frames/             extracted WebP frames (63)
  assets/frames.js           frame manifest
  assets/fonts/              bundled Outfit font
  vendor/mediapipe/          MediaPipe Tasks Vision runtime (bundled)
  models/gesture_recognizer.task   MediaPipe gesture model (bundled)
android/
  AndroidManifest.xml
  res/                       icons, theme, strings, notification icon, network security config
  src/com/adharv/ace/
    MainActivity.java        WebView shell, asset interception, permissions, TTS, haptics, HTTP bridge
    AceNative.java           @JavascriptInterface bridge exposed as window.AceNative
    ReminderScheduler.java   SharedPreferences store, alarm scheduling, next-water math
    ReminderReceiver.java    builds notifications, handles Drank / Done actions
    BootReceiver.java        re-arms alarms after reboot / app update / clock change
  keystore/ace-release.jks   local signing key (created on first build, not committed)
build/                       intermediate build files
*.jpg                        your original 9 sprite sheets (untouched)
```

### How the pieces talk

- **URL interception:** `MainActivity` serves `https://ace.local/<path>` from the APK's `assets/web/`
  via `shouldInterceptRequest` with proper MIME types (`.wasm`, `.mjs`, `.task`, `.webp`, `.woff2`). The
  secure virtual origin is what makes `getUserMedia` and WASM work without any network.
- **Web → native (`window.AceNative.*`):** `speak`, `stopSpeaking`, `vibrate`,
  `get/requestNotificationPermission`, `openNotificationSettings`, `canScheduleExact`,
  `openExactAlarmSettings`, `get/requestCameraPermission`, `openAppSettings`, `scheduleWork`, `cancelWork`,
  `scheduleWater`, `cancelWater`, `getWaterNextAt`, `consumePendingDrank`, `rescheduleAll`,
  `getLaunchTab`, `getVersion`, and `httpRequest(requestId, url, method, headersJson, body)`.
- **HTTP bridge:** `AceNative.httpRequest` hands the request to `MainActivity.httpRequestFromBridge`, which
  runs it on a small background thread pool with `HttpURLConnection` (15 s connect / 90 s read timeouts,
  redirects followed, 1.5 MB response cap, error bodies read for provider messages) and returns the result
  on the UI thread via `window.__aceHttpResult(requestId, ok, status, body, error)`. In a plain browser
  (dev) the brain falls back to `fetch` with an abort timeout.
- **Native → web:** `window.__aceNativeCallback('camera' | 'notifications', ok)`,
  `window.aceOpenTab(tab)` (from notification taps) and `window.aceHandleBack()` (back button closes the
  reminder sheet first, then a secondary tab, then exits).
- **Brain ↔ UI:** `brain.js` exposes `ask(text)` which never throws and resolves to
  `{ text, cards, reaction, anim, view, ok, source, tool }`. `chat.js` renders it, plays mini-Ace's
  reaction and runs any tool side effects immediately (so Home animations, Reminders, water and Settings
  update live). The local brain and the cloud model share the exact same tool registry, so both can set
  reminders, log water, run actions, open tabs and flip settings.
- **Source of truth:** reminders, water settings, the glass count, chat history and brain settings live in
  the web app's local storage (`ace_state_v1`); every reminder/water change is mirrored to the native alarm
  store immediately. For water, the native next-fire time is read back so the countdown stays accurate even
  after reminders fired while Ace was closed.

---

## Testing

- A Playwright suite (Chrome, mobile viewport, fake camera device) verified boot, all 8 actions, water
  controls, the 5-task limit, validation, edit/delete/pause, persistence across reloads, settings toggles,
  Gesture Cam loading to a live stream with real MediaPipe inference, and the gesture classifier state
  machine (finger gun → shoot, steady palm → high five, oscillating palm → wave, cooldown re-arm).
- A second Playwright suite (`v1.1`, 198 checks) verified the Chat tab and layout (form above nav, 4-tab
  bar, mini Ace sprite), local-brain intents end-to-end (greetings, help, math, jokes, time, identity,
  honest fallback, actions with Home animation, reminder add / pending-time follow-up / daily / list /
  pause / resume / done / delete / delete-all / 5-task limit, water log & status & settings, settings
  toggles, tab navigation, camera start/stop), the Ace's brain settings card (all 7 providers, presets,
  drafts, Show/Hide key, HTTPS-only URL validation, save / clear / test connection, badge states), chat
  and brain-settings persistence across reloads (including the 60-message cap), and cloud chat both via
  the browser `fetch` path and through a mocked `window.AceNative.httpRequest` bridge: auth + payload +
  tool schemas, multi-tool calls (`add_reminder` + `log_water`) with tool results echoed back, final cloud
  reply label `OpenAI · gpt-4o-mini`, 400-with-tools plain retry, 4-round tool cap, 401 → local fallback
  with note and `local-fallback` label surviving reload, old cloud labels keeping their provider after
  switching brains, and connection tests (success + rejected key).
- The native shell was built and its APK verified with `apksigner verify` (v2 + v3 signatures) and
  `aapt2 dump badging` / `xmltree` (version 1.1 / code 2, `INTERNET` permission, network security config,
  `usesCleartextTraffic=false`, all web assets present in the APK).

## Good to know / troubleshooting

- **Reminders didn't notify:** make sure Notifications are allowed (Settings → *Reminders & permissions*).
  On Android 12+ you can also allow *Alarms & reminders* for exact timing; without it Android may batch
  reminders slightly late. Some phone makers (Xiaomi, Samsung, OnePlus…) additionally need Ace exempted
  from battery optimisation to fire reliably in deep sleep.
- **Cloud brain says "API key was rejected (HTTP 401)"** — re-paste the key in Settings → *Ace's brain*,
  check it is for the selected provider, and use *Test connection*. The card's status pill shows what is
  missing (Needs API key / Needs base URL + model) before you chat.
- **Cloud brain says "Couldn't reach the server" / timed out** — check the phone's internet connection and
  the base URL. For Ollama, remember the phone can't reach your PC's `127.0.0.1` unless you run
  `adb reverse tcp:11434 tcp:11434` over USB (or use `http://10.0.2.2:11434/v1` in an emulator).
- **Plain `http://` URL rejected** — remote providers must use `https://`. Only localhost, `127.0.0.1`
  and `10.0.2.2` may use `http://`.
- **"Cloud brain couldn't answer: …" note in chat** — the cloud call failed and Ace's offline brain
  answered instead; the note explains why (bad key, rate limit, timeout, server error, missing key). Your
  reminders/actions from that fallback still work.
- **Gesture Cam says "Camera access is off":** Android denied the camera permission. Open the app settings
  from the card and allow Camera, or tap *Try again* after the first system prompt.
- **Model loading on first start:** the gesture model is ~8 MB and runs through WASM; the first start
  takes a few seconds ("Waking up Ace's eyes… 42%"). After that it's cached in the WebView and loads fast.
- **Voice:** Ace uses the Android Text-to-Speech engine (English US). If your phone has no TTS data, install
  or enable Google Speech Services in Android settings.
- **Back button:** closes the reminder sheet, returns to the Home tab from another tab, then leaves the app
  (Ace keeps your pending reminders because they live in the alarm system).

## Credits

- Sprite artwork: your nine supplied JPG sheets.
- [MediaPipe Tasks Vision](https://developers.google.com/mediapipe) — Gesture Recognizer (Apache 2.0).
- [Outfit](https://fonts.google.com/specimen/Outfit) font (SIL Open Font License).
- Source: [github.com/arisef286-glitch/ace-buddy](https://github.com/arisef286-glitch/ace-buddy)
