import {
  $,
  AppState,
  PEER_PREFIX,
  ensureDeviceInOrder,
  removeDeviceFromOrder,
  showToast,
  showView,
  splitTargetId,
} from "./state.js";
import { AudioEngine, ContactlessSensor, WakeLockManager } from "./hardware.js";
import {
  applyPerfMode,
  applySoftMode,
  buildLocalTargetGrid,
  handleLocalDeviceCommand,
  renderCountdownScreen,
  setCenterDotVisible,
  setPauseOverlay,
  setRuleBanner,
  updateTargetClockHUD,
} from "./target-ui.js";

const PeerCtor = /** @type {any} */ (window).Peer;

const PEER_CONFIG = {
  debug: 0,
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" },
    ],
  },
};

const CLIENT_ID_KEY = "veloreflex_client_id_v1";
const HEARTBEAT_MS = 3000;
const HEARTBEAT_TIMEOUT_MS = 8000;
const ACTIVE_KEEPALIVE_MS = 180;
const PERF_KEEPALIVE_MS = 75;

/** @type {any} */
let reconnectTimer = null;
/** @type {any} */
let heartbeatInterval = null;
/** @type {any} */
let keepAliveInterval = null;
let guestKicked = false;

/** @type {Map<string, { num: number, name: string, zones: number }>} */
const rememberedGuests = new Map();

/** @type {any} */
const hooks = {
  onPeersChanged: () => {},
  onPingUpdated: () => {},
  onHostMessage: () => {},
  onGuestEnd: () => {},
  onGuestDisconnected: () => {},
  onGuestReconnected: () => {},
};

/** @param {any} callbacks */
export function configureNetworkHooks(callbacks) {
  Object.assign(hooks, callbacks);
}

/**
 * Retourne le dernier ping aller-retour (RTT en ms) connu pour un appareil
 * @param {string} deviceId
 * @returns {number}
 */
export function getDevicePingMs(deviceId) {
  if (deviceId === "host") return 0;
  const g = AppState.guests.get(deviceId);
  return g && typeof g.rtt === "number" ? g.rtt : 0;
}

/**
 * Active ou coupe le keep-alive anti-veille Wi-Fi (180 ms normal / 75 ms en Mode Perf)
 * @param {boolean} active
 */
export function setNetworkActiveSession(active) {
  clearInterval(keepAliveInterval);
  keepAliveInterval = null;

  AudioEngine.setLowLatencyLock(active && !!AppState.config.perfMode);
  if (!active || AppState.role !== "host") return;

  const intervalMs = AppState.config.perfMode
    ? PERF_KEEPALIVE_MS
    : ACTIVE_KEEPALIVE_MS;

  keepAliveInterval = setInterval(() => {
    if (
      AppState.role !== "host" ||
      !AppState.game.running ||
      AppState.game.paused ||
      AppState.game.inRest
    )
      return;
    const now = Date.now();
    AppState.guests.forEach((/** @type {any} */ g) => {
      if (!g.conn || !g.conn.open) return;
      const dc = g.conn.dataChannel;
      if (
        dc &&
        typeof dc.bufferedAmount === "number" &&
        dc.bufferedAmount > 4096
      )
        return;
      try {
        g.conn.send({ type: "PING", ts: now, ka: true });
      } catch (_) {}
    });
  }, intervalMs);
}

