import {
  $,
  AppState,
  MODE_META,
  formatClock,
  showToast,
  showView,
  splitTargetId,
} from "./state.js";
import {
  AudioEngine,
  ContactlessSensor,
  WakeLockManager,
  speak,
} from "./hardware.js";
import { broadcastGuests, sendToDevice, sendToTarget } from "./network.js";
import {
  buildLocalTargetGrid,
  renderCountdownScreen,
  updateTargetClockHUD,
} from "./target-ui.js";
import { computeAnalytics, saveSessionToHistory } from "./storage.js";

/** @type {((stats: any, isHost: boolean) => void) | null} */
let onSessionFinished = null;

/** @param {(stats: any, isHost: boolean) => void} cb */
export function setResultsHandler(cb) {
  onSessionFinished = cb;
}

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

/**
 * Calcule le délai avant le prochain stimulus selon la config
 */
function getInterStimulusDelay() {
  const mode = AppState.config.mode;
  const delayMode = AppState.config.delayMode;
  if (mode === "bet" || delayMode === "course") {
    return 2000 + Math.floor(Math.random() * 5000); // 2s à 7s imprévisible
  }
  if (delayMode === "random") {
    return 300 + Math.floor(Math.random() * 900); // 0.3s à 1.2s
  }
  return 90; // Instantané
}

/** @param {string} deviceId */
function getDeviceName(deviceId) {
  if (deviceId === "host") return AppState.hostDevice.name;
  const g = AppState.guests.get(deviceId);
  return g ? g.name : "Inconnu";
}

export async function startSession() {
  AudioEngine.init();
  await WakeLockManager.acquire();

  const cfg = AppState.config;

  /** @type {Array<{ id: string, name: string, zones: number }>} */
  const devices = [];
  if (cfg.includeHost) {
    devices.push({
      id: "host",
      name: AppState.hostDevice.name,
      zones: AppState.hostDevice.zones,
    });
  }
  AppState.guests.forEach((/** @type {any} */ g) => {
    devices.push({ id: g.id, name: g.name, zones: g.zones });
  });

  /** @type {string[]} */
  const targets = [];
  devices.forEach((dev) => {
    for (let z = 0; z < dev.zones; z++) {
      targets.push(`${dev.id}:${z}`);
    }
  });

  if (targets.length === 0) {
    showToast("Aucune cible active ! Activez l'Hôte ou connectez un GSM.");
    return;
  }
  if (
    (cfg.mode === "peripheral" ||
      cfg.mode === "mirror" ||
      cfg.mode === "breach") &&
    targets.length < 2
  ) {
    showToast(
      `${MODE_META[cfg.mode].label} nécessite au moins 2 cases au total.`,
    );
    return;
  }

  // Caméra sans contact sur l'Hôte uniquement si inclus + 1 case
  const hostContactless =
    cfg.includeHost && cfg.contactless && AppState.hostDevice.zones === 1;
  if (hostContactless) {
    const ok = await ContactlessSensor.enable();
    $("target-hud-cam").classList.toggle("hidden", !ok);
  } else {
    ContactlessSensor.disable();
    $("target-hud-cam").classList.add("hidden");
  }

  const g = AppState.game;
  clearGameTimers();
  g.running = true;
  g.inRest = false;
  g.currentSet = 1;
  g.devices = devices;
  g.targets = targets;
  g.stimCounter = 0;
  g.activeStimuli.clear();
  g.lastTargetId = null;
  g.lastCrashAt = 0;
  g.score = 0;
  g.validHits = 0;
  g.setValidHits = 0;
  g.errors = 0;
  g.missed = 0;
  g.reactionTimes = [];
  g.eventsLog = [];
  g.simonSeq = [];
  g.simonStep = 0;
  g.simonAccepting = false;
  g.simonSuccessCount = 0;
  g.mirrorExpected = null;
  g.sessionStartTime = performance.now();

  launchSetCountdown();
}

