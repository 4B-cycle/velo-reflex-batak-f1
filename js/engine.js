import {
  $,
  AppState,
  MODE_META,
  formatClock,
  getOrderedDevices,
  showToast,
  showView,
  splitTargetId
} from './state.js';
import { AudioEngine, ContactlessSensor, WakeLockManager, speak } from './hardware.js';
import {
  broadcastGuests,
  getDevicePingMs,
  sendToDevice,
  sendToTarget,
  setNetworkActiveSession
} from './network.js';
import {
  applyPerfMode,
  applySoftMode,
  buildLocalTargetGrid,
  renderCountdownScreen,
  setCenterDotVisible,
  setPauseOverlay,
  setRuleBanner,
  updateTargetClockHUD
} from './target-ui.js';
import { computeAnalytics, computeBenchmarkScore, saveSessionToHistory } from './storage.js';

import { batakModes } from './modes/batak.js';
import { decisionModes } from './modes/decision.js';
import { radiodsModes } from './modes/radiods.js';
import { spatialModes } from './modes/spatial.js';
import { specialModes } from './modes/special.js';

/** Registre unifié des 15 modes */
/** @type {Record<string, any>} */
const MODE_HANDLERS = {
  ...batakModes,
  ...decisionModes,
  ...radiodsModes,
  ...spatialModes,
  ...specialModes
};

/** @type {((stats: any, isHost: boolean) => void) | null} */
let onSessionFinished = null;

/** @type {string} */
let lastSentClockKey = '';

let lastValidHitAt = 0;

/** @param {(stats: any, isHost: boolean) => void} cb */
export function setResultsHandler(cb) {
  onSessionFinished = cb;
}

function getCurrentModeHandler() {
  return MODE_HANDLERS[AppState.config.mode] || MODE_HANDLERS.batak;
}

/**
 * @param {() => void} fn
 * @param {number} ms
 */
function addGameTimer(fn, ms) {
  const id = setTimeout(() => {
    AppState.game.timers = AppState.game.timers.filter((/** @type {any} */ t) => t !== id);
    if (AppState.game.running && !AppState.game.paused) fn();
  }, ms);
  AppState.game.timers.push(id);
  return id;
}

/**
 * @param {() => void} fn
 * @param {number} ms
 */
function scheduleNext(fn, ms) {
  if (ms <= 0) {
    if (AppState.game.running && !AppState.game.paused && !AppState.game.inRest) fn();
  } else {
    addGameTimer(fn, ms);
  }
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
  const cfg = AppState.config;
  if (cfg.mode === 'nback') {
    if (cfg.betPace === 'fast') return 450;
    if (cfg.betPace === 'active') return 700;
    if (cfg.betPace === 'vigilance') return 1300;
    return 950;
  }
  if (cfg.mode === 'bet' || cfg.mode === 'radiods' || cfg.delayMode === 'course') {
    if (cfg.betPace === 'fast') return 450 + Math.floor(Math.random() * 750);
    if (cfg.betPace === 'active') return 1500 + Math.floor(Math.random() * 2500);
    if (cfg.betPace === 'vigilance') return 3000 + Math.floor(Math.random() * 5000);
    return 2000 + Math.floor(Math.random() * 4000);
  }
  if (cfg.mode === 'warmup') return 320 + Math.floor(Math.random() * 580);
  if (cfg.delayMode === 'turbo') return 0;
  if (cfg.delayMode === 'random') return 280 + Math.floor(Math.random() * 820);
  return 85;
}

/** @param {string} deviceId */
function getDeviceName(deviceId) {
  if (deviceId === 'host') return AppState.hostDevice.name;
  const g = AppState.guests.get(deviceId);
  return g ? g.name : 'Inconnu';
}

/** @param {string} targetId */
function isLeftTarget(targetId) {
  const g = AppState.game;
  const { deviceId, zone } = splitTargetId(targetId);
  if (g.devices.length >= 2) {
    const devIdx = g.devices.findIndex((/** @type {any} */ d) => d.id === deviceId);
    return devIdx < Math.floor(g.devices.length / 2);
  }
  return zone % 2 === 0;
}

function getLeftTargets() {
  return AppState.game.targets.filter((/** @type {string} */ t) => isLeftTarget(t));
}

