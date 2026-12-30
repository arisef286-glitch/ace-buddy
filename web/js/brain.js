/* ═══════════════════════════════════════════════════════════
   Ace — AI brain
   • Local Brain: an offline, rule-based intent engine that can
     chat and operate every Ace feature without any network.
   • Cloud Brain: any OpenAI-compatible chat model (OpenAI,
     OpenRouter, Groq, Gemini, Ollama, custom) with tool calling.
   Both share one tool registry, so actions behave identically.
   ═══════════════════════════════════════════════════════════ */
import {
  state, saveState, pick, pad2, dateKey, todayKey, formatTime12, time12, dayLabel, hourLabel, stopSpeaking,
} from "./core.js";
import { runAction, playIdle } from "./animations.js";
import * as reminders from "./reminders.js";
import { startCamera, stopCamera } from "./camera.js";

/* ═══════════════════════ PROVIDERS ═══════════════════════ */
export const PROVIDERS = {
  local: {
    label: "Local brain", kind: "local", baseUrl: "", model: "",
    blurb: "Offline and instant. Chats, plays animations, sets reminders, tracks water and does quick math.",
  },
  openai: {
    label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o", "gpt-4.1-nano"],
    blurb: "Cloud model from platform.openai.com. Paste an API key.",
  },
  openrouter: {
    label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini",
    models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-001", "meta-llama/llama-3.3-70b-instruct", "anthropic/claude-3.5-haiku"],
    blurb: "One key for many models. Get one at openrouter.ai/keys.",
  },
  groq: {
    label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile",
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "gemma2-9b-it"],
    blurb: "Very fast open models. Free key at console.groq.com.",
  },
  gemini: {
    label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.0-flash",
    models: ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-1.5-flash"],
    blurb: "Gemini via its OpenAI-compatible endpoint. Key from aistudio.google.com.",
  },
  ollama: {
    label: "Ollama (your computer)", baseUrl: "http://127.0.0.1:11434/v1", model: "llama3.2",
    models: ["llama3.2", "qwen2.5:3b", "gemma3:1b"],
    blurb: "Local model on your PC. Run `adb reverse tcp:11434 tcp:11434` over USB, or use http://10.0.2.2:11434/v1 in an emulator.",
  },
  custom: {
    label: "Custom (OpenAI-compatible)", baseUrl: "", model: "", models: [],
    blurb: "Any server that speaks the OpenAI /chat/completions API. https:// only, unless it is localhost.",
  },
};

export function activeProvider() {
  return PROVIDERS[state.chat.provider] || PROVIDERS.local;
}

export function effectiveConfig() {
  const p = activeProvider();
  return {
    id: state.chat.provider,
    kind: p.kind || "cloud",
    label: p.label,
    baseUrl: String(state.chat.baseUrl || p.baseUrl || "").trim().replace(/\/+$/, ""),
    model: String(state.chat.model || p.model || "").trim(),
    apiKey: String(state.chat.apiKey || "").trim(),
  };
}

