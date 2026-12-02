/** @param {string} id @returns {any} */
const $ = (id) => document.getElementById(id);

/** @param {string} selector @returns {HTMLElement[]} */
const $$ = (selector) =>
  /** @type {HTMLElement[]} */ (
    Array.from(document.querySelectorAll(selector))
  );

const PeerCtor = /** @type {any} */ (window).Peer;

/* =========================================================================
   1. UTILITAIRES : AUDIO (Web Audio API), WAKE LOCK, TOAST, NAVIGATION
   ========================================================================= */
const AudioEngine = {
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
  tick() {
    this.tone(520, 0.07, "sine", 0.2);
  },
  go() {
    this.tone(1100, 0.25, "triangle", 0.35);
  },
  inhibitOk() {
    this.tone(660, 0.06, "sine", 0.12);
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

const WakeLockManager = {
  /** @type {any} */
  sentinel: null,
  active: false,
  async acquire() {
    this.active = true;
    if (!("wakeLock" in navigator)) return;
    try {
      this.sentinel = await navigator.wakeLock.request("screen");
    } catch (err) {
      console.warn("WakeLock non disponible :", err);
    }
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

/** @type {any} */
let toastTimer = null;

/**
 * @param {string} msg
 * @param {number} [duration]
 */
function showToast(msg, duration = 2600) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), duration);
}

/** @param {string} viewId */
function showView(viewId) {
  $$(".view").forEach((v) => v.classList.remove("active"));
  $(viewId).classList.add("active");
}

/* =========================================================================
   2. DÉTECTION SANS CONTACT (CAMÉRA FRONTALE VIA CANVAS — MODE 1 CASE)
   ========================================================================= */
const ContactlessSensor = {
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
  video: $("cam-video"),
  canvas: $("cam-canvas"),
  /** @type {CanvasRenderingContext2D | null} */
  ctx: null,

  async enable() {
    if (this.stream) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("Caméra non supportée (HTTPS requis)");
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 160 },
          height: { ideal: 120 },
        },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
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
    if (!this.ctx || this.video.readyState < 2) return null;
    this.ctx.drawImage(this.video, 0, 0, 32, 24);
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

/* =========================================================================
   3. ÉTAT GLOBAL DE L'APPLICATION & CONFIGURATION
   ========================================================================= */
const PEER_PREFIX = "veloreflex-v1-";

/** @type {any} */
const AppState = {
  role: null,
  peer: null,
  sessionCode: null,
  hostConn: null,
  guestNum: 2,
  guests: new Map(),

  config: {
    mode: "batak", // 'batak' | 'gonogo' | 'peripheral' | 'simon'
    zonesPerPhone: 1, // 1 | 2 | 4 | 6
    goalType: "time", // 'time' | 'hits'
    goalValue: 45,
    noGoMs: 1100,
    includeHost: true,
    contactless: false,
  },

  /** @type {Array<{ el: HTMLElement, interactive: boolean, stimId: number, litAt: number, color: string | null, flashTimer: any }>} */
  localZones: [],

  game: {
    running: false,
    devices: [], // ['host', peerId1, ...]
    targets: [], // ['host:0', 'host:1', 'peerId1:0', ...]
    stimCounter: 0,
    activeStimuli: new Map(), // targetId -> { stimId, color }
    lastTargetId: null,

    score: 0,
    validHits: 0,
    errors: 0,
    reactionTimes: [],
    startTime: 0,

    simonSeq: [],
    simonStep: 0,
    simonAccepting: false,
    simonSuccessCount: 0,

    timers: [],
    clockInterval: null,
  },
};

/** @type {Record<string, string>} */
const MODE_LABELS = {
  batak: "Batak Classique",
  gonogo: "Go / No-Go",
  peripheral: "Vision Périphérique",
  simon: "Séquence Mémoire",
};

/**
 * Découpe un identifiant "deviceId:zoneIndex"
 * @param {string} targetId
 */
function splitTargetId(targetId) {
  const sep = targetId.lastIndexOf(":");
  return {
    deviceId: targetId.slice(0, sep),
    zone: parseInt(targetId.slice(sep + 1), 10),
  };
}

/* =========================================================================
   4. RÉSEAU PEERJS (HÔTE & INVITÉ)
   ========================================================================= */
function initHostPeer() {
  cleanupPeer();
  AppState.role = "host";
  AppState.guests.clear();
  $("host-peer-status").textContent = "Connexion au relais P2P...";
  $("host-code-display").textContent = "----";

  if (!PeerCtor) {
    $("host-peer-status").textContent = "Hors-ligne (Solo dispo)";
    renderHostPeers();
    return;
  }

  const tryCreate = () => {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const peerId = PEER_PREFIX + code;
    const peer = new PeerCtor(peerId, { debug: 0 });
    AppState.peer = peer;

    peer.on("open", () => {
      AppState.sessionCode = code;
      $("host-code-display").textContent = code;
      $("host-peer-status").textContent = "● En ligne (prêt)";
      $("host-peer-status").style.color = "var(--green)";
      renderHostPeers();
    });

    peer.on("connection", (/** @type {any} */ conn) => {
      conn.on("open", () => {
        const num = getNextTargetNumber();
        AppState.guests.set(conn.peer, { conn, num, id: conn.peer });
        conn.send({
          type: "WELCOME",
          targetId: conn.peer,
          targetNum: num,
          zones: AppState.config.zonesPerPhone,
          contactless:
            AppState.config.contactless && AppState.config.zonesPerPhone === 1,
        });
        renderHostPeers();
        showToast(`Cible #${num} connectée !`);
        AudioEngine.tick();
      });

      conn.on("data", (/** @type {any} */ msg) =>
        handleHostIncomingMessage(conn.peer, msg),
      );

      conn.on("close", () => {
        const g = AppState.guests.get(conn.peer);
        if (g) showToast(`Cible #${g.num} déconnectée`);
        AppState.guests.delete(conn.peer);
        renderHostPeers();
      });
    });

    peer.on("error", (/** @type {any} */ err) => {
      if (err.type === "unavailable-id") {
        peer.destroy();
        tryCreate();
      } else {
        $("host-peer-status").textContent = "Hors-ligne (Solo dispo)";
        $("host-peer-status").style.color = "var(--amber)";
      }
    });
  };

  tryCreate();
}

function getNextTargetNumber() {
  const used = new Set([1]);
  AppState.guests.forEach((/** @type {any} */ g) => used.add(g.num));
  let n = 2;
  while (used.has(n)) n++;
  return n;
}

function renderHostPeers() {
  const list = $("host-peers-list");
  list.innerHTML = "";

  const activePhones =
    (AppState.config.includeHost ? 1 : 0) + AppState.guests.size;
  const totalTargets = activePhones * AppState.config.zonesPerPhone;
  $("total-targets-badge").textContent =
    `${totalTargets} cible${totalTargets > 1 ? "s" : ""} au total (${activePhones} tél. × ${AppState.config.zonesPerPhone})`;

  if (AppState.config.includeHost) {
    list.innerHTML += `<div class="peer-chip"><span class="peer-dot"></span>Tél. #1 (Hôte)</div>`;
  } else {
    list.innerHTML += `<div class="peer-chip remote-only">🎛️ Hôte (Télécommande)</div>`;
  }

  AppState.guests.forEach((/** @type {any} */ g) => {
    list.innerHTML += `<div class="peer-chip"><span class="peer-dot"></span>Tél. #${g.num}</div>`;
  });

  if (AppState.guests.size === 0) {
    list.innerHTML += `<div class="peers-hint">1 seul téléphone connecté : choisissez 2, 4 ou 6 cases ci-dessous pour vous entraîner en solo, ou connectez d'autres GSM avec le code.</div>`;
  }
}

/** @param {string} code */
function connectAsGuest(code) {
  cleanupPeer();
  AppState.role = "guest";
  const statusEl = $("join-status");
  statusEl.textContent = "Connexion en cours...";

  if (!PeerCtor) {
    statusEl.textContent = "Connexion internet requise pour PeerJS.";
    return;
  }

  const peer = new PeerCtor({ debug: 0 });
  AppState.peer = peer;

  peer.on("open", () => {
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
    AppState.hostConn = conn;

    const timeout = setTimeout(() => {
      if (!conn.open) {
        statusEl.textContent =
          "Impossible de joindre cette session. Vérifiez le code.";
      }
    }, 7000);

    conn.on("open", () => {
      clearTimeout(timeout);
      statusEl.textContent = "";
      WakeLockManager.acquire();
    });

    conn.on("data", (/** @type {any} */ msg) =>
      handleGuestIncomingMessage(msg),
    );

    conn.on("close", () => {
      ContactlessSensor.disable();
      WakeLockManager.release();
      showToast("Déconnecté de l'Hôte");
      showView("view-home");
    });
  });

  peer.on("error", () => {
    statusEl.textContent = "Erreur réseau ou code introuvable.";
  });
}

function cleanupPeer() {
  if (AppState.hostConn) {
    try {
      AppState.hostConn.close();
    } catch (_) {}
    AppState.hostConn = null;
  }
  if (AppState.peer) {
    try {
      AppState.peer.destroy();
    } catch (_) {}
    AppState.peer = null;
  }
  AppState.guests.clear();
}

/** @param {any} payload */
function broadcastGuests(payload) {
  AppState.guests.forEach((/** @type {any} */ g) => {
    if (g.conn && g.conn.open) g.conn.send(payload);
  });
}

/**
 * Envoie une commande vers une cible précise ("deviceId:zone")
 * @param {string} targetId
 * @param {any} payload
 */
function sendToTarget(targetId, payload) {
  const { deviceId, zone } = splitTargetId(targetId);
  const fullPayload = { ...payload, zone };
  if (deviceId === "host") {
    handleLocalDeviceCommand(fullPayload);
  } else {
    const g = AppState.guests.get(deviceId);
    if (g && g.conn && g.conn.open) g.conn.send(fullPayload);
  }
}

/**
 * Envoie une commande vers toutes les zones d'un appareil
 * @param {string} deviceId
 * @param {any} payload
 */
function sendToDevice(deviceId, payload) {
  if (deviceId === "host") {
    handleLocalDeviceCommand(payload);
  } else {
    const g = AppState.guests.get(deviceId);
    if (g && g.conn && g.conn.open) g.conn.send(payload);
  }
}

/* =========================================================================
   5. GRILLE CIBLE UNIFIÉE (1, 2, 4 OU 6 CASES — INVITÉ OU HÔTE INCLUS)
   ========================================================================= */
/**
 * Construit dynamiquement la grille de 1, 2, 4 ou 6 cases sur l'écran cible
 * @param {number} zonesCount
 */
function buildLocalTargetGrid(zonesCount) {
  const view = $("view-target");
  const grid = $("target-grid");

  view.classList.toggle("single-zone", zonesCount === 1);
  grid.dataset.zones = String(zonesCount);
  grid.innerHTML = "";

  // Nettoie les anciens timers de flash
  AppState.localZones.forEach((/** @type {any} */ z) =>
    clearTimeout(z.flashTimer),
  );
  AppState.localZones = [];

  for (let i = 0; i < zonesCount; i++) {
    const pad = document.createElement("div");
    pad.className = "target-zone";
    pad.textContent = zonesCount === 1 ? "" : String(i + 1);

    pad.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      triggerLocalZoneHit(i);
    });

    grid.appendChild(pad);
    AppState.localZones.push({
      el: pad,
      interactive: false,
      stimId: 0,
      litAt: 0,
      color: null,
      flashTimer: null,
    });
  }
}