function getStableClientId() {
  try {
    let id = sessionStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = "gsm_" + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch (_) {
    return "gsm_" + Math.random().toString(36).slice(2, 10);
  }
}

/* =========================================================================
   1. HÔTE : SESSION P2P, HANDSHAKE HELLO & HEARTBEAT PING/PONG
   ========================================================================= */
export function initHostPeer() {
  cleanupPeer();
  AppState.role = "host";
  AppState.guests.clear();
  rememberedGuests.clear();
  AppState.deviceOrder = ["host"];
  $("host-peer-status").textContent = "Connexion P2P...";
  $("host-code-display").textContent = "----";
  $("host-code-header").textContent = "----";

  if (!PeerCtor) {
    $("host-peer-status").textContent = "Hors-ligne (Solo)";
    hooks.onPeersChanged();
    return;
  }

  const tryCreate = () => {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const peer = new PeerCtor(PEER_PREFIX + code, PEER_CONFIG);
    AppState.peer = peer;

    peer.on("open", () => {
      AppState.sessionCode = code;
      $("host-code-display").textContent = code;
      $("host-code-header").textContent = code;
      $("host-peer-status").textContent = "● En ligne";
      $("host-peer-status").style.color = "var(--green)";
      startHostHeartbeat();
      hooks.onPeersChanged();
    });

    peer.on("disconnected", () => {
      if (AppState.role === "host" && !peer.destroyed) {
        $("host-peer-status").textContent = "⟳ Reconnexion...";
        $("host-peer-status").style.color = "var(--amber)";
        setTimeout(() => {
          if (AppState.peer === peer && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch (_) {}
          }
        }, 1200);
      }
    });

    peer.on("connection", (/** @type {any} */ conn) => {
      /** @type {string | null} */
      let boundId = null;

      conn.on("open", () => {
        try {
          conn.send({ type: "WHOAMI" });
        } catch (_) {}
      });

      conn.on("data", (/** @type {any} */ msg) => {
        if (!msg || typeof msg !== "object") return;

        if (msg.type === "HELLO") {
          const clientId = String(msg.clientId || conn.peer);
          boundId = clientId;
          registerOrUpdateGuest(clientId, conn);
          return;
        }

        if (msg.type === "PONG") {
          const id = boundId || conn.peer;
          const g = AppState.guests.get(id);
          if (g) {
            g.lastPong = Date.now();
            if (msg.ts) g.rtt = Math.max(1, Date.now() - msg.ts);
            if (!AppState.game.running) hooks.onPingUpdated(id, g.rtt);
          }
          return;
        }

        if (boundId) {
          const g = AppState.guests.get(boundId);
          if (g) g.lastPong = Date.now();
          hooks.onHostMessage(boundId, msg);
        }
      });

      const handleDrop = () => {
        if (!boundId) return;
        const g = AppState.guests.get(boundId);
        if (g && g.conn === conn) handleHostGuestDropped(boundId);
      };

      conn.on("close", handleDrop);
      conn.on("error", handleDrop);
    });

    peer.on("error", (/** @type {any} */ err) => {
      if (err.type === "unavailable-id") {
        peer.destroy();
        tryCreate();
      } else {
        $("host-peer-status").textContent = "Hors-ligne (Solo)";
        $("host-peer-status").style.color = "var(--amber)";
      }
    });
  };

  tryCreate();
}

/**
 * @param {string} clientId
 * @param {any} conn
 */
function registerOrUpdateGuest(clientId, conn) {
  const existing = AppState.guests.get(clientId);
  const remembered = rememberedGuests.get(clientId);
  const isReconnect = !!(existing || remembered);

  if (existing && existing.conn && existing.conn !== conn) {
    try {
      existing.conn.close();
    } catch (_) {}
  }

  const num = existing
    ? existing.num
    : remembered
      ? remembered.num
      : getNextTargetNumber();
  const name = existing
    ? existing.name
    : remembered
      ? remembered.name
      : `Tél. #${num}`;
  const zones = existing ? existing.zones : remembered ? remembered.zones : 1;

  const guest = {
    id: clientId,
    num,
    name,
    zones,
    conn,
    lastPong: Date.now(),
    rtt: 0,
  };

  AppState.guests.set(clientId, guest);
  rememberedGuests.set(clientId, { num, name, zones });
  ensureDeviceInOrder(clientId);

  try {
    conn.send({
      type: "WELCOME",
      targetNum: num,
      name: guest.name,
      zones: guest.zones,
      contactless: AppState.config.contactless && guest.zones === 1,
      sensory: AppState.config.sensory,
      softMode: AppState.config.softMode,
      perfMode: AppState.config.perfMode,
      centerDot: AppState.config.centerDot,
    });
    conn.send({ type: "PING", ts: Date.now() });
  } catch (_) {}

  hooks.onPeersChanged();
  if (isReconnect) {
    showToast(`${guest.name} reconnecté !`, 1800);
    hooks.onGuestReconnected(clientId);
  } else {
    showToast(`${guest.name} connecté !`);
    AudioEngine.tick();
  }
}

/** @param {string} clientId */
function handleHostGuestDropped(clientId) {
  const g = AppState.guests.get(clientId);
  if (!g) return;
  rememberedGuests.set(clientId, { num: g.num, name: g.name, zones: g.zones });
  AppState.guests.delete(clientId);
  removeDeviceFromOrder(clientId);
  showToast(`${g.name} déconnecté`, 2000);
  hooks.onGuestDisconnected(clientId);
  hooks.onPeersChanged();
}

function startHostHeartbeat() {
  clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(() => {
    if (AppState.role !== "host") return;
    const now = Date.now();
    /** @type {string[]} */
    const timedOut = [];

    AppState.guests.forEach((/** @type {any} */ g) => {
      if (!g.conn || !g.conn.open || now - g.lastPong > HEARTBEAT_TIMEOUT_MS) {
        timedOut.push(g.id);
      } else if (!keepAliveInterval) {
        try {
          g.conn.send({ type: "PING", ts: now });
        } catch (_) {
          timedOut.push(g.id);
        }
      }
    });

    timedOut.forEach((id) => {
      const g = AppState.guests.get(id);
      if (g && g.conn) {
        try {
          g.conn.close();
        } catch (_) {}
      }
      handleHostGuestDropped(id);
    });
  }, HEARTBEAT_MS);
}

function getNextTargetNumber() {
  const used = new Set([1]);
  AppState.guests.forEach((/** @type {any} */ g) => used.add(g.num));
  rememberedGuests.forEach((r) => used.add(r.num));
  let n = 2;
  while (used.has(n)) n++;
  return n;
}

/** @param {string} clientId */
export function kickGuest(clientId) {
  const g = AppState.guests.get(clientId);
  if (!g) return;
  rememberedGuests.delete(clientId);
  try {
    if (g.conn && g.conn.open) g.conn.send({ type: "KICKED" });
    setTimeout(() => {
      try {
        g.conn.close();
      } catch (_) {}
    }, 80);
  } catch (_) {}
  AppState.guests.delete(clientId);
  removeDeviceFromOrder(clientId);
  showToast(`${g.name} retiré`);
  hooks.onGuestDisconnected(clientId);
  hooks.onPeersChanged();
}

/** @param {string} deviceId */
export function flashSingleDevice(deviceId) {
  if (deviceId === "host") {
    AudioEngine.hit();
    showToast(`C'est ce téléphone (${AppState.hostDevice.name}) !`);
    return;
  }
  const g = AppState.guests.get(deviceId);
  if (g && g.conn && g.conn.open) {
    try {
      g.conn.send({ type: "TEST_FLASH", zones: g.zones, name: g.name });
      AudioEngine.hit();
      showToast(`Flash envoyé à ${g.name}`);
    } catch (_) {}
  }
}

/** @param {string} clientId */
export function syncGuestConfig(clientId) {
  const g = AppState.guests.get(clientId);
  if (!g) return;
  rememberedGuests.set(clientId, { num: g.num, name: g.name, zones: g.zones });
  if (!g.conn || !g.conn.open) return;
  try {
    g.conn.send({
      type: "CONFIG",
      name: g.name,
      zones: g.zones,
      contactless: AppState.config.contactless && g.zones === 1,
      sensory: AppState.config.sensory,
      softMode: AppState.config.softMode,
      perfMode: AppState.config.perfMode,
      centerDot: AppState.config.centerDot,
    });
  } catch (_) {}
}

export function syncAllGuestsConfig() {
  AppState.guests.forEach((/** @type {any} */ g) => syncGuestConfig(g.id));
}

/* =========================================================================
   2. INVITÉ : CONNEXION, HANDSHAKE HELLO & RECONNEXION AUTO
   ========================================================================= */
/**
 * @param {string} code
 * @param {boolean} [isRetry]
 */
export function connectAsGuest(code, isRetry = false) {
  clearTimeout(reconnectTimer);
  if (!isRetry) {
    cleanupPeer();
    guestKicked = false;
  }
  AppState.role = "guest";
  AppState.lastGuestCode = code;

  const statusEl = $("join-status");
  if (!isRetry) statusEl.textContent = "Connexion en cours...";

  if (!PeerCtor) {
    statusEl.textContent = "Connexion internet requise pour PeerJS.";
    return;
  }

  if (AppState.peer) {
    try {
      AppState.peer.destroy();
    } catch (_) {}
    AppState.peer = null;
  }

  const peer = new PeerCtor(PEER_CONFIG);
  AppState.peer = peer;
  const myClientId = getStableClientId();

  peer.on("open", () => {
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
    AppState.hostConn = conn;

    const timeout = setTimeout(() => {
      if (!conn.open) {
        if (isRetry && AppState.role === "guest" && !guestKicked) {
          scheduleGuestReconnect(code);
        } else {
          statusEl.textContent =
            "Impossible de joindre l’Hôte. Vérifiez le code et le réseau.";
        }
      }
    }, 6500);

    conn.on("open", () => {
      clearTimeout(timeout);
      statusEl.textContent = "";
      $("guest-wait-status").textContent = "● Connecté à l'Hôte";
      $("guest-wait-status").style.color = "var(--green)";
      WakeLockManager.acquire();
      try {
        conn.send({ type: "HELLO", clientId: myClientId });
      } catch (_) {}
    });

    conn.on("data", (/** @type {any} */ msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "WHOAMI") {
        try {
          conn.send({ type: "HELLO", clientId: myClientId });
        } catch (_) {}
        return;
      }
      if (msg.type === "PING") {
        try {
          conn.send({ type: "PONG", ts: msg.ts });
        } catch (_) {}
        return;
      }
      handleGuestMessage(msg);
    });

    const onDrop = () => {
      if (AppState.hostConn !== conn) return;
      AudioEngine.setLowLatencyLock(false);
      setPauseOverlay(false, false);
      setRuleBanner("");
      if (AppState.role === "guest" && !guestKicked && AppState.lastGuestCode) {
        $("guest-wait-status").textContent = "⟳ Reconnexion auto...";
        $("guest-wait-status").style.color = "var(--amber)";
        showView("view-guest-wait");
        scheduleGuestReconnect(AppState.lastGuestCode);
      }
    };

    conn.on("close", onDrop);
    conn.on("error", onDrop);
  });

  peer.on("error", () => {
    if (isRetry && AppState.role === "guest" && !guestKicked) {
      scheduleGuestReconnect(code);
    } else {
      statusEl.textContent = "Erreur réseau ou code introuvable.";
    }
  });
}

