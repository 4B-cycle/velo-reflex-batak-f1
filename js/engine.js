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
import { broadcastGuests, sendToDevice, sendToTarget } from './network.js';
import {
  applySoftMode,
  buildLocalTargetGrid,
  renderCountdownScreen,
  setCenterDotVisible,
  setPauseOverlay,
  setRuleBanner,
  updateTargetClockHUD
} from './target-ui.js';
import { computeAnalytics, computeBenchmarkScore, saveSessionToHistory } from './storage.js';

/** @type {((stats: any, isHost: boolean) => void) | null} */
let onSessionFinished = null;

/** @type {string} */
let lastSentClockKey = '';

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
    AppState.game.timers = AppState.game.timers.filter((/** @type {any} */ t) => t !== id);
    if (AppState.game.running && !AppState.game.paused) fn();
  }, ms);
  AppState.game.timers.push(id);
  return id;
}

/**
 * Exécution synchrone à 0ms en mode Turbo (aucun délai artificiel)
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
  if (cfg.mode === 'bet' || cfg.mode === 'radiods' || cfg.delayMode === 'course') {
    if (cfg.betPace === 'active') return 1500 + Math.floor(Math.random() * 2500);
    if (cfg.betPace === 'vigilance') return 3000 + Math.floor(Math.random() * 5000);
    return 2000 + Math.floor(Math.random() * 4000);
  }
  if (cfg.mode === 'warmup') return 320 + Math.floor(Math.random() * 580);
  if (cfg.delayMode === 'turbo') return 0;
  if (cfg.delayMode === 'random') return 280 + Math.floor(Math.random() * 820);
  return 85; // 'instant' (Rapide 90ms)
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

  if (hadActive && !g.inRest && !g.paused) {
    if (AppState.config.mode === 'batak_flow') {
      ensureFlowGreens();
    } else {
      const stillWaiting = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.isHitTarget);
      if (!stillWaiting) {
        clearAllTargetsVisual();
        addGameTimer(() => spawnNextStimulus(), 120);
      }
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
      centerDot: AppState.config.centerDot
    });
    if (g.paused) sendToDevice(deviceId, { type: 'PAUSED' });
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
  cfg.delayMode = block.delayMode || (['bet', 'radiods'].includes(cfg.mode) ? 'course' : 'instant');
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
  g.switchRule = 'green';
  g.lastSwitchAt = performance.now();
  g.stroopLiveRule = cfg.stroopRule === 'word' ? 'word' : 'color';
  g.radioRule = 'normal';
  g.radioRuleUntil = 0;
  g.lastRadioOrderAt = performance.now();
  g.periphNextColor = 'green';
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

  if (modesUsed.includes('batak_flow') && AppState.game.targets.length < 3) {
    showToast('Batak Flux Continu nécessite au moins 3 cases (ou 3 GSM).');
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
  lastSentClockKey = '';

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
    g.paused = false;
    setPauseOverlay(false, true);
    broadcastGuests({ type: 'RESUMED' });
    AudioEngine.go();
    startSetClockLoop();
    addGameTimer(() => spawnNextStimulus(), 450);
  }
}

function getInitialModeBanner() {
  const cfg = AppState.config;
  const g = AppState.game;
  if (cfg.mode === 'batak_flow') return cfg.level >= 2 ? '⚡ FLUX CONTINU : 2 VERTES (ÉVITE ROUGE)' : '⚡ FLUX CONTINU : 2 VERTES EN 0ms';
  if (cfg.mode === 'switch') return 'RÈGLE : TOUCHE LE VERT (IGNORE BLEU)';
  if (cfg.mode === 'radiods') return '📻 RADIO DS : VERT = GO · ÉCOUTE LES ORDRES';
  if (cfg.mode === 'stroop') return g.stroopLiveRule === 'word' ? 'STROOP : SUIVRE LE MOT' : 'STROOP : SUIVRE LA COULEUR';
  if (cfg.mode === 'peripheral' && cfg.level === 3) return 'ORDRE IMPOSÉ : VERT PUIS BLEU';
  if (cfg.mode === 'simon' && cfg.level === 3) return "SIMON INVERSÉ : REFAIS À L'ENVERS !";
  if (cfg.mode === 'duel') return `DUEL · J1 VERT ${g.duelScores[0]} — ${g.duelScores[1]} BLEU J2`;
  if (cfg.mode === 'warmup') return 'ÉCHAUFFEMENT · PHASE 1 : BATAK DOUX';
  return '';
}

function launchSetCountdown() {
  const g = AppState.game;
  const cfg = AppState.config;
  const modeLbl = MODE_META[cfg.mode].label;
  const blockTag = g.routine ? `BLOC ${g.routine.blockIdx + 1}/${g.routine.blocks.length} · ` : '';
  const sub = cfg.sets > 1 ? `${blockTag}SÉRIE ${g.currentSet}/${cfg.sets}` : `${blockTag}${modeLbl}`;
  const hint = `Niveau ${cfg.level} · ${MODE_META[cfg.mode].levels[cfg.level - 1]}`;

  // Compte à rebours Express (2-1-GO en 1.2s) ou Classique (3-2-1-GO en 3s)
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
  g.lastSwitchAt = performance.now();
  g.lastRadioOrderAt = performance.now();
  g.radioRule = 'normal';
  g.radioRuleUntil = 0;
  g.announcedTenSec = false;
  lastSentClockKey = '';

  const banner = getInitialModeBanner();

  AppState.guests.forEach((/** @type {any} */ guest) => {
    sendToDevice(guest.id, {
      type: 'START_TARGET',
      zones: guest.zones,
      name: guest.name,
      banner,
      softMode: cfg.softMode,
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

  syncClockAndHUD(true);
  startSetClockLoop();

  // Délai court (150ms si multi-GSM, 40ms si solo) pour laisser les grilles s'afficher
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

    if (cfg.mode === 'radiods' && g.radioRuleUntil > 0 && now >= g.radioRuleUntil) {
      g.radioRule = 'normal';
      g.radioRuleUntil = 0;
      broadcastRuleBanner('📻 RADIO DS : RETOUR NORMAL (VERT = GO)');
      speak('Retour règle normale', true);
    }

    if (cfg.mode === 'switch') {
      const intervalMs = cfg.level === 1 ? 22000 : cfg.level === 2 ? 16000 : 12000;
      if (now - g.lastSwitchAt >= intervalMs) {
        g.lastSwitchAt = now;
        g.switchRule = g.switchRule === 'green' ? 'blue' : 'green';
        const txt = g.switchRule === 'green' ? '🔄 BASCULE : TOUCHE LE VERT !' : '🔄 BASCULE : TOUCHE LE BLEU !';
        broadcastRuleBanner(txt, 'switch');
        speak(g.switchRule === 'green' ? 'Touche le vert' : 'Touche le bleu');
      }
    } else if (cfg.mode === 'stroop' && (cfg.stroopRule === 'mixed' || cfg.level === 3)) {
      if (now - g.lastSwitchAt >= 18000) {
        g.lastSwitchAt = now;
        g.stroopLiveRule = g.stroopLiveRule === 'color' ? 'word' : 'color';
        const txt = g.stroopLiveRule === 'word' ? '🔄 STROOP : SUIVRE LE MOT !' : '🔄 STROOP : SUIVRE LA COULEUR !';
        broadcastRuleBanner(txt, 'switch');
        speak(g.stroopLiveRule === 'word' ? 'Suis le mot' : 'Suis la couleur');
      }
    }

    if (cfg.mode === 'warmup' && cfg.goalType === 'time' && elapsedSec >= cfg.goalValue * 0.5 && $('target-rule-banner').textContent.includes('PHASE 1')) {
      broadcastRuleBanner('ÉCHAUFFEMENT · PHASE 2 : GO / NO-GO DOUX', 'switch');
      speak('Phase deux, Go No-Go doux');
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
  ContactlessSensor.disarm();
  g.activeStimuli.clear();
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

  const key = `${timeStr}|${setInfo}|${speedStr}`;
  if (forceBroadcast || key !== lastSentClockKey) {
    lastSentClockKey = key;
    broadcastGuests({ type: 'CLOCK', timeStr, setInfo, speedStr });
  }
}

/**
 * Enregistre chaque touche / erreur / misclick avec vitesse & fenêtre Auto-Scale pour le CSV
 * @param {string} targetId
 * @param {string} color
 * @param {string} action
 * @param {number} [reactionMs]
 */
function recordEvent(targetId, color, action, reactionMs = 0) {
  const g = AppState.game;
  const cfg = AppState.config;
  const { deviceId, zone } = splitTargetId(targetId);
  const windowMs = cfg.mode === 'breach'
    ? g.liveBreachMs
    : ['gonogo', 'bet', 'radiods', 'stroop', 'switch', 'mirror'].includes(cfg.mode)
      ? g.liveNoGoMs
      : cfg.timeoutMs;

  g.eventsLog.push({
    tSec: ((performance.now() - g.sessionStartTime) / 1000).toFixed(2),
    set: g.currentSet,
    deviceId,
    deviceName: getDeviceName(deviceId),
    zone,
    color,
    action,
    reactionMs,
    speedMode: ['bet', 'radiods'].includes(cfg.mode) ? cfg.betPace : cfg.delayMode,
    windowMs: windowMs || 0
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

/* =========================================================================
   MOTEUR DÉDIÉ : BATAK FLUX CONTINU (2 VERTES PERMANENTES EN 0ms)
   ========================================================================= */
/** @param {string | null} [justFreedId] */
function spawnOneFlowGreen(justFreedId = null) {
  const g = AppState.game;
  const cfg = AppState.config;
  if (!g.running || g.inRest || g.paused) return;

  const busy = Array.from(g.activeStimuli.keys());
  if (justFreedId) busy.push(justFreedId);
  const tId = pickRandomTarget(busy);
  if (!tId || g.activeStimuli.has(tId)) return;

  const stimId = ++g.stimCounter;
  g.activeStimuli.set(tId, { stimId, color: 'green', isHitTarget: true });
  if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color: 'green', interactive: true, expectHit: true })) return;
  updateDashboardCell(tId, 'green');

  // En N3 (ou time-out actif), chaque cible verte expire si trop lent
  const toMs = cfg.timeoutMs > 0 ? cfg.timeoutMs : (cfg.level === 3 ? 1300 : 0);
  if (toMs > 0) {
    addGameTimer(() => {
      const curr = g.activeStimuli.get(tId);
      if (curr && curr.stimId === stimId) {
        g.activeStimuli.delete(tId);
        g.missed += 1;
        sendToTarget(tId, { type: 'OFF' });
        updateDashboardCell(tId, null);
        recordEvent(tId, 'green', 'miss', 0);
        AudioEngine.miss();
        syncClockAndHUD(true);
        spawnOneFlowGreen(tId);
      }
    }, toMs);
  }
}

function ensureFlowGreens() {
  const g = AppState.game;
  const countGreens = () => Array.from(g.activeStimuli.values()).filter((/** @type {any} */ s) => s.color === 'green').length;
  let safety = 0;
  while (countGreens() < 2 && g.targets.length > g.activeStimuli.size && safety < 4) {
    spawnOneFlowGreen(null);
    safety += 1;
  }
}

function placeOrMoveFlowRedTrap() {
  const g = AppState.game;
  if (AppState.config.level < 2 || g.targets.length < 4) return;

  // Retire l'ancien piège rouge s'il existe
  Array.from(g.activeStimuli.entries()).forEach(([tId, st]) => {
    if (st.color === 'red') {
      g.activeStimuli.delete(tId);
      sendToTarget(tId, { type: 'OFF' });
      updateDashboardCell(tId, null);
    }
  });

  const busy = Array.from(g.activeStimuli.keys());
  const redId = pickRandomTarget(busy);
  if (!redId || g.activeStimuli.has(redId)) return;

  const stimId = ++g.stimCounter;
  g.activeStimuli.set(redId, { stimId, color: 'red', isHitTarget: false });
  sendToTarget(redId, { type: 'LIGHT', stimId, color: 'red', interactive: true, expectHit: false });
  updateDashboardCell(redId, 'red');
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
      type: 'LIGHT',
      zone: 'all',
      stimId,
      color: 'red',
      interactive: true,
      expectHit: false,
      label: 'CHUTE !',
      sound: 'alarm'
    });
  });
  if (!AppState.config.includeHost) AudioEngine.alarm();

  addGameTimer(() => {
    const first = g.activeStimuli.values().next().value;
    if (first && first.stimId === stimId) {
      g.activeStimuli.clear();
      clearAllTargetsVisual();
      AudioEngine.inhibitOk();
      scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
    }
  }, 1150);
}