/**
 * @param {number} zoneIdx
 * @param {string} state ('idle' | 'green' | 'red' | 'blue' | 'simon-ready')
 * @param {string} [text]
 */
function setZoneVisual(zoneIdx, state, text) {
  const z = AppState.localZones[zoneIdx];
  if (!z) return;
  z.el.className = "target-zone" + (state !== "idle" ? ` state-${state}` : "");
  const defaultTxt =
    AppState.localZones.length === 1 ? "" : String(zoneIdx + 1);
  z.el.textContent = text !== undefined ? text : defaultTxt;
}

/** @param {any} msg */
function handleLocalDeviceCommand(msg) {
  const indices =
    msg.zone === "all"
      ? AppState.localZones.map(
          (/** @type {any} */ _, /** @type {number} */ i) => i,
        )
      : [typeof msg.zone === "number" ? msg.zone : 0];

  indices.forEach((/** @type {number} */ idx) => {
    const z = AppState.localZones[idx];
    if (!z) return;

    clearTimeout(z.flashTimer);
    z.flashTimer = null;

    if (msg.type === "LIGHT") {
      z.stimId = msg.stimId;
      z.color = msg.color;
      z.interactive = !!msg.interactive;
      z.litAt = performance.now();

      const single = AppState.localZones.length === 1;
      const defaultLbl =
        msg.color === "red"
          ? single
            ? "STOP !"
            : "✕"
          : single
            ? msg.color === "blue"
              ? "BLEU !"
              : "GO !"
            : String(idx + 1);

      setZoneVisual(
        idx,
        msg.color,
        msg.label !== undefined ? msg.label : defaultLbl,
      );

      if (msg.sound === "simon") AudioEngine.simonNote(msg.noteIdx || 0);

      if (
        z.interactive &&
        AppState.localZones.length === 1 &&
        ContactlessSensor.running
      ) {
        ContactlessSensor.arm(() => triggerLocalZoneHit(0));
      } else if (AppState.localZones.length === 1) {
        ContactlessSensor.disarm();
      }
    } else if (msg.type === "OFF") {
      z.interactive = false;
      z.color = null;
      if (AppState.localZones.length === 1) ContactlessSensor.disarm();
      setZoneVisual(idx, "idle", msg.label);
    } else if (msg.type === "SIMON_INPUT") {
      z.stimId = msg.stimId;
      z.color = "simon";
      z.interactive = true;
      z.litAt = performance.now();
      const lbl = AppState.localZones.length === 1 ? "À VOUS" : String(idx + 1);
      setZoneVisual(idx, "simon-ready", lbl);
      if (AppState.localZones.length === 1 && ContactlessSensor.running) {
        ContactlessSensor.arm(() => triggerLocalZoneHit(0));
      }
    } else if (msg.type === "FLASH") {
      z.interactive = false;
      if (AppState.localZones.length === 1) ContactlessSensor.disarm();
      setZoneVisual(idx, msg.color, msg.label !== undefined ? msg.label : "");
      if (msg.sound === "hit") AudioEngine.hit();
      else if (msg.sound === "error") AudioEngine.error();
      else if (msg.sound === "simon") AudioEngine.simonNote(msg.noteIdx || 0);

      z.flashTimer = setTimeout(() => {
        if (msg.rearmStimId) {
          z.stimId = msg.rearmStimId;
          z.color = "simon";
          z.interactive = true;
          z.litAt = performance.now();
          setZoneVisual(
            idx,
            "simon-ready",
            AppState.localZones.length === 1 ? "À VOUS" : String(idx + 1),
          );
          if (AppState.localZones.length === 1 && ContactlessSensor.running) {
            ContactlessSensor.arm(() => triggerLocalZoneHit(0));
          }
        } else if (!z.interactive) {
          setZoneVisual(idx, "idle");
        }
      }, msg.duration || 220);
    }
  });
}

