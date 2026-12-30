/* ═══════════════════════════════════════════════════════════
   Ace — core helpers, local state, time math & native bridge
   ═══════════════════════════════════════════════════════════ */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export const pad2 = (n) => String(n).padStart(2, "0");
export const rand = (min, max) => Math.random() * (max - min) + min;
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const FRAMES = window.ACE_FRAMES;
export const MAX_TASKS = 5;
export const WATER_GOAL = 8;
export const BASE_CHAR_H = 290;
export const STAGE_VISUAL_H = 448;
export const STORAGE_KEY = "ace_state_v1";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* ───────────── Native bridge (Android WebView) ───────────── */
export const hasNative = () => !!(window.AceNative && typeof window.AceNative === "object");

export function bridgeCall(name, ...args) {
  if (!hasNative()) return undefined;
  try {
    const fn = window.AceNative[name];
    return typeof fn === "function" ? fn(...args) : undefined;
  } catch (err) {
    console.warn("Ace bridge error:", name, err);
    return undefined;
  }
}

const nativeWaiters = new Map();
export function registerNativeWaiter(type, resolver) {
  nativeWaiters.set(type, resolver);
}
export function resolveNativeWaiter(type, value) {
  const resolver = nativeWaiters.get(type);
  if (resolver) {
    nativeWaiters.delete(type);
    try { resolver(value); } catch (err) { console.warn("Ace waiter error:", type, err); }
  }
}

/* ───────────── Persistent state ───────────── */
export const AI_PROVIDERS = ["local", "openai", "openrouter", "groq", "gemini", "ollama", "custom"];
const MAX_HISTORY = 60;

const DEFAULT_STATE = {
  tasks: [],
  water: { enabled: true, interval: 60, start: 8, end: 22, count: 0, goal: WATER_GOAL, dayKey: "", nextAt: 0, lastDrinkAt: 0 },
  settings: { voice: true, greetings: true, haptics: true, notifyAsked: false },
  chat: { provider: "local", apiKey: "", baseUrl: "", model: "", history: [] },
};

function sanitizeChat(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const provider = AI_PROVIDERS.includes(c.provider) ? c.provider : "local";
  const history = Array.isArray(c.history) ? c.history.slice(-MAX_HISTORY).map((m) => {
    if (!m || typeof m !== "object" || (m.role !== "user" && m.role !== "assistant")) return null;
    const text = String(m.text || "").slice(0, 4000);
    if (!text) return null;
    const out = { role: m.role, text, ts: Number(m.ts) || Date.now() };
    if (m.role === "assistant") {
      if (typeof m.reaction === "string" && m.reaction) out.reaction = m.reaction.slice(0, 8);
      if (typeof m.source === "string" && /^(local|cloud)/.test(m.source)) out.source = m.source.slice(0, 80);
      if (["home", "remind", "settings"].includes(m.view)) out.view = m.view;
      if (Array.isArray(m.cards)) {
        const cards = m.cards.slice(0, 4).map((cd) => (cd && typeof cd === "object" ? {
          ico: String(cd.ico || "sparkles").slice(0, 16),
          title: String(cd.title || "").slice(0, 120),
          sub: String(cd.sub || "").slice(0, 160),
        } : null)).filter((cd) => cd && cd.title);
        if (cards.length) out.cards = cards;
      }
    }
    return out;
  }).filter(Boolean) : [];
  return {
    provider,
    apiKey: String(c.apiKey || "").slice(0, 400),
    baseUrl: String(c.baseUrl || "").slice(0, 300),
    model: String(c.model || "").slice(0, 120),
    history,
  };
}

export function sanitizeTask(t) {
  if (!t || typeof t !== "object") return null;
  const title = String(t.title || "").trim().slice(0, 60);
  const time = /^\d{2}:\d{2}$/.test(String(t.time || "")) ? String(t.time) : "";
  if (!title || !time) return null;
  const repeat = t.repeat === "daily" ? "daily" : "once";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(t.date || "")) ? String(t.date) : todayKey();
  return {
    id: String(t.id || "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
    title,
    time,
    date,
    repeat,
    enabled: t.enabled !== false,
    done: !!t.done,
    createdAt: Number(t.createdAt) || Date.now(),
  };
}

function loadState() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
  } catch {
    saved = {};
  }
  const tasks = Array.isArray(saved.tasks) ? saved.tasks.slice(0, MAX_TASKS).map(sanitizeTask).filter(Boolean) : [];
  const water = { ...DEFAULT_STATE.water, ...(saved.water && typeof saved.water === "object" ? saved.water : {}) };
  water.interval = [30, 60, 90, 120].includes(Number(water.interval)) ? Number(water.interval) : 60;
  water.start = clamp(Number(water.start) || 8, 0, 23);
  water.end = clamp(Number(water.end) || 22, water.start + 1, 24);
  water.goal = WATER_GOAL;
  water.enabled = water.enabled !== false;
  const settings = { ...DEFAULT_STATE.settings, ...(saved.settings && typeof saved.settings === "object" ? saved.settings : {}) };
  const chat = sanitizeChat(saved.chat);
  return { tasks, water, settings, chat };
}

export const state = loadState();

export function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn("Ace: could not save state", err);
  }
}

/* ───────────── Date & time helpers ───────────── */
export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export const todayKey = () => dateKey(new Date());

export function parseTime(str) {
  const [h, m] = String(str || "00:00").split(":").map(Number);
  return { h: Number.isFinite(h) ? h : 0, m: Number.isFinite(m) ? m : 0 };
}

export function formatTime12(h, m = 0) {
  const ampm = h >= 12 ? "PM" : "AM";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:${pad2(m)} ${ampm}`;
}
export function time12(str) {
  const { h, m } = parseTime(str);
  return formatTime12(h, m);
}
export function hourLabel(h) {
  h = Number(h) % 24;
  const ampm = h >= 12 ? "PM" : "AM";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr} ${ampm}`;
}

