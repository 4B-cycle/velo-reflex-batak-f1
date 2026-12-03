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
  buildLocalTargetGrid,
  handleLocalDeviceCommand,
  renderCountdownScreen,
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
    ],
  },
};

/** @type {any} */
let reconnectTimer = null;
let guestKicked = false;

/** @type {any} */
const hooks = {
  onPeersChanged: () => {},
  onHostMessage: () => {},
  onGuestEnd: () => {},
};

/** @param {any} callbacks */
export function configureNetworkHooks(callbacks) {
  Object.assign(hooks, callbacks);
}

export function initHostPeer() {
  cleanupPeer();
  AppState.role = "host";
  AppState.guests.clear();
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
      hooks.onPeersChanged();
    });

    peer.on("connection", (/** @type {any} */ conn) => {
      conn.on("open", () => {
        const num = getNextTargetNumber();
        const guest = {
          id: conn.peer,
          num,
          name: `Tél. #${num}`,
          zones: 1,
          conn,
        };
        AppState.guests.set(conn.peer, guest);
        ensureDeviceInOrder(conn.peer);

        conn.send({
          type: "WELCOME",
          targetNum: num,
          name: guest.name,
          zones: guest.zones,
          contactless: AppState.config.contactless && guest.zones === 1,
          sensory: AppState.config.sensory,
        });

        hooks.onPeersChanged();
        showToast(`${guest.name} connecté !`);
        AudioEngine.tick();
      });

      conn.on("data", (/** @type {any} */ msg) =>
        hooks.onHostMessage(conn.peer, msg),
      );

      conn.on("close", () => {
        const g = AppState.guests.get(conn.peer);
        if (g) {
          AppState.guests.delete(conn.peer);
          removeDeviceFromOrder(conn.peer);
          showToast(`${g.name} déconnecté`);
          hooks.onPeersChanged();
        }
      });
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

function getNextTargetNumber() {
  const used = new Set([1]);
  AppState.guests.forEach((/** @type {any} */ g) => used.add(g.num));
  let n = 2;
  while (used.has(n)) n++;
  return n;
}

/** @param {string} peerId */
export function kickGuest(peerId) {
  const g = AppState.guests.get(peerId);
  if (!g) return;
  try {
    if (g.conn && g.conn.open) g.conn.send({ type: "KICKED" });
    setTimeout(() => {
      try {
        g.conn.close();
      } catch (_) {}
    }, 80);
  } catch (_) {}
  AppState.guests.delete(peerId);
  removeDeviceFromOrder(peerId);
  showToast(`${g.name} retiré`);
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
    g.conn.send({ type: "TEST_FLASH", zones: g.zones, name: g.name });
    AudioEngine.hit();
    showToast(`Flash envoyé à ${g.name}`);
  }
}

/** @param {string} peerId */
export function syncGuestConfig(peerId) {
  const g = AppState.guests.get(peerId);
  if (!g || !g.conn || !g.conn.open) return;
  g.conn.send({
    type: "CONFIG",
    name: g.name,
    zones: g.zones,
    contactless: AppState.config.contactless && g.zones === 1,
    sensory: AppState.config.sensory,
  });
}

export function syncAllGuestsConfig() {
  AppState.guests.forEach((/** @type {any} */ g) => syncGuestConfig(g.id));
}

/**
 * Connexion Invité avec reconnexion automatique en cas de micro-coupure Wi-Fi / arrière-plan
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

  peer.on("open", () => {
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
    AppState.hostConn = conn;

    const timeout = setTimeout(() => {
      if (!conn.open) {
        if (isRetry && AppState.role === "guest" && !guestKicked) {
          scheduleGuestReconnect(code);
        } else {
          statusEl.textContent =
            "Impossible de joindre cette session. Vérifiez le code.";
        }
      }
    }, 6500);

    conn.on("open", () => {
      clearTimeout(timeout);
      statusEl.textContent = "";
      $("guest-wait-status").textContent = "● Connecté à l'Hôte";
      $("guest-wait-status").style.color = "var(--green)";
      WakeLockManager.acquire();
    });

    conn.on("data", (/** @type {any} */ msg) => handleGuestMessage(msg));

    conn.on("close", () => {
      setPauseOverlay(false, false);
      setRuleBanner("");
      if (AppState.role === "guest" && !guestKicked && AppState.lastGuestCode) {
        $("guest-wait-status").textContent = "⟳ Reconnexion auto...";
        $("guest-wait-status").style.color = "var(--amber)";
        showView("view-guest-wait");
        scheduleGuestReconnect(AppState.lastGuestCode);
      }
    });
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
  }, 2500);
}

export function cleanupPeer() {
  clearTimeout(reconnectTimer);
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
    if (g.conn && g.conn.open) g.conn.send(payload);
  });
}

/**
 * @param {string} targetId
 * @param {any} payload
 */
export function sendToTarget(targetId, payload) {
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
 * @param {string} deviceId
 * @param {any} payload
 */
export function sendToDevice(deviceId, payload) {
  if (deviceId === "host") {
    handleLocalDeviceCommand(payload);
  } else {
    const g = AppState.guests.get(deviceId);
    if (g && g.conn && g.conn.open) g.conn.send(payload);
  }
}

/** @param {any} msg */
async function handleGuestMessage(msg) {
  switch (msg.type) {
    case "WELCOME":
      AppState.guestNum = msg.targetNum;
      AppState.guestName = msg.name || `Tél. #${msg.targetNum}`;
      AppState.config.sensory = msg.sensory !== false;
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
      await syncGuestContactless(!!msg.contactless);
      break;

    case "KICKED":
      guestKicked = true;
      AppState.role = null;
      setPauseOverlay(false, false);
      setRuleBanner("");
      ContactlessSensor.disable();
      WakeLockManager.release();
      showToast("Retiré de la session par l'Hôte");
      showView("view-home");
      break;

    case "TEST_FLASH":
      buildLocalTargetGrid(msg.zones || 1);
      showView("view-target");
      handleLocalDeviceCommand({
        type: "LIGHT",
        zone: "all",
        color: "green",
        interactive: false,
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
      buildLocalTargetGrid(msg.zones || 1);
      $("target-hud-label").textContent = msg.name || AppState.guestName;
      setRuleBanner(msg.banner || "");
      showView("view-target");
      break;

    case "RULE_BANNER":
      setRuleBanner(msg.text || "");
      if (msg.sound === "switch") AudioEngine.ruleSwitch();
      break;

    case "PAUSED":
      ContactlessSensor.disarm();
      handleLocalDeviceCommand({ type: "OFF", zone: "all" });
      setPauseOverlay(true, false);
      break;

    case "RESUMED":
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
      handleLocalDeviceCommand(msg);
      break;

    case "END":
      setPauseOverlay(false, false);
      setRuleBanner("");
      ContactlessSensor.disarm();
      hooks.onGuestEnd(msg.stats);
      break;

    case "LOBBY":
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
