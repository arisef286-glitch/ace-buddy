/* ═══════════════════════════════════════════════════════════
   Ace — sprite animation, speech bubble and particle effects
   ═══════════════════════════════════════════════════════════ */
import {
  $, $$, FRAMES, BASE_CHAR_H, STAGE_VISUAL_H, pick, rand, clamp,
  state, speakText, stopSpeaking, haptic, getPeriod, GREETINGS,
} from "./core.js";

const ACTIONS = {
  walk: {
    anim: "walk", frameMs: 104, loop: true, label: "Walking", fx: "dust",
    say: ["Let's take a little walk!", "Step by step, here we go!", "A little stroll never hurts."],
  },
  jump: {
    anim: "jump", frameMs: 84, label: "Jumping", holdMs: 90, fx: "jump",
    say: ["Boing! Up I go!", "Jumping for joy!", "Look how high I can jump!"],
  },
  angry: {
    anim: "angry", frameMs: 82, label: "Angry", holdMs: 520, fx: "angry", shake: true,
    say: ["Hmph! Don't make me angry!", "Grrr! I'm warning you!", "That really grinds my gears!"],
  },
  frontflip: {
    anim: "frontflip", frameMs: 82, label: "Front flip", holdMs: 190, fx: "flip", flip: true,
    say: ["Front flip! Nailed it!", "Watch this — front flip!", "A perfect front flip!"],
  },
  backflip: {
    anim: "backflip", frameMs: 82, label: "Back flip", holdMs: 190, fx: "flip", flip: true,
    say: ["Backflip! Too easy!", "Watch me go backwards!", "One backflip, coming right up!"],
  },
  wave: {
    anim: "wave", frameMs: 92, cycles: 2, label: "Waving", holdMs: 110, fx: "sparkleSmall",
    say: ["Hey there! 👋", "Hello, friend!", "Hi! So nice to see you!"],
  },
  highfive: {
    anim: "highfive", frameMs: 100, label: "High five", holdMs: 420, fx: "highfive",
    say: ["High five! ✋ Right back at you!", "Yeah! Up top! ✋", "High five! That was awesome!"],
  },
  shoot: {
    anim: "shoot", frameMs: 90, label: "Shooting", holdMs: 320, fx: "shoot",
    say: ["Bang! 🔫 Gotcha!", "Pew pew! Direct hit!", "You're a sharp shooter!"],
  },
};

const charImg = $("#charImg");
const actor = $("#charActor");
const shadow = $("#charShadow");
const stage = $("#stage");
const bubble = $("#bubble");
const bubbleText = $("#bubbleText");
const fxLayer = $("#fxLayer");
const angryMark = $("#angryMark");
const brandSub = $("#brandSub");
const moveState = $("#moveState");

let token = 0;
let currentAction = null;
let currentLabel = "Idle";
let rafId = 0;
let timerId = 0;
let bubbleAnimTimer = 0;
let idleBubbleTimer = 0;

export const getCurrentAction = () => currentAction;

/* ───────────── Preload all frames so actions never flicker ───────────── */
export function preloadFrames() {
  const urls = new Set();
  for (const anim of Object.values(FRAMES)) {
    for (const file of anim.frames) urls.add("assets/frames/" + file);
  }
  return Promise.all(Array.from(urls, (src) => new Promise((resolve) => {
    const im = new Image();
    im.onload = im.onerror = () => resolve();
    im.src = src;
  })));
}

/* ───────────── Speech bubble (typewriter reveal + talking bob) ───────────── */
let bubbleTypeTimer = 0;
let bubbleTyping = false;
let bubbleFinalText = "";
const prefersReducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function stopBubbleTyping(finish = false) {
  clearTimeout(bubbleTypeTimer);
  if (finish && bubbleTyping) bubbleText.textContent = bubbleFinalText;
  bubbleTyping = false;
  charImg.classList.remove("is-talking");
}