function launchSetCountdown() {
  const g = AppState.game;
  const cfg = AppState.config;
  const sub =
    cfg.sets > 1
      ? `SÉRIE ${g.currentSet} / ${cfg.sets}`
      : MODE_META[cfg.mode].label;
  const steps = ["3", "2", "1", "GO!"];

  showView("view-countdown");
  if (cfg.sets > 1) speak(`Série ${g.currentSet}`);

  steps.forEach((val, idx) => {
    addGameTimer(() => {
      renderCountdownScreen(
        val,
        sub,
        cfg.mode === "stroop"
          ? cfg.stroopRule === "word"
            ? "Consigne : SUIVRE LE MOT"
            : "Consigne : SUIVRE LA COULEUR"
          : "",
      );
      if (val === "GO!") AudioEngine.go();
      else AudioEngine.tick();
      broadcastGuests({ type: "COUNTDOWN", value: val, sub });
    }, idx * 750);
  });

  addGameTimer(() => beginSetLoop(), steps.length * 750);
}

function beginSetLoop() {
  const g = AppState.game;
  const cfg = AppState.config;
  g.inRest = false;
  g.setValidHits = 0;
  g.setStartTime = performance.now();
  g.announcedTenSec = false;
  g.lastClockBroadcast = 0;

  // Chaque Invité démarre avec son propre nombre de cases
  AppState.guests.forEach((/** @type {any} */ guest) => {
    sendToDevice(guest.id, {
      type: "START_TARGET",
      zones: guest.zones,
      name: guest.name,
    });
  });

  if (cfg.includeHost) {
    buildLocalTargetGrid(AppState.hostDevice.zones);
    $("target-hud-label").textContent = AppState.hostDevice.name;
    $("btn-target-stop").classList.remove("hidden");
    showView("view-target");
  } else {
    buildHostDashboardGrid();
    $("dash-mode-name").textContent = MODE_META[cfg.mode].label;
    $("dash-set-info").textContent =
      cfg.sets > 1 ? `Série ${g.currentSet}/${cfg.sets}` : "";
    showView("view-host-dashboard");
  }

  syncClockAndHUD(true);

  if (g.clockInterval) clearInterval(g.clockInterval);
  g.clockInterval = setInterval(() => {
    if (!g.running || g.inRest) return;
    const elapsedSec = (performance.now() - g.setStartTime) / 1000;

    if (cfg.goalType === "time") {
      const rem = cfg.goalValue - elapsedSec;
      if (
        rem <= 10.2 &&
        rem > 9.5 &&
        !g.announcedTenSec &&
        cfg.goalValue >= 30
      ) {
        g.announcedTenSec = true;
        speak("Dix secondes");
      }
      if (rem <= 0) {
        finishCurrentSet();
        return;
      }
    }
    syncClockAndHUD(false);
  }, 200);

  spawnNextStimulus();
}

function finishCurrentSet() {
  const g = AppState.game;
  const cfg = AppState.config;
  clearGameTimers();
  ContactlessSensor.disarm();
  g.activeStimuli.clear();

  if (g.currentSet < cfg.sets) {
    g.inRest = true;
    g.currentSet += 1;
    let remRest = cfg.restSec;

    AudioEngine.finish();
    speak(`Récupération ${remRest} secondes`);
    showView("view-countdown");

    const updateRest = () => {
      const timeStr = `${remRest}s`;
      renderCountdownScreen(
        timeStr,
        "RÉCUPÉRATION",
        `Prochaine : Série ${g.currentSet} / ${cfg.sets}`,
      );
      broadcastGuests({
        type: "REST",
        timeStr,
        nextSet: g.currentSet,
        totalSets: cfg.sets,
        tick: remRest <= 3 && remRest > 0,
      });
      if (remRest <= 3 && remRest > 0) AudioEngine.tick();
    };

    updateRest();
    g.clockInterval = setInterval(() => {
      if (!g.running) return;
      remRest -= 1;
      if (remRest <= 0) {
        clearInterval(g.clockInterval);
        g.clockInterval = null;
        launchSetCountdown();
      } else {
        updateRest();
      }
    }, 1000);
  } else {
    endSession();
  }
}

