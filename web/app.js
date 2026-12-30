/* ═══════════════════════════════════════════════════════════
   Ace — app shell: tabs, clock, greetings, permissions, init
   ═══════════════════════════════════════════════════════════ */
import {
  $, $$, state, saveState, hasNative, bridgeCall, resolveNativeWaiter,
  registerNativeWaiter, getPeriod, toast, haptic, speakText, stopSpeaking,
  bindPressFeedback, ensureToday, pad2,
} from "./js/core.js";
import {
  preloadFrames, playIdle, runAction, runGreeting, setIdleBrandSub,
  showBubble, showDefaultBubble,
} from "./js/animations.js";
import {
  initReminders, renderTasks, renderWater, updateNextChip, syncAllToNative,
  remindersTick, rescheduleAllNative, isTaskSheetOpen, closeTaskSheet, refreshWaterNextFromNative,
} from "./js/reminders.js";
import {
  initCamera, stopCamera, pauseCameraForBackground, resumeCameraIfNeeded,
} from "./js/camera.js";
import { initChat, onChatTabShown } from "./js/chat.js";

let activeTab = "home";
let lastPeriod = getPeriod();
let notifyBlocked = false;
let lastNotifyKnown = null;
let lastExactKnown = null;

/* ═══════════════════════ TABS ═══════════════════════ */
function switchTab(tab, opts = {}) {
  const valid = ["home", "chat", "remind", "settings"].includes(tab) ? tab : "home";
  if (valid !== "home" && activeTab === "home") stopCamera();

  activeTab = valid;
  $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.dataset.panel === valid));
  $$(".nav-btn").forEach((b) => {
    const on = b.dataset.tab === valid;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  document.body.classList.toggle("tab-chat-open", valid === "chat");
  onChatTabShown(valid === "chat");

  if (opts.scroll !== false) {
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { window.scrollTo(0, 0); }
  }
  if (valid === "settings") refreshPermissionsUI();
  if (valid === "remind") { ensureToday(); renderWater(); updateNextChip(); }
}

/* ═══════════════════════ CLOCK ═══════════════════════ */
function updateClock(now = new Date()) {
  const h = now.getHours();
  const hr = h % 12 === 0 ? 12 : h % 12;
  const big = $("#clockBig");
  const ap = $("#clockAmPm");
  if (big) big.textContent = `${hr}:${pad2(now.getMinutes())}`;
  if (ap) ap.textContent = h >= 12 ? "PM" : "AM";
}

/* ═══════════════════════ GREETINGS ═══════════════════════ */
function doGreetingNow() {
  const period = getPeriod();
  lastPeriod = period;
  state.lastGreetingPeriod = period;
  saveState();
  runGreeting(period);
}

function checkTimePeriod(now = new Date()) {
  const period = getPeriod(now);
  if (period !== lastPeriod) {
    lastPeriod = period;
    if (state.settings.greetings) doGreetingNow();
    else setIdleBrandSub(period);
  }
}

/* ═══════════════════════ PERMISSIONS & SETTINGS UI ═══════════════════════ */
function setSwitch(sel, value) {
  const el = $(sel);
  if (el) el.setAttribute("aria-checked", String(!!value));
}

function refreshPermissionsUI() {
  const notifyText = $("#notifyStatusText");
  const notifyBtn = $("#notifyActionBtn");
  const exactText = $("#exactStatusText");
  const exactBtn = $("#exactActionBtn");
  const camText = $("#cameraStatusText");
  const banner = $("#notifyBanner");
  const bannerBtn = $("#notifyBannerBtn");
  const bellDot = $("#bellDot");

  if (!hasNative()) {
    notifyText.textContent = "Available in the Ace Android app.";
    notifyBtn.disabled = true;
    notifyBtn.textContent = "Enable";
    exactText.textContent = "Available in the Ace Android app.";
    exactBtn.disabled = true;
    exactBtn.textContent = "Allow";
    camText.textContent = "Only used while Gesture Cam is on.";
    banner.hidden = true;
    bellDot.hidden = true;
    return;
  }

  const granted = bridgeCall("getNotificationPermission") === "granted";
  if (granted) notifyBlocked = false;
  if (granted && lastNotifyKnown === false) {
    // The user just allowed notifications in system settings — refresh the native schedule.
    syncAllToNative();
    renderWater();
    updateNextChip();
    toast("Notifications are on. Ace can reach you now.", "good");
  }
  lastNotifyKnown = granted;

  notifyText.textContent = granted
    ? "Allowed — Ace can send your reminders."
    : notifyBlocked
      ? "Off — allow Ace in notification settings."
      : "Off — turn on so Ace can reach you.";
  notifyBtn.disabled = granted;
  notifyBtn.textContent = notifyBlocked ? "Settings" : "Enable";
  banner.hidden = granted;
  bellDot.hidden = granted;
  if (!granted) bannerBtn.textContent = notifyBlocked ? "Settings" : "Allow";

  const exact = !!bridgeCall("canScheduleExact");
  if (exact && lastExactKnown === false) {
    rescheduleAllNative();
    toast("Exact timing is on. Reminders rescheduled.", "good");
  }
  lastExactKnown = exact;
  exactText.textContent = exact
    ? "On — reminders fire right on time."
    : "Approximate — allow for exact timing.";
  exactBtn.disabled = exact;
  exactBtn.textContent = "Allow";

  const camAllowed = bridgeCall("getCameraPermission") === "granted";
  camText.textContent = camAllowed
    ? "Allowed — ready for gestures on the Home tab."
    : "Only used while Gesture Cam is on.";
}

function renderSettings() {
  setSwitch("#voiceToggle", state.settings.voice);
  setSwitch("#greetToggle", state.settings.greetings);
  setSwitch("#hapticToggle", state.settings.haptics);
  refreshPermissionsUI();
}

function requestNotifications() {
  if (!hasNative()) {
    toast("Notifications are available in the Ace Android app.");
    return Promise.resolve(false);
  }
  if (bridgeCall("getNotificationPermission") === "granted") {
    notifyBlocked = false;
    refreshPermissionsUI();
    return Promise.resolve(true);
  }
  if (notifyBlocked) {
    bridgeCall("openNotificationSettings");
    return Promise.resolve(false);
  }
  const res = bridgeCall("requestNotificationPermission");
  if (res === "granted") {
    refreshPermissionsUI();
    return Promise.resolve(true);
  }
  if (res !== "requested") return Promise.resolve(false);

  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      const ok = !!value;
      if (!ok) {
        notifyBlocked = true;
        toast("Notifications are off. Tap the banner or Settings to allow them.", "warn");
      }
      refreshPermissionsUI();
      resolve(ok);
    };
    registerNativeWaiter("notifications", finish);
    setTimeout(() => finish(false), 60000);
  });
}