/**
 * @param {string} text
 * @param {string} [sound]
 */
function broadcastRuleBanner(text, sound = '') {
  setRuleBanner(text);
  if (sound === 'switch') AudioEngine.ruleSwitch();
  broadcastGuests({ type: 'RULE_BANNER', text, sound });
}

function rebuildLiveTargets() {
  const g = AppState.game;
  const onlineDevices = getOrderedDevices().filter((d) => {
    if (!d.active) return false;
    if (d.id === 'host') return true;
    const guest = AppState.guests.get(d.id);
    return !!(guest && guest.conn && guest.conn.open);
  });

  /** @type {string[]} */
  const targets = [];
  onlineDevices.forEach((dev) => {
    for (let z = 0; z < dev.zones; z++) targets.push(`${dev.id}:${z}`);
  });

  g.devices = onlineDevices;
  g.targets = targets;
  if (!AppState.config.includeHost && g.running) buildHostDashboardGrid();
}

/** Contexte partagé transmis à chaque module de `js/modes/` */
function makeModeContext() {
  return {
    g: AppState.game,
    cfg: AppState.config,
    addGameTimer,
    scheduleNext,
    getInterStimulusDelay,
    broadcastRuleBanner,
    pickRandomTarget,
    safeLightTarget,
    sendToTarget,
    sendToDevice,
    clearAllTargetsVisual,
    updateDashboardCell,
    syncClockAndHUD,
    recordEvent,
    adjustAutoScale,
    scheduleTrapClear,
    scheduleTimeout,
    spawnNextStimulus,
    finishCurrentSet,
    endSession,
    isLeftTarget,
    getLeftTargets,
    resetLastValidHitAt: () => { lastValidHitAt = 0; }
  };
}

/** @param {string} deviceId */
export function handleGuestDisconnectedInGame(deviceId) {
  const g = AppState.game;
  if (!g.running) return;

  rebuildLiveTargets();
  if (g.targets.length === 0) {
    showToast('Plus aucune cible en ligne — fin de série');
    endSession();
    return;
  }

  let hadActive = false;
  Array.from(g.activeStimuli.keys()).forEach((/** @type {string} */ tId) => {
    if (splitTargetId(tId).deviceId === deviceId) {
      g.activeStimuli.delete(tId);
      hadActive = true;
    }
  });

  const handler = getCurrentModeHandler();
  if (typeof handler.onDisconnect === 'function') {
    handler.onDisconnect(makeModeContext(), deviceId, hadActive);
    return;
  }

  if (hadActive && !g.inRest && !g.paused) {
    const stillWaiting = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.isHitTarget);
    if (!stillWaiting) {
      clearAllTargetsVisual();
      addGameTimer(() => spawnNextStimulus(), 120);
    }
  }
}

/** @param {string} deviceId */
export function handleGuestReconnectedInGame(deviceId) {
  const g = AppState.game;
  if (!g.running) return;

  const guest = AppState.guests.get(deviceId);
  if (!guest) return;

  rebuildLiveTargets();
  if (!g.inRest) {
    sendToDevice(deviceId, {
      type: 'START_TARGET',
      zones: guest.zones,
      name: guest.name,
      banner: $('target-rule-banner').textContent || '',
      softMode: AppState.config.softMode,
      perfMode: AppState.config.perfMode,
      centerDot: AppState.config.centerDot
    });
    if (g.paused) sendToDevice(deviceId, { type: 'PAUSED' });
    if (AppState.config.perfMode) {
      sendToDevice(deviceId, { type: 'CLOCK', timeStr: '🚀 PERF', setInfo: '', speedStr: '' });
    }
    syncClockAndHUD(true);
  }
}

/** @param {any} block */
function applyRoutineBlockConfig(block) {
  const cfg = AppState.config;
  cfg.mode = block.mode || 'batak';
  cfg.level = block.level || 2;
  cfg.goalType = block.goalType || 'time';
  cfg.goalValue = block.goalValue || 45;
  cfg.sets = block.sets || 1;
  cfg.restSec = block.restSec || 20;
  cfg.delayMode = block.delayMode || (['bet', 'radiods', 'nback'].includes(cfg.mode) ? 'course' : 'instant');
  if (block.betPace) cfg.betPace = block.betPace;
  if (block.noGoMs) cfg.noGoMs = block.noGoMs;
  if (block.breachMs) cfg.breachMs = block.breachMs;
  if (block.stroopRule) cfg.stroopRule = block.stroopRule;
  if (typeof block.crashAlert === 'boolean') cfg.crashAlert = block.crashAlert;
  if (typeof block.autoScale === 'boolean') cfg.autoScale = block.autoScale;

  initLiveModeParams();
}