function buildHostDashboardGrid() {
  const grid = $("dash-targets-grid");
  grid.innerHTML = "";

  AppState.game.devices.forEach((/** @type {any} */ dev) => {
    const box = document.createElement("div");
    box.className = "dash-device-box";

    const title = document.createElement("div");
    title.className = "dash-device-title";
    title.textContent = `${dev.name} (${dev.zones}c)`;
    box.appendChild(title);

    const miniGrid = document.createElement("div");
    miniGrid.className = "dash-mini-grid";
    miniGrid.dataset.zones = String(dev.zones);

    for (let z = 0; z < dev.zones; z++) {
      const cell = document.createElement("div");
      cell.className = "dash-cell";
      cell.id = `dash-cell-${dev.id}-${z}`;
      cell.textContent = dev.zones === 1 ? "●" : String(z + 1);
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

/**
 * Met à jour l'affichage temps/score local et synchronise le chrono vers TOUS les Invités
 * @param {boolean} forceBroadcast
 */
function syncClockAndHUD(forceBroadcast) {
  const g = AppState.game;
  const cfg = AppState.config;
  const elapsedSec = (performance.now() - g.setStartTime) / 1000;

  let timeStr = "";
  let timeLbl = "";
  if (cfg.goalType === "time") {
    timeStr = formatClock(cfg.goalValue - elapsedSec);
    timeLbl = "Restant";
  } else {
    timeStr = `${Math.max(0, cfg.goalValue - g.setValidHits)} rest.`;
    timeLbl = "Cibles";
  }

  const setInfo = cfg.sets > 1 ? `S${g.currentSet}/${cfg.sets}` : "";

  // Dashboard télécommande
  $("dash-timer").textContent = timeStr;
  $("dash-timer-lbl").textContent = timeLbl;
  $("dash-score").textContent = String(g.score);
  $("dash-errors").textContent = String(g.errors);

  // HUD Hôte cible
  if (cfg.includeHost) {
    updateTargetClockHUD(timeStr, setInfo, g.score, g.errors);
  }

  // Synchronisation du chrono sur chaque GSM Invité (toutes les 500ms ou sur changement)
  const now = performance.now();
  if (forceBroadcast || now - g.lastClockBroadcast >= 500) {
    g.lastClockBroadcast = now;
    broadcastGuests({ type: "CLOCK", timeStr, setInfo });
  }
}

/**
 * @param {string} targetId
 * @param {string} color
 * @param {string} action
 * @param {number} [reactionMs]
 */
function recordEvent(targetId, color, action, reactionMs = 0) {
  const g = AppState.game;
  const { deviceId, zone } = splitTargetId(targetId);
  g.eventsLog.push({
    tSec: ((performance.now() - g.sessionStartTime) / 1000).toFixed(2),
    set: g.currentSet,
    deviceId,
    deviceName: getDeviceName(deviceId),
    zone,
    color,
    action,
    reactionMs,
  });
}

/** @param {string[]} [excludeList] */
function pickRandomTarget(excludeList = []) {
  const pool = AppState.game.targets.filter(
    (/** @type {string} */ t) => !excludeList.includes(t),
  );
  const list = pool.length > 0 ? pool : AppState.game.targets;
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * Événement aléatoire : Alarme Chute / Freinage d'urgence (tous les écrans rouges)
 */
function triggerCrashAlert() {
  const g = AppState.game;
  const stimId = ++g.stimCounter;
  g.lastCrashAt = performance.now();
  g.activeStimuli.clear();

  g.targets.forEach((/** @type {string} */ tId) => {
    g.activeStimuli.set(tId, {
      stimId,
      color: "red",
      isHitTarget: false,
      isCrash: true,
    });
    updateDashboardCell(tId, "red");
  });

  g.devices.forEach((/** @type {any} */ dev) => {
    sendToDevice(dev.id, {
      type: "LIGHT",
      zone: "all",
      stimId,
      color: "red",
      interactive: true,
      label: "CHUTE !",
      sound: "alarm",
    });
  });
  if (!AppState.config.includeHost) AudioEngine.alarm();

  addGameTimer(() => {
    // Si personne n'a touché pendant les 1100ms, inhibition réussie
    const first = g.activeStimuli.values().next().value;
    if (first && first.stimId === stimId) {
      g.activeStimuli.clear();
      g.devices.forEach((/** @type {any} */ dev) =>
        sendToDevice(dev.id, { type: "OFF", zone: "all" }),
      );
      g.targets.forEach((/** @type {string} */ t) =>
        updateDashboardCell(t, null),
      );
      AudioEngine.inhibitOk();
      addGameTimer(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, 1150);
}

function spawnNextStimulus() {
  const g = AppState.game;
  const cfg = AppState.config;
  if (!g.running || g.inRest) return;

  if (cfg.goalType === "hits" && g.setValidHits >= cfg.goalValue) {
    finishCurrentSet();
    return;
  }

  g.activeStimuli.clear();
  const mode = cfg.mode;

  // Vérifie si l'Alarme Chute doit se déclencher (Batak, Go/No-Go, BET, Stroop)
  const crashEligible = ["batak", "gonogo", "bet", "stroop"].includes(mode);
  if (
    cfg.crashAlert &&
    crashEligible &&
    performance.now() - g.lastCrashAt > 12000 &&
    Math.random() < 0.09
  ) {
    triggerCrashAlert();
    return;
  }

  // --- 1. BATAK CLASSIQUE ---
  if (mode === "batak") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;
    g.activeStimuli.set(tId, { stimId, color: "green", isHitTarget: true });
    sendToTarget(tId, {
      type: "LIGHT",
      stimId,
      color: "green",
      interactive: true,
    });
    updateDashboardCell(tId, "green");

    if (cfg.timeoutMs > 0) {
      scheduleTimeout(tId, stimId, "green", cfg.timeoutMs);
    }
  }

  // --- 2. CYCLISME GO / NO-GO ---
  else if (mode === "gonogo") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const isTrap = Math.random() < 0.28;
    const color = isTrap ? "red" : "green";
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tId, { stimId, color, isHitTarget: !isTrap });
    sendToTarget(tId, { type: "LIGHT", stimId, color, interactive: true });
    updateDashboardCell(tId, color);

    if (isTrap) {
      scheduleTrapClear(tId, stimId, cfg.noGoMs);
    } else if (cfg.timeoutMs > 0) {
      scheduleTimeout(tId, stimId, "green", cfg.timeoutMs);
    }
  }

  // --- 3. VISION PÉRIPHÉRIQUE (PELOTON) ---
  else if (mode === "peripheral") {
    const tGreen = pickRandomTarget([]);
    // Favorise un appareil différent si 2+ appareils sont connectés
    const greenDev = splitTargetId(tGreen).deviceId;
    const otherDevTargets = g.targets.filter(
      (/** @type {string} */ t) => splitTargetId(t).deviceId !== greenDev,
    );
    const tBlue =
      otherDevTargets.length > 0
        ? otherDevTargets[Math.floor(Math.random() * otherDevTargets.length)]
        : pickRandomTarget([tGreen]);

    const stimId = ++g.stimCounter;
    g.activeStimuli.set(tGreen, { stimId, color: "green", isHitTarget: true });
    g.activeStimuli.set(tBlue, { stimId, color: "blue", isHitTarget: true });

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

  // --- 4. SÉQUENCE MÉMOIRE (SIMON) ---
  else if (mode === "simon") {
    g.simonAccepting = false;
    g.simonStep = 0;
    const seqLen = g.simonSuccessCount >= 2 ? 4 : 3;
    g.simonSeq = [];

    for (let i = 0; i < seqLen; i++) {
      const prev = i > 0 && g.targets.length > 1 ? [g.simonSeq[i - 1]] : [];
      g.simonSeq.push(pickRandomTarget(prev));
    }

    g.devices.forEach((/** @type {any} */ dev) => {
      sendToDevice(dev.id, {
        type: "OFF",
        zone: "all",
        label: dev.zones === 1 ? "OBSERVEZ" : undefined,
      });
    });
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );

    const stepMs = 660;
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
            if (!cfg.includeHost) AudioEngine.simonNote(noteIdx);
          },
          320 + idx * stepMs,
        );

        addGameTimer(
          () => {
            const dev = g.devices.find(
              (/** @type {any} */ d) => d.id === splitTargetId(tId).deviceId,
            );
            sendToTarget(tId, {
              type: "OFF",
              label: dev && dev.zones === 1 ? "OBSERVEZ" : undefined,
            });
            updateDashboardCell(tId, null);
          },
          320 + idx * stepMs + 420,
        );
      },
    );

    addGameTimer(
      () => {
        const stimId = ++g.stimCounter;
        g.simonAccepting = true;
        AudioEngine.tick();
        g.targets.forEach((/** @type {string} */ tId) => {
          g.activeStimuli.set(tId, {
            stimId,
            color: "simon",
            isHitTarget: true,
          });
        });
        g.devices.forEach((/** @type {any} */ dev) => {
          sendToDevice(dev.id, { type: "SIMON_INPUT", zone: "all", stimId });
        });
      },
      320 + seqLen * stepMs + 120,
    );
  }

  // --- 5. BET LONG Z2 (HOME-TRAINER) ---
  else if (mode === "bet") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;
    const roll = Math.random();

    let color = "green";
    let label = "GO !";
    let isHitTarget = true;

    if (roll < 0.28) {
      // Piège rouge classique
      color = "red";
      label = "STOP !";
      isHitTarget = false;
    } else if (roll < 0.45) {
      // Conflit Stroop (règle couleur : vert + "STOP" = toucher, rouge + "GO" = ne pas toucher)
      if (Math.random() < 0.5) {
        color = "green";
        label = "STOP";
        isHitTarget = true;
      } else {
        color = "red";
        label = "GO";
        isHitTarget = false;
      }
    }

    g.activeStimuli.set(tId, { stimId, color, isHitTarget });
    sendToTarget(tId, {
      type: "LIGHT",
      stimId,
      color,
      label,
      interactive: true,
    });
    updateDashboardCell(tId, color);

    if (!isHitTarget) {
      scheduleTrapClear(tId, stimId, cfg.noGoMs);
    } else {
      // Auto-timeout de 2.5s en BET Z2 pour ne jamais bloquer si le cycliste boit
      scheduleTimeout(
        tId,
        stimId,
        color,
        cfg.timeoutMs > 0 ? cfg.timeoutMs : 2500,
      );
    }
  }

  // --- 6. OUVERTURE DE BRÈCHE (SPRINT / PLACEMENT) ---
  else if (mode === "breach") {
    const stimId = ++g.stimCounter;
    // Phase 1 : tout le peloton est bloqué (toutes les cases en rouge)
    g.targets.forEach((/** @type {string} */ tId) => {
      g.activeStimuli.set(tId, { stimId, color: "red", isHitTarget: false });
      updateDashboardCell(tId, "red");
    });
    g.devices.forEach((/** @type {any} */ dev) => {
      sendToDevice(dev.id, {
        type: "LIGHT",
        zone: "all",
        stimId,
        color: "red",
        interactive: true,
        label: dev.zones === 1 ? "BLOQUÉ" : "✕",
      });
    });

    // Phase 2 : après un délai aléatoire, UNE brèche verte s'ouvre brièvement
    const waitMs = 450 + Math.floor(Math.random() * 950);
    addGameTimer(() => {
      const check = g.activeStimuli.values().next().value;
      if (!check || check.stimId !== stimId) return; // Déjà déclenché par une erreur rouge

      const openTarget = pickRandomTarget(
        g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
      );
      g.lastTargetId = openTarget;
      const openStimId = ++g.stimCounter;

      // Met à jour tous les stimId pour l'ouverture
      g.targets.forEach((/** @type {string} */ tId) => {
        const isGap = tId === openTarget;
        g.activeStimuli.set(tId, {
          stimId: openStimId,
          color: isGap ? "green" : "red",
          isHitTarget: isGap,
        });
      });

      g.devices.forEach((/** @type {any} */ dev) => {
        for (let z = 0; z < dev.zones; z++) {
          const tId = `${dev.id}:${z}`;
          const isGap = tId === openTarget;
          sendToTarget(tId, {
            type: "LIGHT",
            stimId: openStimId,
            color: isGap ? "green" : "red",
            interactive: true,
            label: isGap
              ? dev.zones === 1
                ? "BRÈCHE !"
                : "GO"
              : dev.zones === 1
                ? "BLOQUÉ"
                : "✕",
          });
          updateDashboardCell(tId, isGap ? "green" : "red");
        }
      });

      // Fermeture de la brèche si non touchée à temps
      addGameTimer(() => {
        const gap = g.activeStimuli.get(openTarget);
        if (gap && gap.stimId === openStimId) {
          g.activeStimuli.clear();
          g.missed += 1;
          recordEvent(openTarget, "green", "miss", 0);
          AudioEngine.miss();
          syncClockAndHUD(true);
          addGameTimer(() => spawnNextStimulus(), 220);
        }
      }, cfg.breachMs);
    }, waitMs);
  }

  // --- 7. CONFLIT / FEINTE D'ATTAQUE (STROOP) ---
  else if (mode === "stroop") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;

    const bgGreen = Math.random() < 0.55;
    const color = bgGreen ? "green" : "red";
    // 65% de conflits contradictoires pour challenger le cerveau
    const conflict = Math.random() < 0.65;
    const word = conflict ? (bgGreen ? "STOP" : "GO") : bgGreen ? "GO" : "STOP";

    const isHitTarget = cfg.stroopRule === "word" ? word === "GO" : bgGreen;

    g.activeStimuli.set(tId, { stimId, color, isHitTarget });
    sendToTarget(tId, {
      type: "LIGHT",
      stimId,
      color,
      label: word,
      interactive: true,
    });
    updateDashboardCell(tId, color);

    if (!isHitTarget) {
      scheduleTrapClear(tId, stimId, cfg.noGoMs);
    } else if (cfg.timeoutMs > 0) {
      scheduleTimeout(tId, stimId, color, cfg.timeoutMs);
    }
  }

  // --- 8. MIROIR / DISSOCIATION (FLÈCHES) ---
  else if (mode === "mirror") {
    const n = g.targets.length;
    const cueIdx = Math.floor(Math.random() * n);
    let dir = 1; // +1 = droite, -1 = gauche
    if (cueIdx === 0) dir = 1;
    else if (cueIdx === n - 1) dir = -1;
    else dir = Math.random() < 0.5 ? -1 : 1;

    const cueTarget = g.targets[cueIdx];
    const expectedTarget = g.targets[cueIdx + dir];
    const arrow = dir === 1 ? "→" : "←";
    const stimId = ++g.stimCounter;

    g.mirrorExpected = expectedTarget;

    g.targets.forEach((/** @type {string} */ tId) => {
      const isExpected = tId === expectedTarget;
      g.activeStimuli.set(tId, {
        stimId,
        color: tId === cueTarget ? "blue" : "mirror",
        isHitTarget: isExpected,
      });
    });

    // Toutes les cases deviennent cliquables, seule la cible indice affiche la flèche bleue
    g.devices.forEach((/** @type {any} */ dev) => {
      sendToDevice(dev.id, { type: "MIRROR_INPUT", zone: "all", stimId });
    });
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );

    sendToTarget(cueTarget, {
      type: "LIGHT",
      stimId,
      color: "blue",
      interactive: true,
      label: arrow,
    });
    updateDashboardCell(cueTarget, "blue");
  }
}