export function showBubble(text, opts = {}) {
  if (!text) return;
  const bump = opts.bump !== false;
  const str = String(text);
  stopBubbleTyping(false);
  bubbleFinalText = str;
  clearTimeout(bubbleAnimTimer);
  if (bump) {
    bubble.classList.remove("bump");
    void bubble.offsetWidth;
    bubble.classList.add("bump");
    bubbleAnimTimer = setTimeout(() => bubble.classList.remove("bump"), 420);
  }
  if (opts.type === false || prefersReducedMotion() || str.length <= 2) {
    bubbleText.textContent = str;
    return;
  }
  // Reveal the line like Ace is saying it, with a little bob per syllable.
  bubbleTyping = true;
  bubbleText.textContent = "";
  charImg.classList.add("is-talking");
  const total = str.length;
  const stepMs = Math.max(10, Math.min(24, 850 / total));
  let shown = 0;
  const tick = () => {
    if (!bubbleTyping) return;
    shown = Math.min(total, shown + 1);
    bubbleText.textContent = str.slice(0, shown);
    if (shown >= total) {
      bubbleTyping = false;
      charImg.classList.remove("is-talking");
      return;
    }
    bubbleTypeTimer = setTimeout(tick, stepMs);
  };
  bubbleTypeTimer = setTimeout(tick, 28);
}

export function showDefaultBubble() {
  const g = GREETINGS[getPeriod()];
  showBubble(pick(g.idle), { bump: false });
}

function scheduleIdleBubble() {
  clearTimeout(idleBubbleTimer);
  idleBubbleTimer = setTimeout(() => {
    if (currentAction) return;
    showDefaultBubble();
  }, 7000);
}

/* ───────────── Frame selection ───────────── */
function setFrame(animName, index) {
  const anim = FRAMES[animName];
  if (!anim) return;
  let factor = BASE_CHAR_H / anim.refH;
  if (animName === "frontflip" || animName === "backflip") {
    factor = Math.min(factor, (STAGE_VISUAL_H - 8) / anim.h);
  }
  const idx = ((index % anim.frames.length) + anim.frames.length) % anim.frames.length;
  const key = animName + ":" + idx;
  if (charImg.dataset.key === key) return;
  charImg.dataset.key = key;
  charImg.style.height = (anim.h * factor).toFixed(1) + "px";
  charImg.src = "assets/frames/" + anim.frames[idx];
}

function resetTransforms() {
  actor.style.transform = "translate3d(-50%, 0, 0)";
  shadow.style.transform = "translateX(-50%)";
}

function clearMoveUI() {
  $$(".move-btn.active, .quick-btn.active").forEach((b) => b.classList.remove("active"));
}

function syncMoveUI(actionName) {
  clearMoveUI();
  if (actionName) {
    const btn = document.querySelector(`[data-action="${actionName}"]`);
    if (btn) btn.classList.add("active");
  }
}

function setStatus(label) {
  currentLabel = label;
  if (moveState) moveState.textContent = label;
}

/* ───────────── Idle ───────────── */
export function playIdle(silent = true) {
  token += 1;
  cancelAnimationFrame(rafId);
  clearTimeout(timerId);
  clearTimeout(idleBubbleTimer);
  currentAction = null;
  resetTransforms();
  charImg.classList.remove("is-shaking");
  charImg.classList.add("is-idle");
  stage.classList.remove("is-flipping");
  angryMark.classList.remove("show");
  setFrame("idle", 0);
  setStatus("Idle");
  clearMoveUI();
  if (!silent) scheduleIdleBubble();
}