function initLiveModeParams() {
  const cfg = AppState.config;
  const g = AppState.game;

  if (cfg.mode === 'breach') {
    g.liveBreachMs = cfg.level === 1 ? Math.max(cfg.breachMs, 950)
      : cfg.level === 3 ? Math.min(cfg.breachMs, 650)
      : cfg.breachMs;
  } else {
    g.liveBreachMs = cfg.breachMs;
  }

  g.liveNoGoMs = cfg.level === 1 ? Math.max(cfg.noGoMs, 1200)
    : cfg.level === 3 ? Math.min(cfg.noGoMs, 750)
    : cfg.noGoMs;

  g.streakGood = 0;
  g.streakBad = 0;
  g.flowHitsSinceTrapMove = 0;
  g.warmupPhase2 = false;
  g.pendingRuleSwitch = false;
  g.switchRule = 'green';
  g.lastSwitchAt = performance.now();
  g.stroopLiveRule = cfg.stroopRule === 'word' ? 'word' : 'color';
  g.radioRule = 'normal';
  g.radioRuleUntil = 0;
  g.lastRadioOrderAt = performance.now();
  g.periphNextColor = 'green';
  g.seqOrder = [];
  g.seqStep = 0;
  g.nbackHistory = [];
}

/** @param {any} routine */
export async function startRoutine(routine) {
  if (!routine || !routine.blocks || routine.blocks.length === 0) return;
  AppState.lastRoutineLaunched = routine;
  AppState.game.routine = {
    name: routine.name,
    isBenchmark: !!routine.isBenchmark,
    blocks: routine.blocks,
    blockIdx: 0
  };
  applyRoutineBlockConfig(routine.blocks[0]);
  await startSession(true);
}

/** @param {boolean} [isRoutineStart] */
export async function startSession(isRoutineStart = false) {
  AudioEngine.init();
  await WakeLockManager.acquire();

  if (!isRoutineStart) {
    AppState.game.routine = null;
    AppState.lastRoutineLaunched = null;
  }

  const cfg = AppState.config;
  rebuildLiveTargets();

  if (AppState.game.targets.length === 0) {
    showToast("Aucune cible en ligne ! Activez l'Hôte ou connectez un GSM.");
    return;
  }

  const modesUsed = AppState.game.routine
    ? AppState.game.routine.blocks.map((/** @type {any} */ b) => b.mode)
    : [cfg.mode];

  if (modesUsed.some((/** @type {string} */ m) => ['batak_flow', 'sequence'].includes(m)) && AppState.game.targets.length < 3) {
    showToast('Ce mode nécessite au moins 3 cases (ou 3 GSM).');
    return;
  }

  const needsTwo = modesUsed.some((/** @type {string} */ m) => ['peripheral', 'mirror', 'breach', 'duel'].includes(m));
  if (needsTwo && AppState.game.targets.length < 2) {
    showToast('Mettez au moins 2 cases (onglet GSM) ou connectez un 2e GSM.');
    return;
  }

  const hostContactless = cfg.includeHost && cfg.contactless && AppState.hostDevice.zones === 1;
  if (hostContactless) {
    const ok = await ContactlessSensor.enable();
    $('target-hud-cam').classList.toggle('hidden', !ok);
  } else {
    ContactlessSensor.disable();
    $('target-hud-cam').classList.add('hidden');
  }

  const g = AppState.game;
  clearGameTimers();
  setPauseOverlay(false, true);
  setRuleBanner('');
  applySoftMode(cfg.softMode);
  applyPerfMode(cfg.perfMode);
  lastSentClockKey = '';
  lastValidHitAt = 0;

  g.running = true;
  g.paused = false;
  g.inRest = false;
  g.currentSet = 1;
  g.stimCounter = 0;
  g.activeStimuli.clear();
  g.lastTargetId = null;
  g.lastCrashAt = 0;
  g.duelScores = [0, 0];
  g.score = 0;
  g.validHits = 0;
  g.setValidHits = 0;
  g.errors = 0;
  g.misclicks = 0;
  g.missed = 0;
  g.reactionTimes = [];
  g.eventsLog = [];
  g.simonSeq = [];
  g.simonStep = 0;
  g.simonAccepting = false;
  g.simonSuccessCount = 0;
  g.sessionStartTime = performance.now();

  initLiveModeParams();
  launchSetCountdown();
}