/** @param {number} zoneIdx */
function triggerLocalZoneHit(zoneIdx) {
  const z = AppState.localZones[zoneIdx];
  if (!z || !z.interactive) return;

  const reactionMs = Math.max(40, Math.round(performance.now() - z.litAt));
  z.interactive = false;
  if (AppState.localZones.length === 1) ContactlessSensor.disarm();

  if (z.color === "red") AudioEngine.error();
  else if (z.color === "blue") AudioEngine.hitBlue();
  else AudioEngine.hit();

  const payload = { type: "HIT", zone: zoneIdx, stimId: z.stimId, reactionMs };

  if (
    AppState.role === "guest" &&
    AppState.hostConn &&
    AppState.hostConn.open
  ) {
    AppState.hostConn.send(payload);
  } else if (AppState.role === "host") {
    handleHostIncomingMessage("host", payload);
  }
}

/* =========================================================================
   6. RÉCEPTION DES MESSAGES (CÔTÉ INVITÉ)
   ========================================================================= */
/** @param {any} msg */
async function handleGuestIncomingMessage(msg) {
  switch (msg.type) {
    case "WELCOME":
      AppState.guestNum = msg.targetNum;
      $("guest-badge-num").textContent = `CIBLE #${msg.targetNum}`;
      $("target-hud-label").textContent = `TÉL. #${msg.targetNum}`;
      $("btn-target-stop").classList.add("hidden");
      $("target-hud-stats").classList.add("hidden");
      updateGuestWaitInfo(msg.zones || 1);
      await syncGuestContactless(!!msg.contactless);
      showView("view-guest-wait");
      AudioEngine.hit();
      break;

    case "CONFIG":
      if (typeof msg.zones === "number") updateGuestWaitInfo(msg.zones);
      await syncGuestContactless(!!msg.contactless);
      break;

    case "TEST_FLASH":
      buildLocalTargetGrid(msg.zones || 1);
      showView("view-target");
      handleLocalDeviceCommand({
        type: "LIGHT",
        zone: "all",
        color: "green",
        interactive: false,
        label: `#${AppState.guestNum}`,
      });
      AudioEngine.hit();
      setTimeout(() => {
        handleLocalDeviceCommand({ type: "OFF", zone: "all" });
        showView("view-guest-wait");
      }, 500);
      break;

    case "COUNTDOWN":
      showView("view-countdown");
      renderCountdown(msg.value);
      break;

    case "START_TARGET":
      buildLocalTargetGrid(msg.zones || 1);
      showView("view-target");
      break;

    case "LIGHT":
    case "OFF":
    case "FLASH":
    case "SIMON_INPUT":
      handleLocalDeviceCommand(msg);
      break;

    case "END":
      ContactlessSensor.disarm();
      renderResults(msg.stats, false);
      showView("view-results");
      break;

    case "LOBBY":
      ContactlessSensor.disarm();
      showView("view-guest-wait");
      break;
  }
}

