import { $, AppState, showToast } from "./state.js";

const CAM_SENS_KEY = "veloreflex_cam_sens_v1";
const CAM_W = 32;
const CAM_H = 24;
const CAM_PIXELS = CAM_W * CAM_H;

export const AudioEngine = {
  /** @type {AudioContext | null} */
  ctx: null,
  /** @type {OscillatorNode | null} */
  keepAwakeOsc: null,
  /** @type {GainNode | null} */
  keepAwakeGain: null,

  init() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (AudioCtx) {
        try {
          this.ctx = new AudioCtx({ latencyHint: "interactive" });
        } catch (_) {
          this.ctx = new AudioCtx();
        }
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  },

  /**
   * Maintient le fil audio/timers actif sur Android Chrome en Mode Perf
   * @param {boolean} active
   */
  setLowLatencyLock(active) {
    if (!active) {
      if (this.keepAwakeOsc) {
        try {
          this.keepAwakeOsc.stop();
          this.keepAwakeOsc.disconnect();
        } catch (_) {}
        this.keepAwakeOsc = null;
      }
      if (this.keepAwakeGain) {
        try {
          this.keepAwakeGain.disconnect();
        } catch (_) {}
        this.keepAwakeGain = null;
      }
      return;
    }

    this.init();
    if (!this.ctx || this.keepAwakeOsc) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.frequency.setValueAtTime(20, this.ctx.currentTime);
      gain.gain.setValueAtTime(0.00001, this.ctx.currentTime);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      this.keepAwakeOsc = osc;
      this.keepAwakeGain = gain;
    } catch (_) {}
  },

  /**
   * @param {number} freq
   * @param {number} [duration]
   * @param {OscillatorType} [type]
   * @param {number} [vol]
   */
  tone(freq, duration = 0.1, type = "sine", vol = 0.25) {
    if (!this.ctx) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      gain.gain.setValueAtTime(vol, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        this.ctx.currentTime + duration,
      );
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    } catch (_) {}
  },

  hit() {
    this.tone(880, 0.07, "triangle", 0.3);
  },
  hitBlue() {
    this.tone(1046, 0.07, "triangle", 0.3);
  },
  misclick() {
    this.tone(110, 0.09, "sine", 0.22);
  },
  ruleSwitch() {
    this.tone(740, 0.11, "square", 0.22);
    setTimeout(() => this.tone(988, 0.16, "square", 0.24), 120);
  },
  error() {
    this.tone(160, 0.22, "sawtooth", 0.3);
    setTimeout(() => this.tone(120, 0.18, "sawtooth", 0.25), 90);
  },
  alarm() {
    this.tone(720, 0.14, "sawtooth", 0.32);
    setTimeout(() => this.tone(540, 0.14, "sawtooth", 0.32), 160);
    setTimeout(() => this.tone(720, 0.16, "sawtooth", 0.32), 320);
  },
  tick() {
    this.tone(520, 0.07, "sine", 0.2);
  },
  go() {
    this.tone(1100, 0.24, "triangle", 0.35);
  },
  inhibitOk() {
    this.tone(660, 0.06, "sine", 0.12);
  },
  miss() {
    this.tone(240, 0.12, "sine", 0.18);
  },
  /** @param {number} index */
  simonNote(index) {
    const notes = [330, 440, 554, 659, 784, 880, 988, 1046];
    this.tone(notes[index % notes.length], 0.22, "sine", 0.28);
  },
  finish() {
    this.tone(523, 0.12, "triangle", 0.25);
    setTimeout(() => this.tone(659, 0.12, "triangle", 0.25), 110);
    setTimeout(() => this.tone(784, 0.14, "triangle", 0.25), 220);
    setTimeout(() => this.tone(1046, 0.35, "triangle", 0.3), 340);
  },
};

/** @param {number | number[]} pattern */
export function triggerVibrate(pattern) {
  if (!AppState.config.sensory || AppState.config.perfMode) return;
  try {
    if ("vibrate" in navigator) navigator.vibrate(pattern);
  } catch (_) {}
}

/** Débloque la synthèse vocale sur Chrome Android lors d'un clic utilisateur */
export function unlockSpeech() {
  try {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance("");
    u.lang = "fr-FR";
    u.volume = 0;
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

/**
 * @param {string} text
 * @param {boolean} [force]
 */
export function speak(text, force = false) {
  if (!force && !AppState.config.sensory) return;
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-FR";
    u.rate = 1.12;
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

export const WakeLockManager = {
  /** @type {any} */
  sentinel: null,
  active: false,

  async acquire() {
    this.active = true;
    if (!("wakeLock" in navigator)) return;
    try {
      this.sentinel = await navigator.wakeLock.request("screen");
    } catch (_) {}
  },

  async release() {
    this.active = false;
    if (this.sentinel) {
      try {
        await this.sentinel.release();
      } catch (_) {}
      this.sentinel = null;
    }
  },
};

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && WakeLockManager.active) {
    WakeLockManager.acquire();
  }
});

