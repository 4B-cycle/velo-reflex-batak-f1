import {
  $,
  AppState,
  MODE_META,
  formatClock,
  getOrderedDevices,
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
  setPauseOverlay,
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
    if (AppState.game.running && !AppState.game.paused) fn();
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

function getInterStimulusDelay() {
  const mode = AppState.config.mode;
  const delayMode = AppState.config.delayMode;
  if (mode === "bet" || delayMode === "course") {
    return 2000 + Math.floor(Math.random() * 5000);
  }
  if (delayMode === "random") {
    return 300 + Math.floor(Math.random() * 900);
  }
  return 90;
}

/** @param {string} deviceId */
function getDeviceName(deviceId) {
  if (deviceId === "host") return AppState.hostDevice.name;
  const g = AppState.guests.get(deviceId);
  return g ? g.name : "Inconnu";
}

/**
 * Applique la configuration d'un bloc de routine dans AppState.config
 * @param {any} block
 */
function applyRoutineBlockConfig(block) {
  const cfg = AppState.config;
  cfg.mode = block.mode || "batak";
  cfg.goalType = block.goalType || "time";
  cfg.goalValue = block.goalValue || 45;
  cfg.sets = block.sets || 1;
  cfg.restSec = block.restSec || 20;
  cfg.delayMode =
    block.delayMode || (cfg.mode === "bet" ? "course" : "instant");
  if (block.noGoMs) cfg.noGoMs = block.noGoMs;
  if (block.breachMs) cfg.breachMs = block.breachMs;
  if (block.stroopRule) cfg.stroopRule = block.stroopRule;
  if (typeof block.crashAlert === "boolean") cfg.crashAlert = block.crashAlert;
  if (typeof block.autoScale === "boolean") cfg.autoScale = block.autoScale;

  AppState.game.liveNoGoMs = cfg.noGoMs;
  AppState.game.liveBreachMs = cfg.breachMs;
  AppState.game.streakGood = 0;
  AppState.game.streakBad = 0;
}

/**
 * Lance une routine multi-blocs mains libres
 * @param {any} routine
 */
export async function startRoutine(routine) {
  if (!routine || !routine.blocks || routine.blocks.length === 0) return;
  AppState.lastRoutineLaunched = routine;
  AppState.game.routine = {
    name: routine.name,
    blocks: routine.blocks,
    blockIdx: 0,
  };
  applyRoutineBlockConfig(routine.blocks[0]);
  await startSession(true);
}

/**
 * Démarre une série simple (ou le 1er bloc d'une routine)
 * @param {boolean} [isRoutineStart]
 */
export async function startSession(isRoutineStart = false) {
  AudioEngine.init();
  await WakeLockManager.acquire();

  if (!isRoutineStart) {
    AppState.game.routine = null;
    AppState.lastRoutineLaunched = null;
  }

  const cfg = AppState.config;
  const activeDevices = getOrderedDevices().filter((d) => d.active);

  /** @type {string[]} */
  const targets = [];
  activeDevices.forEach((dev) => {
    for (let z = 0; z < dev.zones; z++) {
      targets.push(`${dev.id}:${z}`);
    }
  });

  if (targets.length === 0) {
    showToast("Aucune cible active ! Activez l'Hôte ou connectez un GSM.");
    return;
  }

  // Vérification si la session ou un bloc de routine exige >= 2 cibles
  const modesUsed = AppState.game.routine
    ? AppState.game.routine.blocks.map((/** @type {any} */ b) => b.mode)
    : [cfg.mode];
  const needsTwo = modesUsed.some((/** @type {string} */ m) =>
    ["peripheral", "mirror", "breach"].includes(m),
  );
  if (needsTwo && targets.length < 2) {
    showToast(
      "Mettez au moins 2 cases (onglet GSM) ou connectez un 2e téléphone.",
    );
    return;
  }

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
  setPauseOverlay(false, true);
  g.running = true;
  g.paused = false;
  g.inRest = false;
  g.currentSet = 1;
  g.devices = activeDevices;
  g.targets = targets;
  g.stimCounter = 0;
  g.activeStimuli.clear();
  g.lastTargetId = null;
  g.lastCrashAt = 0;
  g.liveNoGoMs = cfg.noGoMs;
  g.liveBreachMs = cfg.breachMs;
  g.streakGood = 0;
  g.streakBad = 0;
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
  g.sessionStartTime = performance.now();

  launchSetCountdown();
}

/**
 * Met en pause ou reprend la session en cours (utile en BET Z2)
 */
export function togglePauseSession() {
  const g = AppState.game;
  if (!g.running || g.inRest) return;

  if (!g.paused) {
    g.paused = true;
    g.pausedAt = performance.now();
    clearGameTimers();
    ContactlessSensor.disarm();
    g.activeStimuli.clear();
    g.devices.forEach((/** @type {any} */ dev) =>
      sendToDevice(dev.id, { type: "OFF", zone: "all" }),
    );
    g.targets.forEach((/** @type {string} */ t) =>
      updateDashboardCell(t, null),
    );
    setPauseOverlay(true, true);
    broadcastGuests({ type: "PAUSED" });
    speak("Pause");
  } else {
    const delta = performance.now() - g.pausedAt;
    g.setStartTime += delta;
    g.sessionStartTime += delta;
    g.paused = false;
    setPauseOverlay(false, true);
    broadcastGuests({ type: "RESUMED" });
    AudioEngine.go();
    startSetClockLoop();
    addGameTimer(() => spawnNextStimulus(), 600);
  }
}

function launchSetCountdown() {
  const g = AppState.game;
  const cfg = AppState.config;
  const modeLbl = MODE_META[cfg.mode].label;
  const blockTag = g.routine
    ? `BLOC ${g.routine.blockIdx + 1}/${g.routine.blocks.length} · `
    : "";
  const sub =
    cfg.sets > 1
      ? `${blockTag}SÉRIE ${g.currentSet}/${cfg.sets}`
      : `${blockTag}${modeLbl}`;
  const hint =
    cfg.mode === "stroop"
      ? cfg.stroopRule === "word"
        ? "Consigne : SUIVRE LE MOT"
        : "Consigne : SUIVRE LA COULEUR"
      : modeLbl;

  const steps = ["3", "2", "1", "GO!"];
  showView("view-countdown");
  if (g.routine && g.currentSet === 1) speak(modeLbl.replace(/^\d+\.\s*/, ""));
  else if (cfg.sets > 1) speak(`Série ${g.currentSet}`);

  steps.forEach((val, idx) => {
    addGameTimer(() => {
      renderCountdownScreen(val, sub, hint);
      if (val === "GO!") AudioEngine.go();
      else AudioEngine.tick();
      broadcastGuests({ type: "COUNTDOWN", value: val, sub, hint });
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
    $("btn-target-pause").classList.remove("hidden");
    showView("view-target");
  } else {
    buildHostDashboardGrid();
    $("dash-mode-name").textContent = MODE_META[cfg.mode].label;
    $("dash-set-info").textContent =
      cfg.sets > 1 ? `Série ${g.currentSet}/${cfg.sets}` : "";
    showView("view-host-dashboard");
  }

  syncClockAndHUD(true);
  startSetClockLoop();
  spawnNextStimulus();
}

function startSetClockLoop() {
  const g = AppState.game;
  const cfg = AppState.config;
  if (g.clockInterval) clearInterval(g.clockInterval);

  g.clockInterval = setInterval(() => {
    if (!g.running || g.inRest || g.paused) return;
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
}

function finishCurrentSet() {
  const g = AppState.game;
  const cfg = AppState.config;
  clearGameTimers();
  ContactlessSensor.disarm();
  g.activeStimuli.clear();

  // 1) Encore des séries dans le bloc actuel ?
  if (g.currentSet < cfg.sets) {
    g.currentSet += 1;
    runRestPeriod(
      cfg.restSec,
      "RÉCUPÉRATION",
      `Série ${g.currentSet} / ${cfg.sets}`,
    );
    return;
  }

  // 2) En mode Routine : encore un bloc suivant ?
  if (g.routine && g.routine.blockIdx < g.routine.blocks.length - 1) {
    g.routine.blockIdx += 1;
    const nextBlock = g.routine.blocks[g.routine.blockIdx];
    applyRoutineBlockConfig(nextBlock);
    g.currentSet = 1;
    const nextName = MODE_META[nextBlock.mode].label;
    const pauseSec = nextBlock.blockRestSec || 25;
    runRestPeriod(
      pauseSec,
      `BLOC ${g.routine.blockIdx + 1}/${g.routine.blocks.length}`,
      `Suivant : ${nextName}`,
    );
    return;
  }

  // 3) Fin totale
  endSession();
}

/**
 * @param {number} restSec
 * @param {string} subTitle
 * @param {string} hintText
 */
function runRestPeriod(restSec, subTitle, hintText) {
  const g = AppState.game;
  g.inRest = true;
  let remRest = restSec;

  AudioEngine.finish();
  speak(
    `Récupération ${remRest} secondes. ${hintText.replace(/^\d+\.\s*/, "")}`,
  );
  showView("view-countdown");

  const updateRest = () => {
    const timeStr = formatClock(remRest);
    renderCountdownScreen(timeStr, subTitle, hintText);
    broadcastGuests({
      type: "REST",
      timeStr,
      sub: subTitle,
      hint: hintText,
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
}

/**
 * Difficulté adaptative (Auto-Scale) sur Go/No-Go, BET, Stroop et Brèche
 * @param {boolean} isGood
 */
function adjustAutoScale(isGood) {
  const cfg = AppState.config;
  const g = AppState.game;
  if (
    !cfg.autoScale ||
    !["gonogo", "bet", "stroop", "breach"].includes(cfg.mode)
  )
    return;

  if (isGood) {
    g.streakGood += 1;
    g.streakBad = 0;
    if (g.streakGood >= 5) {
      g.streakGood = 0;
      if (cfg.mode === "breach") {
        const next = Math.max(450, g.liveBreachMs - 50);
        if (next !== g.liveBreachMs) {
          g.liveBreachMs = next;
          showToast(`⚡ Auto-Scale : brèche ${next} ms`, 1400);
        }
      } else {
        const next = Math.max(500, g.liveNoGoMs - 50);
        if (next !== g.liveNoGoMs) {
          g.liveNoGoMs = next;
          showToast(`⚡ Auto-Scale : piège ${next} ms`, 1400);
        }
      }
    }
  } else {
    g.streakBad += 1;
    g.streakGood = 0;
    if (g.streakBad >= 2) {
      g.streakBad = 0;
      if (cfg.mode === "breach") {
        const next = Math.min(1800, g.liveBreachMs + 50);
        if (next !== g.liveBreachMs) {
          g.liveBreachMs = next;
          showToast(`Auto-Scale : brèche ${next} ms`, 1400);
        }
      } else {
        const next = Math.min(2000, g.liveNoGoMs + 50);
        if (next !== g.liveNoGoMs) {
          g.liveNoGoMs = next;
          showToast(`Auto-Scale : piège ${next} ms`, 1400);
        }
      }
    }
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

/** @param {boolean} forceBroadcast */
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
    timeStr = `${Math.max(0, cfg.goalValue - g.setValidHits)}🎯`;
    timeLbl = "Cibles";
  }

  let setInfo = "";
  if (g.routine)
    setInfo = `B${g.routine.blockIdx + 1}/${g.routine.blocks.length}`;
  if (cfg.sets > 1)
    setInfo = setInfo
      ? `${setInfo}·S${g.currentSet}`
      : `S${g.currentSet}/${cfg.sets}`;

  $("dash-timer").textContent = timeStr;
  $("dash-timer-lbl").textContent = timeLbl;
  $("dash-score").textContent = String(g.score);
  $("dash-errors").textContent = String(g.errors);

  if (cfg.includeHost) {
    updateTargetClockHUD(timeStr, setInfo, g.score, g.errors);
  }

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
  if (!g.running || g.inRest || g.paused) return;

  if (cfg.goalType === "hits" && g.setValidHits >= cfg.goalValue) {
    finishCurrentSet();
    return;
  }

  g.activeStimuli.clear();
  const mode = cfg.mode;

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

  // 1. BATAK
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
    if (cfg.timeoutMs > 0) scheduleTimeout(tId, stimId, "green", cfg.timeoutMs);
  }

  // 2. GO / NO-GO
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

    if (isTrap) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else if (cfg.timeoutMs > 0)
      scheduleTimeout(tId, stimId, "green", cfg.timeoutMs);
  }

  // 3. VISION PÉRIPHÉRIQUE
  else if (mode === "peripheral") {
    const tGreen = pickRandomTarget([]);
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

  // 4. SIMON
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

  // 5. BET LONG Z2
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
      color = "red";
      label = "STOP !";
      isHitTarget = false;
    } else if (roll < 0.45) {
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

    if (!isHitTarget) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else
      scheduleTimeout(
        tId,
        stimId,
        color,
        cfg.timeoutMs > 0 ? cfg.timeoutMs : 2500,
      );
  }

  // 6. OUVERTURE DE BRÈCHE
  else if (mode === "breach") {
    const stimId = ++g.stimCounter;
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

    const waitMs = 450 + Math.floor(Math.random() * 950);
    addGameTimer(() => {
      const check = g.activeStimuli.values().next().value;
      if (!check || check.stimId !== stimId) return;

      const openTarget = pickRandomTarget(
        g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
      );
      g.lastTargetId = openTarget;
      const openStimId = ++g.stimCounter;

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

      addGameTimer(() => {
        const gap = g.activeStimuli.get(openTarget);
        if (gap && gap.stimId === openStimId) {
          g.activeStimuli.clear();
          g.missed += 1;
          recordEvent(openTarget, "green", "miss", 0);
          adjustAutoScale(false);
          AudioEngine.miss();
          syncClockAndHUD(true);
          addGameTimer(() => spawnNextStimulus(), 220);
        }
      }, g.liveBreachMs);
    }, waitMs);
  }

  // 7. STROOP
  else if (mode === "stroop") {
    const tId = pickRandomTarget(
      g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : [],
    );
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;

    const bgGreen = Math.random() < 0.55;
    const color = bgGreen ? "green" : "red";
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

    if (!isHitTarget) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else if (cfg.timeoutMs > 0)
      scheduleTimeout(tId, stimId, color, cfg.timeoutMs);
  }

  // 8. MIROIR (FLÈCHES)
  else if (mode === "mirror") {
    const n = g.targets.length;
    const cueIdx = Math.floor(Math.random() * n);
    let dir = 1;
    if (cueIdx === 0) dir = 1;
    else if (cueIdx === n - 1) dir = -1;
    else dir = Math.random() < 0.5 ? -1 : 1;

    const cueTarget = g.targets[cueIdx];
    const expectedTarget = g.targets[cueIdx + dir];
    const arrow = dir === 1 ? "→" : "←";
    const stimId = ++g.stimCounter;

    g.targets.forEach((/** @type {string} */ tId) => {
      g.activeStimuli.set(tId, {
        stimId,
        color: tId === cueTarget ? "blue" : "mirror",
        isHitTarget: tId === expectedTarget,
      });
    });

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
      adjustAutoScale(true);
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
      adjustAutoScale(false);
      AudioEngine.miss();
      syncClockAndHUD(true);
      addGameTimer(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, ms);
}

/**
 * @param {string} senderDeviceId
 * @param {any} msg
 */
export function handleHostIncomingMessage(senderDeviceId, msg) {
  if (msg.type !== "HIT") return;
  const g = AppState.game;
  const cfg = AppState.config;
  if (!g.running || g.inRest || g.paused) return;

  const zone = typeof msg.zone === "number" ? msg.zone : 0;
  const targetId = `${senderDeviceId}:${zone}`;
  const stim = g.activeStimuli.get(targetId);
  if (!stim || stim.stimId !== msg.stimId) return;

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

  if (cfg.mode === "mirror" || cfg.mode === "breach") {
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
      recordEvent(targetId, stim.color, "hit", msg.reactionMs);
      adjustAutoScale(true);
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
      adjustAutoScale(false);
      sendToTarget(targetId, {
        type: "FLASH",
        color: "red",
        duration: 260,
        label: "✕",
        sound: "error",
      });
      if (!cfg.includeHost) AudioEngine.error();
    }
    syncClockAndHUD(true);
    addGameTimer(
      () => spawnNextStimulus(),
      cfg.mode === "breach" ? 220 : Math.max(240, getInterStimulusDelay()),
    );
    return;
  }

  // Batak, Go/No-Go, BET, Stroop, Vision Périphérique
  g.activeStimuli.delete(targetId);
  sendToTarget(targetId, { type: "OFF" });
  updateDashboardCell(targetId, null);

  if (!stim.isHitTarget) {
    g.score -= 1;
    g.errors += 1;
    recordEvent(targetId, stim.color, "error", msg.reactionMs);
    adjustAutoScale(false);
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
    adjustAutoScale(true);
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
  g.paused = false;
  g.inRest = false;
  clearGameTimers();
  setPauseOverlay(false, true);
  ContactlessSensor.disarm();

  const analytics = computeAnalytics(g.eventsLog, g.reactionTimes);
  const totalSec = ((performance.now() - g.sessionStartTime) / 1000).toFixed(1);
  const label = g.routine
    ? `Routine : ${g.routine.name}`
    : `${MODE_META[AppState.config.mode].label}`;

  const stats = {
    mode: g.routine ? "routine" : AppState.config.mode,
    modeName: `${label} (${g.targets.length}c)`,
    score: g.score,
    errors: g.errors,
    missed: g.missed,
    avgRt: analytics.avgRt,
    bestRt: analytics.bestRt,
    drift: analytics.drift,
    perDevice: analytics.perDevice,
    duration: totalSec,
    isPB: false,
    sessionId: "",
  };

  const saved = saveSessionToHistory(stats);
  stats.isPB = saved.isPB;
  stats.sessionId = saved.sessionId;
  AppState.lastCompletedSession = {
    ...stats,
    context: "",
    rpe: 0,
    eventsLog: [...g.eventsLog],
  };

  AudioEngine.finish();
  speak("Fin de séance");
  broadcastGuests({ type: "END", stats });

  if (onSessionFinished) onSessionFinished(stats, true);
}