/** @param {number} zones */
function updateGuestWaitInfo(zones) {
  $("guest-zones-badge").textContent =
    zones === 1
      ? "Grille configurée : 1 case (plein écran)"
      : `Grille configurée : ${zones} cases tactiles`;
}

/** @param {boolean} enabled */
async function syncGuestContactless(enabled) {
  const badge = $("guest-cam-badge");
  const hudCam = $("target-hud-cam");
  if (enabled) {
    const ok = await ContactlessSensor.enable();
    badge.style.display = ok ? "block" : "none";
    hudCam.classList.toggle("hidden", !ok);
  } else {
    ContactlessSensor.disable();
    badge.style.display = "none";
    hudCam.classList.add("hidden");
  }
}

/* =========================================================================
   7. MOTEUR DE JEU (CÔTÉ HÔTE — TOUS LES MODES & GRILLES)
   ========================================================================= */
/**
 * @param {() => void} fn
 * @param {number} ms
 */
function addGameTimer(fn, ms) {
  const id = setTimeout(() => {
    AppState.game.timers = AppState.game.timers.filter(
      (/** @type {any} */ t) => t !== id,
    );
    if (AppState.game.running) fn();
  }, ms);
  AppState.game.timers.push(id);
  return id;
}

function clearGameTimers() {
  AppState.game.timers.forEach((/** @type {any} */ t) => clearTimeout(t));
  AppState.game.timers = [];
  if (AppState.game.clockInterval) {
    clearInterval(AppState.game.clockInterval);
    AppState.game.clockInterval = null;
  }
}

