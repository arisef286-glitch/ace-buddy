/* ═══════════════════════════════════════════════════════════
   Ace — hydration nudges + up to 5 work reminders
   ═══════════════════════════════════════════════════════════ */
import {
  $, $$, pad2, pick, hasNative, bridgeCall, MAX_TASKS, WATER_GOAL, state, saveState,
  sanitizeTask, todayKey, dateKey, time12, formatTime12, hourLabel, parseTime,
  taskTriggerAt, computeNextWaterAt, relativeShort, formatWaterNext, dayLabel,
  ensureToday, toast, haptic,
} from "./core.js";

const PALETTE = ["ico-amber", "ico-mint", "ico-violet", "ico-sky", "ico-coral"];
let sheetOpen = false;
let editingId = null;
let sheetRepeat = "once";
let sheetHideTimer = 0;
let waterTickCount = 0;

const TASK_ICONS = { amber: "clock", mint: "alarm", violet: "calendar", sky: "alarm", coral: "clock" };

/* ═══════════════════════ NATIVE SYNC ═══════════════════════ */
export function syncTaskNative(task) {
  if (!hasNative()) return;
  if (task.enabled && !task.done) {
    const at = taskTriggerAt(task);
    bridgeCall("scheduleWork", task.id, task.title, at, task.repeat === "daily");
  } else {
    bridgeCall("cancelWork", task.id);
  }
}

/** Adds glasses confirmed from the notification's "Drank" action. Returns true if the count changed. */
function applyNativeDrank() {
  if (!hasNative()) return false;
  const pending = Number(bridgeCall("consumePendingDrank")) || 0;
  if (pending <= 0) return false;
  ensureToday();
  state.water.count = Math.min(99, (Number(state.water.count) || 0) + pending);
  state.water.lastDrinkAt = Date.now();
  return true;
}

export function refreshWaterNextFromNative() {
  if (!state.water.enabled) {
    state.water.nextAt = 0;
    return;
  }
  const raw = Number(bridgeCall("getWaterNextAt"));
  if (Number.isFinite(raw) && raw > 0) state.water.nextAt = raw;
  else state.water.nextAt = computeNextWaterAt(new Date(), state.water);
}

export function syncAllToNative() {
  if (!hasNative()) return;
  const now = Date.now();
  for (const t of state.tasks) {
    if (t.enabled && !t.done && taskTriggerAt(t) > now - 2000) syncTaskNative(t);
    else bridgeCall("cancelWork", t.id);
  }
  if (state.water.enabled) {
    bridgeCall("scheduleWater", state.water.interval, state.water.start, state.water.end);
    refreshWaterNextFromNative();
  } else {
    bridgeCall("cancelWater");
    state.water.nextAt = 0;
  }
  saveState();
}

/** Called when the user comes back from the "Alarms & reminders" settings screen. */
export function rescheduleAllNative() {
  if (hasNative()) {
    bridgeCall("rescheduleAll");
    refreshWaterNextFromNative();
    saveState();
    renderWater();
    renderTasks();
    updateNextChip();
  }
}

/* ═══════════════════════ WATER ═══════════════════════ */
function effectiveWaterNext(now) {
  const w = state.water;
  if (!w.enabled) return 0;
  let next = Number(w.nextAt) || 0;
  // If the native alarm is heavily delayed (or we're in a plain browser), roll the estimate forward.
  if (!next || next <= now.getTime() - 180000) next = computeNextWaterAt(now, w);
  return next;
}