/* ───────────── Main action runner ───────────── */
export function runAction(name, opts = {}) {
  const cfg = ACTIONS[name];
  if (!cfg) return;

  // Tapping Walk while already walking tucks Ace back in.
  if (name === "walk" && currentAction === "walk" && !opts.force) {
    playIdle(false);
    const line = "Okay, I'll stay right here.";
    showBubble(line);
    speakText(line);
    return;
  }

  token += 1;
  const myToken = token;
  cancelAnimationFrame(rafId);
  clearTimeout(timerId);
  clearTimeout(idleBubbleTimer);
  currentAction = name;
  syncMoveUI(name);
  if (moveState && opts.statusLabel) moveState.textContent = opts.statusLabel; else setStatus(opts.label || cfg.label);

  // Reset visual state from any previous action.
  resetTransforms();
  charImg.classList.remove("is-idle", "is-shaking");
  stage.classList.remove("is-flipping");
  angryMark.classList.remove("show");
  if (cfg.flip) stage.classList.add("is-flipping");

  const text = opts.bubble || pick(cfg.say);
  showBubble(text);
  if (opts.speak !== false) speakText(opts.speakText || text);
  if (!opts.noHaptic) haptic(opts.hapticMs || 11);

  const anim = FRAMES[cfg.anim];
  const cycles = cfg.cycles || 1;
  const totalFrames = anim.frames.length * cycles;
  const activeMs = totalFrames * cfg.frameMs;
  const totalMs = activeMs + (cfg.holdMs || 0);

  // Fire effect visual(s)
  triggerFx(cfg.fx, { gesture: !!opts.fromGesture });

  if (cfg.loop) {
    const start = performance.now();
    const amp = clamp(stage.clientWidth * 0.16, 38, 62);
    const period = 2.7; // seconds for a full left-right-left cycle
    let lastIdx = -1;
    const loop = (now) => {
      if (myToken !== token) return;
      const t = (now - start) / 1000;
      const x = Math.sin((t / period) * Math.PI * 2) * amp;
      actor.style.transform = `translate3d(calc(-50% + ${x.toFixed(1)}px), 0, 0)`;
      shadow.style.transform = `translateX(calc(-50% + ${(x * 0.82).toFixed(1)}px))`;
      const idx = Math.floor((now - start) / cfg.frameMs) % anim.frames.length;
      if (idx !== lastIdx) {
        lastIdx = idx;
        setFrame(cfg.anim, idx);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return;
  }

  const start = performance.now();
  let lastIdx = -1;
  const loop = (now) => {
    if (myToken !== token) return;
    const elapsed = now - start;
    const idx = Math.min(totalFrames - 1, Math.floor(elapsed / cfg.frameMs));
    if (idx !== lastIdx) {
      lastIdx = idx;
      setFrame(cfg.anim, idx % anim.frames.length);
    }
    if (elapsed >= totalMs) {
      finishAction(myToken);
      return;
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);

  if (cfg.shake) {
    charImg.classList.add("is-shaking");
    angryMark.classList.add("show");
    timerId = setTimeout(() => {
      if (myToken !== token) return;
      charImg.classList.remove("is-shaking");
    }, Math.min(activeMs, 660));
  }
}

function finishAction(myToken) {
  if (myToken !== token) return;
  currentAction = null;
  resetTransforms();
  charImg.classList.remove("is-shaking");
  charImg.classList.add("is-idle");
  stage.classList.remove("is-flipping");
  angryMark.classList.remove("show");
  setFrame("idle", 0);
  setStatus("Idle");
  clearMoveUI();
  scheduleIdleBubble();
}

/* ───────────── Time-based greeting ───────────── */
export function runGreeting(period = getPeriod()) {
  const g = GREETINGS[period] || GREETINGS.morning;
  if (brandSub) brandSub.textContent = `${g.title} I'm Ace.`;
  runAction("wave", {
    bubble: g.line,
    speakText: `${g.title} ${g.line}`,
    statusLabel: "Greeting",
    label: "Waving",
    force: true,
    hapticMs: 8,
  });
}

export function setIdleBrandSub(period = getPeriod()) {
  const g = GREETINGS[period] || GREETINGS.morning;
  if (brandSub) brandSub.textContent = `${g.title} I'm Ace.`;
}

/* ═══════════════════════════════════════════════════════════
   Particle effects — Web Animations API, no external libraries
   ═══════════════════════════════════════════════════════════ */
function spawn(cls, text, x, y, frames, options, inline = {}) {
  if (!fxLayer || typeof fxLayer.animate !== "function") return;
  const el = document.createElement("span");
  el.className = "fx-particle " + cls;
  if (text) el.textContent = text;
  el.style.left = x.toFixed(1) + "px";
  el.style.top = y.toFixed(1) + "px";
  Object.assign(el.style, inline);
  fxLayer.appendChild(el);
  if (typeof el.animate !== "function") return;
  const anim = el.animate(frames, options);
  const cleanup = () => el.remove();
  anim.onfinish = cleanup;
  anim.oncancel = cleanup;
  setTimeout(cleanup, (options.duration || 600) + (options.delay || 0) + 200);
}

function spark(x, y, opts = {}) {
  const chars = opts.chars || ["✦", "✧", "✦", "•"];
  const colors = opts.colors || ["#ffb454", "#ffe0a8", "#ffffff", "#ffcf70", "#b49bff"];
  const count = opts.count || 10;
  const spread = opts.spread || 95;
  const size = opts.size || 13;
  for (let i = 0; i < count; i++) {
    const angle = rand(0, Math.PI * 2);
    const distance = rand(spread * 0.35, spread);
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance * 0.85 - (opts.lift || 14);
    const rot = rand(-160, 160);
    const sc = rand(0.6, 1.25);
    spawn("fx-spark", pick(chars), x + rand(-8, 8), y + rand(-8, 8), [
      { opacity: 0, transform: "translate(-50%, -50%) scale(0.2) rotate(0deg)" },
      { opacity: 1, transform: `translate(calc(-50% + ${dx * 0.55}px), calc(-50% + ${dy * 0.55}px)) scale(${sc}) rotate(${rot * 0.5}deg)`, offset: 0.45 },
      { opacity: 0, transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 12}px)) scale(0.5) rotate(${rot}deg)` },
    ], { duration: rand(560, 860), delay: rand(0, 110), easing: "cubic-bezier(.2,.65,.3,1)", fill: "both" }, { color: pick(colors), fontSize: rand(size * 0.8, size * 1.25).toFixed(1) + "px" });
  }
}

function ring(x, y, opts = {}) {
  const size = opts.size || 44;
  spawn("fx-ring", "", x, y, [
    { opacity: 0.85, transform: "translate(-50%, -50%) scale(0.35)" },
    { opacity: 0, transform: `translate(-50%, -50%) scale(${(opts.scale || 2.4).toFixed(2)})` },
  ], { duration: opts.duration || 520, delay: opts.delay || 0, easing: "cubic-bezier(.2,.7,.3,1)", fill: "both" },
  { width: size + "px", height: size + "px", borderColor: opts.color || "rgba(255,180,84,.7)" });
}

function line(x, y, dx, dy, opts = {}) {
  const len = opts.len || 26;
  spawn("fx-line", "", x, y, [
    { opacity: 0, transform: `translate(-50%, -50%) rotate(${opts.angle || 0}deg) scaleY(0.3)` },
    { opacity: 1, transform: `translate(calc(-50% + ${dx * 0.45}px), calc(-50% + ${dy * 0.45}px)) rotate(${opts.angle || 0}deg) scaleY(1)`, offset: 0.4 },
    { opacity: 0, transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${opts.angle || 0}deg) scaleY(0.6)` },
  ], { duration: opts.duration || 360, delay: opts.delay || 0, easing: "cubic-bezier(.15,.7,.3,1)", fill: "both" },
  { width: (opts.width || 2.5) + "px", height: len + "px", background: opts.color || "linear-gradient(to top, transparent, rgba(255,220,160,.95))" });
}

function puff(x, y, opts = {}) {
  const size = opts.size || 16;
  spawn("fx-puff", "", x, y, [
    { opacity: 0.75, transform: "translate(-50%, -50%) scale(0.4)" },
    { opacity: 0, transform: `translate(calc(-50% + ${opts.dx || 0}px), calc(-50% + ${opts.dy || -22}px)) scale(${opts.scale || 2.2})` },
  ], { duration: opts.duration || 540, delay: opts.delay || 0, easing: "cubic-bezier(.2,.6,.3,1)", fill: "both" },
  { width: size + "px", height: size + "px", background: opts.color || "radial-gradient(circle, rgba(255,235,205,.8), rgba(255,200,140,.15) 65%, transparent)" });
}

function triggerFx(type, ctx = {}) {
  if (!stage || !fxLayer) return;
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  const cx = w / 2;
  const bodyY = h * 0.5;
  switch (type) {
    case "highfive": {
      const burstY = h * 0.44;
      ring(cx, burstY, { size: 54, scale: 2.9, duration: 620 });
      ring(cx, burstY, { size: 30, scale: 3.3, duration: 720, delay: 80, color: "rgba(255,220,160,.55)" });
      spark(cx, burstY, { count: 16, spread: 112, lift: 26, size: 15 });
      spark(cx + 24, h * 0.35, { count: 5, spread: 46, lift: 6, size: 11, colors: ["#ffffff", "#ffe1a6"] });
      break;
    }
    case "sparkleSmall": {
      spark(cx, h * 0.42, { count: 7, spread: 70, lift: 18, size: 11, chars: ["✦", "✧", "•"] });
      break;
    }
    case "greet": {
      spark(cx, h * 0.42, { count: 10, spread: 85, lift: 20, size: 12 });
      break;
    }
    case "jump": {
      const gy = h - 18;
      ring(cx, gy, { size: 44, scale: 2.8, duration: 460, color: "rgba(160,235,210,.55)" });
      puff(cx - 34, gy, { dx: -26, dy: -12, delay: 30, size: 16 });
      puff(cx + 34, gy, { dx: 26, dy: -12, delay: 30, size: 16 });
      puff(cx - 16, gy + 3, { dx: -12, dy: -8, delay: 110, size: 11 });
      puff(cx + 16, gy + 3, { dx: 12, dy: -8, delay: 110, size: 11 });
      break;
    }
    case "dust": {
      const gy = h - 16;
      puff(cx - 28, gy, { dx: -18, dy: -10, delay: 60, size: 12, scale: 2 });
      puff(cx + 28, gy, { dx: 18, dy: -10, delay: 160, size: 12, scale: 2 });
      puff(cx + 6, gy + 2, { dx: 8, dy: -6, delay: 90, size: 9, scale: 1.8 });
      break;
    }
    case "angry": {
      for (let i = 0; i < 7; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const x = cx + side * rand(26, 62);
        const y = h * rand(0.32, 0.5);
        spawn("fx-steam", pick(["💢", "╬", "💢", "♨"]), x, y, [
          { opacity: 0, transform: "translate(-50%, -50%) scale(0.5) rotate(-10deg)" },
          { opacity: 1, transform: `translate(calc(-50% + ${side * rand(6, 16)}px), calc(-50% - ${rand(18, 34)}px)) scale(1.1) rotate(8deg)`, offset: 0.35 },
          { opacity: 0, transform: `translate(calc(-50% + ${side * 24}px), calc(-50% - ${rand(48, 70)}px)) scale(0.7) rotate(18deg)` },
        ], { duration: rand(520, 760), delay: i * 55, easing: "cubic-bezier(.2,.6,.3,1)", fill: "both" });
      }
      break;
    }
    case "flip": {
      ring(cx, bodyY, { size: 50, scale: 3.2, duration: 680, color: ctx.gesture ? "rgba(124,232,197,.6)" : "rgba(180,155,255,.6)" });
      for (let i = 0; i < 12; i++) {
        const x = rand(16, w - 16);
        const y = rand(h * 0.45, h * 0.98);
        const len = rand(34, 72);
        line(x, y, rand(-6, 6), -rand(h * 0.52, h * 0.92), {
          len, angle: rand(-9, 9), duration: rand(360, 560), delay: rand(0, 130),
          width: rand(1.5, 3.2), color: "linear-gradient(to top, transparent, rgba(205,195,255,.7), transparent)",
        });
      }
      break;
    }
    case "shoot": {
      const mx = cx + 54;
      const my = h * 0.47;
      ring(mx, my, { size: 26, scale: 3.4, duration: 340, color: "rgba(255,200,110,.85)" });
      for (let i = 0; i < 8; i++) {
        const ang = rand(-32, 32);
        const rad = (ang * Math.PI) / 180;
        const dist = rand(42, 92);
        line(mx + 8, my, Math.cos(rad) * dist + 14, Math.sin(rad) * dist, {
          len: rand(16, 34), angle: ang + 90, duration: rand(260, 400), delay: rand(0, 40),
          width: rand(2, 3.6), color: "linear-gradient(to top, rgba(255,255,255,.95), rgba(255,180,84,.5))",
        });
      }
      spawn("fx-bang", "BANG!", mx + 26, my - 34, [
        { opacity: 0, transform: "translate(-50%, -50%) rotate(-10deg) scale(0.4)" },
        { opacity: 1, transform: "translate(-50%, -50%) rotate(-8deg) scale(1.15)", offset: 0.25 },
        { opacity: 1, transform: "translate(-50%, -60%) rotate(-6deg) scale(1)", offset: 0.65 },
        { opacity: 0, transform: "translate(-50%, -85%) rotate(-4deg) scale(0.9)" },
      ], { duration: 700, delay: 20, easing: "cubic-bezier(.2,.7,.3,1)", fill: "both" });
      puff(mx + 14, my, { dx: 26, dy: -10, size: 20, scale: 2.6, duration: 420, color: "radial-gradient(circle, rgba(255,225,165,.9), rgba(255,180,84,.15) 65%, transparent)" });
      break;
    }
    default:
      break;
  }
}

export function stopEverything() {
  token += 1;
  cancelAnimationFrame(rafId);
  clearTimeout(timerId);
  clearTimeout(idleBubbleTimer);
  stopBubbleTyping(false);
  stopSpeaking();
}

/** Shows a short reaction bubble on the Home stage while Ace is on another tab. */
export function flashBubble(text) {
  showBubble(text, { bump: true });
}
