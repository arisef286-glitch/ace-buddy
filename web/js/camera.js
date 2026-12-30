/* ═══════════════════════════════════════════════════════════
   Ace — Gesture Cam UI and camera lifecycle
   ═══════════════════════════════════════════════════════════ */
import { $, hasNative, bridgeCall, registerNativeWaiter, pick, haptic, toast } from "./core.js";
import { runAction } from "./animations.js";
import { GestureEngine } from "../gesture.js";

const el = {};
const cam = {
  token: 0,
  active: false,
  starting: false,
  desired: false,
  resumeOnVisible: false,
  stream: null,
  engine: null,
  lastGestureAt: 0,
};

const GESTURE_LINES = {
  highfive: ["High five! ✋ Right back at you!", "Yeah! Up top! ✋", "High five! I saw that!"],
  wave: ["Hey there! 👋 I see you waving!", "Hi! 👋 So nice to see you!", "Hello, friend! 👋"],
  shoot: ["Bang! 🔫 Gotcha!", "Pew pew! Direct hit! 🔫", "Nice shot! Right on target!"],
};

function makeErr(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

/* ───────────── UI state helpers ───────────── */
function setPill(text, cls) {
  if (!el.state) return;
  el.state.textContent = text;
  el.state.className = "mini-status " + cls;
}

function showIdle(title, text, buttonLabel = "Start camera", showSettings = false, pillText = "Off", pillClass = "state-off") {
  if (!el.view) return;
  el.view.classList.remove("is-live");
  el.idle.hidden = false;
  el.idleTitle.textContent = title;
  el.idleText.textContent = text;
  el.startLabel.textContent = buttonLabel;
  el.startBtn.disabled = false;
  el.settingsBtn.hidden = !showSettings;
  el.loading.hidden = true;
  el.guides.hidden = true;
  el.detected.hidden = true;
  el.hint.hidden = true;
  el.stopBtn.hidden = true;
  setPill(pillText, pillClass);
}

function showLoading(text) {
  el.idle.hidden = true;
  el.guides.hidden = true;
  el.detected.hidden = true;
  el.hint.hidden = true;
  el.loading.hidden = false;
  el.loadingText.textContent = text;
  el.stopBtn.hidden = false;
}

function showLive() {
  el.view.classList.add("is-live");
  el.idle.hidden = true;
  el.loading.hidden = true;
  el.guides.hidden = false;
  el.detected.hidden = true;
  el.hint.hidden = false;
  el.hint.textContent = "Show your palm or a finger gun";
  el.stopBtn.hidden = false;
  el.startBtn.disabled = false;
  setPill("Live", "state-live");
}

function stopStream(stream) {
  try {
    stream.getTracks().forEach((t) => t.stop());
  } catch {
    /* ignore */
  }
}

/* ───────────── Native camera permission ───────────── */
function requestNativeCamera() {
  if (!hasNative() || typeof window.AceNative.requestCameraPermission !== "function") {
    return Promise.resolve("granted");
  }
  const current = bridgeCall("getCameraPermission");
  if (current === "granted") return Promise.resolve("granted");
  const res = bridgeCall("requestCameraPermission");
  if (res === "granted") return Promise.resolve("granted");
  if (res !== "requested") return Promise.resolve("blocked");
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      resolve(v === true || v === "granted" ? "granted" : "blocked");
    };
    registerNativeWaiter("camera", finish);
    setTimeout(() => finish("timeout"), 60000);
  });
}

/* ───────────── Engine callbacks ───────────── */
function handleHandState(st) {
  if (!cam.active) return;
  if (st.hasHand) {
    el.detected.hidden = false;
    el.detectedText.textContent = st.label || "Hand detected";
    el.hint.hidden = true;
  } else {
    el.detected.hidden = true;
    el.hint.hidden = false;
  }
}

function handleGesture({ gesture, label }) {
  if (!cam.active) return;
  const now = performance.now();
  if (now - cam.lastGestureAt < 900) return;
  const action = gesture === "highfive" ? "highfive" : gesture === "wave" ? "wave" : gesture === "shoot" ? "shoot" : null;
  if (!action) return;
  cam.lastGestureAt = now;
  haptic(16);
  const lines = GESTURE_LINES[action];
  runAction(action, { fromGesture: true, bubble: pick(lines), force: true, hapticMs: 14 });
}