async function startSession() {
  AudioEngine.init();
  await WakeLockManager.acquire();

  const cfg = AppState.config;

  /** @type {string[]} */
  const devices = [];
  if (cfg.includeHost) devices.push("host");
  AppState.guests.forEach((/** @type {any} */ g) => devices.push(g.id));

  /** @type {string[]} */
  const targets = [];
  devices.forEach((devId) => {
    for (let z = 0; z < cfg.zonesPerPhone; z++) {
      targets.push(`${devId}:${z}`);
    }
  });

  if (targets.length === 0) {
    showToast(
      "Aucune cible active ! Activez l'Hôte ou connectez un téléphone.",
    );
    return;
  }
  if (cfg.mode === "peripheral" && targets.length < 2) {
    showToast(
      "Vision Périphérique nécessite au moins 2 cases (ou 2 téléphones).",
    );
    return;
  }

  // Caméra sans contact uniquement en mode 1 case plein écran
  const useContactless = cfg.contactless && cfg.zonesPerPhone === 1;
  if (cfg.includeHost && useContactless) {
    const ok = await ContactlessSensor.enable();
    $("target-hud-cam").classList.toggle("hidden", !ok);
  } else {
    ContactlessSensor.disable();
    $("target-hud-cam").classList.add("hidden");
  }

  const g = AppState.game;
  clearGameTimers();
  g.running = true;
  g.devices = devices;
  g.targets = targets;
  g.stimCounter = 0;
  g.activeStimuli.clear();
  g.lastTargetId = null;
  g.score = 0;
  g.validHits = 0;
  g.errors = 0;
  g.reactionTimes = [];
  g.simonSeq = [];
  g.simonStep = 0;
  g.simonAccepting = false;
  g.simonSuccessCount = 0;

  const steps = ["3", "2", "1", "GO!"];
  showView("view-countdown");

  steps.forEach((val, idx) => {
    addGameTimer(() => {
      renderCountdown(val);
      broadcastGuests({ type: "COUNTDOWN", value: val });
    }, idx * 750);
  });

  addGameTimer(() => beginPlayLoop(), steps.length * 750);
}

/** @param {string} val */
function renderCountdown(val) {
  const el = $("countdown-display");
  el.textContent = val;
  el.style.animation = "none";
  void el.offsetWidth;
  el.style.animation = "pop 0.4s ease";
  if (val === "GO!") AudioEngine.go();
  else AudioEngine.tick();
}

function beginPlayLoop() {
  const g = AppState.game;
  const cfg = AppState.config;
  g.startTime = performance.now();

  broadcastGuests({ type: "START_TARGET", zones: cfg.zonesPerPhone });

  if (cfg.includeHost) {
    buildLocalTargetGrid(cfg.zonesPerPhone);
    $("target-hud-label").textContent =
      AppState.guests.size > 0 ? "TÉL. #1" : "SOLO";
    $("target-hud-stats").classList.remove("hidden");
    $("btn-target-stop").classList.remove("hidden");
    showView("view-target");
  } else {
    buildHostDashboardGrid();
    $("dash-mode-name").textContent =
      `${MODE_LABELS[cfg.mode]} (${cfg.zonesPerPhone}c)`;
    showView("view-host-dashboard");
  }

  updateLiveHUD();

  g.clockInterval = setInterval(() => {
    if (!g.running) return;
    const elapsedSec = (performance.now() - g.startTime) / 1000;
    if (cfg.goalType === "time" && elapsedSec >= cfg.goalValue) {
      endSession();
      return;
    }
    updateLiveHUD();
  }, 100);

  spawnNextStimulus();
}

function buildHostDashboardGrid() {
  const grid = $("dash-targets-grid");
  grid.innerHTML = "";
  const zones = AppState.config.zonesPerPhone;

  AppState.game.devices.forEach((/** @type {string} */ devId) => {
    const label =
      devId === "host"
        ? "Tél. #1 (Hôte)"
        : `Tél. #${AppState.guests.get(devId)?.num || "?"}`;
    const box = document.createElement("div");
    box.className = "dash-device-box";

    const title = document.createElement("div");
    title.className = "dash-device-title";
    title.textContent = label;
    box.appendChild(title);

    const miniGrid = document.createElement("div");
    miniGrid.className = "dash-mini-grid";
    miniGrid.dataset.zones = String(zones);

    for (let z = 0; z < zones; z++) {
      const cell = document.createElement("div");
      cell.className = "dash-cell";
      cell.id = `dash-cell-${devId}-${z}`;
      cell.textContent = zones === 1 ? "●" : String(z + 1);
      miniGrid.appendChild(cell);
    }

    box.appendChild(miniGrid);
    grid.appendChild(box);
  });
}

/**
 * @param {string} targetId
 * @param {string | null} color
 */
function updateDashboardCell(targetId, color) {
  const { deviceId, zone } = splitTargetId(targetId);
  const cell = $(`dash-cell-${deviceId}-${zone}`);
  if (!cell) return;
  cell.className = "dash-cell" + (color ? ` lit-${color}` : "");
}

function updateLiveHUD() {
  const g = AppState.game;
  const cfg = AppState.config;
  const elapsedSec = (performance.now() - g.startTime) / 1000;

  let timeStr = "";
  let timeLbl = "";
  if (cfg.goalType === "time") {
    const rem = Math.max(0, cfg.goalValue - elapsedSec);
    timeStr = `${Math.ceil(rem)}s`;
    timeLbl = "Restant";
  } else {
    const remHits = Math.max(0, cfg.goalValue - g.validHits);
    timeStr = `${remHits}`;
    timeLbl = "Cibles rest.";
  }

  // Dashboard Hôte télécommande
  $("dash-timer").textContent = timeStr;
  $("dash-timer-lbl").textContent = timeLbl;
  $("dash-score").textContent = String(g.score);
  $("dash-errors").textContent = String(g.errors);

  // HUD Hôte inclus comme cible
  $("target-timer").textContent = timeStr;
  $("target-score").textContent = `${g.score} pt`;
  $("target-errors").textContent = `${g.errors} err`;
}