/** Local timestamp when a reminder should next fire. */
export function taskTriggerAt(task, from = new Date()) {
  const { h, m } = parseTime(task.time);
  if (task.repeat === "daily") {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h, m, 0, 0);
    if (d.getTime() <= from.getTime()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const [y, mo, da] = String(task.date || todayKey()).split("-").map(Number);
  return new Date(y, (mo || 1) - 1, da || 1, h, m, 0, 0).getTime();
}

/** Mirrors ReminderScheduler.computeNextWater() in the Android shell exactly. */
export function computeNextWaterAt(from, w) {
  const interval = Math.max(5, Number(w.interval) || 60);
  const start = clamp(Number(w.start) || 0, 0, 23);
  const end = clamp(Number(w.end) || 24, start + 1, 24);
  let cand = new Date(from.getTime() + interval * 60000);
  const h = cand.getHours() + cand.getMinutes() / 60 + cand.getSeconds() / 3600;
  if (h < start) {
    cand = new Date(cand.getFullYear(), cand.getMonth(), cand.getDate(), start, 0, 0, 0);
  } else if (h >= end) {
    cand = new Date(cand.getFullYear(), cand.getMonth(), cand.getDate() + 1, start, 0, 0, 0);
  }
  return cand.getTime();
}

export function relativeShort(ms) {
  if (ms <= 0) return "now";
  const mins = Math.ceil(ms / 60000);
  if (mins < 1) return "under a minute";
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs < 24) return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

export function formatWaterNext(nextAt, now = new Date()) {
  const d = new Date(nextAt);
  const sameDay = dateKey(d) === dateKey(now);
  const tomorrow = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)) === dateKey(d);
  const time = formatTime12(d.getHours(), d.getMinutes());
  if (!sameDay && !tomorrow) return `Next sip ${WEEKDAYS_SHORT[d.getDay()]} · ${time}`;
  if (tomorrow) return `Next sip tomorrow · ${time}`;
  return `Next sip in ${relativeShort(nextAt - now.getTime())} · ${time}`;
}

export function dayLabel(dateStr, now = new Date()) {
  const [y, mo, da] = String(dateStr).split("-").map(Number);
  const d = new Date(y, (mo || 1) - 1, da || 1);
  const tKey = dateKey(now);
  const tom = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (dateKey(d) === tKey) return "Today";
  if (dateKey(d) === tom) return "Tomorrow";
  const diff = Math.round((d.setHours(0, 0, 0, 0) - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
  if (diff > 1 && diff < 7) return WEEKDAYS[d.getDay()];
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Resets the daily water counter when the calendar day changes. Returns true if changed. */
export function ensureToday() {
  const key = todayKey();
  if (state.water.dayKey !== key) {
    state.water.dayKey = key;
    state.water.count = 0;
    saveState();
    return true;
  }
  return false;
}

/* ───────────── Time-based greetings ───────────── */
export function getPeriod(date = new Date()) {
  const h = date.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 22) return "evening";
  return "night";
}

export const GREETINGS = {
  morning: {
    title: "Good morning!",
    line: "Rise and shine! Let's make today a great one.",
    idle: ["What's the plan for today?", "A fresh morning, a fresh start!", "Did you drink some water yet?"],
  },
  afternoon: {
    title: "Good afternoon!",
    line: "Hope your day is going well. Take a little breather with me.",
    idle: ["What's next on the list?", "Don't forget to stretch a little!", "A quick water break sounds nice."],
  },
  evening: {
    title: "Good evening!",
    line: "You made it through the day. Time to relax and recharge.",
    idle: ["How was your day?", "Time to unwind a little.", "Want to take a little walk together?"],
  },
  night: {
    title: "Good night!",
    line: "It's getting late. Get some rest — I'll keep watch. Sweet dreams!",
    idle: ["Don't stay up too late!", "Get some rest — I'll be right here.", "Sweet dreams when you're ready."],
  },
};

/* ───────────── Speech, haptics, toasts ───────────── */
export function stripForSpeech(text) {
  return String(text)
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

export function speakText(text) {
  if (!state.settings.voice) return;
  const clean = stripForSpeech(text);
  if (!clean) return;
  if (hasNative() && typeof window.AceNative.speak === "function") {
    bridgeCall("speak", clean);
    return;
  }
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.rate = 1.02;
      u.pitch = 1.06;
      u.lang = "en-US";
      window.speechSynthesis.speak(u);
    } catch {
      /* speech is optional */
    }
  }
}

export function stopSpeaking() {
  if (hasNative() && typeof window.AceNative.stopSpeaking === "function") bridgeCall("stopSpeaking");
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  }
}

export function haptic(ms = 12) {
  if (!state.settings.haptics) return;
  if (hasNative() && typeof window.AceNative.vibrate === "function") {
    bridgeCall("vibrate", ms);
  } else if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) {
    // Browsers block vibration before the first tap; native uses the bridge above.
    try { navigator.vibrate(ms); } catch { /* ignore */ }
  }
}

let toastTimer = 0;
export function toast(message, tone = "") {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.className = "toast" + (tone ? " " + tone : "");
  // Force a reflow so repeated toasts retrigger the transition.
  void el.offsetWidth;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

/** Short haptic + pointer feedback for icon buttons and tabs. */
export function bindPressFeedback() {
  document.addEventListener("pointerdown", (e) => {
    const t = e.target.closest(".move-btn, .quick-btn, .nav-btn, .icon-btn, .btn, .task-del, .banner-btn, .cam-stop");
    if (t) haptic(7);
  }, { passive: true });
}
