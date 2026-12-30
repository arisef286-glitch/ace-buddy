/* ═══════════════════════════════════════════════════════════
   Ace — Chat UI (4th tab) + "Ace's brain" settings card
   Talks to brain.js (local brain / cloud LLM) and renders the
   animated mini Ace, typewriter bubbles, reaction cards & FX.
   ═══════════════════════════════════════════════════════════ */
import {
  $, $$, state, saveState, haptic, toast, speakText, stopSpeaking, FRAMES,
} from "./core.js";
import {
  PROVIDERS, ask, clearChatHistory, testConnection, brainInfo, validateBaseUrl,
} from "./brain.js";

const MAX_INPUT = 600;
const MAX_STORED = 60;
const MINI_REF_H = 102;
const prefersReducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const SUGGESTIONS = [
  { label: "What can you do?", say: "What can you do?" },
  { label: "Remind me to…", fill: "Remind me to " },
  { label: "I drank water", say: "I drank water" },
  { label: "Do a backflip", say: "Do a backflip" },
  { label: "What's my status?", say: "What's my status?" },
  { label: "Tell me a joke", say: "Tell me a joke" },
];

const CARD_ICONS = ["alarm", "drop", "trash", "clock", "check", "camera", "settings", "sparkles", "bell", "home", "hand", "shoot", "fire", "info"];
const VIEW_LABELS = { home: "Open Home", remind: "View reminders", settings: "Open settings" };
const WELCOME_LINE = "Hi! I'm Ace. Ask me anything, or tell me to set a reminder.";

let els = {};
let busy = false;
let chatActive = false;
let typeTimer = 0;
let typeDoneCb = null;
let heroTypeTimer = 0;
let miniFrameTimer = 0;
let miniStopTimer = 0;
let moodTimer = 0;
let fxTimer = 0;