/**
 * @param {string} tId
 * @param {number} stimId
 * @param {number} ms
 */
function scheduleTrapClear(tId, stimId, ms) {
  addGameTimer(() => {
    const g = AppState.game;
    const curr = g.activeStimuli.get(tId);
    if (curr && curr.stimId === stimId) {
      g.activeStimuli.delete(tId);
      sendToTarget(tId, { type: "OFF" });
      updateDashboardCell(tId, null);
      recordEvent(tId, curr.color, "inhibit", 0);
      AudioEngine.inhibitOk();
      addGameTimer(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, ms);
}

/**
 * @param {string} tId
 * @param {number} stimId
 * @param {string} color
 * @param {number} ms
 */
function scheduleTimeout(tId, stimId, color, ms) {
  addGameTimer(() => {
    const g = AppState.game;
    const curr = g.activeStimuli.get(tId);
    if (curr && curr.stimId === stimId) {
      g.activeStimuli.delete(tId);
      g.missed += 1;
      sendToTarget(tId, { type: "OFF" });
      updateDashboardCell(tId, null);
      recordEvent(tId, color, "miss", 0);
      AudioEngine.miss();
      syncClockAndHUD(true);
      addGameTimer(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, ms);
}

/**
 * Traite un appui reçu sur l'Hôte (venant de l'Hôte ou d'un Invité)
 * @param {string} senderDeviceId
 * @param {any} msg
 */
export function handleHostIncomingMessage(senderDeviceId, msg) {
  if (msg.type !== "HIT") return;
  const g = AppState.game;
  const cfg = AppState.config;
  if (!g.running || g.inRest) return;

  const zone = typeof msg.zone === "number" ? msg.zone : 0;
  const targetId = `${senderDeviceId}:${zone}`;
  const stim = g.activeStimuli.get(targetId);
  if (!stim || stim.stimId !== msg.stimId) return;

  // --- ALARME CHUTE TOUCHÉE ---
  if (stim.isCrash) {
    g.activeStimuli.clear();
    g.score -= 2;
    g.errors += 1;
    recordEvent(targetId, "red", "error", msg.reactionMs);
    g.devices.forEach((/** @type {any} */ dev) =>
      sendToDevice(dev.id, { type: "OFF", zone: "all" }),
    );
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );
    if (!cfg.includeHost) AudioEngine.error();
    syncClockAndHUD(true);
    addGameTimer(() => spawnNextStimulus(), 450);
    return;
  }

  // --- SIMON ---
  if (cfg.mode === "simon") {
    if (!g.simonAccepting) return;
    const expectedTarget = g.simonSeq[g.simonStep];

    if (targetId === expectedTarget) {
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, "blue", "hit", msg.reactionMs);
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
        g.devices.forEach((/** @type {any} */ dev) => {
          sendToDevice(dev.id, {
            type: "OFF",
            zone: "all",
            label: dev.zones === 1 ? "BRAVO !" : undefined,
          });
        });
        syncClockAndHUD(true);
        addGameTimer(() => spawnNextStimulus(), 520);
      } else {
        syncClockAndHUD(true);
      }
    } else {
      g.simonAccepting = false;
      g.errors += 1;
      recordEvent(targetId, "red", "error", msg.reactionMs);
      g.devices.forEach((/** @type {any} */ dev) =>
        sendToDevice(dev.id, { type: "OFF", zone: "all" }),
      );
      sendToTarget(targetId, {
        type: "FLASH",
        color: "red",
        duration: 360,
        label: "✕",
        sound: "error",
      });
      if (!cfg.includeHost) AudioEngine.error();
      syncClockAndHUD(true);
      addGameTimer(() => spawnNextStimulus(), 600);
    }
    return;
  }

  // --- MIROIR / DISSOCIATION ---
  if (cfg.mode === "mirror") {
    g.activeStimuli.clear();
    g.devices.forEach((/** @type {any} */ dev) =>
      sendToDevice(dev.id, { type: "OFF", zone: "all" }),
    );
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );

    if (stim.isHitTarget) {
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, "blue", "hit", msg.reactionMs);
      sendToTarget(targetId, {
        type: "FLASH",
        color: "green",
        duration: 180,
        label: "✓",
      });
      if (!cfg.includeHost) AudioEngine.hit();
    } else {
      g.score -= 1;
      g.errors += 1;
      recordEvent(targetId, "red", "error", msg.reactionMs);
      sendToTarget(targetId, {
        type: "FLASH",
        color: "red",
        duration: 280,
        label: "✕",
        sound: "error",
      });
      if (!cfg.includeHost) AudioEngine.error();
    }
    syncClockAndHUD(true);
    addGameTimer(
      () => spawnNextStimulus(),
      Math.max(240, getInterStimulusDelay()),
    );
    return;
  }

  // --- OUVERTURE DE BRÈCHE ---
  if (cfg.mode === "breach") {
    g.activeStimuli.clear();
    g.devices.forEach((/** @type {any} */ dev) =>
      sendToDevice(dev.id, { type: "OFF", zone: "all" }),
    );
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );

    if (stim.isHitTarget) {
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, "green", "hit", msg.reactionMs);
      sendToTarget(targetId, {
        type: "FLASH",
        color: "green",
        duration: 160,
        label: "✓",
      });
      if (!cfg.includeHost) AudioEngine.hit();
    } else {
      g.score -= 1;
      g.errors += 1;
      recordEvent(targetId, "red", "error", msg.reactionMs);
      if (!cfg.includeHost) AudioEngine.error();
    }
    syncClockAndHUD(true);
    addGameTimer(() => spawnNextStimulus(), 220);
    return;
  }

  // --- BATAK, GO/NO-GO, BET Z2, STROOP, VISION PÉRIPHÉRIQUE ---
  g.activeStimuli.delete(targetId);
  sendToTarget(targetId, { type: "OFF" });
  updateDashboardCell(targetId, null);

  if (!stim.isHitTarget) {
    g.score -= 1;
    g.errors += 1;
    recordEvent(targetId, stim.color, "error", msg.reactionMs);
    if (!cfg.includeHost) AudioEngine.error();
    syncClockAndHUD(true);
    addGameTimer(
      () => spawnNextStimulus(),
      Math.max(260, getInterStimulusDelay()),
    );
  } else {
    g.score += 1;
    g.validHits += 1;
    g.setValidHits += 1;
    g.reactionTimes.push(msg.reactionMs);
    recordEvent(targetId, stim.color, "hit", msg.reactionMs);
    if (!cfg.includeHost) AudioEngine.hit();
    syncClockAndHUD(true);

    if (g.activeStimuli.size === 0) {
      addGameTimer(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }
}

export function endSession() {
  const g = AppState.game;
  if (!g.running) return;
  g.running = false;
  g.inRest = false;
  clearGameTimers();
  ContactlessSensor.disarm();

  const analytics = computeAnalytics(g.eventsLog, g.reactionTimes);
  const totalSec = ((performance.now() - g.sessionStartTime) / 1000).toFixed(1);

  const stats = {
    mode: AppState.config.mode,
    modeName: `${MODE_META[AppState.config.mode].label} (${g.targets.length} cibles)`,
    score: g.score,
    errors: g.errors,
    missed: g.missed,
    avgRt: analytics.avgRt,
    bestRt: analytics.bestRt,
    drift: analytics.drift,
    perDevice: analytics.perDevice,
    duration: totalSec,
    isPB: false,
  };

  stats.isPB = saveSessionToHistory(stats);
  AppState.lastCompletedSession = { ...stats, eventsLog: [...g.eventsLog] };

  AudioEngine.finish();
  speak("Fin de série");
  broadcastGuests({ type: "END", stats });

  if (onSessionFinished) onSessionFinished(stats, true);
}