function onNotifyAction() {
  haptic(8);
  if (hasNative() && bridgeCall("getNotificationPermission") === "granted") {
    bridgeCall("openNotificationSettings");
    return;
  }
  requestNotifications();
}

function onExactAction() {
  haptic(8);
  if (!hasNative()) return;
  bridgeCall("openExactAlarmSettings");
  toast("Turn on Alarms & reminders for Ace, then come back.", "warn");
}

/* ═══════════════════════ SETTINGS BINDINGS ═══════════════════════ */
function bindSettings() {
  $("#voiceToggle").addEventListener("click", () => {
    state.settings.voice = !state.settings.voice;
    saveState();
    renderSettings();
    if (state.settings.voice) {
      haptic(10);
      sayAndBubble("Hi! I'm Ace, your pocket buddy.", "Testing, testing — can you hear me?");
      toast("Voice on.");
    } else {
      stopSpeaking();
      haptic(8);
      toast("Voice off.");
    }
  });

  $("#greetToggle").addEventListener("click", () => {
    state.settings.greetings = !state.settings.greetings;
    saveState();
    renderSettings();
    haptic(10);
    if (state.settings.greetings) {
      doGreetingNow();
      toast("Time greetings on.");
    } else {
      stopSpeaking();
      const sub = $("#brandSub");
      if (sub) sub.textContent = "Your pocket buddy";
      showBubble("Okay, I'll keep quiet when the time changes.", { bump: true });
      toast("Time greetings off.");
    }
  });

  $("#hapticToggle").addEventListener("click", () => {
    state.settings.haptics = !state.settings.haptics;
    saveState();
    renderSettings();
    if (state.settings.haptics) haptic(16);
    toast(state.settings.haptics ? "Haptics on." : "Haptics off.");
  });

  $("#testVoiceBtn").addEventListener("click", () => {
    if (!state.settings.voice) {
      toast("Turn Voice on first.", "warn");
      return;
    }
    haptic(8);
    sayAndBubble(
      "Hi! I'm Ace, your pocket buddy. I'll remind you to drink water, remember your work, and cheer you on.",
      "Testing, testing — can you hear me?"
    );
  });

  $("#replayGreetBtn").addEventListener("click", () => {
    haptic(8);
    doGreetingNow();
  });
}