/** @param {string[]} [excludeList] */
function pickRandomTarget(excludeList = []) {
  const pool = AppState.game.targets.filter(
    (/** @type {string} */ t) => !excludeList.includes(t),
  );
  const list = pool.length > 0 ? pool : AppState.game.targets;
  return list[Math.floor(Math.random() * list.length)];
}

function spawnNextStimulus() {
  const g = AppState.game;
  if (!g.running) return;

  if (
    AppState.config.goalType === "hits" &&
    g.validHits >= AppState.config.goalValue
  ) {
    endSession();
    return;
  }

  g.activeStimuli.clear();
  const mode = AppState.config.mode;

  // --- MODE 1 : BATAK CLASSIQUE ---
  if (mode === "batak") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;
    g.activeStimuli.set(tId, { stimId, color: "green" });
    sendToTarget(tId, {
      type: "LIGHT",
      stimId,
      color: "green",
      interactive: true,
    });
    updateDashboardCell(tId, "green");
  }

  // --- MODE 2 : CYCLISME GO / NO-GO (INHIBITION) ---
  else if (mode === "gonogo") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const isTrap = Math.random() < 0.28;
    const color = isTrap ? "red" : "green";
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tId, { stimId, color });
    sendToTarget(tId, { type: "LIGHT", stimId, color, interactive: true });
    updateDashboardCell(tId, color);

    if (isTrap) {
      addGameTimer(() => {
        const current = g.activeStimuli.get(tId);
        if (current && current.stimId === stimId) {
          g.activeStimuli.delete(tId);
          sendToTarget(tId, { type: "OFF" });
          updateDashboardCell(tId, null);
          AudioEngine.inhibitOk();
          addGameTimer(() => spawnNextStimulus(), 140);
        }
      }, AppState.config.noGoMs);
    }
  }

  // --- MODE 3 : VISION PÉRIPHÉRIQUE (PELOTON) ---
  else if (mode === "peripheral") {
    const tGreen = pickRandomTarget([]);
    const tBlue = pickRandomTarget([tGreen]);
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tGreen, { stimId, color: "green" });
    g.activeStimuli.set(tBlue, { stimId, color: "blue" });

    sendToTarget(tGreen, {
      type: "LIGHT",
      stimId,
      color: "green",
      interactive: true,
    });
    sendToTarget(tBlue, {
      type: "LIGHT",
      stimId,
      color: "blue",
      interactive: true,
    });
    updateDashboardCell(tGreen, "green");
    updateDashboardCell(tBlue, "blue");
  }

  // --- MODE 4 : SÉQUENCE MÉMOIRE (SIMON) ---
  else if (mode === "simon") {
    g.simonAccepting = false;
    g.simonStep = 0;
    const seqLen = g.simonSuccessCount >= 2 ? 4 : 3;
    g.simonSeq = [];

    for (let i = 0; i < seqLen; i++) {
      const prev = i > 0 && g.targets.length > 1 ? [g.simonSeq[i - 1]] : [];
      g.simonSeq.push(pickRandomTarget(prev));
    }

    g.devices.forEach((/** @type {string} */ devId) => {
      sendToDevice(devId, {
        type: "OFF",
        zone: "all",
        label: AppState.config.zonesPerPhone === 1 ? "OBSERVEZ" : undefined,
      });
    });
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );

    const stepMs = 680;
    g.simonSeq.forEach(
      (/** @type {string} */ tId, /** @type {number} */ idx) => {
        const noteIdx = g.targets.indexOf(tId);
        addGameTimer(
          () => {
            sendToTarget(tId, {
              type: "LIGHT",
              stimId: 0,
              color: "blue",
              interactive: false,
              label: `${idx + 1}`,
              sound: "simon",
              noteIdx,
            });
            updateDashboardCell(tId, "blue");
            if (!AppState.config.includeHost) AudioEngine.simonNote(noteIdx);
          },
          350 + idx * stepMs,
        );

        addGameTimer(
          () => {
            sendToTarget(tId, {
              type: "OFF",
              label:
                AppState.config.zonesPerPhone === 1 ? "OBSERVEZ" : undefined,
            });
            updateDashboardCell(tId, null);
          },
          350 + idx * stepMs + 440,
        );
      },
    );

    addGameTimer(
      () => {
        const stimId = ++g.stimCounter;
        g.simonAccepting = true;
        AudioEngine.tick();
        g.targets.forEach((/** @type {string} */ tId) => {
          g.activeStimuli.set(tId, { stimId, color: "simon" });
        });
        g.devices.forEach((/** @type {string} */ devId) => {
          sendToDevice(devId, { type: "SIMON_INPUT", zone: "all", stimId });
        });
      },
      350 + seqLen * stepMs + 120,
    );
  }
}