export function renderWater() {
  const w = state.water;
  const card = $("#waterCard");
  const toggle = $("#waterToggle");
  toggle.setAttribute("aria-checked", String(w.enabled));
  card.classList.toggle("is-off", !w.enabled);

  const count = Math.max(0, Number(w.count) || 0);
  $("#waterCount").textContent = String(count);
  const dots = $("#waterDots");
  if (dots.childElementCount !== WATER_GOAL) {
    dots.innerHTML = "";
    for (let i = 0; i < WATER_GOAL; i++) dots.appendChild(document.createElement("i"));
  }
  Array.from(dots.children).forEach((el, i) => el.classList.toggle("filled", i < count));
  const pct = Math.max(8, Math.min(100, (count / WATER_GOAL) * 100));
  $("#glassWater").style.height = pct.toFixed(0) + "%";

  $$("#intervalSeg button").forEach((b) => {
    const active = Number(b.dataset.min) === w.interval;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
  const startSel = $("#waterStart");
  const endSel = $("#waterEnd");
  if (startSel.options.length && startSel.value !== String(w.start)) startSel.value = String(w.start);
  if (endSel.options.length && endSel.value !== String(w.end)) endSel.value = String(w.end);

  const now = new Date();
  const nextEl = $("#waterNextText");
  if (!w.enabled) {
    nextEl.textContent = "Water reminders are paused";
  } else {
    const nextAt = effectiveWaterNext(now);
    if (nextAt <= now.getTime()) {
      nextEl.textContent = "Next sip any moment now";
    } else {
      nextEl.textContent = formatWaterNext(nextAt, now);
    }
  }
  $("#waterNote").textContent = w.enabled
    ? `Ace pauses water nudges outside ${hourLabel(w.start)} – ${hourLabel(w.end)}.`
    : "Turn the switch on and Ace will start nudging you again.";
}

function populateWaterSelects() {
  const startSel = $("#waterStart");
  const endSel = $("#waterEnd");
  startSel.innerHTML = "";
  endSel.innerHTML = "";
  for (let h = 5; h <= 12; h++) {
    const o = document.createElement("option");
    o.value = String(h);
    o.textContent = hourLabel(h);
    startSel.appendChild(o);
  }
  for (let h = 18; h <= 24; h++) {
    const o = document.createElement("option");
    o.value = String(h);
    o.textContent = hourLabel(h === 24 ? 0 : h) + (h === 24 ? " (midnight)" : "");
    endSel.appendChild(o);
  }
  startSel.value = String(state.water.start);
  endSel.value = String(state.water.end);
  if (startSel.value !== String(state.water.start)) {
    // Saved value outside the usual range — add it so it still displays.
    const o = document.createElement("option");
    o.value = String(state.water.start);
    o.textContent = hourLabel(state.water.start);
    startSel.appendChild(o);
    startSel.value = String(state.water.start);
  }
  if (endSel.value !== String(state.water.end)) {
    const o = document.createElement("option");
    o.value = String(state.water.end);
    o.textContent = hourLabel(state.water.end % 24) + (state.water.end === 24 ? " (midnight)" : "");
    endSel.appendChild(o);
    endSel.value = String(state.water.end);
  }
}

function applyWaterSchedule(message) {
  if (state.water.enabled) {
    bridgeCall("scheduleWater", state.water.interval, state.water.start, state.water.end);
    refreshWaterNextFromNative();
  } else {
    bridgeCall("cancelWater");
    state.water.nextAt = 0;
  }
  saveState();
  renderWater();
  updateNextChip();
  if (message) toast(message, "good");
}

function toggleWater() {
  state.water.enabled = !state.water.enabled;
  haptic(12);
  applyWaterSchedule(state.water.enabled ? "Water reminders on. Ace will keep you hydrated." : "Water reminders paused.");
}

function setWaterInterval(minutes) {
  if (![30, 60, 90, 120].includes(minutes) || state.water.interval === minutes) return;
  state.water.interval = minutes;
  haptic(9);
  applyWaterSchedule();
}

function setWaterHours() {
  const start = Number($("#waterStart").value);
  const end = Number($("#waterEnd").value);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    toast("Pick an end time after the start time.", "warn");
    populateWaterSelects();
    return;
  }
  if (state.water.start === start && state.water.end === end) return;
  state.water.start = start;
  state.water.end = end;
  haptic(9);
  applyWaterSchedule();
}

function glassSplash() {
  const glass = $(".water-glass");
  if (!glass || typeof glass.animate !== "function") return;
  glass.animate([
    { transform: "translateY(0) rotate(0deg) scale(1)" },
    { transform: "translateY(-5px) rotate(-2.5deg) scale(1.03)", offset: 0.3 },
    { transform: "translateY(0) rotate(1.8deg) scale(1)" },
    { transform: "translateY(0) rotate(0deg) scale(1)" },
  ], { duration: 520, easing: "cubic-bezier(.3,1.4,.5,1)" });
  const icons = ["💧", "💧", "✦", "💧", "✦", "💧"];
  icons.forEach((ch, i) => {
    const s = document.createElement("span");
    s.textContent = ch;
    s.style.cssText = "position:absolute;left:50%;top:22%;z-index:6;font-size:" + (10 + (i % 3) * 3) + "px;pointer-events:none;color:#d8fff7;text-shadow:0 0 8px rgba(124,232,197,.8)";
    glass.appendChild(s);
    const ang = -70 + i * 28;
    const rad = (ang * Math.PI) / 180;
    const dist = 26 + (i % 3) * 8;
    const anim = s.animate([
      { opacity: 0, transform: "translate(-50%, -50%) scale(.4)" },
      { opacity: 1, transform: `translate(calc(-50% + ${Math.sin(rad) * dist * 0.6}px), calc(-50% + ${-Math.cos(rad) * dist * 0.7}px)) scale(1)`, offset: 0.35 },
      { opacity: 0, transform: `translate(calc(-50% + ${Math.sin(rad) * dist * 1.5}px), calc(-50% + ${-Math.cos(rad) * dist * 1.2 + 28}px)) scale(.5)` },
    ], { duration: 680, delay: i * 35, easing: "cubic-bezier(.2,.7,.3,1)", fill: "both" });
    const remove = () => s.remove();
    anim.onfinish = remove;
    anim.oncancel = remove;
    setTimeout(remove, 1100);
  });
}

function drankWater() {
  ensureToday();
  state.water.count = Math.min(99, (Number(state.water.count) || 0) + 1);
  state.water.lastDrinkAt = Date.now();
  if (state.water.enabled) {
    // Starting a fresh timer from this glass feels much more natural than waiting for the old slot.
    bridgeCall("scheduleWater", state.water.interval, state.water.start, state.water.end);
    refreshWaterNextFromNative();
  }
  saveState();
  renderWater();
  updateNextChip();
  glassSplash();
  haptic(24);
  if (state.water.count === WATER_GOAL) toast("Goal reached — 8 glasses! Ace is proud of you. 🎉", "good");
  else toast(pick(["Nice! One glass closer to 8. 💧", "Hydration hero! Keep it up. 💧", "Sip sip hooray! Logged it. 💧", "Your body says thank you! 💧"]), "good");
}

/* ═══════════════════════ TASKS ═══════════════════════ */
function taskSortKey(t, now) {
  if (t.done) return Number.MAX_SAFE_INTEGER;
  const at = taskTriggerAt(t, now);
  if (t.enabled) return at;
  return at > now.getTime() ? at + 86400000 * 365 * 5 : Number.MAX_SAFE_INTEGER - 1;
}

function sortedTasks(now = new Date()) {
  return state.tasks.slice().sort((a, b) => taskSortKey(a, now) - taskSortKey(b, now));
}

export function renderTasks() {
  const list = $("#taskList");
  const now = new Date();
  const tasks = sortedTasks(now);
  list.innerHTML = "";

  tasks.forEach((t, i) => {
    const colorClass = PALETTE[Math.abs(hashCode(t.id) + i) % PALETTE.length];
    const item = document.createElement("div");
    item.className = "task-item" + (t.done ? " done" : "");
    item.dataset.id = t.id;
    item.style.animationDelay = Math.min(i * 35, 150) + "ms";

    const main = document.createElement("button");
    main.type = "button";
    main.className = "task-main";
    main.dataset.act = "edit";
    main.setAttribute("aria-label", "Edit reminder: " + t.title);

    const ico = document.createElement("span");
    ico.className = "task-ico " + colorClass;
    ico.innerHTML = '<svg><use href="#i-clock"/></svg>';
    main.appendChild(ico);

    const copy = document.createElement("span");
    copy.className = "task-copy";
    const titleEl = document.createElement("span");
    titleEl.className = "task-title";
    titleEl.textContent = t.title;
    const meta = document.createElement("span");
    meta.className = "task-meta";

    const whenText = t.repeat === "daily"
      ? `${time12(t.time)} · every day`
      : `${dayLabel(t.date, now)} · ${time12(t.time)}`;

    if (t.done) {
      const tag = document.createElement("span");
      tag.className = "done-tag";
      tag.textContent = "Done";
      meta.append(tag, document.createTextNode(" · " + whenText));
    } else if (!t.enabled) {
      meta.append(document.createTextNode("Paused · " + whenText));
      if (t.repeat === "daily") {
        const tag = document.createElement("span");
        tag.className = "daily-tag";
        tag.textContent = "daily";
        meta.append(document.createTextNode(" "), tag);
      }
    } else {
      meta.append(document.createTextNode(whenText));
      if (t.repeat === "daily") {
        const tag = document.createElement("span");
        tag.className = "daily-tag";
        tag.textContent = "daily";
        meta.append(document.createTextNode(" "), tag);
      }
    }
    copy.append(titleEl, meta);
    main.appendChild(copy);
    item.appendChild(main);

    const actions = document.createElement("div");
    actions.className = "task-actions";

    const sw = document.createElement("button");
    sw.type = "button";
    sw.className = "switch";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", String(!!t.enabled));
    sw.setAttribute("aria-label", (t.enabled ? "Pause" : "Enable") + " reminder " + t.title);
    sw.innerHTML = "<span></span>";
    actions.appendChild(sw);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "task-del";
    del.dataset.act = "delete";
    del.setAttribute("aria-label", "Delete reminder " + t.title);
    del.innerHTML = '<svg><use href="#i-trash"/></svg>';
    actions.appendChild(del);

    item.appendChild(actions);
    list.appendChild(item);
  });

  const count = state.tasks.length;
  $("#taskCount").textContent = `${count} / ${MAX_TASKS}`;
  $("#taskEmpty").hidden = count > 0;
  const addBtn = $("#addTaskBtn");
  addBtn.disabled = count >= MAX_TASKS;
  addBtn.querySelector("span").textContent = count >= MAX_TASKS ? "All 5 reminder slots are used" : "Add reminder";

  const enabledCount = state.tasks.filter((t) => t.enabled && !t.done).length + (state.water.enabled ? 1 : 0);
  const badge = $("#navTaskBadge");
  badge.hidden = enabledCount === 0;
  badge.textContent = String(Math.min(9, enabledCount));
}

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return h;
}