export function togglePauseSession() {
  const g = AppState.game;
  if (!g.running || g.inRest) return;

  if (!g.paused) {
    g.paused = true;
    g.pausedAt = performance.now();
    clearGameTimers();
    setNetworkActiveSession(false);
    ContactlessSensor.disarm();
    g.activeStimuli.clear();
    clearAllTargetsVisual(true);
    setPauseOverlay(true, true);
    broadcastGuests({ type: 'PAUSED' });
    speak('Pause');
  } else {
    const delta = performance.now() - g.pausedAt;
    g.setStartTime += delta;
    g.sessionStartTime += delta;
    g.lastSwitchAt += delta;
    g.lastRadioOrderAt += delta;
    if (g.radioRuleUntil > 0) g.radioRuleUntil += delta;
    lastValidHitAt = 0;
    g.paused = false;
    setPauseOverlay(false, true);
    broadcastGuests({ type: 'RESUMED' });
    setNetworkActiveSession(true);
    AudioEngine.go();
    startSetClockLoop();
    addGameTimer(() => spawnNextStimulus(), 450);
  }
}

function launchSetCountdown() {
  const g = AppState.game;
  const cfg = AppState.config;
  const modeLbl = MODE_META[cfg.mode].label;
  const blockTag = g.routine ? `BLOC ${g.routine.blockIdx + 1}/${g.routine.blocks.length} · ` : '';
  const sub = cfg.sets > 1 ? `${blockTag}SÉRIE ${g.currentSet}/${cfg.sets}` : `${blockTag}${modeLbl}`;
  const hint = `Niveau ${cfg.level} · ${MODE_META[cfg.mode].levels[cfg.level - 1]}`;

  setNetworkActiveSession(true);

  const steps = cfg.fastCountdown ? ['2', '1', 'GO!'] : ['3', '2', '1', 'GO!'];
  const stepMs = cfg.fastCountdown ? 450 : 720;

  showView('view-countdown');
  if (g.routine && g.currentSet === 1) speak(modeLbl.replace(/^\d+[a-z]?\.\s*/, ''));
  else if (cfg.sets > 1) speak(`Série ${g.currentSet}`);

  steps.forEach((val, idx) => {
    addGameTimer(() => {
      renderCountdownScreen(val, sub, hint);
      if (val === 'GO!') AudioEngine.go();
      else AudioEngine.tick();
      broadcastGuests({ type: 'COUNTDOWN', value: val, sub, hint });
    }, idx * stepMs);
  });

  addGameTimer(() => beginSetLoop(), steps.length * stepMs);
}