/* =========================================================================
   CAMÉRA SANS CONTACT HAUTE RÉACTIVITÉ (v14)
   - Sync capteur requestVideoFrameCallback + demande 60 ips
   - Armement 55 ms (au lieu de 220 ms) avec anti-rebond si même GSM
   - Mouvement inter-trames centré sur la moyenne (immunisé aux reflets verts)
   ========================================================================= */
export const ContactlessSensor = {
  /** @type {MediaStream | null} */
  stream: null,
  running: false,
  armed: false,
  calibrating: false,
  /** @type {number | null} */
  rafId: null,
  /** @type {number | null} */
  vfcId: null,
  /** @type {any} */
  armTimer: null,
  lastTriggerAt: 0,

  /** Buffers pré-alloués (zéro GC pendant les séries) */
  bufCurr: new Uint8Array(CAM_PIXELS),
  bufPrev: new Uint8Array(CAM_PIXELS),
  bufRef: new Uint8Array(CAM_PIXELS),
  prevMean: 0,
  refMean: 0,
  hasPrev: false,
  hasRef: false,

  /** @type {(() => void) | null} */
  onTrigger: null,
  /** @type {((score: number, threshold: number, hit: boolean) => void) | null} */
  onCalLevel: null,
  /** @type {CanvasRenderingContext2D | null} */
  ctx: null,
  sensitivity: 6,

  loadSensitivity() {
    try {
      const v = parseInt(localStorage.getItem(CAM_SENS_KEY) || "6", 10);
      if (v >= 1 && v <= 10) this.sensitivity = v;
    } catch (_) {}
    return this.sensitivity;
  },

  /** @param {number} val */
  setSensitivity(val) {
    this.sensitivity = Math.max(1, Math.min(10, val));
    try {
      localStorage.setItem(CAM_SENS_KEY, String(this.sensitivity));
    } catch (_) {}
  },

  getThreshold() {
    // sens 1 -> 37 (strict) | sens 6 -> 22 | sens 8 -> 16 (très réactif) | sens 10 -> 10
    return Math.round(40 - this.sensitivity * 3);
  },

  async enable() {
    this.loadSensitivity();
    if (this.stream) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("Caméra non supportée (HTTPS requis)");
      return false;
    }
    try {
      const video = /** @type {HTMLVideoElement} */ ($("cam-video"));
      const canvas = /** @type {HTMLCanvasElement} */ ($("cam-canvas"));
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 160 },
          height: { ideal: 120 },
          frameRate: { ideal: 60, min: 30 },
        },
        audio: false,
      });
      video.srcObject = this.stream;
      await video.play();
      this.ctx = canvas.getContext("2d", { willReadFrequently: true });
      this.running = true;
      this.hasPrev = false;
      this.hasRef = false;
      this.scheduleFrame();
      return true;
    } catch (_) {
      showToast("Accès caméra refusé ou indisponible");
      return false;
    }
  },

  disable() {
    this.running = false;
    this.disarm();
    this.calibrating = false;
    this.onCalLevel = null;
    this.hasPrev = false;
    this.hasRef = false;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    const video = /** @type {any} */ ($("cam-video"));
    if (
      this.vfcId !== null &&
      video &&
      typeof video.cancelVideoFrameCallback === "function"
    ) {
      try {
        video.cancelVideoFrameCallback(this.vfcId);
      } catch (_) {}
      this.vfcId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  },

  /** @param {(score: number, threshold: number, hit: boolean) => void} cb */
  async startCalibration(cb) {
    const ok = await this.enable();
    if (!ok) return false;
    this.calibrating = true;
    this.onCalLevel = cb;
    setTimeout(() => this.captureReference(), 160);
    return true;
  },

  rezeroCalibration() {
    this.captureReference();
  },

  stopCalibration() {
    this.calibrating = false;
    this.onCalLevel = null;
    if (!AppState.config.contactless) this.disable();
  },

  captureReference() {
    const mean = this.captureInto(this.bufRef);
    if (mean >= 0) {
      this.refMean = mean;
      this.hasRef = true;
      this.bufPrev.set(this.bufRef);
      this.prevMean = mean;
      this.hasPrev = true;
    }
  },

  /** @param {() => void} callback */
  arm(callback) {
    clearTimeout(this.armTimer);
    this.armTimer = null;
    this.armed = false;
    this.hasRef = false;
    this.onTrigger = callback;
    if (!this.running) return;

    // 55 ms suffisent à absorber le flash écran (140 ms si ce même GSM vient juste d'être touché)
    const settleMs = performance.now() - this.lastTriggerAt < 250 ? 140 : 55;
    this.armTimer = setTimeout(() => {
      this.armTimer = null;
      if (!this.running || !this.onTrigger) return;
      this.captureReference();
      this.armed = true;
    }, settleMs);
  },

  disarm() {
    clearTimeout(this.armTimer);
    this.armTimer = null;
    this.armed = false;
    this.onTrigger = null;
    this.hasRef = false;
  },

  /**
   * Capture la luminance dans un buffer pré-alloué et retourne la moyenne (ou -1 si non prêt)
   * @param {Uint8Array} target
   * @returns {number}
   */
  captureInto(target) {
    const video = /** @type {HTMLVideoElement} */ ($("cam-video"));
    if (!this.ctx || video.readyState < 2) return -1;
    this.ctx.drawImage(video, 0, 0, CAM_W, CAM_H);
    const img = this.ctx.getImageData(0, 0, CAM_W, CAM_H).data;
    let sum = 0;
    for (let i = 0, j = 0; i < img.length; i += 4, j++) {
      const y = (img[i] * 77 + img[i + 1] * 150 + img[i + 2] * 29) >> 8;
      target[j] = y;
      sum += y;
    }
    return sum / CAM_PIXELS;
  },

  scheduleFrame() {
    if (!this.running) return;
    const video = /** @type {any} */ ($("cam-video"));
    if (video && typeof video.requestVideoFrameCallback === "function") {
      this.vfcId = video.requestVideoFrameCallback(() => {
        this.vfcId = null;
        this.processFrame();
        this.scheduleFrame();
      });
    } else {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        this.processFrame();
        this.scheduleFrame();
      });
    }
  },

  processFrame() {
    if (!this.running || (!this.armed && !this.calibrating)) return;

    const currMean = this.captureInto(this.bufCurr);
    if (currMean < 0) return;

    // Capture tardive si la caméra venait tout juste de démarrer
    if (!this.hasRef) {
      this.bufRef.set(this.bufCurr);
      this.refMean = currMean;
      this.hasRef = true;
      this.bufPrev.set(this.bufCurr);
      this.prevMean = currMean;
      this.hasPrev = true;
      return;
    }

    const curr = this.bufCurr;
    const prev = this.bufPrev;
    const ref = this.bufRef;
    const pMean = this.prevMean;
    const rMean = this.refMean;

    let fastSum = 0;
    let bgSum = 0;
    for (let i = 0; i < CAM_PIXELS; i++) {
      const cCentered = curr[i] - currMean;
      if (this.hasPrev) fastSum += Math.abs(cCentered - (prev[i] - pMean));
      bgSum += Math.abs(cCentered - (ref[i] - rMean));
    }

    // 1. Mouvement sur 1 image (détecte un passage rapide en 16–33 ms, insensible aux reflets globaux)
    const fastMotion = this.hasPrev ? fastSum / CAM_PIXELS : 0;
    // 2. Changement de structure par rapport au fond (détecte une approche plus lente)
    const spatialBg = bgSum / CAM_PIXELS;
    // 3. Assombrissement franc (main qui couvre directement l'objectif)
    const darkDrop = Math.max(0, rMean - currMean);
    // 4. Saut lumineux brutal sur 1 image (main éclairée par l'écran dans une pièce sombre)
    const fastLumaJump = this.hasPrev ? Math.abs(currMean - pMean) : 0;

    const score = Math.max(
      fastMotion * 2.1,
      spatialBg * 1.5,
      darkDrop * 1.15,
      fastLumaJump * 0.55,
    );
    const threshold = this.getThreshold();
    const hit = score > threshold;

    // Échange les buffers curr / prev sans nouvelle allocation
    const tmp = this.bufPrev;
    this.bufPrev = this.bufCurr;
    this.bufCurr = tmp;
    this.prevMean = currMean;
    this.hasPrev = true;

    if (this.calibrating && this.onCalLevel) {
      this.onCalLevel(score, threshold, hit);
    } else if (this.armed && hit && this.onTrigger) {
      this.lastTriggerAt = performance.now();
      const cb = this.onTrigger;
      this.disarm();
      cb();
    }
  },
};