function findTask(id) {
  return state.tasks.find((t) => t.id === id) || null;
}

function deleteTask(id) {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const [removed] = state.tasks.splice(idx, 1);
  bridgeCall("cancelWork", removed.id);
  saveState();
  renderTasks();
  updateNextChip();
  haptic(16);
  toast(`"${removed.title}" removed.`);
}

function toggleTask(id) {
  const t = findTask(id);
  if (!t) return;
  if (!t.enabled) {
    // Re-enabling a one-off reminder needs a future time.
    if (t.repeat === "once" && taskTriggerAt(t) <= Date.now() + 2000) {
      toast("That time has passed. Pick a new time for it.", "warn");
      openTaskSheet(t);
      return;
    }
    t.enabled = true;
    t.done = false;
    syncTaskNative(t);
    saveState();
    renderTasks();
    updateNextChip();
    haptic(14);
    toast(`Reminder on · ${t.repeat === "daily" ? "every day at " + time12(t.time) : time12(t.time)}`, "good");
  } else {
    t.enabled = false;
    syncTaskNative(t);
    saveState();
    renderTasks();
    updateNextChip();
    haptic(10);
    toast("Reminder paused.");
  }
}

/** Marks one-off reminders as done once their time has passed. */
export function expireOldTasks(now = new Date()) {
  let changed = false;
  for (const t of state.tasks) {
    if (t.enabled && !t.done && t.repeat === "once") {
      const at = taskTriggerAt(t, now);
      if (Number.isFinite(at) && now.getTime() > at + 25000) {
        t.enabled = false;
        t.done = true;
        changed = true;
        bridgeCall("cancelWork", t.id);
      }
    }
  }
  if (changed) {
    saveState();
    renderTasks();
    updateNextChip(now);
  }
  return changed;
}