function beginSetLoop() {
  const g = AppState.game;
  const cfg = AppState.config;
  rebuildLiveTargets();
  if (g.targets.length === 0) {
    endSession();
    return;
  }

  g.inRest = false;
  g.setValidHits = 0;
  g.setStartTime = performance.now();
  g.announcedTenSec = false;
  lastSentClockKey = '';
  lastValidHitAt = 0;

  setNetworkActiveSession(true);

  const ctx = makeModeContext();
  const handler = getCurrentModeHandler();
  if (typeof handler.onStartSet === 'function') handler.onStartSet(ctx);
  const banner = typeof handler.getInitialBanner === 'function' ? handler.getInitialBanner(ctx) : '';

  AppState.guests.forEach((/** @type {any} */ guest) => {
    sendToDevice(guest.id, {
      type: 'START_TARGET',
      zones: guest.zones,
      name: guest.name,
      banner,
      softMode: cfg.softMode,
      perfMode: cfg.perfMode,
      centerDot: cfg.centerDot
    });
  });

  if (cfg.includeHost) {
    buildLocalTargetGrid(AppState.hostDevice.zones);
    setCenterDotVisible(cfg.centerDot);
    $('target-hud-label').textContent = AppState.hostDevice.name;
    $('btn-target-stop').classList.remove('hidden');
    $('btn-target-pause').classList.remove('hidden');
    setRuleBanner(banner);
    showView('view-target');
  } else {
    buildHostDashboardGrid();
    $('dash-mode-name').textContent = `${MODE_META[cfg.mode].label} N${cfg.level}`;
    $('dash-set-info').textContent = cfg.sets > 1 ? `Série ${g.currentSet}/${cfg.sets}` : '';
    setRuleBanner(banner);
    showView('view-host-dashboard');
  }

  // Nettoie toute zone interdite résiduelle
  g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'SET_FORBIDDEN', zones: [] }));

  syncClockAndHUD(true);
  if (cfg.perfMode) {
    broadcastGuests({ type: 'CLOCK', timeStr: '🚀 PERF', setInfo: '', speedStr: '' });
  }
  startSetClockLoop();

  addGameTimer(() => spawnNextStimulus(), AppState.guests.size > 0 ? 150 : 40);
}