/**
 * @param {string} senderDeviceId
 * @param {any} msg
 */
function handleHostIncomingMessage(senderDeviceId, msg) {
  if (msg.type !== "HIT") return;
  const g = AppState.game;
  if (!g.running) return;

  const zone = typeof msg.zone === "number" ? msg.zone : 0;
  const targetId = `${senderDeviceId}:${zone}`;
  const stim = g.activeStimuli.get(targetId);
  if (!stim || stim.stimId !== msg.stimId) return;

  // --- GESTION SIMON ---
  if (AppState.config.mode === "simon") {
    if (!g.simonAccepting) return;
    const expectedTarget = g.simonSeq[g.simonStep];

    if (targetId === expectedTarget) {
      g.score += 1;
      g.validHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      g.simonStep += 1;

      const noteIdx = g.targets.indexOf(targetId);
      const finishedSeq = g.simonStep >= g.simonSeq.length;

      sendToTarget(targetId, {
        type: "FLASH",
        color: "green",
        duration: 200,
        label: "✓",
        sound: "simon",
        noteIdx,
        rearmStimId: finishedSeq ? 0 : stim.stimId,
      });
      updateDashboardCell(targetId, "green");
      addGameTimer(() => updateDashboardCell(targetId, null), 200);

      if (finishedSeq) {
        g.simonAccepting = false;
        g.simonSuccessCount += 1;
        g.devices.forEach((/** @type {string} */ devId) => {
          sendToDevice(devId, {
            type: "OFF",
            zone: "all",
            label: AppState.config.zonesPerPhone === 1 ? "BRAVO !" : undefined,
          });
        });
        updateLiveHUD();
        addGameTimer(() => spawnNextStimulus(), 520);
      } else {
        updateLiveHUD();
      }
    } else {
      g.simonAccepting = false;
      g.errors += 1;
      g.devices.forEach((/** @type {string} */ devId) => {
        sendToDevice(devId, { type: "OFF", zone: "all" });
      });
      sendToTarget(targetId, {
        type: "FLASH",
        color: "red",
        duration: 380,
        label: "✕",
        sound: "error",
      });
      if (!AppState.config.includeHost) AudioEngine.error();
      updateLiveHUD();
      addGameTimer(() => spawnNextStimulus(), 620);
    }
    return;
  }

  // --- GESTION BATAK, GO/NO-GO & VISION PÉRIPHÉRIQUE ---
  g.activeStimuli.delete(targetId);
  sendToTarget(targetId, { type: "OFF" });
  updateDashboardCell(targetId, null);

  if (stim.color === "red") {
    g.score -= 1;
    g.errors += 1;
    if (!AppState.config.includeHost) AudioEngine.error();
    updateLiveHUD();
    addGameTimer(() => spawnNextStimulus(), 260);
  } else {
    g.score += 1;
    g.validHits += 1;
    g.reactionTimes.push(msg.reactionMs);
    if (!AppState.config.includeHost) AudioEngine.hit();
    updateLiveHUD();

    if (g.activeStimuli.size === 0) {
      addGameTimer(() => spawnNextStimulus(), 85);
    }
  }
}

function endSession() {
  const g = AppState.game;
  if (!g.running) return;
  g.running = false;
  clearGameTimers();
  ContactlessSensor.disarm();

  const elapsedSec = ((performance.now() - g.startTime) / 1000).toFixed(1);
  /** @type {number[]} */
  const rts = g.reactionTimes;
  const avgRt =
    rts.length > 0
      ? Math.round(
          rts.reduce(
            (/** @type {number} */ a, /** @type {number} */ b) => a + b,
            0,
          ) / rts.length,
        )
      : 0;
  const bestRt = rts.length > 0 ? Math.min(...rts) : 0;

  const stats = {
    modeName: `${MODE_LABELS[AppState.config.mode]} (${g.targets.length} cibles)`,
    score: g.score,
    errors: g.errors,
    avgRt,
    bestRt,
    duration: elapsedSec,
  };

  AudioEngine.finish();
  broadcastGuests({ type: "END", stats });

  renderResults(stats, true);
  showView("view-results");
}

/**
 * @param {any} stats
 * @param {boolean} isHost
 */
function renderResults(stats, isHost) {
  $("res-mode-badge").textContent = stats.modeName;
  $("res-score").textContent = String(stats.score);
  $("res-errors").textContent = String(stats.errors);
  $("res-avg-rt").textContent = stats.avgRt > 0 ? `${stats.avgRt} ms` : "--";
  $("res-best-rt").textContent = stats.bestRt > 0 ? `${stats.bestRt} ms` : "--";
  $("res-duration").textContent = `${stats.duration}s`;

  $("res-host-actions").classList.toggle("hidden", !isHost);
  $("res-guest-msg").classList.toggle("hidden", isHost);
}

/* =========================================================================
   8. ÉVÉNEMENTS INTERFACE (UI BINDINGS)
   ========================================================================= */