/** Every ~15 s: keep UI in sync with the native water schedule and clock. */
export function remindersTick() {
  let changed = ensureToday();
  if (applyNativeDrank()) changed = true;
  if (state.water.enabled && hasNative()) {
    const raw = Number(bridgeCall("getWaterNextAt"));
    if (Number.isFinite(raw) && raw > 0 && raw !== state.water.nextAt) {
      state.water.nextAt = raw;
      changed = true;
    }
  }
  if (changed) {
    saveState();
    renderWater();
  } else {
    const nextEl = $("#waterNextText");
    if (nextEl) {
      // Cheap text-only refresh of the countdown.
      const now = new Date();
      const w = state.water;
      if (!w.enabled) nextEl.textContent = "Water reminders are paused";
      else {
        const nextAt = effectiveWaterNext(now);
        nextEl.textContent = nextAt <= now.getTime() ? "Next sip any moment now" : formatWaterNext(nextAt, now);
      }
    }
  }
  waterTickCount++;
  // Re-read the native schedule more slowly, and refresh the chip each tick.
  if (state.water.enabled && hasNative() && waterTickCount % 2 === 0) {
    const raw = Number(bridgeCall("getWaterNextAt"));
    if (Number.isFinite(raw) && raw > 0 && Math.abs(raw - state.water.nextAt) > 500) {
      state.water.nextAt = raw;
      saveState();
    }
  }
  expireOldTasks();
  updateNextChip();
}