function maybeTriggerRadioOrder() {
  const g = AppState.game;
  const lvl = AppState.config.level;
  const now = performance.now();
  if (g.radioRule !== 'normal' || now - g.lastRadioOrderAt < 13000) return;
  if (Math.random() > 0.38) return;

  g.lastRadioOrderAt = now;
  /** @type {string[]} */
  const pool = ['skip_next_green'];
  if (lvl >= 2) pool.push('invert');
  if (lvl >= 3 && g.targets.length >= 2) pool.push('no_left');

  const chosen = pool[Math.floor(Math.random() * pool.length)];
  g.radioRule = chosen;

  if (chosen === 'skip_next_green') {
    g.radioRuleUntil = now + 15000;
    broadcastRuleBanner('📻 RADIO DS : IGNORE LE PROCHAIN VERT !', 'switch');
    speak('Radio : ignore le prochain vert !', true);
  } else if (chosen === 'invert') {
    g.radioRuleUntil = now + 11000;
    broadcastRuleBanner('📻 RADIO DS : INVERSION 11s (ROUGE = GO !)', 'switch');
    speak('Radio : inversion ! Touche le rouge, ignore le vert !', true);
  } else if (chosen === 'no_left') {
    g.radioRuleUntil = now + 12000;
    broadcastRuleBanner('📻 RADIO DS : INTERDIT À GAUCHE 12s !', 'switch');
    speak('Radio : ne touche plus le côté gauche !', true);
  }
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
  const mode = cfg.mode;
  const lvl = cfg.level;

  const crashEligible = ['batak', 'gonogo', 'bet', 'radiods', 'stroop'].includes(mode);
  const crashOn = cfg.crashAlert || (mode === 'gonogo' && lvl >= 2);
  if (crashOn && crashEligible && performance.now() - g.lastCrashAt > 14000 && Math.random() < 0.08) {
    triggerCrashAlert();
    return;
  }

  // --- 0. ÉCHAUFFEMENT ---
  if (mode === 'warmup') {
    const elapsed = (performance.now() - g.setStartTime) / 1000;
    const isPhase2 = cfg.goalType === 'time' ? elapsed >= cfg.goalValue * 0.5 : g.setValidHits >= Math.floor(cfg.goalValue / 2);
    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const isTrap = isPhase2 && Math.random() < (lvl === 3 ? 0.28 : 0.2);
    const color = isTrap ? 'red' : 'green';
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tId, { stimId, color, isHitTarget: !isTrap });
    if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color, interactive: true, expectHit: !isTrap })) return;
    updateDashboardCell(tId, color);
    if (isTrap) scheduleTrapClear(tId, stimId, lvl === 3 ? 1050 : 1300);
    return;
  }

  // --- 1. BATAK CLASSIQUE (VITESSE DÉBRIDÉE) ---
  if (mode === 'batak') {
    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const isDouble = lvl === 3 && Math.random() < 0.28;
    const color = isDouble ? 'blue' : 'green';
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tId, { stimId, color, isHitTarget: true });
    if (!safeLightTarget(tId, {
      type: 'LIGHT',
      stimId,
      color,
      interactive: true,
      expectHit: true,
      taps: isDouble ? 2 : 1,
      label: isDouble ? '2× !' : undefined
    })) return;
    updateDashboardCell(tId, color);

    const toMs = cfg.timeoutMs > 0 ? cfg.timeoutMs : (lvl === 2 ? 1100 : lvl === 3 ? (isDouble ? 1100 : 800) : 0);
    if (toMs > 0) scheduleTimeout(tId, stimId, color, toMs);
    return;
  }

  // --- 1b. BATAK FLUX CONTINU ---
  if (mode === 'batak_flow') {
    if (g.targets.length < 3) { endSession(); return; }
    clearAllTargetsVisual();
    ensureFlowGreens();
    placeOrMoveFlowRedTrap();
    return;
  }

  // --- 2. GO / NO-GO ---
  if (mode === 'gonogo') {
    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const trapProb = lvl === 1 ? 0.25 : lvl === 2 ? 0.3 : 0.34;
    const isTrap = Math.random() < trapProb;
    const color = isTrap ? 'red' : 'green';
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tId, { stimId, color, isHitTarget: !isTrap });
    if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color, interactive: true, expectHit: !isTrap })) return;
    updateDashboardCell(tId, color);

    if (isTrap) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else if (cfg.timeoutMs > 0) scheduleTimeout(tId, stimId, 'green', cfg.timeoutMs);
    return;
  }

  // --- 3. VISION PÉRIPHÉRIQUE ---
  if (mode === 'peripheral') {
    if (g.targets.length < 2) { endSession(); return; }
    const tGreen = pickRandomTarget([]);
    const greenDev = splitTargetId(tGreen).deviceId;
    const otherDevs = g.targets.filter((/** @type {string} */ t) => splitTargetId(t).deviceId !== greenDev);
    const tBlue = otherDevs.length > 0
      ? otherDevs[Math.floor(Math.random() * otherDevs.length)]
      : pickRandomTarget([tGreen]);

    const stimId = ++g.stimCounter;
    g.periphNextColor = 'green';
    g.activeStimuli.set(tGreen, { stimId, color: 'green', isHitTarget: true });
    g.activeStimuli.set(tBlue, { stimId, color: 'blue', isHitTarget: true });

    if (!safeLightTarget(tGreen, { type: 'LIGHT', stimId, color: 'green', interactive: true, expectHit: true, label: lvl === 3 ? '1·VERT' : undefined })) return;
    if (!safeLightTarget(tBlue, { type: 'LIGHT', stimId, color: 'blue', interactive: true, expectHit: true, label: lvl === 3 ? '2·BLEU' : undefined })) return;
    updateDashboardCell(tGreen, 'green');
    updateDashboardCell(tBlue, 'blue');

    if (lvl >= 2 && g.targets.length >= 3) {
      const tRed = pickRandomTarget([tGreen, tBlue]);
      g.activeStimuli.set(tRed, { stimId, color: 'red', isHitTarget: false });
      sendToTarget(tRed, { type: 'LIGHT', stimId, color: 'red', interactive: true, expectHit: false });
      updateDashboardCell(tRed, 'red');
    }

    if (lvl === 3) {
      addGameTimer(() => {
        const stillHasValid = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.stimId === stimId && s.isHitTarget);
        if (stillHasValid) {
          g.activeStimuli.clear();
          g.missed += 1;
          clearAllTargetsVisual();
          recordEvent(tGreen, 'green', 'miss', 0);
          AudioEngine.miss();
          syncClockAndHUD(true);
          scheduleNext(() => spawnNextStimulus(), 150);
        }
      }, 2200);
    }
    return;
  }

  // --- 4. OUVERTURE DE BRÈCHE (ATTENTE PLUS NERVEUSE EN N3 + PLANCHER 300ms) ---
  if (mode === 'breach') {
    const stimId = ++g.stimCounter;
    g.targets.forEach((/** @type {string} */ tId) => {
      g.activeStimuli.set(tId, { stimId, color: 'red', isHitTarget: false });
      updateDashboardCell(tId, 'red');
    });
    g.devices.forEach((/** @type {any} */ dev) => {
      sendToDevice(dev.id, { type: 'LIGHT', zone: 'all', stimId, color: 'red', interactive: true, expectHit: false, optimisticOff: false, label: dev.zones === 1 ? 'BLOQUÉ' : '✕' });
    });

    const waitMs = lvl === 3
      ? 250 + Math.floor(Math.random() * 420)
      : 420 + Math.floor(Math.random() * 780);

    addGameTimer(() => {
      const check = g.activeStimuli.values().next().value;
      if (!check || check.stimId !== stimId || g.targets.length === 0) return;

      const openTarget = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
      g.lastTargetId = openTarget;
      const openStimId = ++g.stimCounter;

      const isFake = lvl >= 2 && Math.random() < (lvl === 3 ? 0.28 : 0.22);
      const gapColor = isFake ? 'yellow' : 'green';

      g.targets.forEach((/** @type {string} */ tId) => {
        const isGap = tId === openTarget;
        g.activeStimuli.set(tId, { stimId: openStimId, color: isGap ? gapColor : 'red', isHitTarget: isGap && !isFake });
      });

      g.devices.forEach((/** @type {any} */ dev) => {
        /** @type {any[]} */
        const items = [];
        for (let z = 0; z < dev.zones; z++) {
          const tId = `${dev.id}:${z}`;
          const isGap = tId === openTarget;
          items.push({
            zone: z,
            stimId: openStimId,
            color: isGap ? gapColor : 'red',
            interactive: true,
            expectHit: isGap && !isFake,
            optimisticOff: false,
            label: isGap
              ? (isFake ? (dev.zones === 1 ? 'PIÈGE !' : '!') : (dev.zones === 1 ? 'BRÈCHE !' : 'GO'))
              : (dev.zones === 1 ? 'BLOQUÉ' : '✕')
          });
          updateDashboardCell(tId, isGap ? gapColor : 'red');
        }
        sendToDevice(dev.id, { type: 'SET_ZONES', items });
      });

      addGameTimer(() => {
        const gap = g.activeStimuli.get(openTarget);
        if (gap && gap.stimId === openStimId) {
          g.activeStimuli.clear();
          if (isFake) {
            recordEvent(openTarget, 'yellow', 'inhibit', 0);
            adjustAutoScale(true);
            AudioEngine.inhibitOk();
          } else {
            g.missed += 1;
            recordEvent(openTarget, 'green', 'miss', 0);
            adjustAutoScale(false);
            AudioEngine.miss();
            syncClockAndHUD(true);
          }
          addGameTimer(() => spawnNextStimulus(), lvl === 3 ? 140 : 200);
        }
      }, g.liveBreachMs);
    }, waitMs);
    return;
  }

  // --- 5. BET LONG Z2 ---
  if (mode === 'bet') {
    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;
    const roll = Math.random();

    let color = 'green';
    let label = 'GO !';
    let isHitTarget = true;

    if (roll < 0.28) {
      color = 'red';
      label = 'STOP !';
      isHitTarget = false;
    } else if (lvl >= 2 && roll < 0.5) {
      if (Math.random() < 0.5) { color = 'green'; label = 'STOP'; isHitTarget = true; }
      else { color = 'red'; label = 'GO'; isHitTarget = false; }
    }

    g.activeStimuli.set(tId, { stimId, color, isHitTarget });
    if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color, label, interactive: true, expectHit: isHitTarget })) return;
    updateDashboardCell(tId, color);

    if (!isHitTarget) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else scheduleTimeout(tId, stimId, color, cfg.timeoutMs > 0 ? cfg.timeoutMs : 2500);
    return;
  }

  // --- 6. DOUBLE-TÂCHE RADIO DS ---
  if (mode === 'radiods') {
    maybeTriggerRadioOrder();

    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;
    const isRed = Math.random() < 0.35;
    const color = isRed ? 'red' : 'green';
    let isHitTarget = !isRed;

    if (g.radioRule === 'invert') isHitTarget = isRed;
    else if (g.radioRule === 'skip_next_green' && !isRed) isHitTarget = false;
    else if (g.radioRule === 'no_left' && isLeftTarget(tId)) isHitTarget = false;

    const label = color === 'green' ? 'VERT' : 'ROUGE';
    g.activeStimuli.set(tId, { stimId, color, isHitTarget, consumeSkipGreen: g.radioRule === 'skip_next_green' && !isRed });
    if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color, label, interactive: true, expectHit: isHitTarget })) return;
    updateDashboardCell(tId, color);

    if (!isHitTarget) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else scheduleTimeout(tId, stimId, color, cfg.timeoutMs > 0 ? cfg.timeoutMs : 2300);
    return;
  }

  // --- 7. BASCULE DE RÈGLE ---
  if (mode === 'switch') {
    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;
    const roll = Math.random();

    let color = 'green';
    if (lvl === 3 && roll < 0.2) color = 'red';
    else color = Math.random() < 0.5 ? 'green' : 'blue';

    const isHitTarget = color === g.switchRule;
    g.activeStimuli.set(tId, { stimId, color, isHitTarget });
    if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color, interactive: true, expectHit: isHitTarget })) return;
    updateDashboardCell(tId, color);

    if (!isHitTarget) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else if (lvl >= 2 || cfg.timeoutMs > 0) scheduleTimeout(tId, stimId, color, cfg.timeoutMs > 0 ? cfg.timeoutMs : 1400);
    return;
  }

  // --- 8. CONFLIT STROOP ---
  if (mode === 'stroop') {
    const tId = pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
    g.lastTargetId = tId;
    const stimId = ++g.stimCounter;

    const bgGreen = Math.random() < 0.55;
    const color = bgGreen ? 'green' : 'red';
    const conflict = Math.random() < 0.68;
    const word = conflict ? (bgGreen ? 'STOP' : 'GO') : (bgGreen ? 'GO' : 'STOP');
    const activeRule = (cfg.stroopRule === 'mixed' || lvl === 3) ? g.stroopLiveRule : cfg.stroopRule;
    const isHitTarget = activeRule === 'word' ? (word === 'GO') : bgGreen;

    g.activeStimuli.set(tId, { stimId, color, isHitTarget });
    if (!safeLightTarget(tId, { type: 'LIGHT', stimId, color, label: word, interactive: true, expectHit: isHitTarget })) return;
    updateDashboardCell(tId, color);

    if (!isHitTarget) scheduleTrapClear(tId, stimId, g.liveNoGoMs);
    else if (cfg.timeoutMs > 0) scheduleTimeout(tId, stimId, color, cfg.timeoutMs);
    return;
  }

  // --- 9. MIROIR ---
  if (mode === 'mirror') {
    if (g.targets.length < 2) { endSession(); return; }
    const n = g.targets.length;
    const cueIdx = Math.floor(Math.random() * n);
    let dir = 1;
    if (cueIdx === 0) dir = 1;
    else if (cueIdx === n - 1) dir = -1;
    else dir = Math.random() < 0.5 ? -1 : 1;

    const isRedTrap = lvl >= 2 && Math.random() < 0.22;
    const isYellowOpp = !isRedTrap && lvl === 3 && cueIdx > 0 && cueIdx < n - 1 && Math.random() < 0.35;

    const cueTarget = g.targets[cueIdx];
    const expectedIdx = isYellowOpp ? cueIdx - dir : cueIdx + dir;
    const expectedTarget = isRedTrap ? null : g.targets[expectedIdx];
    const arrow = dir === 1 ? '→' : '←';
    const cueColor = isRedTrap ? 'red' : isYellowOpp ? 'yellow' : 'blue';
    const stimId = ++g.stimCounter;

    g.targets.forEach((/** @type {string} */ tId) => {
      g.activeStimuli.set(tId, {
        stimId,
        color: tId === cueTarget ? cueColor : 'mirror',
        isHitTarget: !isRedTrap && tId === expectedTarget
      });
    });

    g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'MIRROR_INPUT', zone: 'all', stimId }));
    g.targets.forEach((/** @type {string} */ t) => updateDashboardCell(t, null));

    if (!safeLightTarget(cueTarget, { type: 'LIGHT', stimId, color: cueColor, interactive: true, expectHit: false, optimisticOff: false, label: arrow })) return;
    updateDashboardCell(cueTarget, cueColor);

    if (isRedTrap) {
      addGameTimer(() => {
        const first = g.activeStimuli.values().next().value;
        if (first && first.stimId === stimId) {
          g.activeStimuli.clear();
          clearAllTargetsVisual();
          recordEvent(cueTarget, 'red', 'inhibit', 0);
          AudioEngine.inhibitOk();
          scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
        }
      }, g.liveNoGoMs);
    }
    return;
  }

  // --- 10. SIMON ---
  if (mode === 'simon') {
    g.simonAccepting = false;
    g.simonStep = 0;
    const seqLen = lvl === 1 ? 3 : lvl === 2 ? 4 : (g.simonSuccessCount >= 2 ? 4 : 3);
    g.simonSeq = [];

    for (let i = 0; i < seqLen; i++) {
      const prev = i > 0 && g.targets.length > 1 ? [g.simonSeq[i - 1]] : [];
      g.simonSeq.push(pickRandomTarget(prev));
    }

    g.devices.forEach((/** @type {any} */ dev) => {
      sendToDevice(dev.id, { type: 'OFF', zone: 'all', ignoreMisclick: true, label: dev.zones === 1 ? 'OBSERVEZ' : undefined });
    });
    g.targets.forEach((/** @type {string} */ t) => updateDashboardCell(t, null));

    const stepMs = lvl >= 2 ? 520 : 660;
    const litMs = lvl >= 2 ? 320 : 420;

    g.simonSeq.forEach((/** @type {string} */ tId, /** @type {number} */ idx) => {
      const noteIdx = g.targets.indexOf(tId);
      addGameTimer(() => {
        sendToTarget(tId, { type: 'LIGHT', stimId: 0, color: 'blue', interactive: false, ignoreMisclick: true, label: `${idx + 1}`, sound: 'simon', noteIdx });
        updateDashboardCell(tId, 'blue');
        if (!cfg.includeHost) AudioEngine.simonNote(noteIdx);
      }, 280 + idx * stepMs);

      addGameTimer(() => {
        const dev = g.devices.find((/** @type {any} */ d) => d.id === splitTargetId(tId).deviceId);
        sendToTarget(tId, { type: 'OFF', ignoreMisclick: true, label: dev && dev.zones === 1 ? 'OBSERVEZ' : undefined });
        updateDashboardCell(tId, null);
      }, 280 + idx * stepMs + litMs);
    });

    addGameTimer(() => {
      if (lvl === 3) g.simonSeq = [...g.simonSeq].reverse();
      const stimId = ++g.stimCounter;
      g.simonAccepting = true;
      AudioEngine.tick();
      g.targets.forEach((/** @type {string} */ tId) => g.activeStimuli.set(tId, { stimId, color: 'simon', isHitTarget: true }));
      g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'SIMON_INPUT', zone: 'all', stimId }));
    }, 280 + seqLen * stepMs + 110);
    return;
  }

  // --- 11. DUEL ---
  if (mode === 'duel') {
    if (g.targets.length < 2) { endSession(); return; }
    const tGreen = pickRandomTarget([]);
    const tBlue = pickRandomTarget([tGreen]);
    const stimId = ++g.stimCounter;

    g.activeStimuli.set(tGreen, { stimId, color: 'green', isHitTarget: true, player: 1 });
    g.activeStimuli.set(tBlue, { stimId, color: 'blue', isHitTarget: true, player: 2 });

    if (!safeLightTarget(tGreen, { type: 'LIGHT', stimId, color: 'green', interactive: true, expectHit: true, label: 'J1' })) return;
    if (!safeLightTarget(tBlue, { type: 'LIGHT', stimId, color: 'blue', interactive: true, expectHit: true, label: 'J2' })) return;
    updateDashboardCell(tGreen, 'green');
    updateDashboardCell(tBlue, 'blue');

    if (lvl >= 2 && g.targets.length >= 3) {
      const tRed = pickRandomTarget([tGreen, tBlue]);
      g.activeStimuli.set(tRed, { stimId, color: 'red', isHitTarget: false });
      sendToTarget(tRed, { type: 'LIGHT', stimId, color: 'red', interactive: true, expectHit: false });
      updateDashboardCell(tRed, 'red');
    }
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
      sendToTarget(tId, { type: 'OFF' });
      updateDashboardCell(tId, null);
      recordEvent(tId, curr.color, 'inhibit', 0);
      adjustAutoScale(true);
      if (curr.consumeSkipGreen) {
        g.radioRule = 'normal';
        g.radioRuleUntil = 0;
        broadcastRuleBanner('📻 RADIO DS : VERT IGNORÉ ✓ (RETOUR NORMAL)');
      }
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

  // --- GESTION DES CLICS DANS LE VIDE (À CÔTÉ) ---
  if (msg.type === 'MISCLICK') {
    if (cfg.mode === 'simon' && !g.simonAccepting) return;
    g.misclicks += 1;
    // Informatif en N1/N2 ; pénalité -1 pt en N3 (Pro) pour forcer la précision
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

  // Alarme Chute
  if (stim.isCrash) {
    g.activeStimuli.clear();
    g.score -= 2;
    g.errors += 1;
    recordEvent(targetId, 'red', 'error', msg.reactionMs);
    clearAllTargetsVisual();
    if (!cfg.includeHost) AudioEngine.error();
    syncClockAndHUD(true);
    addGameTimer(() => spawnNextStimulus(), 420);
    return;
  }

  // BATAK FLUX CONTINU (allumage 0ms d'une remplaçante dès qu'une verte est touchée)
  if (cfg.mode === 'batak_flow') {
    g.activeStimuli.delete(targetId);
    sendToTarget(targetId, { type: 'OFF' });
    updateDashboardCell(targetId, null);

    if (!stim.isHitTarget) {
      g.score -= 1;
      g.errors += 1;
      recordEvent(targetId, 'red', 'error', msg.reactionMs);
      if (!cfg.includeHost) AudioEngine.error();
      syncClockAndHUD(true);
      addGameTimer(() => placeOrMoveFlowRedTrap(), 320);
    } else {
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.flowHitsSinceTrapMove += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, 'green', 'hit', msg.reactionMs);
      if (!cfg.includeHost) AudioEngine.hit();
      syncClockAndHUD(true);

      if (cfg.goalType === 'hits' && g.setValidHits >= cfg.goalValue) {
        finishCurrentSet();
        return;
      }

      // Déplace le piège rouge toutes les 3 touches valides en N2/N3
      if (cfg.level >= 2 && g.flowHitsSinceTrapMove >= 3) {
        g.flowHitsSinceTrapMove = 0;
        placeOrMoveFlowRedTrap();
      }

      const flowDelay = cfg.delayMode === 'turbo' ? 0 : cfg.delayMode === 'instant' ? 35 : getInterStimulusDelay();
      scheduleNext(() => spawnOneFlowGreen(targetId), flowDelay);
    }
    return;
  }

  // DUEL 2 JOUEURS
  if (cfg.mode === 'duel') {
    g.activeStimuli.clear();
    clearAllTargetsVisual();
    if (stim.isHitTarget) {
      const pIdx = stim.player === 2 ? 1 : 0;
      g.duelScores[pIdx] += 1;
      g.score = Math.max(g.duelScores[0], g.duelScores[1]);
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
      sendToTarget(targetId, { type: 'FLASH', color: stim.color, duration: 160, label: '+1 !' });
      broadcastRuleBanner(`DUEL · J1 VERT ${g.duelScores[0]} — ${g.duelScores[1]} BLEU J2`);
    } else {
      g.errors += 1;
      recordEvent(targetId, 'red', 'error', msg.reactionMs);
      sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 220, label: '✕', sound: 'error' });
    }
    syncClockAndHUD(true);
    addGameTimer(() => spawnNextStimulus(), 220);
    return;
  }

  // SIMON
  if (cfg.mode === 'simon') {
    if (!g.simonAccepting) return;
    const expectedTarget = g.simonSeq[g.simonStep];

    if (targetId === expectedTarget) {
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, 'blue', 'hit', msg.reactionMs);
      g.simonStep += 1;

      const noteIdx = g.targets.indexOf(targetId);
      const finishedSeq = g.simonStep >= g.simonSeq.length;

      sendToTarget(targetId, {
        type: 'FLASH',
        color: 'green',
        duration: 180,
        label: '✓',
        sound: 'simon',
        noteIdx,
        rearmStimId: finishedSeq ? 0 : stim.stimId
      });
      updateDashboardCell(targetId, 'green');
      addGameTimer(() => updateDashboardCell(targetId, null), 180);

      if (finishedSeq) {
        g.simonAccepting = false;
        g.simonSuccessCount += 1;
        g.devices.forEach((/** @type {any} */ dev) => sendToDevice(dev.id, { type: 'OFF', zone: 'all', ignoreMisclick: true, label: dev.zones === 1 ? 'BRAVO !' : undefined }));
        syncClockAndHUD(true);
        addGameTimer(() => spawnNextStimulus(), 460);
      } else {
        syncClockAndHUD(true);
      }
    } else {
      g.simonAccepting = false;
      g.errors += 1;
      recordEvent(targetId, 'red', 'error', msg.reactionMs);
      clearAllTargetsVisual(true);
      sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 340, label: '✕', sound: 'error' });
      if (!cfg.includeHost) AudioEngine.error();
      syncClockAndHUD(true);
      addGameTimer(() => spawnNextStimulus(), 540);
    }
    return;
  }

  // VISION PÉRIPHÉRIQUE
  if (cfg.mode === 'peripheral') {
    const wrongOrder = cfg.level === 3 && stim.isHitTarget && stim.color !== g.periphNextColor;
    if (!stim.isHitTarget || wrongOrder) {
      g.activeStimuli.clear();
      clearAllTargetsVisual();
      g.score -= 1;
      g.errors += 1;
      recordEvent(targetId, stim.color, 'error', msg.reactionMs);
      sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 220, label: wrongOrder ? 'VERT D’ABORD' : '✕', sound: 'error' });
      if (!cfg.includeHost) AudioEngine.error();
      syncClockAndHUD(true);
      addGameTimer(() => spawnNextStimulus(), 280);
      return;
    }

    g.activeStimuli.delete(targetId);
    sendToTarget(targetId, { type: 'OFF' });
    updateDashboardCell(targetId, null);
    g.score += 1;
    g.validHits += 1;
    g.setValidHits += 1;
    g.reactionTimes.push(msg.reactionMs);
    recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
    if (cfg.level === 3 && stim.color === 'green') g.periphNextColor = 'blue';
    if (!cfg.includeHost) AudioEngine.hit();
    syncClockAndHUD(true);

    const remainingValid = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.isHitTarget);
    if (!remainingValid) {
      g.activeStimuli.clear();
      clearAllTargetsVisual();
      scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
    }
    return;
  }

  // MIROIR & BRÈCHE
  if (cfg.mode === 'mirror' || cfg.mode === 'breach') {
    g.activeStimuli.clear();
    clearAllTargetsVisual();

    if (stim.isHitTarget) {
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
      adjustAutoScale(true);
      sendToTarget(targetId, { type: 'FLASH', color: 'green', duration: 140, label: '✓' });
      if (!cfg.includeHost) AudioEngine.hit();
    } else {
      g.score -= 1;
      g.errors += 1;
      recordEvent(targetId, stim.color, 'error', msg.reactionMs);
      adjustAutoScale(false);
      sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 240, label: '✕', sound: 'error' });
      if (!cfg.includeHost) AudioEngine.error();
    }
    syncClockAndHUD(true);
    const nextMs = cfg.mode === 'breach'
      ? (cfg.level === 3 ? 150 : 190)
      : Math.max(cfg.delayMode === 'turbo' ? 140 : 210, getInterStimulusDelay());
    addGameTimer(() => spawnNextStimulus(), nextMs);
    return;
  }

  // ÉCHAUFFEMENT, BATAK, GO/NO-GO, BET, RADIO DS, BASCULE, STROOP
  g.activeStimuli.delete(targetId);
  sendToTarget(targetId, { type: 'OFF' });
  updateDashboardCell(targetId, null);

  if (!stim.isHitTarget) {
    g.score -= 1;
    g.errors += 1;
    recordEvent(targetId, stim.color, 'error', msg.reactionMs);
    adjustAutoScale(false);
    if (stim.consumeSkipGreen) {
      g.radioRule = 'normal';
      g.radioRuleUntil = 0;
      broadcastRuleBanner('📻 RADIO DS : FALLAIT IGNORER ! (RETOUR NORMAL)');
    }
    if (!cfg.includeHost) AudioEngine.error();
    syncClockAndHUD(true);
    addGameTimer(() => spawnNextStimulus(), Math.max(220, getInterStimulusDelay()));
  } else {
    g.score += 1;
    g.validHits += 1;
    g.setValidHits += 1;
    g.reactionTimes.push(msg.reactionMs);
    recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
    adjustAutoScale(true);
    if (!cfg.includeHost) AudioEngine.hit();
    syncClockAndHUD(true);
    scheduleNext(() => spawnNextStimulus(), getInterStimulusDelay());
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
  setRuleBanner('');
  ContactlessSensor.disarm();

  const totalSecNum = Math.max(0.1, (performance.now() - g.sessionStartTime) / 1000);
  const analytics = computeAnalytics(g.eventsLog, g.reactionTimes, totalSecNum);
  const isBench = !!(g.routine && g.routine.isBenchmark);
  const benchScore = isBench ? computeBenchmarkScore(g.validHits, analytics.avgRt, g.errors, g.missed) : 0;

  const label = g.routine ? g.routine.name : `${MODE_META[AppState.config.mode].label} N${AppState.config.level}`;
  const speedMode = ['bet', 'radiods'].includes(AppState.config.mode) ? AppState.config.betPace : AppState.config.delayMode;

  const stats = {
    mode: isBench ? 'benchmark' : g.routine ? 'routine' : AppState.config.mode,
    level: AppState.config.level,
    speedMode,
    modeName: `${label} (${g.targets.length}c)`,
    score: g.score,
    validHits: g.validHits,
    errors: g.errors,
    misclicks: g.misclicks,
    missed: g.missed,
    avgRt: analytics.avgRt,
    bestRt: analytics.bestRt,
    stdRt: analytics.stdRt,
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