/* ═══════════════════════════════════════════════════════════
   Ace — on-device gesture recognition (MediaPipe Tasks Vision)
   Turns a webcam stream into three reactions:
     • Open palm held steady  → high five
     • Open palm waved        → wave
     • Index + thumb extended → shoot (finger gun)
   Everything runs in the WebView. No frames leave the device.
   ═══════════════════════════════════════════════════════════ */

const WASM_BASE = new URL("./vendor/mediapipe/", import.meta.url).href;
const MODEL_URL = new URL("./models/gesture_recognizer.task", import.meta.url).href;

const RAW_LABELS = {
  Open_Palm: "Open palm",
  Closed_Fist: "Fist",
  Victory: "Victory",
  Pointing_Up: "Pointing up",
  Thumb_Up: "Thumbs up",
  Thumb_Down: "Thumbs down",
  ILoveYou: "I love you",
  None: "Hand detected",
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export class GestureEngine {
  constructor() {
    this.vision = null;
    this.recognizer = null;
    this.loading = null;
    this.running = false;
    this.video = null;
    this.canvas = null;
    this.ctx = null;
    this._session = 0;
    this._raf = 0;
    this._lastTs = 0;
    this._lastVideoTime = -1;
    this.handlers = {};
    this._resetTracking();
  }

  get isReady() {
    return !!this.recognizer;
  }

  /** Load the WASM runtime + gesture model. Reports "Loading Ace's eyes… 42%". */
  async load(onProgress) {
    if (this.recognizer) return;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      onProgress?.("Waking up Ace's eyes…", 0);
      const vision = await import("./vendor/mediapipe/vision_bundle.mjs");
      this.vision = vision;

      // Fetch the model with progress so the wait feels alive.
      const resp = await fetch(MODEL_URL);
      if (!resp.ok) throw new Error("Could not load the gesture model (" + resp.status + ")");
      const total = Number(resp.headers.get("content-length")) || 8373440;
      let buffer;
      if (resp.body && resp.body.getReader) {
        const reader = resp.body.getReader();
        const chunks = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          onProgress?.(`Loading Ace's eyes… ${Math.min(99, Math.round((received / total) * 100))}%`, received / total);
        }
        buffer = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) {
          buffer.set(chunk, offset);
          offset += chunk.length;
        }
      } else {
        buffer = new Uint8Array(await resp.arrayBuffer());
      }

      onProgress?.("Teaching Ace to see hands…", 1);
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_BASE);

      const makeOptions = (delegate) => ({
        baseOptions: { modelAssetBuffer: buffer.slice(), delegate },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });

      let recognizer = null;
      try {
        recognizer = await vision.GestureRecognizer.createFromOptions(fileset, makeOptions("GPU"));
      } catch (gpuError) {
        console.warn("Ace: GPU gesture delegate unavailable, using CPU.", gpuError);
        recognizer = await vision.GestureRecognizer.createFromOptions(fileset, makeOptions("CPU"));
      }
      this.recognizer = recognizer;
      this.delegate = "GPU/CPU";
    })();

    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  /** Begin reading frames from a playing <video>. */
  start(video, canvas, handlers = {}) {
    this.stop();
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.handlers = handlers;
    this._resetTracking();
    this._session += 1;
    const session = this._session;
    this.running = true;
    this._lastTs = 0;
    this._lastVideoTime = -1;

    const tick = () => {
      if (!this.running || session !== this._session) return;
      const v = this.video;
      if (v && v.readyState >= 2 && v.videoWidth > 0) {
        const now = performance.now();
        // Skip duplicate frames and cap inference to ~24 fps to keep the UI buttery.
        if (v.currentTime !== this._lastVideoTime && now - this._lastTs >= 34) {
          this._lastVideoTime = v.currentTime;
          this._lastTs = now;
          let result = null;
          try {
            result = this.recognizer.recognizeForVideo(v, now);
          } catch (err) {
            console.warn("Ace: gesture frame failed", err);
          }
          if (result) this._process(result, now);
        }
      }
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  stop() {
    this._session += 1;
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._resetTracking();
    if (this.ctx && this.canvas) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  _resetTracking(hard = true) {
    // Continuous palm episode
    this.palmEpisode = false;
    this.palmSince = 0;
    this.palmMinX = 1;
    this.palmMaxX = 0;
    this.palmSamples = [];
    this.palmFired = false;
    this.lastPalmAt = 0;
    // Finger gun
    this.gunSince = 0;
    this.gunFired = false;
    this.lastGunAt = 0;
    // Shared
    this.lastHandAt = 0;
    this.lastFireAt = 0;
    this.lastStateLabel = "";
    this.lastStateAt = 0;
    if (hard) {
      this.palmEpisode = false;
      this._lastResult = null;
    }
  }

  _process(result, now) {
    const lm = result.landmarks && result.landmarks[0];
    const hasHand = !!(lm && lm.length >= 21);

    if (this.ctx) this._draw(result, lm, hasHand);

    if (!hasHand) {
      // Allow tiny detection flickers before ending an episode.
      if (now - this.lastHandAt > 320) {
        this._resetTracking(false);
        this._emitState(false, "", "", now);
      }
      return;
    }
    this.lastHandAt = now;

    const cats = (result.gestures && result.gestures[0]) || [];
    let rawName = "None";
    let score = 0;
    if (cats.length) {
      const best = cats.reduce((a, b) => (b.score > a.score ? b : a), cats[0]);
      rawName = best.categoryName || best.category_name || "None";
      score = Number(best.score) || 0;
    }

    const pose = this._fingerPose(lm);
    let label = RAW_LABELS[rawName] || "Hand detected";
    let gesture = "none";

    if (pose.fingerGun) {
      label = "Finger gun";
      gesture = "shoot";
    } else if (pose.openPalm) {
      label = "Open palm";
      gesture = "open_palm";
    } else if (rawName === "Open_Palm" && score >= 0.5) {
      label = "Open palm";
      gesture = "open_palm";
    }

    // ── Finger gun: hold ~200 ms ───────────────────────────────
    if (gesture === "shoot") {
      this.lastGunAt = now;
      if (!this.gunSince) this.gunSince = now;
      if (!this.gunFired && now - this.gunSince >= 200 && now - this.lastFireAt > 1200) {
        this.gunFired = true;
        this._fire("shoot", label, now);
      }
    } else {
      if (now - this.lastGunAt > 260) {
        this.gunSince = 0;
        this.gunFired = false;
      }
    }

    // ── Open palm: still = high five, side-to-side = wave ──────
    if (gesture === "open_palm") {
      const palmCX = (lm[0].x + lm[9].x) / 2;
      const palmCY = (lm[0].y + lm[9].y) / 2;
      const palmSize = dist(lm[0], lm[9]);
      if (now - this.lastPalmAt > 300) {
        // A fresh palm episode (first frame, or after a gap)
        this.palmSamples = [];
        this.palmEpisode = true;
        this.palmSince = now;
        this.palmFired = false;
        this.palmMinX = palmCX;
        this.palmMaxX = palmCX;
      }
      this.lastPalmAt = now;

      if (palmSize > 0.035 && palmCY > 0.06 && palmCY < 0.92) {
        if (!this.palmEpisode) {
          this.palmEpisode = true;
          this.palmSince = now;
          this.palmFired = false;
          this.palmMinX = palmCX;
          this.palmMaxX = palmCX;
        }
        this.palmMinX = Math.min(this.palmMinX, palmCX);
        this.palmMaxX = Math.max(this.palmMaxX, palmCX);
        this.palmSamples.push({ t: now, x: palmCX });
        while (this.palmSamples.length && now - this.palmSamples[0].t > 1150) this.palmSamples.shift();

        const range = this._recentRange(now, 1000);
        const reversals = this._countReversals(0.038);
        const everRange = this.palmMaxX - this.palmMinX;

        // Waving: a clear side-to-side swing with at least one direction change.
        if (!this.palmFired && range >= 0.105 && reversals >= 1 && now - this.palmSince >= 230 && now - this.lastFireAt > 1400) {
          this.palmFired = true;
          this._fire("wave", "Waving", now);
        }
        // High five: an open palm held still for about half a second.
        else if (!this.palmFired && now - this.palmSince >= 520 && everRange < 0.07 && now - this.lastFireAt > 1200) {
          this.palmFired = true;
          this._fire("highfive", "Open palm", now);
        }
      }
    } else {
      if (now - this.lastPalmAt > 320) {
        this.palmEpisode = false;
        this.palmSamples = [];
        this.palmFired = false;
      }
    }

    this._emitState(true, label, gesture, now);
  }

  _fingerPose(lm) {
    const w = lm[0];
    const palm = Math.max(dist(lm[0], lm[9]), 0.025);
    // A finger counts as extended when its tip is clearly further from the wrist and MCP than its PIP joint.
    const ext = (tip, pip, mcp) =>
      dist(lm[tip], w) > dist(lm[pip], w) * 1.085 &&
      dist(lm[tip], lm[mcp]) > dist(lm[pip], lm[mcp]) * 1.3;

    const index = ext(8, 6, 5);
    const middle = ext(12, 10, 9);
    const ring = ext(16, 14, 13);
    const pinky = ext(20, 18, 17);
    // Thumb out: its tip sits well away from the pinky side of the palm.
    const thumbOut = dist(lm[4], lm[17]) > palm * 1.08 && dist(lm[4], lm[5]) > palm * 0.78;
    const curled = (t) => !t;

    const fingerGun = index && curled(middle) && curled(ring) && curled(pinky) && thumbOut;
    const openPalm = index && middle && ring && pinky && thumbOut;
    return { fingerGun, openPalm, thumbOut, index, middle, ring, pinky };
  }

  _recentRange(now, ms) {
    let min = 1, max = 0;
    for (const s of this.palmSamples) {
      if (now - s.t <= ms) {
        if (s.x < min) min = s.x;
        if (s.x > max) max = s.x;
      }
    }
    return max >= min ? max - min : 0;
  }

  // Count meaningful direction changes (ignoring tiny jitter).
  _countReversals(threshold) {
    const s = this.palmSamples;
    if (s.length < 3) return 0;
    let dir = 0;
    let anchor = s[0].x;
    let reversals = 0;
    for (let i = 1; i < s.length; i++) {
      const d = s[i].x - anchor;
      if (dir === 0) {
        if (Math.abs(d) >= threshold) {
          dir = Math.sign(d);
          anchor = s[i].x;
        }
      } else if (Math.sign(d) !== dir && Math.abs(d) >= threshold) {
        reversals += 1;
        dir = -dir;
        anchor = s[i].x;
      } else if (Math.sign(d) === dir && Math.abs(d) > Math.abs(s[i - 1].x - anchor)) {
        anchor = s[i].x;
      }
    }
    return reversals;
  }

  _fire(gesture, label, now) {
    this.lastFireAt = now;
    try {
      this.handlers.onGesture?.({ gesture, label });
    } catch (e) {
      console.warn("Ace: gesture handler error", e);
    }
  }

  _emitState(hasHand, label, gesture, now) {
    const stateKey = hasHand ? label : "";
    if (stateKey !== this.lastStateLabel || now - this.lastStateAt > 250) {
      this.lastStateLabel = stateKey;
      this.lastStateAt = now;
      try {
        this.handlers.onState?.({ hasHand, label, gesture });
      } catch (e) {
        /* ignore */
      }
    }
  }

  _draw(result, lm, hasHand) {
    const video = this.video;
    const canvas = this.canvas;
    const ctx = this.ctx;
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 480;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    // The canvas IS the preview: painting the mirrored camera frame and the
    // landmark overlay into one layer avoids transparent-canvas-over-video
    // compositing glitches in some WebViews. CSS flips the canvas horizontally.
    if (video.videoWidth > 0 && video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, w, h);
    } else {
      ctx.fillStyle = "#0a0c12";
      ctx.fillRect(0, 0, w, h);
    }
    if (!hasHand) return;

    const connections = (this.vision && this.vision.GestureRecognizer && this.vision.GestureRecognizer.HAND_CONNECTIONS) || [];
    const scale = Math.max(1, w / 640);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.6 * scale;
    ctx.strokeStyle = "rgba(255, 186, 92, 0.82)";
    ctx.beginPath();
    for (const c of connections) {
      const a = Array.isArray(c) ? lm[c[0]] : lm[c.start];
      const b = Array.isArray(c) ? lm[c[1]] : lm[c.end];
      if (!a || !b) continue;
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
    }
    ctx.stroke();

    // A soft glow behind the joint dots.
    ctx.fillStyle = "rgba(255, 186, 92, 0.25)";
    for (const p of lm) {
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 6.5 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#fff7e8";
    for (const p of lm) {
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 3.2 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    // Highlight the wrist and index fingertip.
    ctx.fillStyle = "#ffb454";
    for (const i of [0, 8]) {
      ctx.beginPath();
      ctx.arc(lm[i].x * w, lm[i].y * h, 4.6 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