/* ═══════════════════════ NEXT REMINDER CHIP ═══════════════════════ */
export function updateNextChip(now = new Date()) {
  const el = $("#nextChipText");
  if (!el) return;
  const candidates = [];
  for (const t of state.tasks) {
    if (t.enabled && !t.done) {
      const at = taskTriggerAt(t, now);
      if (Number.isFinite(at)) candidates.push({ at, label: t.title, kind: "task" });
    }
  }
  if (state.water.enabled) {
    let at = Number(state.water.nextAt) || 0;
    let anyMoment = false;
    if (!at || at <= now.getTime() - 180000) {
      // Native alarm overdue → it will ring any second. Browser preview / fresh state → estimate.
      anyMoment = hasNative() && at > 0;
      at = computeNextWaterAt(now, state.water);
    }
    candidates.push({ at, label: "Water", kind: "water", anyMoment, fresh: true });
  }
  candidates.sort((a, b) => a.at - b.at);
  if (!candidates.length) {
    el.textContent = "No reminders yet";
    return;
  }
  const c = candidates[0];
  const diff = c.at - now.getTime();
  if (c.kind === "water" && c.anyMoment) {
    el.textContent = "Next: Water · any moment";
  } else {
    el.textContent = `Next: ${c.label} · ${relativeShort(diff)}`;
  }
}

/* ═══════════════════════ CHAT / BRAIN API ═══════════════════════
   Small, UI-free entry points used by Ace's AI brain (local + cloud tools). */

export function listTasksBrief() {
  const now = new Date();
  return sortedTasks(now).map((t, i) => ({
    n: i + 1,
    id: t.id,
    title: t.title,
    time: t.time,
    date: t.date,
    repeat: t.repeat,
    enabled: !!t.enabled,
    done: !!t.done,
    when: t.repeat === "daily" ? `every day at ${time12(t.time)}` : `${dayLabel(t.date, now)} at ${time12(t.time)}`,
  }));
}

/** Finds a reminder by number ("2", "reminder 2"), id, or (partial) title. */
export function findTaskByQuery(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return null;
  const byId = state.tasks.find((t) => t.id === String(query).trim());
  if (byId) return byId;
  const num = q.match(/^(?:reminder\s*|#)?(\d+)(?:st|nd|rd|th)?$/);
  if (num) return sortedTasks()[Number(num[1]) - 1] || null;
  const exact = state.tasks.find((t) => t.title.toLowerCase() === q);
  if (exact) return exact;
  let matches = state.tasks.filter((t) => t.title.toLowerCase().includes(q));
  if (!matches.length) matches = state.tasks.filter((t) => q.includes(t.title.toLowerCase()) && t.title.length >= 3);
  if (matches.length) {
    matches.sort((a, b) => b.title.length - a.title.length);
    return matches[0];
  }
  const words = q.split(/\s+/).filter((w) => w.length > 2);
  let best = null;
  let bestScore = 0;
  for (const t of state.tasks) {
    const title = t.title.toLowerCase();
    const score = words.filter((w) => title.includes(w)).length;
    if (score > bestScore) { best = t; bestScore = score; }
  }
  return best;
}

export function createTaskFromChat(input = {}) {
  if (state.tasks.length >= MAX_TASKS) {
    return { ok: false, error: `All ${MAX_TASKS} reminder slots are used. Delete one first.` };
  }
  const title = String(input.title || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!title) return { ok: false, error: "I need a short title for the reminder." };
  const time = String(input.time || "").trim();
  if (!/^\d{2}:\d{2}$/.test(time)) return { ok: false, error: "I need a time like 17:30 for the reminder." };
  const { h, m } = parseTime(time);
  if (h > 23 || m > 59) return { ok: false, error: "That time doesn't look right." };
  const repeat = input.repeat === "daily" ? "daily" : "once";
  const explicitDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date || ""));
  const now = new Date();
  let date = explicitDate ? String(input.date) : todayKey();
  if (repeat === "once") {
    const [y, mo, da] = date.split("-").map(Number);
    let at = new Date(y, (mo || 1) - 1, da || 1, h, m, 0, 0).getTime();
    if (!Number.isFinite(at)) return { ok: false, error: "That date doesn't look right." };
    if (at < now.getTime() + 5000) {
      if (explicitDate) return { ok: false, error: "That date and time have already passed. Pick a later one." };
      // No date given and the time already passed today: use tomorrow.
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
      if (next.getTime() < now.getTime() + 5000) next.setDate(next.getDate() + 1);
      date = dateKey(next);
    }
  }
  const task = sanitizeTask({
    id: "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    title, time, date, repeat, enabled: true, done: false, createdAt: Date.now(),
  });
  if (!task) return { ok: false, error: "Something looked off with that reminder." };
  state.tasks.push(task);
  saveState();
  syncTaskNative(task);
  renderTasks();
  updateNextChip();
  const when = task.repeat === "daily" ? `every day at ${time12(task.time)}` : `${dayLabel(task.date)} at ${time12(task.time)}`;
  return { ok: true, task, when };
}