/** @param {string} code */
function scheduleGuestReconnect(code) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (AppState.role === "guest" && !guestKicked) {
      connectAsGuest(code, true);
    }
  }, 2200);
}

document.addEventListener("visibilitychange", () => {
  if (
    document.visibilityState === "visible" &&
    AppState.role === "guest" &&
    !guestKicked &&
    AppState.lastGuestCode
  ) {
    if (!AppState.hostConn || !AppState.hostConn.open) {
      connectAsGuest(AppState.lastGuestCode, true);
    }
  }
});

export function cleanupPeer() {
  clearTimeout(reconnectTimer);
  clearInterval(heartbeatInterval);
  clearInterval(keepAliveInterval);
  keepAliveInterval = null;
  AudioEngine.setLowLatencyLock(false);
  guestKicked = true;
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
  AppState.deviceOrder = ["host"];
}

/** @param {any} payload */
export function broadcastGuests(payload) {
  AppState.guests.forEach((/** @type {any} */ g) => {
    if (g.conn && g.conn.open) {
      try {
        g.conn.send(payload);
      } catch (_) {}
    }
  });
}

/**
 * @param {string} targetId
 * @param {any} payload
 * @returns {boolean}
 */
export function sendToTarget(targetId, payload) {
  const { deviceId, zone } = splitTargetId(targetId);
  const fullPayload = { ...payload, zone };
  if (deviceId === "host") {
    handleLocalDeviceCommand(fullPayload);
    return true;
  }
  const g = AppState.guests.get(deviceId);
  if (g && g.conn && g.conn.open) {
    try {
      g.conn.send(fullPayload);
      return true;
    } catch (_) {
      return false;
    }
  }
  return false;
}