function syncHostConfigUI() {
  const cfg = AppState.config;
  const contactlessInput = /** @type {HTMLInputElement} */ (
    $("chk-contactless")
  );
  const hint = $("contactless-hint");

  if (cfg.zonesPerPhone > 1) {
    cfg.contactless = false;
    contactlessInput.checked = false;
    contactlessInput.disabled = true;
    hint.textContent = "Disponible uniquement en mode 1 case plein écran";
  } else {
    contactlessInput.disabled = false;
    hint.textContent =
      "Passez la main au-dessus de l'écran (en mode 1 case plein écran)";
  }

  $("nogo-speed-wrap").style.display = cfg.mode === "gonogo" ? "block" : "none";

  broadcastGuests({
    type: "CONFIG",
    zones: cfg.zonesPerPhone,
    contactless: cfg.contactless && cfg.zonesPerPhone === 1,
  });

  renderHostPeers();
}

/** @param {number} zones */
function selectZonesUI(zones) {
  AppState.config.zonesPerPhone = zones;
  $$("#zones-pills .pill-btn").forEach((btn) => {
    btn.classList.toggle(
      "selected",
      parseInt(btn.dataset.zones || "1", 10) === zones,
    );
  });
  syncHostConfigUI();
}

$("btn-fullscreen").addEventListener("click", () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

$("btn-role-host").addEventListener("click", () => {
  AudioEngine.init();
  WakeLockManager.acquire();
  selectZonesUI(1);
  initHostPeer();
  showView("view-host-lobby");
});

$("btn-role-guest").addEventListener("click", () => {
  AudioEngine.init();
  $("input-code").value = "";
  $("join-status").textContent = "";
  showView("view-join");
  setTimeout(() => $("input-code").focus(), 150);
});

$("btn-role-solo-quick").addEventListener("click", () => {
  AudioEngine.init();
  WakeLockManager.acquire();
  cleanupPeer();
  AppState.role = "host";
  AppState.config.includeHost = true;
  /** @type {HTMLInputElement} */ ($("chk-include-host")).checked = true;
  $("host-code-display").textContent = "SOLO";
  $("host-peer-status").textContent = "Hors-ligne prêt";
  $("host-peer-status").style.color = "var(--green)";
  selectZonesUI(6);
  showView("view-host-lobby");
});

$("btn-join-back").addEventListener("click", () => showView("view-home"));
$("btn-connect-guest").addEventListener("click", () => {
  AudioEngine.init();
  const code = $("input-code").value.trim();
  if (!/^\d{4}$/.test(code)) {
    $("join-status").textContent =
      "Veuillez entrer un code valide à 4 chiffres.";
    return;
  }
  connectAsGuest(code);
});

$("btn-guest-disconnect").addEventListener("click", () => {
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  showView("view-home");
});

$("btn-host-home").addEventListener("click", () => {
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  showView("view-home");
});

$("btn-copy-code").addEventListener("click", () => {
  if (!AppState.sessionCode) return;
  navigator.clipboard?.writeText(AppState.sessionCode);
  showToast(`Code ${AppState.sessionCode} copié !`);
});

$("btn-test-flash").addEventListener("click", () => {
  AudioEngine.init();
  if (AppState.guests.size === 0) {
    showToast("Aucun autre téléphone connecté.");
    return;
  }
  broadcastGuests({ type: "TEST_FLASH", zones: AppState.config.zonesPerPhone });
  AudioEngine.hit();
  showToast("Signal lumineux envoyé aux cibles !");
});

$$("#mode-selector .mode-option").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.mode = btn.dataset.mode || "batak";
    $$("#mode-selector .mode-option").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
    syncHostConfigUI();
  });
});

$$("#zones-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectZonesUI(parseInt(btn.dataset.zones || "1", 10));
  });
});

$$("#duration-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.goalType = btn.dataset.type || "time";
    AppState.config.goalValue = parseInt(btn.dataset.val || "45", 10);
    $$("#duration-pills .pill-btn").forEach((b) =>
      b.classList.remove("selected"),
    );
    btn.classList.add("selected");
  });
});

$$("#nogo-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.noGoMs = parseInt(btn.dataset.ms || "1100", 10);
    $$("#nogo-pills .pill-btn").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
  });
});

$("chk-include-host").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.includeHost = /** @type {HTMLInputElement} */ (
    e.target
  ).checked;
  renderHostPeers();
});

$("chk-contactless").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.contactless = /** @type {HTMLInputElement} */ (
    e.target
  ).checked;
  syncHostConfigUI();
  if (AppState.config.contactless)
    showToast("Mode sans contact synchronisé sur les cibles");
});

$("btn-start-session").addEventListener("click", () => startSession());
$("btn-target-stop").addEventListener(
  "pointerdown",
  (/** @type {PointerEvent} */ e) => {
    e.stopPropagation();
    endSession();
  },
);
$("btn-dash-stop").addEventListener("click", () => endSession());

$("btn-replay").addEventListener("click", () => startSession());
$("btn-back-lobby").addEventListener("click", () => {
  broadcastGuests({ type: "LOBBY" });
  showView("view-host-lobby");
});

// État initial
syncHostConfigUI();

/* =========================================================================
   9. ENREGISTREMENT DU SERVICE WORKER (PWA HORS-LIGNE)
   ========================================================================= */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