export function deleteTaskById(id) {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return null;
  const [removed] = state.tasks.splice(idx, 1);
  bridgeCall("cancelWork", removed.id);
  saveState();
  renderTasks();
  updateNextChip();
  return removed;
}

export function deleteAllTasksFromChat() {
  const removed = state.tasks.splice(0, state.tasks.length);
  for (const t of removed) bridgeCall("cancelWork", t.id);
  saveState();
  renderTasks();
  updateNextChip();
  return removed;
}

export function setTaskEnabledById(id, enabled) {
  const t = findTask(id);
  if (!t) return { ok: false, error: "I couldn't find that reminder." };
  const now = new Date();
  if (enabled) {
    if (t.repeat === "once" && taskTriggerAt(t, now) <= now.getTime() + 2000) {
      return { ok: false, error: "That reminder's time has passed — add a new one or edit it in the Reminders tab." };
    }
    t.enabled = true;
    t.done = false;
  } else {
    t.enabled = false;
  }
  syncTaskNative(t);
  saveState();
  renderTasks();
  updateNextChip();
  return { ok: true, task: t };
}

export function completeTaskById(id) {
  const t = findTask(id);
  if (!t) return { ok: false, error: "I couldn't find that reminder." };
  t.enabled = false;
  t.done = true;
  bridgeCall("cancelWork", t.id);
  saveState();
  renderTasks();
  updateNextChip();
  return { ok: true, task: t };
}

export function getWaterInfo() {
  ensureToday();
  const w = state.water;
  const now = new Date();
  let nextText = "paused";
  if (w.enabled) {
    const nextAt = effectiveWaterNext(now);
    nextText = nextAt <= now.getTime() ? "any moment now" : formatWaterNext(nextAt, now).replace(/^Next sip /, "");
  }
  return {
    enabled: !!w.enabled,
    interval: w.interval,
    start: w.start,
    end: w.end,
    count: Number(w.count) || 0,
    goal: WATER_GOAL,
    nextText,
  };
}

/** Logs a glass from chat. Returns { count, goal, goalReached }. */
export function logWaterFromChat() {
  ensureToday();
  state.water.count = Math.min(99, (Number(state.water.count) || 0) + 1);
  state.water.lastDrinkAt = Date.now();
  if (state.water.enabled) {
    bridgeCall("scheduleWater", state.water.interval, state.water.start, state.water.end);
    refreshWaterNextFromNative();
  }
  saveState();
  renderWater();
  updateNextChip();
  glassSplash();
  return { count: state.water.count, goal: WATER_GOAL, goalReached: state.water.count === WATER_GOAL };
}