export function isCloudReady() {
  const c = effectiveConfig();
  if (c.id === "local") return false;
  if (!c.baseUrl || !/^https?:\/\//i.test(c.baseUrl) || !c.model) return false;
  if (c.id === "openai" || c.id === "openrouter" || c.id === "groq" || c.id === "gemini") return !!c.apiKey;
  return true;
}

/** true when the user picked a cloud provider but it still needs setup. */
export function isCloudConfigured() {
  return state.chat.provider !== "local";
}

export function brainInfo() {
  const c = effectiveConfig();
  if (c.id === "local") return { id: "local", label: "Local brain", detail: "Offline · built in", ready: true };
  if (isCloudReady()) return { id: c.id, label: c.label, detail: c.model || "cloud model", ready: true };
  if (c.id === "custom" || c.id === "ollama") return { id: c.id, label: c.label, detail: "Needs base URL + model", ready: false };
  return { id: c.id, label: c.label, detail: "Needs API key", ready: false };
}

/* ═══════════════════════ HTTP LAYER ═══════════════════════
   In the Android app every request goes through AceNative.httpRequest
   (native HTTP, so no CORS limits and the WebView stays offline-first).
   In a plain browser preview we fall back to fetch(). */
const pendingHttp = new Map();
let httpSeq = 0;

window.__aceHttpResult = function (reqId, ok, status, body, error) {
  const entry = pendingHttp.get(String(reqId));
  if (!entry) return;
  pendingHttp.delete(String(reqId));
  clearTimeout(entry.timer);
  entry.resolve({
    ok: !!ok,
    status: Number(status) || 0,
    body: body == null ? "" : String(body),
    error: ok ? "" : String(error || "Request failed"),
  });
};

export function httpRequest({ url, method = "GET", headers = {}, body = null, timeoutMs = 75000 }) {
  return new Promise((resolve) => {
    const nativeHttp = window.AceNative && typeof window.AceNative.httpRequest === "function";
    if (nativeHttp) {
      const reqId = "h" + (++httpSeq) + "_" + Date.now().toString(36);
      const entry = { resolve, timer: 0 };
      entry.timer = setTimeout(() => {
        if (pendingHttp.get(reqId) === entry) {
          pendingHttp.delete(reqId);
          resolve({ ok: false, status: 0, body: "", error: "The request timed out." });
        }
      }, timeoutMs + 8000);
      pendingHttp.set(reqId, entry);
      try {
        window.AceNative.httpRequest(reqId, url, method, JSON.stringify(headers || {}), body == null ? "" : String(body));
      } catch (err) {
        clearTimeout(entry.timer);
        pendingHttp.delete(reqId);
        resolve({ ok: false, status: 0, body: "", error: String((err && err.message) || err) });
      }
      return;
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => { try { if (ctrl) ctrl.abort(); } catch { /* ignore */ } }, timeoutMs);
    fetch(url, {
      method,
      headers,
      body: body == null ? undefined : String(body),
      signal: ctrl ? ctrl.signal : undefined,
    }).then(async (res) => {
      clearTimeout(timer);
      let text = "";
      try { text = await res.text(); } catch { /* ignore */ }
      resolve({ ok: res.ok, status: res.status, body: text, error: res.ok ? "" : "HTTP " + res.status });
    }).catch((err) => {
      clearTimeout(timer);
      const aborted = err && err.name === "AbortError";
      resolve({ ok: false, status: 0, body: "", error: aborted ? "The request timed out." : String((err && err.message) || err) });
    });
  });
}

/* ═══════════════════════ SMALL HELPERS ═══════════════════════ */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const lowerFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function ok(summary, extra = {}) {
  return {
    ok: true, summary,
    cards: extra.cards || (extra.card ? [extra.card] : []),
    reaction: extra.reaction || "", anim: extra.anim || "", view: extra.view || "", data: extra.data || null,
  };
}
function bad(summary, extra = {}) {
  return {
    ok: false, summary,
    cards: extra.cards || (extra.card ? [extra.card] : []),
    reaction: extra.reaction || "😕", anim: "", view: extra.view || "", data: extra.data || null,
  };
}

function normalizeTime24(value) {
  const s = String(value == null ? "" : value).trim().toLowerCase().replace(/\s+/g, " ");
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/);
  if (!m) return "";
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const mer = (m[3] || "").replace(/\./g, "");
  if (mer === "pm" && h < 12) h += 12;
  if (mer === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return "";
  return `${pad2(h)}:${pad2(min)}`;
}

/* ═══════════════════════ SAFE ARITHMETIC ═══════════════════════ */
function evalArithmetic(expr) {
  const s = expr.replace(/[×x]/gi, "*").replace(/÷/g, "/").replace(/,/g, "").replace(/\s+/g, "");
  if (!/^[\d+\-*/().%]+$/.test(s) || !/\d/.test(s) || !/[+\-*/%]/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  const parseExpr = () => {
    let v = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = s[i++];
      const r = parseTerm();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const parseTerm = () => {
    let v = parseFactor();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = s[i++];
      const r = parseFactor();
      if (op === "*") v *= r;
      else if (op === "/") v /= r;
      else v %= r;
    }
    return v;
  };
  const parseFactor = () => {
    if (peek() === "+") { i++; return parseFactor(); }
    if (peek() === "-") { i++; return -parseFactor(); }
    if (peek() === "(") {
      i++;
      const v = parseExpr();
      if (peek() !== ")") throw new Error("paren");
      i++;
      return v;
    }
    const start = i;
    while (i < s.length && /[\d.]/.test(s[i])) i++;
    if (start === i) throw new Error("num");
    const n = Number(s.slice(start, i));
    if (!Number.isFinite(n)) throw new Error("num");
    return n;
  };
  try {
    const v = parseExpr();
    if (i !== s.length || !Number.isFinite(v)) return null;
    return v;
  } catch {
    return null;
  }
}

function tryMath(raw) {
  const text = raw.trim().toLowerCase().replace(/[?!]+$/g, "").trim();
  const pct = text.match(/^(?:what(?:'s| is)|calculate|compute|how much is)?\s*(\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(\d+(?:\.\d+)?)$/);
  if (pct) {
    const v = (Number(pct[1]) / 100) * Number(pct[2]);
    return `${pct[1]}% of ${pct[2]} is ${fmtNum(v)}.`;
  }
  const expr = text.replace(/^(?:what(?:'s| is)|calculate|compute|solve|how much is|how many is)\s+/i, "").replace(/\s*(?:equals?|=)\s*$/i, "");
  if (!/\d/.test(expr) || !/[+\-*/%×÷]/.test(expr)) return null;
  if (!/^[\d\s+\-*/().%×÷x,]+$/i.test(expr)) return null;
  const v = evalArithmetic(expr);
  if (v == null) return null;
  return `${expr.replace(/\s+/g, " ").replace(/\s*([+\-*/%×÷=])\s*/g, " $1 ")} = ${fmtNum(v)}`;
}
function fmtNum(v) {
  if (!Number.isFinite(v)) return "?";
  const r = Math.round(v * 1e6) / 1e6;
  return String(r);
}

/* ═══════════════════════ TOOL REGISTRY ═══════════════════════ */
const ACTION_META = {
  walk: { line: "Let's take a little walk together! 🚶", reaction: "🚶" },
  jump: { line: "Boing! Watch me jump! 🦘", reaction: "🦘" },
  angry: { line: "Hmph! Now I'm angry! 😤", reaction: "😤" },
  frontflip: { line: "Front flip — nailed it! 🤸", reaction: "🤸" },
  backflip: { line: "Backflip! Too easy! 🤸", reaction: "🤸" },
  wave: { line: "Hey there! 👋", reaction: "👋" },
  highfive: { line: "High five! ✋", reaction: "✋" },
  shoot: { line: "Pew pew! Direct hit! 🔫", reaction: "🔫" },
};

const JOKES = [
  "Why did the phone go to therapy? It had too many unresolved notifications! 📱😄",
  "What do you call a computer that sings? A-Dell! 🎤😂",
  "Why was the water bottle so calm? It went with the flow. 💧😌",
  "Why did the developer go broke? Because he used up all his cache! 💸😆",
  "What did one wall say to the other? I'll meet you at the corner! 🧱😄",
  "Why was the broom late? It over-swept! 🧹😴",
  "What do you call a bear with no teeth? A gummy bear! 🐻😁",
];

/* ───────────── Tool implementations ───────────── */
const TOOLS = {
  do_action: {
    description: "Make Ace perform an animation on the Home stage: walk, jump, angry, frontflip, backflip, wave, highfive, shoot, or stop to stand still.",
    parameters: {
      type: "object",
      properties: { action: { type: "string", enum: ["walk", "jump", "angry", "frontflip", "backflip", "wave", "highfive", "shoot", "stop"] } },
      required: ["action"],
    },
    run(args) {
      const action = String(args.action || "").toLowerCase().trim();
      if (action === "stop" || action === "idle") {
        playIdle(false);
        return ok("Okay, I'll stand right here. 🧍", { reaction: "🧍", data: { action: "stop" } });
      }
      const meta = ACTION_META[action];
      if (!meta) return bad("I only know walk, jump, angry, frontflip, backflip, wave, highfive and shoot.");
      runAction(action, { speak: false, force: true, hapticMs: 10, bubble: meta.line });
      return ok(meta.line, { reaction: meta.reaction, anim: action, view: "home", data: { action } });
    },
  },

  add_reminder: {
    description: "Add a work reminder. Ace can hold at most 5 reminders. Use 24-hour HH:MM time; date is YYYY-MM-DD (optional for one-off reminders, omit to use the next occurrence of that time).",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short task title, max 60 characters" },
        time: { type: "string", description: "24-hour time HH:MM, e.g. 17:30 or 07:00" },
        repeat: { type: "string", enum: ["once", "daily"], description: "once (default) or daily" },
        date: { type: "string", description: "Optional YYYY-MM-DD for one-off reminders" },
      },
      required: ["title", "time"],
    },
    run(args) {
      const r = reminders.createTaskFromChat({
        title: args.title, time: normalizeTime24(args.time), date: args.date, repeat: args.repeat === "daily" ? "daily" : "once",
      });
      if (!r.ok) {
        return bad(r.error, { cards: [{ ico: "alarm", title: "Reminder not added", sub: r.error }], reaction: "😕" });
      }
      const t = r.task;
      const when = r.when;
      let line;
      if (t.repeat === "daily") line = `Done! I'll remind you to ${lowerFirst(t.title)} every day at ${time12(t.time)}. ⏰`;
      else {
        const dl = dayLabel(t.date);
        const dayWord = dl === "Today" ? "today" : dl === "Tomorrow" ? "tomorrow" : `on ${dl}`;
        line = `Done! I'll remind you to ${lowerFirst(t.title)} ${dayWord} at ${time12(t.time)}. ⏰`;
      }
      return ok(line, {
        reaction: "⏰", anim: "jump", view: "remind",
        cards: [{ ico: "alarm", title: "Reminder set", sub: `${t.title} · ${when}` }],
        data: { id: t.id, title: t.title, when },
      });
    },
  },

  list_reminders: {
    description: "List the user's work reminders with their times and on/paused/done status.",
    parameters: { type: "object", properties: {} },
    run() {
      const list = reminders.listTasksBrief();
      if (!list.length) {
        return ok("You don't have any work reminders yet. Say 'remind me to…' and I'll set one — I can hold up to 5.", {
          reaction: "📋", view: "remind",
          cards: [{ ico: "alarm", title: "No reminders yet", sub: "Up to 5 · ask me to add one" }],
          data: { tasks: [] },
        });
      }
      const lines = list.map((t) => {
        const stateTxt = t.done ? " (done)" : t.enabled ? "" : " (paused)";
        return `${t.n}. ${t.title} — ${t.when}${stateTxt}`;
      });
      const active = list.filter((t) => t.enabled && !t.done).length;
      const head = active ? "Here's what I'm reminding you about:" : `Here are your ${list.length} reminder${list.length === 1 ? "" : "s"}:`;
      const cards = list.map((t) => ({
        ico: t.done ? "check" : t.enabled ? "alarm" : "clock",
        title: t.title,
        sub: `${t.when}${t.done ? " · done" : t.enabled ? "" : " · paused"}`,
      }));
      return ok(`${head}\n${lines.join("\n")}`, {
        reaction: "📋", cards, view: "remind",
        data: { tasks: list.map((t) => ({ n: t.n, title: t.title, when: t.when, active: t.enabled && !t.done })) },
      });
    },
  },

  delete_reminder: {
    description: "Delete a work reminder. Identify it by its number from the list, its id, or part of its title.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Reminder number, id or (partial) title" } },
      required: ["query"],
    },
    run(args) {
      const q = String(args.query == null ? "" : args.query).trim();
      if (!q) return bad("Which reminder should I delete? Tell me its number or title.");
      const t = reminders.findTaskByQuery(q);
      if (!t) return bad(`I couldn't find a reminder matching "${q}". Say "list reminders" to see them all.`);
      reminders.deleteTaskById(t.id);
      return ok(`Poof! "${t.title}" is gone. 🗑️`, {
        reaction: "🗑️", anim: "wave", view: "remind",
        cards: [{ ico: "trash", title: "Reminder removed", sub: t.title }],
        data: { id: t.id, title: t.title },
      });
    },
  },

  delete_all_reminders: {
    description: "Delete every work reminder. Only use when the user clearly asks to clear or delete all reminders.",
    parameters: { type: "object", properties: {} },
    run() {
      const removed = reminders.deleteAllTasksFromChat();
      if (!removed.length) return ok("There were no reminders to clear. ✨", { reaction: "✨", view: "remind" });
      return ok(`Cleared ${removed.length} reminder${removed.length === 1 ? "" : "s"}. Fresh start! ✨`, {
        reaction: "🧹", view: "remind",
        cards: [{ ico: "trash", title: "All reminders cleared", sub: removed.map((t) => t.title).join(", ").slice(0, 120) }],
        data: { count: removed.length },
      });
    },
  },

  set_reminder_enabled: {
    description: "Pause or resume one work reminder, identified by its number from the list, id, or part of its title.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Reminder number, id or (partial) title" },
        enabled: { type: "boolean", description: "true to turn it on, false to pause it" },
      },
      required: ["query", "enabled"],
    },
    run(args) {
      const q = String(args.query == null ? "" : args.query).trim();
      const t = reminders.findTaskByQuery(q);
      if (!t) return bad(`I couldn't find a reminder matching "${q}". Say "list reminders" to see them all.`);
      const enabled = args.enabled === true || args.enabled === "true";
      const r = reminders.setTaskEnabledById(t.id, enabled);
      if (!r.ok) return bad(r.error);
      return ok(enabled ? `Reminder back on: "${t.title}". ▶️` : `Paused "${t.title}". Tap me if you want it back on. ⏸️`, {
        reaction: enabled ? "▶️" : "⏸️", view: "remind",
        cards: [{ ico: enabled ? "alarm" : "clock", title: enabled ? "Reminder resumed" : "Reminder paused", sub: t.title }],
        data: { id: t.id, title: t.title, enabled },
      });
    },
  },

  complete_reminder: {
    description: "Mark a work reminder as done, identified by its number from the list, id, or part of its title.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Reminder number, id or (partial) title" } },
      required: ["query"],
    },
    run(args) {
      const q = String(args.query == null ? "" : args.query).trim();
      const t = reminders.findTaskByQuery(q);
      if (!t) return bad(`I couldn't find a reminder matching "${q}". Say "list reminders" to see them all.`);
      reminders.completeTaskById(t.id);
      return ok(`Nice work! Marked "${t.title}" as done. ✅`, {
        reaction: "✅", anim: "highfive", view: "remind",
        cards: [{ ico: "check", title: "Reminder completed", sub: t.title }],
        data: { id: t.id, title: t.title },
      });
    },
  },

  log_water: {
    description: "Log one glass of water toward today's 8-glass goal.",
    parameters: { type: "object", properties: {} },
    run() {
      const r = reminders.logWaterFromChat();
      const left = Math.max(0, r.goal - r.count);
      let line;
      if (r.goalReached) line = `Goal reached — ${r.goal} glasses! Ace is so proud of you! 🎉`;
      else if (r.count > r.goal) line = `Logged! That's ${r.count} glasses today — well past your ${r.goal}-glass goal! 💧`;
      else line = pick([
        `Logged! That's ${r.count} of ${r.goal} glasses today. 💧`,
        `Sip sip hooray! ${r.count} of ${r.goal} glasses done. 💧`,
        `Hydration hero! ${left} more to reach today's goal. 💧`,
      ]);
      return ok(line, {
        reaction: "💧", anim: r.goalReached ? "jump" : "", view: "remind",
        cards: [{ ico: "drop", title: `${r.count} / ${r.goal} glasses today`, sub: r.goalReached ? "Daily goal reached! 🎉" : `${left} to go — keep sipping` }],
        data: { count: r.count, goal: r.goal },
      });
    },
  },

  water_status: {
    description: "Report today's water intake, the daily goal and when the next sip reminder is due.",
    parameters: { type: "object", properties: {} },
    run() {
      const w = reminders.getWaterInfo();
      const line = w.enabled
        ? `You've had ${w.count} of ${w.goal} glasses today. Next sip reminder: ${w.nextText}. 💧`
        : `You've had ${w.count} of ${w.goal} glasses today. Water reminders are paused right now.`;
      return ok(line, {
        reaction: "💧", view: "remind",
        cards: [{ ico: "drop", title: `${w.count} / ${w.goal} glasses today`, sub: w.enabled ? `Every ${w.interval} min · next sip ${w.nextText}` : "Water reminders are paused" }],
        data: w,
      });
    },
  },

  set_water_reminder: {
    description: "Change water reminder settings. interval is minutes (30, 60, 90 or 120); start/end are hours in 24-hour time (end 24 = midnight); enabled turns reminders on/off.",
    parameters: {
      type: "object",
      properties: {
        enabled: { type: "boolean" },
        interval: { type: "integer", enum: [30, 60, 90, 120] },
        start: { type: "integer", description: "Start hour 0-23" },
        end: { type: "integer", description: "End hour 1-24 (24 means midnight)" },
      },
    },
    run(args) {
      const r = reminders.setWaterConfigFromChat({ enabled: args.enabled, interval: args.interval, start: args.start, end: args.end });
      if (!r.ok) return bad(r.error);
      const w = r.water;
      const changed = [];
      if (args.enabled === true || args.enabled === false) changed.push("enabled");
      if (args.interval !== undefined && args.interval !== null) changed.push("interval");
      if (args.start !== undefined || args.end !== undefined) changed.push("hours");
      let line;
      if (args.enabled === false) line = "Water reminders paused. Tap me when you're thirsty! 💧";
      else if (changed.length === 1 && changed[0] === "interval") line = `Got it — I'll nudge you about water every ${w.interval} minutes. 💧`;
      else if (changed.length === 1 && changed[0] === "hours") line = `Water nudges will run from ${hourLabel(w.start)} to ${hourLabel(w.end === 24 ? 0 : w.end)}${w.end === 24 ? " (midnight)" : ""}. 💧`;
      else if (args.enabled === true && changed.length === 1) line = `Water reminders are on! I'll nudge you every ${w.interval} minutes. 💧`;
      else line = w.enabled
        ? `Water reminders updated: every ${w.interval} min, from ${hourLabel(w.start)} to ${hourLabel(w.end === 24 ? 0 : w.end)}${w.end === 24 ? " (midnight)" : ""}. 💧`
        : "Water reminders updated — they're currently paused.";
      return ok(line, {
        reaction: "💧", view: "remind",
        cards: [{ ico: "drop", title: w.enabled ? `Water every ${w.interval} min` : "Water reminders paused", sub: w.enabled ? `${hourLabel(w.start)} – ${hourLabel(w.end === 24 ? 0 : w.end)}${w.end === 24 ? " (midnight)" : ""} · ${w.count}/${w.goal} today` : `${w.count}/${w.goal} glasses today` }],
        data: w,
      });
    },
  },

  start_camera: {
    description: "Start Gesture Cam (front camera hand gestures). Opens the Home tab where the camera lives.",
    parameters: { type: "object", properties: {} },
    run() {
      if (window.aceOpenTab) window.aceOpenTab("home");
      try { Promise.resolve(startCamera()).catch(() => {}); } catch { /* ignore */ }
      return ok("Opening Gesture Cam on Home — show me an open palm or a finger gun! 📷", {
        reaction: "📷", view: "home",
        cards: [{ ico: "camera", title: "Gesture Cam starting", sub: "Home tab · palm = high five, wave, finger gun = shoot" }],
      });
    },
  },

  stop_camera: {
    description: "Turn off Gesture Cam if it is running.",
    parameters: { type: "object", properties: {} },
    run() {
      stopCamera();
      return ok("Camera off. My eyes are resting now. 😌", { reaction: "😌", view: "home", cards: [{ ico: "camera", title: "Gesture Cam off", sub: "Camera is no longer in use" }] });
    },
  },

  open_tab: {
    description: "Switch to a tab in the app: home, remind (reminders) or settings.",
    parameters: {
      type: "object",
      properties: { tab: { type: "string", enum: ["home", "remind", "settings"] } },
      required: ["tab"],
    },
    run(args) {
      const tab = String(args.tab || "").toLowerCase();
      const labels = { home: "Home", remind: "Reminders", settings: "Settings" };
      const lines = { home: "Taking you Home! 🏠", remind: "Opening your Reminders! 🔔", settings: "Opening Settings for you. ⚙️" };
      if (!labels[tab]) return bad("I can open Home, Reminders or Settings.");
      if (window.aceOpenTab) window.aceOpenTab(tab);
      return ok(lines[tab], { reaction: "➡️", view: tab, data: { tab } });
    },
  },

  set_setting: {
    description: "Turn one of Ace's settings on or off: voice (spoken replies), greetings (automatic time-of-day greetings) or haptics (vibration).",
    parameters: {
      type: "object",
      properties: {
        setting: { type: "string", enum: ["voice", "greetings", "haptics"] },
        enabled: { type: "boolean" },
      },
      required: ["setting", "enabled"],
    },
    run(args) {
      const setting = String(args.setting || "").toLowerCase();
      if (!["voice", "greetings", "haptics"].includes(setting)) {
        return bad("I can switch voice, time greetings or haptics on or off.");
      }
      const enabled = args.enabled === true || args.enabled === "true";
      state.settings[setting] = enabled;
      saveState();
      try { window.dispatchEvent(new CustomEvent("ace:settings-changed", { detail: { setting, enabled } })); } catch { /* ignore */ }
      if (setting === "voice" && !enabled) stopSpeaking();
      const names = { voice: "Voice", greetings: "Time greetings", haptics: "Haptics" };
      const offLines = {
        voice: "Voice is off — I'll keep it to text. 🤫",
        greetings: "Okay, no more automatic time greetings. 🤐",
        haptics: "Haptics off — no more little buzzes.",
      };
      const onLines = {
        voice: "Voice is on! Testing, testing — can you hear me? 🔊",
        greetings: "Time greetings are back on. 👋",
        haptics: "Haptics on — a little buzz on taps. 📳",
      };
      return ok(enabled ? onLines[setting] : offLines[setting], {
        reaction: enabled ? "🔊" : "🔇", view: "settings",
        cards: [{ ico: "settings", title: `${names[setting]} ${enabled ? "on" : "off"}`, sub: "Changed from chat · see the Settings tab" }],
        data: { setting, enabled },
      });
    },
  },

  get_status: {
    description: "Give a quick daily briefing: current time and date, water intake today, and active work reminders.",
    parameters: { type: "object", properties: {} },
    run() {
      const now = new Date();
      const w = reminders.getWaterInfo();
      const list = reminders.listTasksBrief();
      const active = list.filter((t) => t.enabled && !t.done);
      const parts = [`It's ${formatTime12(now.getHours(), now.getMinutes())} on ${WEEKDAYS[now.getDay()]}, ${MONTHS[now.getMonth()]} ${now.getDate()}.`];
      parts.push(w.enabled ? `Water: ${w.count} of ${w.goal} glasses today, next sip ${w.nextText}.` : `Water: ${w.count} of ${w.goal} glasses today — reminders are paused.`);
      if (active.length) parts.push(`Next reminder: "${active[0].title}" — ${active[0].when} (${active.length} active in total).`);
      else parts.push("No active work reminders.");
      const cards = [
        { ico: "drop", title: `Water ${w.count} / ${w.goal}`, sub: w.enabled ? `Every ${w.interval} min · next sip ${w.nextText}` : "Water reminders paused" },
        { ico: "alarm", title: `${active.length} active reminder${active.length === 1 ? "" : "s"}`, sub: active[0] ? `Next: ${active[0].title} · ${active[0].when}` : "Nothing scheduled" },
      ];
      return ok(parts.join(" "), { reaction: "📊", cards, view: "remind", data: { water: w, tasks: list } });
    },
  },
};

