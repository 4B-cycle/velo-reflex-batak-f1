import { $, AppState, showToast } from "./state.js";

/* =========================================================================
   MOTEUR AUDIO (Web Audio API — 0 fichier externe)
   ========================================================================= */
export const AudioEngine = {
  /** @type {AudioContext | null} */
  ctx: null,

  init() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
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
    this.tone(880, 0.08, "triangle", 0.3);
  },
  hitBlue() {
    this.tone(1046, 0.08, "triangle", 0.3);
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
    this.tone(1100, 0.25, "triangle", 0.35);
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

/* =========================================================================
   VIBRATION & SYNTHÈSE VOCALE
   ========================================================================= */
/** @param {number | number[]} pattern */
export function triggerVibrate(pattern) {
  if (!AppState.config.sensory) return;
  try {
    if ("vibrate" in navigator) navigator.vibrate(pattern);
  } catch (_) {}
}

/** @param {string} text */
export function speak(text) {
  if (!AppState.config.sensory) return;
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-FR";
    u.rate = 1.15;
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

/* =========================================================================
   WAKE LOCK (EMPÊCHE LA MISE EN VEILLE)
   ========================================================================= */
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
   DÉTECTION SANS CONTACT (CAMÉRA FRONTALE VIA CANVAS — MODE 1 CASE)
   ========================================================================= */
export const ContactlessSensor = {
  /** @type {MediaStream | null} */
  stream: null,
  running: false,
  armed: false,
  /** @type {Uint8Array | null} */
  refData: null,
  /** @type {number | null} */
  rafId: null,
  /** @type {(() => void) | null} */
  onTrigger: null,
  /** @type {CanvasRenderingContext2D | null} */
  ctx: null,

  async enable() {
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
        },
        audio: false,
      });
      video.srcObject = this.stream;
      await video.play();
      this.ctx = canvas.getContext("2d", { willReadFrequently: true });
      this.running = true;
      this.loop();
      return true;
    } catch (_) {
      showToast("Accès caméra refusé ou indisponible");
      return false;
    }
  },

  disable() {
    this.running = false;
    this.armed = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  },

  /** @param {() => void} callback */
  arm(callback) {
    this.armed = false;
    this.refData = null;
    this.onTrigger = callback;
    if (!this.running) return;
    setTimeout(() => {
      if (!this.running || !this.onTrigger) return;
      this.refData = this.captureLuma();
      this.armed = true;
    }, 220);
  },

  disarm() {
    this.armed = false;
    this.onTrigger = null;
    this.refData = null;
  },

  captureLuma() {
    const video = /** @type {HTMLVideoElement} */ ($("cam-video"));
    if (!this.ctx || video.readyState < 2) return null;
    this.ctx.drawImage(video, 0, 0, 32, 24);
    const img = this.ctx.getImageData(0, 0, 32, 24).data;
    const luma = new Uint8Array(32 * 24);
    for (let i = 0, j = 0; i < img.length; i += 4, j++) {
      luma[j] = (img[i] * 77 + img[i + 1] * 150 + img[i + 2] * 29) >> 8;
    }
    return luma;
  },

  loop() {
    if (!this.running) return;
    if (this.armed && this.refData && this.onTrigger) {
      const curr = this.captureLuma();
      if (curr) {
        let diffSum = 0;
        let currMean = 0;
        let refMean = 0;
        for (let i = 0; i < curr.length; i++) {
          diffSum += Math.abs(curr[i] - this.refData[i]);
          currMean += curr[i];
          refMean += this.refData[i];
        }
        const mad = diffSum / curr.length;
        const darkDrop = (refMean - currMean) / curr.length;
        if (mad > 26 || darkDrop > 22) {
          const cb = this.onTrigger;
          this.disarm();
          cb();
        }
      }
    }
    this.rafId = requestAnimationFrame(() => this.loop());
  },
};