function startSetClockLoop() {
  const g = AppState.game;
  const cfg = AppState.config;
  if (g.clockInterval) clearInterval(g.clockInterval);

  g.clockInterval = setInterval(() => {
    if (!g.running || g.inRest || g.paused) return;
    const now = performance.now();
    const elapsedSec = (now - g.setStartTime) / 1000;

    const handler = getCurrentModeHandler();
    if (typeof handler.onTick === 'function') {
      handler.onTick(makeModeContext(), now, elapsedSec);
    }

    if (cfg.goalType === 'time') {
      const rem = cfg.goalValue - elapsedSec;
      if (rem <= 10.2 && rem > 9.5 && !g.announcedTenSec && cfg.goalValue >= 30) {
        g.announcedTenSec = true;
        speak('Dix secondes');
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
  setNetworkActiveSession(false);
  ContactlessSensor.disarm();
  g.activeStimuli.clear();
  g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'SET_FORBIDDEN', zones: [] }));
  setRuleBanner('');

  if (g.currentSet < cfg.sets) {
    g.currentSet += 1;
    runRestPeriod(cfg.restSec, 'RÉCUPÉRATION', `Série ${g.currentSet} / ${cfg.sets}`);
    return;
  }

  if (g.routine && g.routine.blockIdx < g.routine.blocks.length - 1) {
    g.routine.blockIdx += 1;
    const nextBlock = g.routine.blocks[g.routine.blockIdx];
    applyRoutineBlockConfig(nextBlock);
    g.currentSet = 1;
    const nextName = MODE_META[nextBlock.mode].label;
    const pauseSec = nextBlock.blockRestSec || 25;
    runRestPeriod(pauseSec, `BLOC ${g.routine.blockIdx + 1}/${g.routine.blocks.length}`, `Suivant : ${nextName}`);
    return;
  }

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
  speak(`Récupération ${remRest} secondes. ${hintText.replace(/^\d+[a-z]?\.\s*/, '')}`);
  showView('view-countdown');

  const updateRest = () => {
    const timeStr = formatClock(remRest);
    renderCountdownScreen(timeStr, subTitle, hintText);
    broadcastGuests({
      type: 'REST',
      timeStr,
      sub: subTitle,
      hint: hintText,
      tick: remRest <= 3 && remRest > 0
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

/** @param {boolean} isGood */
function adjustAutoScale(isGood) {
  const cfg = AppState.config;
  const g = AppState.game;
  const enabled = cfg.autoScale || (cfg.mode === 'breach' && cfg.level === 3) || (cfg.mode === 'gonogo' && cfg.level === 3);
  if (!enabled || !['gonogo', 'bet', 'radiods', 'stroop', 'breach'].includes(cfg.mode)) return;

  if (isGood) {
    g.streakGood += 1;
    g.streakBad = 0;
    if (g.streakGood >= 5) {
      g.streakGood = 0;
      if (cfg.mode === 'breach') {
        const floor = cfg.level === 3 ? 300 : 400;
        const next = Math.max(floor, g.liveBreachMs - 50);
        if (next !== g.liveBreachMs) {
          g.liveBreachMs = next;
          showToast(`⚡ Auto-Scale : brèche ${next} ms`, 1100);
        }
      } else {
        const next = Math.max(400, g.liveNoGoMs - 50);
        if (next !== g.liveNoGoMs) {
          g.liveNoGoMs = next;
          showToast(`⚡ Auto-Scale : piège ${next} ms`, 1100);
        }
      }
    }
  } else {
    g.streakBad += 1;
    g.streakGood = 0;
    if (g.streakBad >= 2) {
      g.streakBad = 0;
      if (cfg.mode === 'breach') g.liveBreachMs = Math.min(1800, g.liveBreachMs + 50);
      else g.liveNoGoMs = Math.min(2000, g.liveNoGoMs + 50);
    }
  }
}

function buildHostDashboardGrid() {
  const grid = $('dash-targets-grid');
  grid.innerHTML = '';

  AppState.game.devices.forEach((/** @type {any} */ dev) => {
    const box = document.createElement('div');
    box.className = 'dash-device-box';
    const title = document.createElement('div');
    title.className = 'dash-device-title';
    title.textContent = `${dev.name} (${dev.zones}c)`;
    box.appendChild(title);

    const miniGrid = document.createElement('div');
    miniGrid.className = 'dash-mini-grid';
    miniGrid.dataset.zones = String(dev.zones);

    for (let z = 0; z < dev.zones; z++) {
      const cell = document.createElement('div');
      cell.className = 'dash-cell';
      cell.id = `dash-cell-${dev.id}-${z}`;
      cell.textContent = dev.zones === 1 ? '●' : String(z + 1);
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
  cell.className = 'dash-cell' + (color ? ` lit-${color}` : '');
}

/** @param {boolean} forceBroadcast */
function syncClockAndHUD(forceBroadcast) {
  const g = AppState.game;
  const cfg = AppState.config;
  const elapsedSec = (performance.now() - g.setStartTime) / 1000;

  let timeStr = '';
  let timeLbl = '';
  if (cfg.goalType === 'time') {
    timeStr = formatClock(cfg.goalValue - elapsedSec);
    timeLbl = 'Restant';
  } else {
    timeStr = `${Math.max(0, cfg.goalValue - g.setValidHits)}🎯`;
    timeLbl = 'Cibles';
  }

  let setInfo = '';
  if (g.routine) setInfo = `B${g.routine.blockIdx + 1}/${g.routine.blocks.length}`;
  if (cfg.sets > 1) setInfo = setInfo ? `${setInfo}·S${g.currentSet}` : `S${g.currentSet}/${cfg.sets}`;

  let speedStr = '';
  const showSpeed = cfg.autoScale || cfg.mode === 'breach';
  if (showSpeed && cfg.mode === 'breach') speedStr = `⚡${g.liveBreachMs}`;
  else if (showSpeed && ['gonogo', 'bet', 'radiods', 'stroop'].includes(cfg.mode)) speedStr = `⚡${g.liveNoGoMs}`;

  $('dash-timer').textContent = timeStr;
  $('dash-timer-lbl').textContent = timeLbl;
  $('dash-score').textContent = String(g.score);
  $('dash-errors').textContent = String(g.errors);

  if (cfg.includeHost) {
    updateTargetClockHUD(timeStr, setInfo, g.score, g.errors, speedStr);
  }

  if (!cfg.perfMode) {
    const key = `${timeStr}|${setInfo}|${speedStr}`;
    if (forceBroadcast || key !== lastSentClockKey) {
      lastSentClockKey = key;
      broadcastGuests({ type: 'CLOCK', timeStr, setInfo, speedStr });
    }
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
  const cfg = AppState.config;
  const { deviceId, zone } = splitTargetId(targetId);
  const now = performance.now();

  let interHitMs = 0;
  if (action === 'hit') {
    if (lastValidHitAt > 0) interHitMs = Math.round(now - lastValidHitAt);
    lastValidHitAt = now;
  }

  const windowMs = cfg.mode === 'breach'
    ? g.liveBreachMs
    : ['gonogo', 'bet', 'radiods', 'stroop', 'switch', 'mirror'].includes(cfg.mode)
      ? g.liveNoGoMs
      : cfg.timeoutMs;

  g.eventsLog.push({
    tSec: ((now - g.sessionStartTime) / 1000).toFixed(2),
    set: g.currentSet,
    deviceId,
    deviceName: getDeviceName(deviceId),
    zone,
    color,
    action,
    reactionMs,
    speedMode: ['bet', 'radiods', 'nback'].includes(cfg.mode) ? cfg.betPace : cfg.delayMode,
    windowMs: windowMs || 0,
    pingMs: getDevicePingMs(deviceId),
    interHitMs
  });
}

/** @param {string[]} [excludeList] */
function pickRandomTarget(excludeList = []) {
  const pool = AppState.game.targets.filter((/** @type {string} */ t) => !excludeList.includes(t));
  const list = pool.length > 0 ? pool : AppState.game.targets;
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * @param {string} tId
 * @param {any} payload
 */
function safeLightTarget(tId, payload) {
  const ok = sendToTarget(tId, payload);
  if (!ok) handleGuestDisconnectedInGame(splitTargetId(tId).deviceId);
  return ok;
}

/** @param {boolean} [ignoreMisclick] */
function clearAllTargetsVisual(ignoreMisclick = false) {
  const g = AppState.game;
  g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'OFF', zone: 'all', ignoreMisclick }));
  g.targets.forEach((/** @type {string} */ t) => updateDashboardCell(t, null));
}

function triggerCrashAlert() {
  const g = AppState.game;
  const stimId = ++g.stimCounter;
  g.lastCrashAt = performance.now();
  g.activeStimuli.clear();

  g.targets.forEach((/** @type {string} */ tId) => {
    g.activeStimuli.set(tId, { stimId, color: 'red', isHitTarget: false, isCrash: true });
    updateDashboardCell(tId, 'red');
  });

  g.devices.forEach((/** @type {any} */ dev) => {
    sendToDevice(dev.id, {
      type: 'LIGHT', zone: 'all', stimId, color: 'red',
      interactive: true, expectHit: false, label: 'CHUTE !', sound: 'alarm'
    });
  });
  if (!AppState.config.includeHost) AudioEngine.alarm();

  addGameTimer(() => {
    const first = g.activeStimuli.values().next().value;
    if (first && first.stimId === stimId) {
      g.activeStimuli.clear();
      clearAllTargetsVisual();
      if (g.targets[0]) recordEvent(g.targets[0], 'red', 'inhibit', 0);
      lastValidHitAt = 0;
      AudioEngine.inhibitOk();
      scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, 1150);
}

function spawnNextStimulus() {
  const g = AppState.game;
  const cfg = AppState.config;
  if (!g.running || g.inRest || g.paused) return;

  if (g.targets.length === 0) {
    endSession();
    return;
  }

  if (cfg.goalType === 'hits' && g.setValidHits >= cfg.goalValue) {
    finishCurrentSet();
    return;
  }

  g.activeStimuli.clear();

  const crashEligible = ['batak', 'gonogo', 'bet', 'radiods', 'stroop'].includes(cfg.mode);
  const crashOn = cfg.crashAlert || (cfg.mode === 'gonogo' && cfg.level >= 2);
  if (crashOn && crashEligible && performance.now() - g.lastCrashAt > 14000 && Math.random() < 0.08) {
    triggerCrashAlert();
    return;
  }

  const handler = getCurrentModeHandler();
  handler.spawn(makeModeContext());
}

/**
 * @param {string} tId
 * @param {number} stimId
 * @param {number} ms
 * @param {(() => void)} [onCleared]
 */
function scheduleTrapClear(tId, stimId, ms, onCleared) {
  addGameTimer(() => {
    const g = AppState.game;
    const curr = g.activeStimuli.get(tId);
    if (curr && curr.stimId === stimId) {
      g.activeStimuli.delete(tId);
      sendToTarget(tId, { type: 'OFF' });
      updateDashboardCell(tId, null);
      recordEvent(tId, curr.color, 'inhibit', 0);
      adjustAutoScale(true);
      if (onCleared) onCleared();
      AudioEngine.inhibitOk();
      scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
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
      lastValidHitAt = 0;
      sendToTarget(tId, { type: 'OFF' });
      updateDashboardCell(tId, null);
      recordEvent(tId, color, 'miss', 0);
      adjustAutoScale(false);
      AudioEngine.miss();
      syncClockAndHUD(true);
      scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, ms);
}

/**
 * @param {string} senderDeviceId
 * @param {any} msg
 */
export function handleHostIncomingMessage(senderDeviceId, msg) {
  const g = AppState.game;
  const cfg = AppState.config;
  if (!g.running || g.inRest || g.paused) return;

  const zone = typeof msg.zone === 'number' ? msg.zone : 0;
  const targetId = `${senderDeviceId}:${zone}`;

  if (msg.type === 'MISCLICK') {
    if (cfg.mode === 'simon' && !g.simonAccepting) return;
    g.misclicks += 1;
    if (cfg.level === 3 && cfg.mode !== 'warmup' && cfg.mode !== 'duel') {
      g.score -= 1;
    }
    recordEvent(targetId, 'none', 'misclick', 0);
    if (!cfg.includeHost) AudioEngine.misclick();
    syncClockAndHUD(true);
    return;
  }

  if (msg.type !== 'HIT') return;

  const stim = g.activeStimuli.get(targetId);
  if (!stim || stim.stimId !== msg.stimId) return;

  if (stim.isCrash) {
    g.activeStimuli.clear();
    g.score -= 2;
    g.errors += 1;
    lastValidHitAt = 0;
    recordEvent(targetId, 'red', 'error', msg.reactionMs);
    clearAllTargetsVisual();
    if (!cfg.includeHost) AudioEngine.error();
    syncClockAndHUD(true);
    addGameTimer(() => spawnNextStimulus(), 420);
    return;
  }

  const handler = getCurrentModeHandler();
  handler.onHit(makeModeContext(), targetId, stim, msg);
}

export function endSession() {
  const g = AppState.game;
  if (!g.running) return;
  g.running = false;
  g.paused = false;
  g.inRest = false;
  clearGameTimers();
  setNetworkActiveSession(false);
  g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'SET_FORBIDDEN', zones: [] }));
  setPauseOverlay(false, true);
  setRuleBanner('');
  ContactlessSensor.disarm();

  const totalSecNum = Math.max(0.1, (performance.now() - g.sessionStartTime) / 1000);
  const analytics = computeAnalytics(g.eventsLog, g.reactionTimes, totalSecNum);
  const isBench = !!(g.routine && g.routine.isBenchmark);
  const benchScore = isBench ? computeBenchmarkScore(g.validHits, analytics.avgRt, g.errors, g.missed) : 0;

  const label = g.routine ? g.routine.name : `${MODE_META[AppState.config.mode].label} N${AppState.config.level}`;
  const speedMode = ['bet', 'radiods', 'nback'].includes(AppState.config.mode) ? AppState.config.betPace : AppState.config.delayMode;

  const stats = {
    mode: isBench ? 'benchmark' : g.routine ? 'routine' : AppState.config.mode,
    level: AppState.config.level,
    speedMode,
    perfMode: !!AppState.config.perfMode,
    modeName: `${label} (${g.targets.length}c)`,
    score: g.score,
    validHits: g.validHits,
    errors: g.errors,
    misclicks: g.misclicks,
    missed: g.missed,
    avgRt: analytics.avgRt,
    bestRt: analytics.bestRt,
    stdRt: analytics.stdRt,
    medianInterHitMs: analytics.medianInterHitMs,
    cadence: analytics.cadence,
    drift: analytics.drift,
    perDevice: analytics.perDevice,
    perZone: analytics.perZone,
    duelScores: [...g.duelScores],
    isBenchmark: isBench,
    benchmarkScore: benchScore,
    duration: totalSecNum.toFixed(1),
    isPB: false,
    sessionId: ''
  };

  const saved = saveSessionToHistory(stats, g.eventsLog);
  stats.isPB = saved.isPB;
  stats.sessionId = saved.sessionId;
  AppState.lastCompletedSession = { ...stats, context: '', rpe: 0, eventsLog: [...g.eventsLog] };

  AudioEngine.finish();
  speak('Fin de séance');
  broadcastGuests({ type: 'END', stats });

  if (onSessionFinished) onSessionFinished(stats, true);
}