export function setWaterConfigFromChat(patch = {}) {
  const w = state.water;
  if (patch.enabled === true || patch.enabled === false) w.enabled = patch.enabled;
  if (patch.interval !== undefined && patch.interval !== null) {
    const mins = [30, 60, 90, 120].find((m) => Math.abs(m - Number(patch.interval)) < 1);
    if (!mins) return { ok: false, error: "I can remind you every 30, 60, 90 or 120 minutes." };
    w.interval = mins;
  }
  let start = w.start;
  let end = w.end;
  if (patch.start !== undefined && patch.start !== null) {
    const s = Math.round(Number(patch.start));
    if (!Number.isFinite(s) || s < 0 || s > 23) return { ok: false, error: "The start hour should be between 12 AM and 11 PM." };
    start = s;
  }
  if (patch.end !== undefined && patch.end !== null) {
    const e = Math.round(Number(patch.end));
    if (!Number.isFinite(e) || e < 1 || e > 24) return { ok: false, error: "The end hour should be between 1 AM and midnight." };
    end = e;
  }
  if (end <= start) return { ok: false, error: "The end time has to be after the start time." };
  w.start = start;
  w.end = end;
  applyWaterSchedule();
  populateWaterSelects();
  renderWater();
  return { ok: true, water: getWaterInfo() };
}