/* ───────────── Start / stop ───────────── */
export async function startCamera() {
  if (cam.starting || cam.active) return;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    showIdle("Camera not available", "This device or browser doesn't offer camera access to Ace.", "Try again", false, "Unavailable", "state-error");
    return;
  }

  cam.starting = true;
  cam.desired = true;
  cam.resumeOnVisible = false;
  const myToken = ++cam.token;
  setPill("Starting", "state-busy");
  showLoading("Allow camera access…");

  try {
    const perm = await requestNativeCamera();
    if (myToken !== cam.token) return;
    if (perm !== "granted") throw makeErr("blocked");

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 24, max: 30 },
      },
    });
    if (myToken !== cam.token) {
      stopStream(stream);
      return;
    }
    cam.stream = stream;
    el.video.srcObject = stream;
    try { await el.video.play(); } catch { /* autoplay is allowed (muted + playsinline) */ }
    if (myToken !== cam.token) return;

    // Load Ace's "eyes" first; the canvas preview appears as soon as tracking starts.
    showLoading("Waking up Ace's eyes…");

    if (!cam.engine) cam.engine = new GestureEngine();
    await cam.engine.load((text) => {
      if (myToken === cam.token) el.loadingText.textContent = text;
    });
    if (myToken !== cam.token) return;

    cam.engine.start(el.video, el.canvas, { onGesture: handleGesture, onState: handleHandState });
    cam.active = true;
    cam.starting = false;
    cam.desired = true;
    showLive();
    window.dispatchEvent(new CustomEvent("ace:camera-changed"));
  } catch (err) {
    if (myToken !== cam.token) return;
    cam.starting = false;
    cam.active = false;
    cam.desired = false;
    if (cam.engine) cam.engine.stop();
    if (cam.stream) {
      stopStream(cam.stream);
      cam.stream = null;
    }
    el.video.srcObject = null;
    el.view.classList.remove("is-live");

    const name = err && err.name;
    const code = err && err.code;
    console.warn("Ace: camera start failed", err);
    if (code === "blocked" || name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
      showIdle("Camera access is off", "Allow camera access for Ace in settings, then tap Try again.", "Try again", true, "Blocked", "state-error");
    } else if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
      showIdle("No front camera found", "Ace couldn't find a camera it can use on this device.", "Try again", false, "No camera", "state-error");
    } else if (name === "NotReadableError" || name === "TrackStartError") {
      showIdle("Camera is busy", "Another app seems to be using the camera. Close it and tap Try again.", "Try again", false, "Busy", "state-error");
    } else {
      showIdle("Camera couldn't start", "Something got in the way. Tap Try again to give it another shot.", "Try again", false, "Error", "state-error");
    }
    window.dispatchEvent(new CustomEvent("ace:camera-changed"));
  }
}

export function stopCamera(opts = {}) {
  const wasActive = cam.active || cam.starting || !!cam.stream;
  cam.token += 1;
  cam.starting = false;
  cam.active = false;
  cam.desired = false;
  if (!opts.keepResume) cam.resumeOnVisible = false;
  if (cam.engine) cam.engine.stop();
  if (cam.stream) {
    stopStream(cam.stream);
    cam.stream = null;
  }
  if (el.video) el.video.srcObject = null;
  if (!opts.silent && wasActive) {
    showIdle("Let Ace see your hand", "Point the camera at yourself and try a gesture.", "Start camera", false, "Off", "state-off");
    window.dispatchEvent(new CustomEvent("ace:camera-changed"));
  }
}

export function pauseCameraForBackground() {
  if (cam.active || cam.starting) {
    cam.resumeOnVisible = true;
    stopCamera({ silent: true, keepResume: true });
    cam.resumeOnVisible = true;
  }
}

export function resumeCameraIfNeeded() {
  if (cam.resumeOnVisible) {
    cam.resumeOnVisible = false;
    startCamera();
  }
}

export function initCamera() {
  el.view = $("#camView");
  el.video = $("#camVideo");
  el.canvas = $("#camCanvas");
  el.idle = $("#camIdle");
  el.idleTitle = $("#camIdleTitle");
  el.idleText = $("#camIdleText");
  el.startBtn = $("#camStartBtn");
  el.startLabel = $("#camStartLabel");
  el.settingsBtn = $("#camSettingsBtn");
  el.guides = $("#camGuides");
  el.loading = $("#camLoading");
  el.loadingText = $("#camLoadingText");
  el.detected = $("#camDetected");
  el.detectedText = $("#camDetectedText");
  el.hint = $("#camHint");
  el.stopBtn = $("#camStopBtn");
  el.state = $("#camState");

  el.startBtn.addEventListener("click", () => {
    haptic(10);
    startCamera();
  });
  el.stopBtn.addEventListener("click", () => {
    if (cam.starting && !cam.active) {
      // Cancel while permission/model is still loading.
      stopCamera({ silent: false });
      toast("Camera cancelled.");
    } else {
      stopCamera({ silent: false });
      toast("Camera off.");
    }
    haptic(10);
    window.dispatchEvent(new CustomEvent("ace:camera-changed"));
  });
  el.settingsBtn.addEventListener("click", () => {
    if (hasNative() && typeof window.AceNative.openAppSettings === "function") {
      bridgeCall("openAppSettings");
    } else {
      toast("Allow camera access in your browser's site settings.");
    }
  });

  showIdle("Let Ace see your hand", "Point the camera at yourself and try a gesture.", "Start camera", false, "Off", "state-off");
}