/** Runs a tool by name, always resolving to a normalized result. */
export async function runTool(name, args = {}) {
  const def = TOOLS[name];
  if (!def) return bad(`I don't know how to do "${name}" yet.`);
  try {
    const r = await def.run(args && typeof args === "object" ? args : {});
    if (!r || typeof r !== "object") return bad("Hmm, that didn't work.");
    return {
      ok: !!r.ok,
      summary: String(r.summary || (r.ok ? "Done!" : "That didn't work.")),
      cards: Array.isArray(r.cards) ? r.cards.filter((c) => c && c.title).slice(0, 5) : [],
      reaction: r.reaction || "",
      anim: r.anim || "",
      view: ["home", "remind", "settings"].includes(r.view) ? r.view : "",
      data: r.data || null,
    };
  } catch (err) {
    console.warn("Ace tool error:", name, err);
    return bad("Oops, something went wrong while doing that.");
  }
}

/** JSON-schema tool list for OpenAI-compatible function calling. */
export function toolSchemasForLLM() {
  return Object.entries(TOOLS).map(([name, def]) => ({
    type: "function",
    function: { name, description: def.description, parameters: def.parameters },
  }));
}

/* ═══════════════════════ LOCAL LANGUAGE PARSING ═══════════════════════ */
const WORD_NUMS = { "half an": 0.5, "half a": 0.5, an: 1, a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30 };
const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Pulls a clock time / date / repeat out of free text. Never throws. */
function parseWhen(raw, now = new Date()) {
  const text = " " + String(raw).toLowerCase().replace(/\s+/g, " ").trim() + " ";
  const res = { hasTime: false, time: "", date: todayKey(), dateExplicit: false, rolled: false, dayOffset: 0, repeat: null, invalid: false, exact: null };
  if (/\b(every\s*day|everyday|daily|each\s+day|every\s+(?:morning|evening|afternoon|night))\b/.test(text)) res.repeat = "daily";

  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let dayKnown = false;
  const baseDay = new Date(dayStart);

  // "in 20 minutes" / "in an hour" / "in half an hour" → exact timestamp
  const inM = text.match(/\bin\s+(half an?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|\d+)\s*(minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/);
  if (inM) {
    const num = WORD_NUMS[inM[1]] != null ? WORD_NUMS[inM[1]] : Number(inM[1]);
    const isHours = /^h/.test(inM[2]);
    const mins = Math.max(1, Math.round(num * (isHours ? 60 : 1)));
    const target = new Date(now.getTime() + mins * 60000);
    res.hasTime = true;
    res.exact = target.getTime();
    res.time = pad2(target.getHours()) + ":" + pad2(target.getMinutes());
    res.date = dateKey(target);
    res.dateExplicit = true;
    res.dayOffset = Math.round((new Date(target.getFullYear(), target.getMonth(), target.getDate()) - dayStart) / 86400000);
    res.inMinutes = mins;
    return res;
  }

  let isoDate = null;
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const y = Number(iso[1]);
    const mo = Number(iso[2]);
    const da = Number(iso[3]);
    const d = new Date(y, mo - 1, da);
    if (d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da) {
      isoDate = d;
      baseDay.setTime(d.getTime());
      dayKnown = true;
      res.dayOffset = Math.round((d - dayStart) / 86400000);
    }
  }
  if (!isoDate) {
    if (/\bday after tomorrow\b/.test(text)) { baseDay.setDate(baseDay.getDate() + 2); res.dayOffset = 2; dayKnown = true; }
    else if (/\btomorrow\b/.test(text)) { baseDay.setDate(baseDay.getDate() + 1); res.dayOffset = 1; dayKnown = true; }
    else if (/\b(today|tonight)\b/.test(text)) { dayKnown = true; }
    else {
      const wd = text.match(/\b(?:(next|this|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
      if (wd) {
        let diff = (WEEKDAY_NAMES.indexOf(wd[2]) - now.getDay() + 7) % 7;
        if (diff === 0 && wd[1] !== "this") diff = 7;
        baseDay.setDate(baseDay.getDate() + diff);
        res.dayOffset = diff;
        dayKnown = true;
      }
    }
  }

  const finish = (d) => {
    res.hasTime = true;
    res.time = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    res.date = dateKey(d);
    res.dayOffset = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - dayStart) / 86400000);
  };
  const wordTime = (h, min) => {
    const d = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), h, min, 0, 0);
    if (d.getTime() <= now.getTime() + 5000 && !dayKnown) {
      d.setDate(d.getDate() + 1);
      res.rolled = true;
    }
    if (dayKnown || res.rolled) res.dateExplicit = true;
    finish(d);
    return res;
  };

  let tm = null;
  let m = text.match(/\b(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?)?\b/);
  if (m) tm = { h: Number(m[1]), min: Number(m[2]), mer: (m[3] || "").replace(/\./g, "") };
  if (!tm) {
    m = text.match(/\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)\b/);
    if (m) tm = { h: Number(m[1]), min: 0, mer: m[2].replace(/\./g, "") };
  }
  if (!tm) {
    m = text.match(/\b(?:at|@|by|around)\s*(\d{1,2})\b(?!\s*[:.]\d)/);
    if (m) tm = { h: Number(m[1]), min: 0, mer: "" };
  }

  if (tm) {
    let h = tm.h;
    const min = tm.min;
    const mer = tm.mer;
    if (min > 59) { res.invalid = true; return res; }
    let ambiguous = false;
    if (mer === "am") {
      if (h < 1 || h > 12) { res.invalid = true; return res; }
      h = h === 12 ? 0 : h;
    } else if (mer === "pm") {
      if (h < 1 || h > 12) { res.invalid = true; return res; }
      h = h === 12 ? 12 : h + 12;
    } else if (h >= 13 && h <= 23) {
      /* already 24-hour */
    } else if (h === 0) {
      /* 00:xx */
    } else if (h >= 1 && h <= 12) {
      ambiguous = true;
    } else {
      res.invalid = true;
      return res;
    }

    if (!ambiguous) {
      const d = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), h, min, 0, 0);
      if (d.getTime() <= now.getTime() + 5000 && !dayKnown) {
        d.setDate(d.getDate() + 1);
        res.rolled = true;
        res.dateExplicit = true;
      } else if (dayKnown) {
        res.dateExplicit = true;
      }
      finish(d);
      return res;
    }

    // No am/pm: pick the next sensible occurrence (am today, else pm today, else am tomorrow).
    if (h === 12) {
      const noon = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), 12, min, 0, 0);
      if (noon.getTime() <= now.getTime() + 5000) {
        noon.setDate(noon.getDate() + 1);
        res.rolled = true;
      }
      if (dayKnown || res.rolled) res.dateExplicit = true;
      finish(noon);
      return res;
    }
    const c1 = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), h, min, 0, 0);
    const c2 = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), h + 12, min, 0, 0);
    let pickD;
    if (c1.getTime() > now.getTime() + 5000) pickD = c1;
    else if (c2.getTime() > now.getTime() + 5000) pickD = c2;
    else { pickD = new Date(c1); pickD.setDate(pickD.getDate() + 1); res.rolled = true; }
    if (dayKnown || res.rolled) res.dateExplicit = true;
    finish(pickD);
    return res;
  }

  // Word times
  if (/\bnoon\b/.test(text)) return wordTime(12, 0);
  if (/\bmidnight\b/.test(text)) {
    let d = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), 0, 0, 0, 0);
    if (d.getTime() <= now.getTime() + 5000) {
      d = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate() + 1, 0, 0, 0, 0);
      res.rolled = true;
    }
    if (dayKnown || res.rolled) res.dateExplicit = true;
    finish(d);
    return res;
  }
  if (/\btonight\b/.test(text)) return wordTime(20, 0);
  const part = text.match(/\b(?:in the|this|every)\s+(morning|afternoon|evening|night)\b/);
  if (part) {
    const hrs = { morning: 9, afternoon: 15, evening: 19, night: 21 };
    return wordTime(hrs[part[1]], 0);
  }
  return res;
}