/* ═══════════════════════ SMALL DOM HELPERS ═══════════════════════ */
function h(tag, cls = "", text = "") {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

/* ═══════════════════════ MINI ACE (hero sprite) ═══════════════════════ */
function miniSetFrame(animName, index) {
  const anim = FRAMES[animName] || FRAMES.idle;
  if (!els.aceImg) return;
  const idx = ((index % anim.frames.length) + anim.frames.length) % anim.frames.length;
  const key = animName + ":" + idx;
  if (els.aceImg.dataset.key === key) return;
  els.aceImg.dataset.key = key;
  const factor = MINI_REF_H / anim.refH;
  const heightPx = Math.min(152, anim.h * factor);
  els.aceImg.style.height = heightPx.toFixed(1) + "px";
  els.aceImg.src = "assets/frames/" + anim.frames[idx];
}

function miniIdle() {
  clearInterval(miniFrameTimer);
  clearTimeout(miniStopTimer);
  if (els.aceActor) els.aceActor.classList.remove("mini-anim");
  miniSetFrame("idle", 0);
}

function miniPlay(name) {
  const anim = FRAMES[name];
  if (!anim || anim.frames.length < 2 || prefersReducedMotion() || !els.aceActor) return;
  clearInterval(miniFrameTimer);
  clearTimeout(miniStopTimer);
  els.aceActor.classList.add("mini-anim");
  const frameMs = name === "walk" ? 104 : name === "jump" ? 84 : 90;
  const cycles = name === "wave" ? 2 : 1;
  const total = anim.frames.length * cycles;
  let i = 0;
  miniSetFrame(name, 0);
  miniFrameTimer = setInterval(() => {
    i += 1;
    if (name === "walk") {
      miniSetFrame(name, i % anim.frames.length);
    } else if (i < total) {
      miniSetFrame(name, i % anim.frames.length);
    } else {
      clearInterval(miniFrameTimer);
      miniFrameTimer = 0;
      els.aceActor.classList.remove("mini-anim");
      miniSetFrame("idle", 0);
    }
  }, frameMs);
  if (name === "walk") {
    miniStopTimer = setTimeout(() => {
      clearInterval(miniFrameTimer);
      miniFrameTimer = 0;
      els.aceActor.classList.remove("mini-anim");
      miniSetFrame("idle", 0);
    }, 2400);
  }
}

function setHeroState(mood) {
  if (!els.hero) return;
  els.hero.dataset.state = mood;
  els.aceActor.classList.toggle("is-thinking", mood === "thinking");
  els.aceActor.classList.toggle("is-talking", mood === "talking");
  els.aceActor.classList.toggle("is-happy", mood === "happy");
  els.aceActor.classList.toggle("is-error", mood === "error");
}

function typeHero(text) {
  clearInterval(heroTypeTimer);
  const str = String(text || "");
  if (!els.bubbleText) return;
  if (prefersReducedMotion() || str.length < 3) {
    els.bubbleText.textContent = str;
    return;
  }
  const chars = Array.from(str);
  let i = 0;
  els.bubbleText.textContent = "";
  const step = Math.max(1, Math.ceil(chars.length / 60));
  heroTypeTimer = setInterval(() => {
    i = Math.min(chars.length, i + step);
    els.bubbleText.textContent = chars.slice(0, i).join("");
    if (i >= chars.length) clearInterval(heroTypeTimer);
  }, 22);
}

function burstFx(kind = "spark") {
  if (!els.bubbleFx || prefersReducedMotion()) return;
  els.bubbleFx.innerHTML = "";
  const glyphs = kind === "dim" ? ["💭", "•"] : kind === "happy" ? ["✨", "⭐", "✦", "💛"] : ["✦", "✧", "✨", "•"];
  const count = kind === "dim" ? 4 : 8;
  for (let i = 0; i < count; i++) {
    const s = document.createElement("i");
    s.textContent = glyphs[i % glyphs.length];
    const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.6;
    const dist = 34 + Math.random() * 30;
    s.style.setProperty("--tx", (Math.cos(ang) * dist).toFixed(1) + "px");
    s.style.setProperty("--ty", (Math.sin(ang) * dist * 0.8 - 6).toFixed(1) + "px");
    s.style.setProperty("--rot", Math.round((Math.random() - 0.5) * 140) + "deg");
    s.style.animationDelay = Math.round(Math.random() * 90) + "ms";
    els.bubbleFx.appendChild(s);
  }
  clearTimeout(fxTimer);
  fxTimer = setTimeout(() => { if (els.bubbleFx) els.bubbleFx.innerHTML = ""; }, 1100);
}

/* ═══════════════════════ MESSAGE RENDERING ═══════════════════════ */
function sourceLabel(source) {
  if (typeof source === "string" && source.indexOf("cloud:") === 0) {
    return { ico: "☁", text: source.slice(6) || "Cloud AI" };
  }
  if (source === "cloud") {
    const info = brainInfo();
    return { ico: "☁", text: `${info.label}${info.id !== "local" ? " · " + info.detail : ""}` };
  }
  if (source === "local-fallback") return { ico: "⚡", text: "Offline brain · cloud unavailable" };
  return { ico: "⚡", text: "Local brain · offline" };
}

function buildCard(cd) {
  const card = h("div", "msg-card");
  const ico = CARD_ICONS.includes(cd.ico) ? cd.ico : "sparkles";
  const iw = h("span", "msg-card-ico");
  iw.innerHTML = `<svg><use href="#i-${ico}"/></svg>`;
  const copy = h("div", "msg-card-copy");
  copy.append(h("strong", "", String(cd.title || "")), h("span", "", String(cd.sub || "")));
  card.append(iw, copy);
  return card;
}

function buildViewBtn(tab) {
  const b = h("button", "msg-view-btn");
  b.type = "button";
  b.dataset.viewTab = tab;
  b.append(h("span", "", VIEW_LABELS[tab] || "Open"));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-chevron");
  svg.appendChild(use);
  b.appendChild(svg);
  b.addEventListener("click", () => {
    haptic(8);
    if (typeof window.aceOpenTab === "function") window.aceOpenTab(tab);
  });
  return b;
}

function runTypewriter(p, text, done) {
  clearInterval(typeTimer);
  typeDoneCb = done || null;
  const str = String(text || "");
  if (prefersReducedMotion() || str.length < 4) {
    p.textContent = str;
    finishTypewriter();
    return;
  }
  const chars = Array.from(str);
  const chunk = chars.length > 700 ? 5 : chars.length > 320 ? 3 : chars.length > 120 ? 2 : 1;
  let i = 0;
  p.textContent = "";
  p.classList.add("is-typing");
  typeTimer = setInterval(() => {
    i = Math.min(chars.length, i + chunk);
    p.textContent = chars.slice(0, i).join("");
    scrollLog(false);
    if (i >= chars.length) {
      p.classList.remove("is-typing");
      clearInterval(typeTimer);
      finishTypewriter();
    }
  }, 14);
}

function finishTypewriter() {
  if (typeTimer) { clearInterval(typeTimer); typeTimer = 0; }
  $$(".msg-text.is-typing", els.log).forEach((p) => p.classList.remove("is-typing"));
  const cb = typeDoneCb;
  typeDoneCb = null;
  if (cb) cb();
}

function renderMessage(msg, opts = {}) {
  const { animate = false, typewriter = false, onDone = null } = opts;
  const isUser = msg.role === "user";
  const row = h("div", "msg " + (isUser ? "msg-user" : "msg-ace"));
  if (animate) row.classList.add("msg-in");
  if (msg.ts) row.dataset.ts = String(msg.ts);
  const bubble = h("div", "msg-bubble");
  const p = h("p", "msg-text");
  p.textContent = String(msg.text || "");
  bubble.appendChild(p);

  if (isUser) {
    row.appendChild(bubble);
  } else {
    row.appendChild(h("div", "msg-avatar", String(msg.reaction || "✦")));
    const body = h("div", "msg-body");
    body.appendChild(bubble);

    const meta = h("div", "msg-meta");
    const src = sourceLabel(msg.source || "local");
    const srcEl = h("span", "msg-src", `${src.ico} ${src.text}`);
    if (msg.source === "local-fallback") srcEl.classList.add("is-fallback");
    if (typeof msg.source === "string" && msg.source.indexOf("cloud") === 0) srcEl.classList.add("is-cloud");
    meta.appendChild(srcEl);
    body.appendChild(meta);

    const cards = Array.isArray(msg.cards) ? msg.cards.slice(0, 4) : [];
    const view = ["home", "remind", "settings"].includes(msg.view) ? msg.view : "";
    if (cards.length || view) {
      const wrap = h("div", "msg-cards");
      for (const cd of cards) {
        if (cd && cd.title) wrap.appendChild(buildCard(cd));
      }
      if (view) wrap.appendChild(buildViewBtn(view));
      body.appendChild(wrap);
    }
    row.appendChild(body);
  }

  els.log.appendChild(row);
  if (typewriter && !isUser) {
    p.textContent = "";
    runTypewriter(p, msg.text, onDone);
  }
  return row;
}

function scrollLog(smooth = false) {
  if (!els.log) return;
  try {
    els.log.scrollTo({ top: els.log.scrollHeight, behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
  } catch {
    els.log.scrollTop = els.log.scrollHeight;
  }
}

function updateEmpty() {
  if (!els.empty) return;
  els.empty.hidden = state.chat.history.length > 0;
}

function renderHistory() {
  if (!els.log) return;
  els.log.innerHTML = "";
  els.log.appendChild(els.empty);
  for (const m of state.chat.history) renderMessage(m);
  updateEmpty();
  scrollLog(false);
}

function pushHistory(msg) {
  state.chat.history.push(msg);
  let dropped = 0;
  if (state.chat.history.length > MAX_STORED) {
    dropped = state.chat.history.length - MAX_STORED;
    state.chat.history.splice(0, dropped);
  }
  saveState();
  // Keep the visible log in sync with the capped history (drop the oldest rows too).
  if (dropped > 0 && els.log) {
    for (let i = 0; i < dropped; i++) {
      const first = els.log.querySelector(".msg");
      if (first) first.remove();
    }
  }
}

function showTypingRow() {
  removeTypingRow();
  const row = h("div", "msg msg-ace msg-typing");
  row.id = "chatTypingRow";
  row.appendChild(h("div", "msg-avatar msg-avatar-think", "💭"));
  const body = h("div", "msg-body");
  const bubble = h("div", "msg-bubble typing-bubble");
  const dots = h("span", "think-dots");
  dots.append(h("i"), h("i"), h("i"));
  bubble.appendChild(dots);
  body.appendChild(bubble);
  row.appendChild(body);
  els.log.appendChild(row);
}

function removeTypingRow() {
  const r = $("#chatTypingRow");
  if (r) r.remove();
}

/* ═══════════════════════ SENDING ═══════════════════════ */
function setSending(on) {
  if (els.send) els.send.disabled = on;
  if (els.input) els.input.setAttribute("aria-busy", on ? "true" : "false");
  if (els.panel) els.panel.classList.toggle("is-busy", on);
  updateSendEnabled();
}

function updateSendEnabled() {
  if (!els.send || !els.input) return;
  els.send.disabled = busy || !els.input.value.trim();
}

function autoGrow() {
  if (!els.input) return;
  els.input.style.height = "auto";
  els.input.style.height = Math.min(104, els.input.scrollHeight) + "px";
}

function heroLineFrom(text) {
  const raw = String(text || "").replace(/\*\*|__|`/g, "");
  const first = raw.split("\n").map((l) => l.replace(/^[\s•\-*]+/, "").trim()).find(Boolean) || raw;
  return first.length > 150 ? first.slice(0, 148).trimEnd() + "…" : first;
}

function finishReplyMood(res) {
  clearTimeout(moodTimer);
  const good = res && res.ok !== false;
  setHeroState(good ? "happy" : "error");
  if (good) burstFx("happy");
  moodTimer = setTimeout(() => {
    if (!busy) setHeroState("idle");
  }, 1300);
}

export async function sendChatMessage(rawText) {
  const text = String(rawText == null ? "" : rawText).replace(/\s+/g, " ").trim().slice(0, MAX_INPUT);
  if (!text || busy) return false;
  // Finish any reply still typing BEFORE taking the busy flag, so its "happy"
  // mood timer is cleared right after and can't flip the hero back to idle mid-reply.
  finishTypewriter();
  clearTimeout(moodTimer);
  busy = true;
  setSending(true);
  stopSpeaking();

  const userMsg = { role: "user", text, ts: Date.now() };
  pushHistory(userMsg);
  renderMessage(userMsg, { animate: true });
  els.input.value = "";
  autoGrow();
  updateEmpty();
  updateSendEnabled();
  scrollLog(true);

  // Thinking state
  setHeroState("thinking");
  if (els.bubble) els.bubble.classList.add("is-thinking");
  clearInterval(heroTypeTimer);
  showTypingRow();
  scrollLog(true);

  let res;
  try {
    res = await ask(text);
  } catch (err) {
    console.warn("Ace chat error:", err);
    res = { text: "Oops, something glitched in my brain. Try that again? 🛠️", cards: [], reaction: "🛠️", anim: "", view: "", ok: false, source: "local" };
  }
  removeTypingRow();
  if (els.bubble) els.bubble.classList.remove("is-thinking");

  const assistantMsg = { role: "assistant", text: String((res && res.text) || "…").trim() || "…", ts: Date.now() };
  if (res.reaction) assistantMsg.reaction = String(res.reaction).slice(0, 8);
  if (res.source === "cloud" || (typeof res.source === "string" && res.source.indexOf("cloud:") === 0)) {
    // Remember WHICH cloud model answered, so older replies keep their true source
    // even after the user switches providers later.
    const info = brainInfo();
    const label = res.source.indexOf("cloud:") === 0 ? res.source.slice(6) : `${info.label}${info.id !== "local" ? " · " + info.detail : ""}`;
    assistantMsg.source = ("cloud:" + label).slice(0, 80);
  } else if (res.source) {
    assistantMsg.source = res.source;
  }
  if (["home", "remind", "settings"].includes(res.view)) assistantMsg.view = res.view;
  if (Array.isArray(res.cards) && res.cards.length) assistantMsg.cards = res.cards.slice(0, 4);
  pushHistory(assistantMsg);

  busy = false;
  setSending(false);

  // Talking state + typewriters + effects
  setHeroState("talking");
  typeHero(heroLineFrom(assistantMsg.text));
  burstFx(res.ok === false ? "dim" : "spark");
  if (res.anim) miniPlay(res.anim);
  renderMessage(assistantMsg, {
    animate: true,
    typewriter: true,
    onDone: () => {
      scrollLog(false);
      finishReplyMood(res);
    },
  });
  scrollLog(true);

  if (assistantMsg.text.length <= 280) speakText(assistantMsg.text);
  return true;
}

/* ═══════════════════════ SUGGESTIONS & INPUT ═══════════════════════ */
function renderSuggestions() {
  if (!els.suggest) return;
  els.suggest.innerHTML = "";
  for (const s of SUGGESTIONS) {
    const chip = h("button", "suggest-chip", s.label);
    chip.type = "button";
    chip.addEventListener("click", () => {
      if (busy) return;
      haptic(8);
      if (s.fill) {
        els.input.value = s.fill;
        autoGrow();
        updateSendEnabled();
        els.input.focus();
        try { els.input.setSelectionRange(s.fill.length, s.fill.length); } catch { /* ignore */ }
      } else if (s.say) {
        sendChatMessage(s.say);
      }
    });
    els.suggest.appendChild(chip);
  }
}

function bindChatUi() {
  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (busy) return;
    const text = els.input.value;
    if (!text.trim()) { els.input.focus(); return; }
    haptic(9);
    sendChatMessage(text);
  });

  els.input.addEventListener("input", () => {
    autoGrow();
    updateSendEnabled();
  });

  els.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!busy) els.form.requestSubmit ? els.form.requestSubmit() : els.form.dispatchEvent(new Event("submit", { cancelable: true }));
    }
  });

  if (els.settingsBtn) {
    els.settingsBtn.addEventListener("click", () => {
      haptic(8);
      if (typeof window.aceOpenTab === "function") window.aceOpenTab("settings");
      setTimeout(() => {
        const card = $("#brainCard");
        if (card && typeof card.scrollIntoView === "function") card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
      }, 120);
    });
  }
  if (els.pill) {
    const openBrain = () => {
      haptic(8);
      if (typeof window.aceOpenTab === "function") window.aceOpenTab("settings");
      setTimeout(() => {
        const card = $("#brainCard");
        if (card && typeof card.scrollIntoView === "function") card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
      }, 120);
    };
    els.pill.addEventListener("click", openBrain);
    els.pill.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openBrain(); } });
  }
}

/* ═══════════════════════ BRAIN STATUS (pill + card badge) ═══════════════════════ */
export function refreshChatBrain() {
  const info = brainInfo();
  if (els.pill) {
    els.pill.classList.toggle("is-local", info.id === "local");
    els.pill.classList.toggle("is-cloud", info.id !== "local" && info.ready);
    els.pill.classList.toggle("is-warn", info.id !== "local" && !info.ready);
    els.pillTitle.textContent = info.label;
    els.pillSub.textContent = info.id === "local" ? info.detail : info.ready ? `${info.detail} · cloud` : `${info.detail} · tap to set up`;
    els.pill.setAttribute("aria-label", `Ace's brain: ${info.label}, ${info.detail}. Open brain settings.`);
  }
  const badge = $("#brainCardStatus");
  if (badge) {
    badge.textContent = info.id === "local" ? "Offline" : info.ready ? "Cloud ready" : "Needs setup";
    badge.className = "mini-status " + (info.id === "local" ? "state-off" : info.ready ? "state-live" : "state-busy");
  }
  // Source labels of visible messages depend on the current provider.
  if (els.log) {
    const byTs = new Map(state.chat.history.map((m) => [String(m.ts), m]));
    $$(".msg-ace", els.log).forEach((row) => {
      const srcEl = $(".msg-src", row);
      if (!srcEl) return;
      const msg = byTs.get(row.dataset.ts || "");
      const src = sourceLabel((msg && msg.source) || "local");
      srcEl.textContent = `${src.ico} ${src.text}`;
    });
  }
}

/* ═══════════════════════ TAB HOOKS ═══════════════════════ */
export function onChatTabShown(active) {
  chatActive = !!active;
  if (chatActive && els.log) {
    updateEmpty();
    scrollLog(false);
    refreshChatBrain();
  } else if (!chatActive) {
    stopSpeaking();
  }
}

/* ═══════════════════════ "ACE'S BRAIN" SETTINGS CARD ═══════════════════════ */
let b = {};
let lastProvider = "local";
const drafts = {};
const KEY_PROVIDERS = ["openai", "openrouter", "groq", "gemini"];

function showBrainStatus(msg, tone = "info") {
  if (!b.status) return;
  if (!msg) {
    b.status.hidden = true;
    b.status.textContent = "";
    b.status.className = "brain-status";
    return;
  }
  b.status.hidden = false;
  b.status.textContent = msg;
  b.status.className = "brain-status " + tone;
}

function clearBrainInvalid() {
  for (const el of [b.key, b.url, b.model]) if (el) el.classList.remove("invalid");
}

function readBrainForm() {
  let apiKey = b.key ? b.key.value.trim() : "";
  apiKey = apiKey.replace(/^Bearer\s+/i, "");
  return {
    provider: b.provider.value,
    apiKey,
    baseUrl: b.url ? b.url.value.trim().replace(/\/+$/, "") : "",
    model: b.model ? b.model.value.trim() : "",
  };
}

function updateBrainFormChrome() {
  const id = b.provider.value;
  const p = PROVIDERS[id] || PROVIDERS.local;
  const cloud = id !== "local";
  const keyNeeded = KEY_PROVIDERS.includes(id) || id === "custom";
  b.cloudFields.hidden = !cloud;
  b.keyField.hidden = !keyNeeded;
  b.blurb.textContent = p.blurb || "";
  if (!cloud) {
    b.note.textContent = "The local brain runs fully offline. Nothing you type leaves your phone.";
  } else if (id === "ollama") {
    b.note.textContent = "Ollama runs on your own computer. Messages go only to the address you enter here, and no API key is needed.";
  } else if (id === "custom") {
    b.note.textContent = "Messages go only to the base URL you enter, with the token you provide. https:// is required except for localhost.";
  } else {
    b.note.textContent = `Messages are sent to ${p.label} using your API key. The key is stored only on this device and is never sent anywhere else.`;
  }
  b.url.placeholder = p.baseUrl || "https://your-server.example/v1";
  b.model.placeholder = p.model || "model-name";
  b.modelList.innerHTML = "";
  for (const m of p.models || []) {
    const o = document.createElement("option");
    o.value = m;
    b.modelList.appendChild(o);
  }
}

function fillBrainForm() {
  const id = state.chat.provider;
  const p = PROVIDERS[id] || PROVIDERS.local;
  b.provider.value = id;
  lastProvider = PROVIDERS[id] ? id : "local";
  b.key.value = state.chat.apiKey || "";
  b.key.type = "password";
  b.keyToggle.textContent = "Show";
  b.keyToggle.setAttribute("aria-label", "Show API key");
  b.url.value = state.chat.baseUrl || p.baseUrl || "";
  b.model.value = state.chat.model || p.model || "";
  updateBrainFormChrome();
  clearBrainInvalid();
  showBrainStatus("");
}

function persistBrain() {
  const v = readBrainForm();
  state.chat.provider = PROVIDERS[v.provider] ? v.provider : "local";
  state.chat.apiKey = v.apiKey;
  state.chat.baseUrl = v.baseUrl;
  state.chat.model = v.model;
  saveState();
  window.dispatchEvent(new CustomEvent("ace:brain-changed"));
  return v;
}

function onBrainProviderChange() {
  const nextId = PROVIDERS[b.provider.value] ? b.provider.value : "local";
  const nextP = PROVIDERS[nextId];
  // Remember what was typed for the provider we're leaving so switching back
  // (in this session) restores a custom URL/model instead of the preset.
  drafts[lastProvider] = { url: b.url.value.trim(), model: b.model.value.trim() };
  const keep = drafts[nextId];
  b.url.value = keep ? keep.url : (nextP.baseUrl || "");
  b.model.value = keep ? keep.model : (nextP.model || "");
  lastProvider = nextId;
  clearBrainInvalid();
  showBrainStatus("");
  updateBrainFormChrome();
  persistBrain();
  haptic(8);
}

function validateBrain(v) {
  clearBrainInvalid();
  const id = v.provider;
  if (id === "local") return { ok: true };
  const p = PROVIDERS[id] || PROVIDERS.local;
  const url = v.baseUrl || p.baseUrl || "";
  const model = v.model || p.model || "";
  if (KEY_PROVIDERS.includes(id) && !v.apiKey) {
    b.key.classList.add("invalid");
    return { ok: false, msg: "Paste your API key first — or switch back to the Local brain.", field: b.key };
  }
  const uv = validateBaseUrl(url);
  if (!uv.ok) {
    b.url.classList.add("invalid");
    return { ok: false, msg: uv.error, field: b.url };
  }
  if (!model) {
    b.model.classList.add("invalid");
    return { ok: false, msg: "Add a model name (for example gpt-4o-mini).", field: b.model };
  }
  return { ok: true, url: uv.url, model };
}

function onBrainSave() {
  const v = readBrainForm();
  const r = validateBrain(v);
  if (!r.ok) {
    showBrainStatus(r.msg, "err");
    if (r.field) try { r.field.focus(); } catch { /* ignore */ }
    haptic(14);
    return;
  }
  persistBrain();
  const info = brainInfo();
  if (info.id === "local") showBrainStatus("Saved. Ace is using his offline local brain — no internet needed.", "ok");
  else showBrainStatus(`Saved. Ace will use ${info.label} (${info.detail}). Say hi in Chat to try it!`, "ok");
  toast("Brain saved", "good");
  haptic(10);
}

async function onBrainTest() {
  if (b.test.disabled) return;
  const v = readBrainForm();
  const r = validateBrain(v);
  if (!r.ok) {
    showBrainStatus(r.msg, "err");
    if (r.field) try { r.field.focus(); } catch { /* ignore */ }
    return;
  }
  const p = PROVIDERS[v.provider] || PROVIDERS.local;
  const cfg = { provider: v.provider, apiKey: v.apiKey, baseUrl: v.baseUrl || p.baseUrl || "", model: v.model || p.model || "" };
  b.test.disabled = true;
  b.save.disabled = true;
  b.testLabel.textContent = "Testing…";
  showBrainStatus(v.provider === "local" ? "Checking the local brain…" : "Sending a tiny hello to the model…", "info");
  let res;
  try {
    res = await testConnection(cfg);
  } catch (err) {
    res = { ok: false, message: String((err && err.message) || err || "Connection failed.") };
  }
  b.test.disabled = false;
  b.save.disabled = false;
  b.testLabel.textContent = "Test connection";
  showBrainStatus(res.message, res.ok ? "ok" : "err");
  if (res.ok) {
    persistBrain();
    toast("Connection works!", "good");
  } else {
    toast("Couldn't connect", "warn");
  }
  haptic(res.ok ? 10 : 16);
}

function resetHeroGreeting() {
  finishTypewriter();
  clearTimeout(moodTimer);
  clearInterval(heroTypeTimer);
  if (busy) return;
  setHeroState("idle");
  if (els.bubble) els.bubble.classList.remove("is-thinking");
  miniIdle();
  typeHero(WELCOME_LINE);
}

function onBrainClear() {
  if (!state.chat.history.length) {
    showBrainStatus("There's no chat history to clear yet.", "info");
    haptic(8);
    return;
  }
  const n = state.chat.history.length;
  clearChatHistory();
  renderHistory();
  resetHeroGreeting();
  showBrainStatus(`Chat history cleared (${n} message${n === 1 ? "" : "s"}). Brain settings are unchanged.`, "ok");
  toast("Chat history cleared");
  haptic(10);
}

function bindBrainSettings() {
  b = {
    provider: $("#brainProvider"), key: $("#brainKey"), keyToggle: $("#brainKeyToggle"), keyField: $("#brainKeyField"),
    url: $("#brainUrl"), model: $("#brainModel"), modelList: $("#brainModelList"), cloudFields: $("#brainCloudFields"),
    blurb: $("#brainBlurb"), status: $("#brainStatus"), save: $("#brainSaveBtn"), test: $("#brainTestBtn"),
    testLabel: $("#brainTestLabel"), clear: $("#brainClearBtn"), note: $("#brainNote"),
  };
  if (!b.provider) return;
  fillBrainForm();
  b.provider.addEventListener("change", onBrainProviderChange);
  for (const el of [b.key, b.url, b.model]) {
    el.addEventListener("change", () => {
      clearBrainInvalid();
      // Never persist an obviously invalid base URL on blur — wait for a valid one or Save.
      if (el === b.url && b.provider.value !== "local") {
        const p = PROVIDERS[b.provider.value] || PROVIDERS.local;
        const candidate = b.url.value.trim() || p.baseUrl || "";
        if (!validateBaseUrl(candidate).ok) return;
      }
      persistBrain();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); onBrainSave(); }
    });
  }
  b.keyToggle.addEventListener("click", () => {
    const show = b.key.type === "password";
    b.key.type = show ? "text" : "password";
    b.keyToggle.textContent = show ? "Hide" : "Show";
    b.keyToggle.setAttribute("aria-label", show ? "Hide API key" : "Show API key");
    haptic(6);
  });
  b.save.addEventListener("click", onBrainSave);
  b.test.addEventListener("click", onBrainTest);
  b.clear.addEventListener("click", onBrainClear);
}

/* ═══════════════════════ INIT ═══════════════════════ */
export function initChat() {
  els = {
    panel: $("#tab-chat"), log: $("#chatLog"), form: $("#chatForm"), input: $("#chatInput"), send: $("#chatSendBtn"),
    bubble: $("#chatBubble"), bubbleText: $("#chatBubbleText"), bubbleFx: $("#chatBubbleFx"),
    hero: $("#chatHero"), aceImg: $("#chatAceImg"), aceActor: $("#chatAceActor"),
    suggest: $("#chatSuggest"), pill: $("#brainPill"), pillTitle: $("#brainPillTitle"), pillSub: $("#brainPillSub"),
    settingsBtn: $("#chatSettingsBtn"), empty: $("#chatEmpty"),
  };
  if (!els.panel || !els.log) return;
  miniSetFrame("idle", 0);
  renderSuggestions();
  renderHistory();
  typeHero(WELCOME_LINE);
  bindChatUi();
  bindBrainSettings();
  refreshChatBrain();
  updateSendEnabled();
  window.addEventListener("ace:brain-changed", refreshChatBrain);
  window.addEventListener("ace:settings-changed", () => {
    if (els.pill) refreshChatBrain();
  });
  window.aceChatSend = (text) => sendChatMessage(text);
  window.aceChatClear = () => { onBrainClear(); };
}