/* ═══════════════════════ TASK SHEET ═══════════════════════ */
function defaultWhen() {
  const d = new Date(Date.now() + 40 * 60000);
  const m = d.getMinutes();
  const add = m === 0 ? 0 : m <= 30 ? 30 - m : 60 - m;
  d.setMinutes(m + add, 0, 0);
  return { date: dateKey(d), time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` };
}

function setSheetError(message) {
  const el = $("#taskError");
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = message;
}

function updateRepeatUI() {
  $$("#repeatSeg button").forEach((b) => {
    const on = b.dataset.repeat === sheetRepeat;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  $("#dateField").hidden = sheetRepeat === "daily";
}

export function openTaskSheet(task = null) {
  if (!task && state.tasks.length >= MAX_TASKS) {
    toast("All 5 reminder slots are used. Delete one to add another.", "warn");
    return;
  }
  clearTimeout(sheetHideTimer);
  editingId = task ? task.id : null;
  $("#taskSheetTitle").textContent = task ? "Edit reminder" : "New reminder";
  $("#taskSheetSub").textContent = task ? "Update the details and Ace will reschedule it." : "What should Ace remind you about?";
  $("#taskSaveBtn span").textContent = task ? "Save changes" : "Set reminder";
  const titleInput = $("#taskTitle");
  const dateInput = $("#taskDate");
  const timeInput = $("#taskTime");
  titleInput.value = task ? task.title : "";
  sheetRepeat = task ? task.repeat : "once";
  const def = defaultWhen();
  dateInput.min = todayKey();
  dateInput.value = task ? task.date : def.date;
  if (dateInput.value < todayKey()) dateInput.value = todayKey();
  timeInput.value = task ? task.time : def.time;
  $("#titleCount").textContent = String(titleInput.value.length);
  titleInput.classList.remove("invalid");
  setSheetError("");
  updateRepeatUI();

  const backdrop = $("#sheetBackdrop");
  backdrop.hidden = false;
  const sheet = $("#taskSheet");
  sheet.setAttribute("aria-hidden", "false");
  void backdrop.offsetWidth;
  backdrop.classList.add("show");
  sheet.classList.add("open");
  sheetOpen = true;
  document.body.style.overflow = "hidden";
  document.body.classList.add("sheet-open");
  setTimeout(() => {
    if (sheetOpen) {
      titleInput.focus({ preventScroll: true });
      try { titleInput.setSelectionRange(titleInput.value.length, titleInput.value.length); } catch { /* ignore */ }
    }
  }, 420);
}

export function closeTaskSheet() {
  if (!sheetOpen) return;
  sheetOpen = false;
  editingId = null;
  const backdrop = $("#sheetBackdrop");
  const sheet = $("#taskSheet");
  backdrop.classList.remove("show");
  sheet.classList.remove("open");
  sheet.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  document.body.classList.remove("sheet-open");
  if (document.activeElement && sheet.contains(document.activeElement)) document.activeElement.blur();
  sheetHideTimer = setTimeout(() => { backdrop.hidden = true; }, 320);
}

export function isTaskSheetOpen() {
  return sheetOpen;
}

function submitTaskForm(event) {
  event.preventDefault();
  const titleInput = $("#taskTitle");
  const dateInput = $("#taskDate");
  const timeInput = $("#taskTime");
  const title = titleInput.value.trim().replace(/\s+/g, " ");
  const time = timeInput.value;
  const date = dateInput.value;

  titleInput.classList.remove("invalid");
  dateInput.classList.remove("invalid");
  timeInput.classList.remove("invalid");

  if (!title) {
    titleInput.classList.add("invalid");
    setSheetError("Give your reminder a short title.");
    titleInput.focus();
    return;
  }
  if (!/^\d{2}:\d{2}$/.test(time)) {
    timeInput.classList.add("invalid");
    setSheetError("Pick a time for this reminder.");
    return;
  }
  if (sheetRepeat === "once") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      dateInput.classList.add("invalid");
      setSheetError("Pick a date for this reminder.");
      return;
    }
    const { h, m } = parseTime(time);
    const [y, mo, da] = date.split("-").map(Number);
    const at = new Date(y, mo - 1, da, h, m, 0, 0).getTime();
    if (!Number.isFinite(at) || at < Date.now() + 5000) {
      dateInput.classList.add("invalid");
      timeInput.classList.add("invalid");
      setSheetError("That time has already passed. Pick a later time or a future date.");
      return;
    }
  }

  let savedTask;
  if (editingId) {
    const t = findTask(editingId);
    if (!t) {
      closeTaskSheet();
      return;
    }
    t.title = title;
    t.time = time;
    t.date = date || t.date;
    t.repeat = sheetRepeat;
    t.enabled = true;
    t.done = false;
    savedTask = t;
  } else {
    if (state.tasks.length >= MAX_TASKS) {
      setSheetError("All 5 reminder slots are used. Delete one first.");
      return;
    }
    const t = sanitizeTask({
      id: "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title, time, date: date || todayKey(), repeat: sheetRepeat, enabled: true, done: false, createdAt: Date.now(),
    });
    if (!t) {
      setSheetError("Something looks off. Check the title and time.");
      return;
    }
    state.tasks.push(t);
    savedTask = t;
  }

  const wasEditing = !!editingId;
  saveState();
  syncTaskNative(savedTask);
  renderTasks();
  updateNextChip();
  closeTaskSheet();
  haptic(20);
  const when = sheetRepeat === "daily" ? `every day at ${time12(time)}` : `${dayLabel(savedTask.date)} at ${time12(time)}`;
  toast((wasEditing ? "Reminder updated · " : "Reminder set · ") + when, "good");
}

/* ═══════════════════════ INIT / EVENTS ═══════════════════════ */
export function initReminders() {
  populateWaterSelects();
  ensureToday();
  if (applyNativeDrank()) saveState();

  $("#waterToggle").addEventListener("click", toggleWater);
  $("#intervalSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-min]");
    if (b) setWaterInterval(Number(b.dataset.min));
  });
  $("#waterStart").addEventListener("change", setWaterHours);
  $("#waterEnd").addEventListener("change", setWaterHours);
  $("#drankBtn").addEventListener("click", drankWater);

  $("#taskList").addEventListener("click", (e) => {
    const item = e.target.closest(".task-item");
    if (!item) return;
    const id = item.dataset.id;
    const del = e.target.closest('[data-act="delete"]');
    if (del) { deleteTask(id); return; }
    if (e.target.closest(".switch")) { toggleTask(id); return; }
    if (e.target.closest('[data-act="edit"]')) { openTaskSheet(findTask(id)); }
  });

  const openAdd = () => { haptic(8); openTaskSheet(null); };
  $("#addTaskBtn").addEventListener("click", openAdd);
  $("#emptyAddBtn").addEventListener("click", openAdd);

  $("#sheetCloseBtn").addEventListener("click", closeTaskSheet);
  $("#sheetCancelBtn").addEventListener("click", closeTaskSheet);
  $("#sheetBackdrop").addEventListener("click", closeTaskSheet);
  $("#repeatSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-repeat]");
    if (!b) return;
    sheetRepeat = b.dataset.repeat === "daily" ? "daily" : "once";
    updateRepeatUI();
    haptic(7);
  });
  $("#taskTitle").addEventListener("input", (e) => {
    $("#titleCount").textContent = String(e.target.value.length);
    e.target.classList.remove("invalid");
    setSheetError("");
  });
  $("#taskDate").addEventListener("change", () => { $("#taskDate").classList.remove("invalid"); setSheetError(""); });
  $("#taskTime").addEventListener("change", () => { $("#taskTime").classList.remove("invalid"); setSheetError(""); });
  $("#taskForm").addEventListener("submit", submitTaskForm);

  renderTasks();
  renderWater();
  updateNextChip();
}