function isReminderAdd(raw) {
  const t = String(raw).toLowerCase();
  return /\b(remind me|set (?:up )?(?:a |an )?reminder|add (?:a |an )?reminder|create (?:a |an )?reminder|make (?:a |an )?reminder|new reminder|ping me|notify me|wake me)\b/.test(t);
}

/** Strips "remind me to …", time phrases and filler to get a clean task title. */
function extractReminderTitle(raw) {
  let s = " " + String(raw).trim().replace(/\s+/g, " ") + " ";
  s = s.replace(/^[\s,]*(?:(?:hey|hi|hello|ok(?:ay)?|yo)[\s,]+)?ace[\s,!.]*/i, " ");
  s = s.replace(/\b(?:please|pls|kindly)\b/gi, " ");
  s = s.replace(/^[\s,]*(?:(?:can|could|would|will)\s+you\s+)?(?:remind\s+me|set\s+(?:up\s+)?(?:a\s+|an\s+)?reminder|add\s+(?:a\s+|an\s+)?reminder|create\s+(?:a\s+|an\s+)?reminder|make\s+(?:a\s+|an\s+)?reminder|new\s+reminder|ping\s+me|notify\s+me|wake\s+me(?:\s+up)?)(?:\s+(?:to|that|about|for))?[\s,:;-]*/i, "");
  s = s.replace(/\bin\s+(?:half\s+an?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|\d+)\s*(?:minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/gi, " ");
  s = s.replace(/\b(?:at|by|around|@)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi, " ");
  s = s.replace(/\b\d{1,2}[:.]\d{2}\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi, " ");
  s = s.replace(/\b\d{1,2}\s*(?:a\.?m\.?|p\.?m\.?)\b/gi, " ");
  s = s.replace(/\b(?:every\s*day|everyday|daily|each\s+day|every\s+(?:morning|evening|afternoon|night))\b/gi, " ");
  s = s.replace(/\b(?:in\s+the\s+|this\s+)?(?:morning|afternoon|evening|night)\b/gi, " ");
  s = s.replace(/\b(?:today|tomorrow|tonight|day\s+after\s+tomorrow)\b/gi, " ");
  s = s.replace(/\b(?:on\s+|next\s+|this\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, " ");
  s = s.replace(/\b(?:on\s+)?\d{4}-\d{2}-\d{2}\b/gi, " ");
  s = s.replace(/\b(?:noon|midnight)\b/gi, " ");
  s = s.replace(/^[\s,:;-]*(?:to|that|about|for)\b[\s,:;-]*/i, "");
  s = s.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, "");
  s = s.replace(/\s+(?:at|by|on|in|for|to|is)\s*$/i, "").replace(/\s{2,}/g, " ").trim();
  if (s.length > 60) s = s.slice(0, 60).trim();
  return s ? capFirst(s) : "";
}

/* ═══════════════════════ LOCAL BRAIN ═══════════════════════ */
let pending = null; // { title, repeat, at } — waiting for a time for a reminder request

async function replyFromTool(name, args) {
  const r = await runTool(name, args);
  return { text: r.summary, cards: r.cards, reaction: r.reaction, anim: r.anim, view: r.view || "", ok: r.ok, source: "local", tool: name };
}
function reply(text, extra = {}) {
  return { text, cards: extra.cards || [], reaction: extra.reaction || "", anim: extra.anim || "", view: extra.view || "", ok: true, source: "local" };
}

function cleanTitleQuery(raw, verbs, extra = "") {
  let q = " " + String(raw).toLowerCase().replace(/\s+/g, " ").trim() + " ";
  q = q.replace(/^[\s,]*(?:(?:hey|hi|ok|okay)[\s,]+)?ace[\s,!.]*/i, " ");
  q = q.replace(/\b(?:please|pls|kindly)\b/g, " ");
  q = q.replace(new RegExp("^\\s*(?:" + verbs + ")\\s+", "i"), " ");
  q = q.replace(/\b(?:the|my|a|an)\b/g, " ");
  q = q.replace(/\b(?:work\s+)?(?:reminders?|tasks?)\b/g, " ");
  if (extra) q = q.replace(new RegExp("\\b(?:" + extra + ")\\b", "g"), " ");
  q = q.replace(/\b(?:for|about|to|called|named|number|no)\b/g, " ");
  q = q.replace(/[?#!.,]+$/g, "").replace(/\s+/g, " ").trim();
  q = q.replace(/^[#]+/, "");
  return q;
}

/** The offline, rule-based brain. Always answers, never needs a network. */
export async function localBrain(input) {
  const raw = String(input == null ? "" : input).trim();
  if (!raw) return reply("I'm listening! 👂", { reaction: "👂" });
  const low = raw.toLowerCase().replace(/\s+/g, " ").trim();
  let clean = low.replace(/^(?:hey|hi|hello|yo|ok(?:ay)?)[\s,]+ace\b[\s,!.]*/i, "").replace(/^ace\b[\s,!.]*/i, "").trim();
  if (!clean) clean = low;
  const now = new Date();
  const isQuestion = /\?\s*$/.test(raw) || /^(what|who|where|when|why|how|which|can|could|do|does|did|is|are|will|would|should)\b/.test(clean);
  const askWhy = /^(why|how|what|who|when|where|which|are you|do you|did you|does)\b/.test(clean);

  // 0) Follow-up to "what time should I remind you?"
  if (pending && Date.now() - pending.at < 180000) {
    const p = pending;
    const follow = parseWhen(raw, now);
    const newIntent = isReminderAdd(clean) || /\b(delete|remove|cancel|list|show|drank|water|camera|flip|jump|wave|settings?)\b/.test(clean);
    if (follow.hasTime && !isReminderAdd(clean) && !/\b(water|camera|reminders?)\b/.test(clean)) {
      pending = null;
      const repeat = p.repeat || follow.repeat || "once";
      const args = { title: p.title, time: follow.time, repeat };
      if (repeat !== "daily" && (follow.dateExplicit || follow.rolled)) args.date = follow.date;
      return replyFromTool("add_reminder", args);
    }
    if (follow.invalid) {
      pending = null;
      return reply("That time doesn't look right. Try something like 6pm or 18:30 — or start the reminder again.", { reaction: "🤔" });
    }
    if (/^(cancel|never ?mind|nevermind|forget it|forget that|no|nope|stop|nvm)\b/.test(clean)) {
      pending = null;
      return reply("No worries — reminder cancelled. 👍", { reaction: "👍" });
    }
    if (newIntent) pending = null;
  }

  // 1) Quick arithmetic
  const math = tryMath(raw);
  if (math) return reply(math, { reaction: "🧮" });

  // 2) "Remind me to …"
  // "Remind me about water every 30 minutes" is a water-reminder SETTING, not a new task.
  const waterMentionEarly = /\b(water|hydrat\w*|sip|glasses?|thirsty)\b/.test(clean);
  const waterSettingsRequest = waterMentionEarly && (
    /\bevery\s+(?:half\s+an?\s+hour|(?:an?\s+)?hour|\d+(?:\.\d+)?\s*(?:minutes?|mins?|min|hours?|hrs?|hour|h))\b/.test(clean) ||
    (/\b(pause|resume|unpause|disable|enable|mute|unmute|hold)\b/.test(clean) && /\bwater\b/.test(clean)) ||
    /\b(?:between|from)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:and|to|until|-|–)\s+\d{1,2}/.test(clean) ||
    /^(?:how|what|show|tell|check)\b.*\bwater\b/.test(clean)
  );
  if (isReminderAdd(clean) && !waterSettingsRequest) {
    const when = parseWhen(raw, now);
    const title = extractReminderTitle(raw);
    if (!title) {
      pending = null;
      return reply("What should I remind you about? Try: “Remind me to call mom at 6pm”.", { reaction: "⏰" });
    }
    if (when.invalid) return reply("That time doesn't look right. Try something like 6pm or 18:30.", { reaction: "🤔" });
    const repeat = when.repeat || "once";
    if (!when.hasTime) {
      pending = { title, repeat, at: Date.now() };
      if (repeat === "daily") {
        return reply(`Sure! What time should I remind you to ${lowerFirst(title)} every day? (For example: 7am or 19:30.)`, { reaction: "⏰", anim: "wave" });
      }
      return reply(`Sure! What time should I remind you to ${lowerFirst(title)}? (For example: 6pm, 18:30, or in 20 minutes.)`, { reaction: "⏰", anim: "wave" });
    }
    const args = { title, time: when.time, repeat };
    if (repeat !== "daily" && (when.dateExplicit || when.rolled)) args.date = when.date;
    return replyFromTool("add_reminder", args);
  }

  // 3) Water
  const waterMention = /\b(water|hydrat\w*|sip|glasses?|thirsty)\b/.test(clean);
  if (waterMention || /\b(drank)\b/.test(clean)) {
    if (/\b(pause|stop|disable|mute|turn off|switch off|hold)\b/.test(clean)) {
      if (waterMention || /\bremind/.test(clean)) return replyFromTool("set_water_reminder", { enabled: false });
    }
    if (
      (/\b(resume|unpause|enable|turn on|switch on|start|unmute)\b/.test(clean) || /\bback on\b/.test(clean)) &&
      /\b(reminders?|nudges?|them|water)\b/.test(clean)
    ) {
      return replyFromTool("set_water_reminder", { enabled: true });
    }
    // Questions about intake ("how much water did I drink?", "water status") are status checks,
    // not commands to log a glass.
    const waterQuestion = /^(?:how|what|whats|what's|did|do|have|show|tell|check|am|any|give|status|track)\b/.test(clean) || /\b(status|progress|intake)\b/.test(clean);
    if (waterQuestion && !/^(?:log|add)\b/.test(clean)) {
      return replyFromTool("water_status", {});
    }
    const wArgs = {};
    const every = clean.match(/\bevery\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|min|hours?|hrs?|hour|h)\b/);
    if (every) {
      const isH = /^h/.test(every[2]);
      wArgs.interval = Math.round(Number(every[1]) * (isH ? 60 : 1));
    } else if (/\bevery\s+hour\b/.test(clean)) {
      wArgs.interval = 60;
    } else {
      const half = clean.match(/\bevery\s+(half an?|an?|one)\s+hour\b/);
      if (half) wArgs.interval = Math.round(WORD_NUMS[half[1]] * 60);
    }
    const range = clean.match(/\b(?:between|from)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:and|to|until|-|–)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
    if (range) {
      const to24 = (h, mer, isEnd, start) => {
        if (mer === "pm") return h === 12 ? 12 : (h % 12) + 12;
        if (mer === "am") return h === 12 ? (isEnd ? 24 : 0) : h;
        if (isEnd && h === 0) return 24;
        if (isEnd && h <= 12 && h <= start && h + 12 <= 24) return h + 12;
        return h;
      };
      const s = to24(Number(range[1]), range[3], false, 0);
      const e = to24(Number(range[4]), range[6], true, s);
      wArgs.start = s;
      wArgs.end = e;
    }
    if (Object.keys(wArgs).length) return replyFromTool("set_water_reminder", wArgs);
    const logWater = /\b(drank|drink|had|finished|logged|log|add|count)\b/.test(clean) || /\bjust drank\b/.test(clean);
    if (logWater) return replyFromTool("log_water", {});
    return replyFromTool("water_status", {});
  }

  // 4) Work-reminder management
  const taskWords = /\b(reminders?|tasks?)\b/.test(clean);
  if (/\b(delete|remove|cancel|clear|drop|ditch|wipe)\b/.test(clean) && taskWords) {
    const q = cleanTitleQuery(raw, "delete|remove|cancel|clear|drop|ditch|wipe");
    if (!q || /\b(all|every|everything)\b/.test(clean)) return replyFromTool("delete_all_reminders", {});
    return replyFromTool("delete_reminder", { query: q });
  }
  const completeIntent =
    (taskWords && /\b(mark|complete|completed|finish|finished|done|did)\b/.test(clean)) ||
    /^(?:mark|complete)\b/.test(clean) ||
    /\bmark\b.*\b(?:as\s+)?(?:done|complete|completed|finished)\b/.test(clean);
  if (completeIntent) {
    const q = cleanTitleQuery(raw, "mark|complete|completed|finish|finished|done|did|i|have", "as|done|completed?|finished");
    if (q) return replyFromTool("complete_reminder", { query: q });
  }
  if (taskWords && /\b(pause|mute|disable|resume|unpause|enable|re-?enable|turn|switch)\b/.test(clean)) {
    const enabled = /\b(resume|unpause|enable|re-?enable|on)\b/.test(clean) && !/\b(off|disable|pause|mute)\b/.test(clean);
    const q = cleanTitleQuery(raw, "pause|mute|disable|resume|unpause|enable|re-?enable|turn|switch", "on|off|back");
    if (q) return replyFromTool("set_reminder_enabled", { query: q, enabled });
    return reply(`Which reminder should I ${enabled ? "turn back on" : "pause"}? Say “${enabled ? "resume" : "pause"} the <title> reminder”, or check the Reminders tab.`, { reaction: "⏸️" });
  }
  if (
    (taskWords && /\b(show|list|what|any|see|check|upcoming|next|have|pending|active|my)\b/.test(clean)) ||
    /^(?:my|the|all|work)?\s*(?:reminders?|tasks?)\s*$/.test(clean) ||
    /\bnext reminder\b|\bwhat('s| is) next\b/.test(clean)
  ) {
    return replyFromTool("list_reminders", {});
  }

  // 5) Gesture Cam
  if (/\b(camera|gesture cam|gesture camera|cam)\b/.test(clean)) {
    if (/\b(stop|close|turn off|switch off|disable|kill)\b/.test(clean)) return replyFromTool("stop_camera", {});
    if (/\b(start|open|turn on|switch on|enable|launch|show|use)\b/.test(clean)) return replyFromTool("start_camera", {});
  }

  // 6) Settings — voice / greetings / haptics
  const settingMatch = clean.match(/\b(voice|sound|speech|greetings?|haptics?|vibrat\w*|vibrate|buzz(?:es)?)\b/);
  if (settingMatch && /\b(turn|switch|put|set|keep|enable|disable|mute|unmute|stop)\b|\b(on|off)\b/.test(clean) && !/\b(camera|water|reminders?)\b/.test(clean)) {
    const word = settingMatch[1];
    const setting = /voice|sound|speech/.test(word) ? "voice" : /greet/.test(word) ? "greetings" : "haptics";
    const enabled = !/\b(off|disable|mute|quiet|stop)\b/.test(clean) || /\b(turn on|switch on|enable|unmute)\b/.test(clean);
    return replyFromTool("set_setting", { setting, enabled });
  }

  // 7) Stop talking
  if (/\b(stop talking|be quiet|shut up|silence|quiet mode|stop speaking)\b/.test(clean)) {
    stopSpeaking();
    return reply("Okay, quiet mode. 🤐", { reaction: "🤐" });
  }

  // 8) Animations
  if (/\b(dance|sing)\b/.test(clean) && !askWhy) {
    return reply("I'm not much of a singer, but I can flip, jump and wave! Try “do a backflip” or “jump”. 🤸", { reaction: "🤸" });
  }
  if (!askWhy) {
    const actionRules = [
      [/^(?:stop|stop it|stand still|freeze|stay|stay still|stop walking)\b/, "stop"],
      [/\b(back ?flip|backflip)\b/, "backflip"],
      [/\b(front ?flip|frontflip)\b/, "frontflip"],
      [/\b(high ?five|highfive|high-5)\b/, "highfive"],
      [/\b(shoot|finger ?gun|pew pew)\b/, "shoot"],
      [/\b(angry|get mad|rage)\b/, "angry"],
      [/\b(wave|say hi|say hello)\b/, "wave"],
      [/\b(jump|hop)\b/, "jump"],
      [/^(?:walk|walk around|go for a walk|take a walk|start walking|let'?s walk)\b|\b(?:do|start|go|take)\s+(?:a\s+|for\s+a\s+)?walk\b/, "walk"],
    ];
    for (const [re, action] of actionRules) {
      if (re.test(clean)) return replyFromTool("do_action", { action });
    }
  }

  // 9) Navigation
  if (/\b(open|go to|goto|take me to|switch to|bring up|show me)\b/.test(clean)) {
    let tab = null;
    if (/\bsettings?\b/.test(clean)) tab = "settings";
    else if (/\b(reminders?|tasks?)\b/.test(clean)) tab = "remind";
    else if (/\bhome\b/.test(clean)) tab = "home";
    if (tab) return replyFromTool("open_tab", { tab });
  }

  // 10) Time & date
  if (/\b(what('s| is)? (the )?time|what time|current time|tell me the time|time now)\b/.test(clean)) {
    return reply(`It's ${formatTime12(now.getHours(), now.getMinutes())}. ⏰`, { reaction: "🕒" });
  }
  if (/\b(what('s| is)? (the )?(date|day)|what day is it|today'?s date|date today|what('s| is) today)\b/.test(clean)) {
    return reply(`Today is ${WEEKDAYS[now.getDay()]}, ${MONTHS[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}. 📅`, { reaction: "📅" });
  }

  // 11) Daily briefing / status
  if (/\b(status|summary|overview|daily briefing|brief me|catch me up|what('s| is) up|what'?s new|what'?s going on|update me)\b/.test(clean)) {
    return replyFromTool("get_status", {});
  }

  // 12) Identity & help
  if (/\b(who are you|what are you|what'?s your name|what can you do|what do you do|how can you help|^help\b|commands|what all can you do)\b/.test(clean)) {
    return reply(
      "I'm Ace, your pocket buddy! 🤖 I have two brains: a small offline one (always available) and an optional cloud AI you can connect in Settings.\nI can:\n• Play animations — “do a backflip”\n• Set reminders — “remind me to call mom at 6pm”\n• List, pause or delete reminders\n• Track water — “I drank water”\n• Start Gesture Cam, open tabs, switch voice on/off\n• Do quick maths and tell jokes\nTry one of those, or tap a suggestion below!",
      { reaction: "✨", anim: "wave" }
    );
  }

  // 13) Small talk
  if (/^(hi|hii+|hello|hey|yo|sup|howdy|good (morning|afternoon|evening|night))\b/.test(clean)) {
    const h = now.getHours();
    const partOfDay = h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 17 ? "Good afternoon" : h >= 17 && h < 22 ? "Good evening" : "Hey there";
    return reply(`${partOfDay}! 👋 I'm Ace — what can I do for you?`, { reaction: "👋", anim: "wave" });
  }
  if (/\b(how are you|how'?s it going|how do you feel|how are things|you good)\b/.test(clean)) {
    return reply("I'm feeling sparkly! ⚡ Thanks for asking. How are you doing?", { reaction: "😊" });
  }
  if (/^(thanks|thank you|thx|ty|cheers)\b/.test(clean)) {
    return reply(pick(["Anytime! That's what buddies are for. 😊", "You're welcome! 🙌", "Happy to help! ✨"]), { reaction: "😊", anim: "highfive" });
  }
  if (/^(bye|goodbye|see ya|see you|good ?night|later|gtg)\b/.test(clean)) {
    return reply(pick(["See you later! I'll be right here. 👋", "Bye for now — take care! 👋", "Catch you soon! 👋"]), { reaction: "👋", anim: "wave" });
  }
  if (/\b(i love you|you('re| are) (awesome|cute|great|cool|the best|amazing|sweet)|good (boy|job|ace)|well done|nice work)\b/.test(clean)) {
    return reply(pick(["Aww, you're making me blush! 😊", "Hehe, thank you! You're pretty awesome yourself. 🌟", "Stop it, you! 😄"]), { reaction: "🥰", anim: "wave" });
  }
  if (/\b(joke|make me laugh|something funny|cheer me up|bored)\b/.test(clean)) {
    if (/\bbored\b/.test(clean)) return reply("Bored? Let's fix that — say “do a backflip” or “tell me a joke”! Or tap a suggestion below. 🤸", { reaction: "🤸" });
    return reply(pick(JOKES), { reaction: "😄" });
  }
  if (/\b(motivat|inspir|encourag|i'?m (sad|tired|stressed|sleepy|lazy|down|low)|feeling (down|low|tired)|rough day)\b/.test(clean)) {
    let line;
    if (/tired|sleepy/.test(clean)) line = "Rest is productive too. Take a few slow breaths and sip some water — you've earned a pause. 💛";
    else if (/stressed/.test(clean)) line = "One small step at a time. Pick the tiniest next task and let me remind you — I've got your back. 💛";
    else if (/sad|down|low/.test(clean)) line = "Sending you a big warm hug. 🤗 Tell me one thing that went okay today — or we can just chat. 💛";
    else line = pick(["You've got this! One small step at a time. I believe in you! 🚀", "Even slow progress is progress. Keep going — I'm cheering for you! 📣", "You're doing better than you think. Take a sip of water and keep shining! ✨"]);
    return reply(line, { reaction: "💛", anim: "highfive" });
  }

  // 14) Honest fallback
  if (isQuestion) {
    return reply("Hmm, my offline brain isn't sure about that one. 🤔 I'm great at animations, reminders, water, Gesture Cam and quick maths. For open-ended questions, add an API key in Settings → Ace's brain.", { reaction: "🤔" });
  }
  return reply("Got it! My offline brain is still small, so I might miss things like that. Try “remind me to…”, “I drank water”, “do a backflip” or “what can you do?” — or connect a cloud model in Settings for open-ended chats.", { reaction: "💡" });
}

/* ═══════════════════════ CLOUD BRAIN (OpenAI-compatible) ═══════════════════════ */
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1", "10.0.2.2", "10.0.3.2"];

/** Only https:// is allowed for internet hosts; plain http:// is fine for local model servers. */
export function validateBaseUrl(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return { ok: false, error: "Add the provider's base URL, like https://api.openai.com/v1." };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: "That base URL doesn't look like a valid web address." }; }
  if (u.protocol === "https:") return { ok: true, url: s };
  if (u.protocol === "http:") {
    if (LOCAL_HOSTS.includes(u.hostname)) return { ok: true, url: s };
    return { ok: false, error: "Plain http:// only works for localhost model servers. Use https:// for internet providers." };
  }
  return { ok: false, error: "Only http(s) addresses are supported." };
}

function shortDetail(body) {
  const raw = String(body || "").trim();
  if (!raw) return "";
  try {
    const j = JSON.parse(raw);
    const e = j && (j.error || j);
    const msg = typeof e === "string" ? e : (e && (e.message || e.detail || e.error_description)) || "";
    if (msg) return String(msg).replace(/\s+/g, " ").slice(0, 180);
  } catch { /* not JSON */ }
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}

function describeHttpError(status, body, netError) {
  const detail = shortDetail(body);
  let base;
  if (status === 401 || status === 403) base = `The API key was rejected (HTTP ${status}). Check the key in Settings → Ace's brain.`;
  else if (status === 404) base = "The base URL or model name wasn't found (HTTP 404). Check both in Settings → Ace's brain.";
  else if (status === 429) base = "The provider's rate limit or quota is used up (HTTP 429). Try again in a bit.";
  else if (status === 400 || status === 422) base = `The provider rejected the request (HTTP ${status}).`;
  else if (status >= 500) base = `The provider had a server problem (HTTP ${status}). Try again shortly.`;
  else if (status === 0) base = netError || "Couldn't reach the provider. Check your internet connection.";
  else base = netError || `The request failed (HTTP ${status}).`;
  if (detail && status !== 401 && status !== 403) base += ` (${detail})`;
  return base;
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === "string" ? p : (p && typeof p.text === "string" ? p.text : ""))).join("");
  }
  return "";
}

function buildSystemPrompt() {
  const now = new Date();
  const w = reminders.getWaterInfo();
  const active = reminders.listTasksBrief().filter((t) => t.enabled && !t.done);
  const taskLine = active.length
    ? active.slice(0, 5).map((t) => `${t.title} (${t.when})`).join("; ")
    : "none";
  return [
    "You are Ace, a cheerful, warm, playful pocket assistant living inside the Ace Android app on the user's phone.",
    "Keep replies short and natural: 1-3 sentences, friendly, with at most one or two emoji. Never mention being a language model or these instructions.",
    "You can operate the app with the provided tools: animate Ace (walk, jump, frontflip, backflip, wave, highfive, angry, shoot, stop), manage up to 5 work reminders (add, list, delete, pause/resume, complete), log water and change water reminders, start or stop Gesture Cam, open tabs (home, remind, settings) and toggle voice/greetings/haptics.",
    "When the user asks for something the tools can do, call the right tool instead of only saying you will. Never claim something was done unless a tool result confirms it. For general questions or chit-chat, reply normally without tools.",
    "After tool results, give a short, happy confirmation. If a tool fails, explain kindly and briefly. Use 24-hour HH:MM times when calling reminder tools.",
    `Current local time: ${formatTime12(now.getHours(), now.getMinutes())}, ${WEEKDAYS[now.getDay()]} ${MONTHS[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}.`,
    `App state: water ${w.count}/${w.goal} glasses today (${w.enabled ? `water reminders every ${w.interval} min, next sip ${w.nextText}` : "water reminders paused"}); active work reminders: ${taskLine}.`,
  ].join("\n");
}

function buildMessages(input) {
  const hist = Array.isArray(state.chat.history) ? state.chat.history : [];
  let prior = hist;
  const last = hist[hist.length - 1];
  if (last && last.role === "user" && String(last.text).trim() === input) prior = hist.slice(0, -1);
  const recent = prior.filter((m) => (m.role === "user" || m.role === "assistant") && m.text).slice(-12);
  const msgs = [{ role: "system", content: buildSystemPrompt() }];
  for (const m of recent) msgs.push({ role: m.role, content: String(m.text).slice(0, 1500) });
  msgs.push({ role: "user", content: input.slice(0, 2000) });
  return msgs;
}

async function postChat(cfg, messages, useTools) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (cfg.apiKey) headers.Authorization = "Bearer " + cfg.apiKey;
  const payload = { model: cfg.model, messages, stream: false };
  if (useTools) { payload.tools = toolSchemasForLLM(); payload.tool_choice = "auto"; }
  return httpRequest({
    url: cfg.baseUrl + "/chat/completions",
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    timeoutMs: 75000,
  });
}

function parseCompletion(res, sentTools) {
  if (!res.ok) return { ok: false, status: res.status, error: describeHttpError(res.status, res.body, res.error) };
  let json;
  try { json = JSON.parse(res.body); } catch {
    return { ok: false, status: res.status, error: "The provider sent an unexpected response (not JSON). Check the base URL in Settings — it usually ends with /v1." };
  }
  const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
  const msg = choice && (choice.message || choice.delta);
  if (!msg) {
    const em = json && json.error ? shortDetail(res.body) : "";
    return { ok: false, status: res.status, error: em ? `The provider returned an error: ${em}` : "The provider returned an empty reply." };
  }
  return { ok: true, message: msg, sentTools };
}

async function cloudBrain(input) {
  const cfg = effectiveConfig();
  const v = validateBaseUrl(cfg.baseUrl);
  if (!v.ok) throw new Error(v.error);
  cfg.baseUrl = v.url;
  const messages = buildMessages(input);
  const MAX_ROUNDS = 4;
  let useTools = true;
  let reaction = "";
  let anim = "";
  let view = "";
  const cards = [];
  let lastSummary = "";
  let usedTools = false;

  for (let round = 0; round <= MAX_ROUNDS; round++) {
    messages[0] = { role: "system", content: buildSystemPrompt() };
    const allowTools = useTools && round < MAX_ROUNDS;
    const res = await postChat(cfg, messages, allowTools);
    const parsed = parseCompletion(res, allowTools);
    if (!parsed.ok) {
      // Some self-hosted servers reject the `tools` field — retry once as a plain chat.
      if (allowTools && (res.status === 400 || res.status === 422)) {
        useTools = false;
        round -= 1;
        continue;
      }
      throw new Error(parsed.error);
    }
    const msg = parsed.message;
    const calls = allowTools && Array.isArray(msg.tool_calls) ? msg.tool_calls.filter((tc) => tc && tc.function && tc.function.name) : [];
    const text = contentText(msg.content).trim();

    if (calls.length) {
      const cleanCalls = calls.map((tc, i) => {
        const rawArgs = tc.function.arguments;
        return {
          id: tc.id || `call_${round}_${i}`,
          type: "function",
          function: {
            name: tc.function.name,
            arguments: typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs || {}),
          },
        };
      });
      messages.push({ role: "assistant", content: text || "", tool_calls: cleanCalls });
      for (let i = 0; i < calls.length; i++) {
        const call = cleanCalls[i];
        let args = {};
        try { const p = JSON.parse(call.function.arguments || "{}"); if (p && typeof p === "object") args = p; } catch { args = {}; }
        const result = await runTool(call.function.name, args);
        usedTools = true;
        if (!reaction && result.reaction) reaction = result.reaction;
        if (!anim && result.anim) anim = result.anim;
        if (!view && result.view) view = result.view;
        for (const c of result.cards) if (cards.length < 4) cards.push(c);
        lastSummary = result.summary;
        const payload = { ok: result.ok, summary: result.summary };
        if (result.data !== null && result.data !== undefined) payload.data = result.data;
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(payload) });
      }
      continue;
    }

    if (text) {
      return { text, cards, reaction: reaction || "✨", anim, view, ok: true, source: "cloud", tool: usedTools ? "cloud+tools" : "" };
    }
    if (lastSummary) {
      return { text: lastSummary, cards, reaction: reaction || "✨", anim, view, ok: true, source: "cloud", tool: "cloud+tools" };
    }
    throw new Error("The model sent an empty reply. Try again, or pick another model in Settings.");
  }
  return { text: lastSummary || "Done! ✨", cards, reaction: reaction || "✨", anim, view, ok: true, source: "cloud", tool: "cloud+tools" };
}

/* ═══════════════════════ PUBLIC ENTRY POINTS ═══════════════════════ */

/** Answers one chat message. Uses the cloud brain when configured, else the local brain. Never throws. */
export async function ask(input) {
  const text = String(input == null ? "" : input).trim().slice(0, 2000);
  if (!text) return { text: "I'm listening! 👂", cards: [], reaction: "👂", anim: "", ok: true, source: "local" };
  const provider = state.chat.provider;
  if (provider === "local") {
    try { return await localBrain(text); }
    catch (err) { console.warn("Ace local brain error:", err); return { text: "Oops, my brain slipped for a second. Try that again? 🛠️", cards: [], reaction: "🛠️", anim: "", ok: false, source: "local" }; }
  }
  if (!isCloudReady()) {
    const info = brainInfo();
    const r = await localBrain(text).catch(() => ({ text: "Oops, that didn't work.", cards: [], reaction: "🛠️", anim: "", ok: false }));
    const why = info.detail === "Needs API key" ? "it still needs an API key" : "it still needs a base URL and model";
    return { ...r, source: "local-fallback", text: `${r.text}\n\n(Cloud brain isn't ready — ${why}. Fix it in Settings → Ace's brain. I used my offline brain for this one.)` };
  }
  try {
    return await cloudBrain(text);
  } catch (err) {
    console.warn("Ace cloud brain error:", err);
    const why = String((err && err.message) || err || "unknown error").replace(/\s+/g, " ").slice(0, 220);
    const r = await localBrain(text).catch(() => ({ text: "Oops, that didn't work.", cards: [], reaction: "🛠️", anim: "", ok: false }));
    return { ...r, source: "local-fallback", text: `${r.text}\n\n(Cloud brain couldn't answer: ${why} I used my offline brain for this one.)` };
  }
}

/** Clears the stored chat transcript. */
export function clearChatHistory() {
  state.chat.history = [];
  saveState();
}

/** Sends a tiny completion to check the given (possibly unsaved) cloud config. Returns { ok, message }. */
export async function testConnection(cfgIn = {}) {
  const p = PROVIDERS[cfgIn.provider] || PROVIDERS.local;
  if ((cfgIn.provider || "local") === "local") {
    return { ok: true, message: "The local brain is built in and always ready — no connection needed." };
  }
  const baseRaw = String(cfgIn.baseUrl || p.baseUrl || "").trim();
  const v = validateBaseUrl(baseRaw);
  if (!v.ok) return { ok: false, message: v.error };
  const model = String(cfgIn.model || p.model || "").trim();
  if (!model) return { ok: false, message: "Add a model name first (for example gpt-4o-mini)." };
  const apiKey = String(cfgIn.apiKey || "").trim();
  if ((cfgIn.provider === "openai" || cfgIn.provider === "openrouter" || cfgIn.provider === "groq" || cfgIn.provider === "gemini") && !apiKey) {
    return { ok: false, message: "Add your API key first." };
  }
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (apiKey) headers.Authorization = "Bearer " + apiKey;
  const res = await httpRequest({
    url: v.url + "/chat/completions",
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
      max_tokens: 12,
      stream: false,
    }),
    timeoutMs: 30000,
  });
  if (!res.ok) return { ok: false, message: describeHttpError(res.status, res.body, res.error) };
  try {
    const json = JSON.parse(res.body);
    const msg = json && json.choices && json.choices[0] && json.choices[0].message;
    const reply = contentText(msg && msg.content).trim().replace(/\s+/g, " ").slice(0, 60);
    return { ok: true, message: reply ? `Connected! ${model} replied: “${reply}”` : `Connected! ${model} answered.` };
  } catch {
    return { ok: false, message: "The server answered, but not like an OpenAI-compatible chat API. Check the base URL." };
  }
}