/**
 * @param {string} deviceId
 * @param {any} payload
 * @returns {boolean}
 */
export function sendToDevice(deviceId, payload) {
  if (deviceId === "host") {
    handleLocalDeviceCommand(payload);
    return true;
  }
  const g = AppState.guests.get(deviceId);
  if (g && g.conn && g.conn.open) {
    try {
      g.conn.send(payload);
      return true;
    } catch (_) {
      return false;
    }
  }
  return false;
}

/** @param {any} msg */
async function handleGuestMessage(msg) {
  switch (msg.type) {
    case "WELCOME":
      AppState.guestNum = msg.targetNum;
      AppState.guestName = msg.name || `Tél. #${msg.targetNum}`;
      AppState.config.sensory = msg.sensory !== false;
      AppState.config.perfMode = !!msg.perfMode;
      applySoftMode(!!msg.softMode);
      applyPerfMode(AppState.config.perfMode);
      $("guest-badge-num").textContent = AppState.guestName;
      $("target-hud-label").textContent = AppState.guestName;
      $("btn-target-stop").classList.add("hidden");
      $("btn-target-pause").classList.add("hidden");
      $("target-score").classList.add("hidden");
      $("target-errors").classList.add("hidden");
      updateGuestWaitInfo(msg.zones || 1);
      await syncGuestContactless(!!msg.contactless);
      showView("view-guest-wait");
      AudioEngine.hit();
      break;

    case "CONFIG":
      if (msg.name) {
        AppState.guestName = msg.name;
        $("guest-badge-num").textContent = msg.name;
        $("target-hud-label").textContent = msg.name;
      }
      if (typeof msg.zones === "number") updateGuestWaitInfo(msg.zones);
      if (typeof msg.sensory === "boolean")
        AppState.config.sensory = msg.sensory;
      if (typeof msg.softMode === "boolean") applySoftMode(msg.softMode);
      if (typeof msg.perfMode === "boolean") {
        AppState.config.perfMode = msg.perfMode;
        applyPerfMode(msg.perfMode);
      }
      if (typeof msg.centerDot === "boolean")
        setCenterDotVisible(msg.centerDot);
      await syncGuestContactless(!!msg.contactless);
      break;

    case "KICKED":
      guestKicked = true;
      AppState.role = null;
      AudioEngine.setLowLatencyLock(false);
      setPauseOverlay(false, false);
      setRuleBanner("");
      ContactlessSensor.disable();
      WakeLockManager.release();
      showToast("Retiré de la session par l'Hôte");
      showView("view-home");
      break;

    case "TEST_FLASH":
      buildLocalTargetGrid(msg.zones || 1);
      setCenterDotVisible(false);
      showView("view-target");
      handleLocalDeviceCommand({
        type: "LIGHT",
        zone: "all",
        color: "green",
        interactive: false,
        ignoreMisclick: true,
        label: msg.name || AppState.guestName,
      });
      AudioEngine.hit();
      setTimeout(() => {
        handleLocalDeviceCommand({ type: "OFF", zone: "all" });
        showView("view-guest-wait");
      }, 550);
      break;

    case "COUNTDOWN":
      setPauseOverlay(false, false);
      showView("view-countdown");
      renderCountdownScreen(msg.value, msg.sub || "", msg.hint || "");
      if (msg.value === "GO!") AudioEngine.go();
      else AudioEngine.tick();
      break;

    case "REST":
      AudioEngine.setLowLatencyLock(false);
      setPauseOverlay(false, false);
      setRuleBanner("");
      ContactlessSensor.disarm();
      showView("view-countdown");
      renderCountdownScreen(
        msg.timeStr,
        msg.sub || "RÉCUPÉRATION",
        msg.hint || "",
      );
      if (msg.tick) AudioEngine.tick();
      break;

    case "START_TARGET":
      setPauseOverlay(false, false);
      applySoftMode(!!msg.softMode);
      if (typeof msg.perfMode === "boolean") {
        AppState.config.perfMode = msg.perfMode;
        applyPerfMode(msg.perfMode);
      }
      AudioEngine.setLowLatencyLock(!!AppState.config.perfMode);
      buildLocalTargetGrid(msg.zones || 1);
      setCenterDotVisible(!!msg.centerDot);
      $("target-hud-label").textContent = msg.name || AppState.guestName;
      setRuleBanner(msg.banner || "");
      showView("view-target");
      break;

    case "RULE_BANNER":
      setRuleBanner(msg.text || "");
      if (msg.sound === "switch") AudioEngine.ruleSwitch();
      break;

    case "PAUSED":
      AudioEngine.setLowLatencyLock(false);
      ContactlessSensor.disarm();
      handleLocalDeviceCommand({
        type: "OFF",
        zone: "all",
        ignoreMisclick: true,
      });
      setPauseOverlay(true, false);
      break;

    case "RESUMED":
      AudioEngine.setLowLatencyLock(!!AppState.config.perfMode);
      setPauseOverlay(false, false);
      break;

    case "CLOCK":
      updateTargetClockHUD(
        msg.timeStr,
        msg.setInfo || "",
        undefined,
        undefined,
        msg.speedStr || "",
      );
      break;

    case "LIGHT":
    case "OFF":
    case "FLASH":
    case "SIMON_INPUT":
    case "MIRROR_INPUT":
    case "SET_ZONES":
    case "SET_FORBIDDEN":
      handleLocalDeviceCommand(msg);
      break;

    case "END":
      AudioEngine.setLowLatencyLock(false);
      setPauseOverlay(false, false);
      setRuleBanner("");
      ContactlessSensor.disarm();
      hooks.onGuestEnd(msg.stats);
      break;

    case "LOBBY":
      AudioEngine.setLowLatencyLock(false);
      setPauseOverlay(false, false);
      setRuleBanner("");
      ContactlessSensor.disarm();
      showView("view-guest-wait");
      break;
  }
}

/** @param {number} zones */
function updateGuestWaitInfo(zones) {
  $("guest-zones-badge").textContent =
    zones === 1
      ? "Grille : 1 case (plein écran)"
      : `Grille : ${zones} cases tactiles`;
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