function sayAndBubble(speech, bubble) {
  showBubble(bubble, { bump: true });
  speakText(speech);
}

/* ═══════════════════════ NATIVE CALLBACKS ═══════════════════════ */
window.__aceNativeCallback = (type, value) => {
  if (type === "camera") {
    resolveNativeWaiter("camera", !!value);
    refreshPermissionsUI();
  } else if (type === "notifications") {
    const ok = !!value;
    if (!ok) notifyBlocked = true;
    resolveNativeWaiter("notifications", ok);
    refreshPermissionsUI();
  }
};

window.aceOpenTab = (tab) => {
  if (tab === "remind" || tab === "settings" || tab === "home" || tab === "chat") {
    switchTab(tab, { scroll: true });
  }
};

window.aceHandleBack = () => {
  if (isTaskSheetOpen()) {
    closeTaskSheet();
    return true;
  }
  if (activeTab !== "home") {
    switchTab("home");
    return true;
  }
  return false;
};

/* ═══════════════════════ BINDINGS ═══════════════════════ */
function bindShell() {
  $$(".nav-btn").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.tab !== activeTab) {
      haptic(8);
      switchTab(b.dataset.tab);
    }
  }));

  $("#bellBtn").addEventListener("click", () => {
    haptic(8);
    switchTab("settings");
  });

  $("#nextChip").addEventListener("click", () => {
    haptic(8);
    switchTab("remind");
  });

  $("#notifyBannerBtn").addEventListener("click", onNotifyAction);
  $("#notifyActionBtn").addEventListener("click", onNotifyAction);
  $("#exactActionBtn").addEventListener("click", onExactAction);

  $$("#moveGrid .move-btn, .quick-row .quick-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (activeTab !== "home") switchTab("home", { scroll: false });
      runAction(btn.dataset.action);
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isTaskSheetOpen()) closeTaskSheet();
  });

  window.addEventListener("ace:camera-changed", () => {
    refreshPermissionsUI();
  });
}

function onVisibilityChange() {
  if (document.hidden) {
    pauseCameraForBackground();
  } else {
    resumeCameraIfNeeded();
    refreshPermissionsUI();
    remindersTick();
  }
}

/* ═══════════════════════ BOOT ═══════════════════════ */
function boot() {
  ensureToday();
  initReminders();
  initCamera();
  initChat();
  renderSettings();
  bindShell();
  bindSettings();
  bindPressFeedback();

  // Ace's brain may flip settings from chat ("turn voice off") — keep the switches in sync.
  window.addEventListener("ace:settings-changed", () => {
    renderSettings();
    if (!state.settings.voice) stopSpeaking();
  });

  // If Ace was opened from a notification, jump straight to the right tab.
  const launchTab = bridgeCall("getLaunchTab");
  if (launchTab === "remind" || launchTab === "settings") {
    switchTab(launchTab, { scroll: false });
  }

  syncAllToNative();
  renderTasks();
  renderWater();
  updateNextChip();
  updateClock();

  playIdle(true);
  preloadFrames();

  // Say the right thing for the time of day shortly after launch.
  setTimeout(() => {
    if (state.settings.greetings) {
      doGreetingNow();
    } else {
      setIdleBrandSub();
      const sub = $("#brandSub");
      if (sub) sub.textContent = "Your pocket buddy";
      playIdle(true);
      showDefaultBubble();
    }
  }, 650);

  // Ask for notification permission once, after the greeting has landed.
  setTimeout(() => {
    if (hasNative() && !state.settings.notifyAsked) {
      state.settings.notifyAsked = true;
      saveState();
      requestNotifications();
    }
  }, 2700);

  lastPeriod = getPeriod();
  setInterval(() => {
    const now = new Date();
    updateClock(now);
    checkTimePeriod(now);
    remindersTick();
  }, 10000);

  document.addEventListener("visibilitychange", onVisibilityChange);
  // Wake up from the Android back button / focus changes with fresh permission state.
  window.addEventListener("focus", () => {
    if (!document.hidden) refreshPermissionsUI();
  });
}

boot();
