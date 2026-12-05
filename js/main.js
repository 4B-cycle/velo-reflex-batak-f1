import {
  $,
  $$,
  AppState,
  MODE_META,
  formatClock,
  getOrderedDevices,
  moveDeviceOrder,
  showToast,
  showView
} from './state.js';
import { AudioEngine, ContactlessSensor, WakeLockManager, unlockSpeech } from './hardware.js';
import {
  broadcastGuests,
  cleanupPeer,
  configureNetworkHooks,
  connectAsGuest,
  flashSingleDevice,
  initHostPeer,
  kickGuest,
  syncAllGuestsConfig,
  syncGuestConfig
} from './network.js';
import { applyPerfMode, applySoftMode, setHitHandler } from './target-ui.js';
import {
  endSession,
  handleGuestDisconnectedInGame,
  handleGuestReconnectedInGame,
  handleHostIncomingMessage,
  setResultsHandler,
  startRoutine,
  startSession,
  togglePauseSession
} from './engine.js';
import {
  exportMultiSessionsCSV,
  exportSessionCSV,
  loadHistory,
  updateSessionMeta
} from './storage.js';
import { initGuideBindings, openGuideModal, setGuidePresetHandler } from './guide.js';
import { getModeDiagramSVG } from './mode-diagrams.js';
import {
  initRoutineBuilder,
  renderRoutinesTab,
  renderWeeklyWidget,
  setRoutineLaunchHandler
} from './routines.js';
import {
  buildPostSessionVerdict,
  renderHomeCoachCard,
  requestAiPostDebrief,
  setCoachLaunchHandler,
  syncCoachWithIntervals
} from './coach.js';
import {
  clearApiConfig,
  loadApiConfig,
  saveApiConfig,
  testGeminiConnection
} from './integrations.js';
import { generateAccessHash, initSecurityGate, lockAppNow } from './security.js';

let historyFilterCtx = 'ALL';

/* =========================================================================
   1. ONGLETS SALON HÔTE & RÉSUMÉ BAS D'ÉCRAN
   ========================================================================= */
/** @param {string} tabName */
function switchLobbyTab(tabName) {
  $$('#lobby-tabs .lobby-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabName));
  $$('.lobby-body .tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-panel-${tabName}`));
  if (tabName === 'routines') renderRoutinesTab();
}

function updateFooterSummary() {
  const cfg = AppState.config;
  const devices = getOrderedDevices().filter((d) => d.active);
  const totalTargets = devices.reduce((acc, d) => acc + d.zones, 0);
  const goalStr = cfg.goalType === 'time' ? formatClock(cfg.goalValue) : `${cfg.goalValue}🎯`;
  const setsStr = cfg.sets > 1 ? `${cfg.sets}×` : '';
  const turboTag = cfg.delayMode === 'turbo' && !['bet', 'radiods', 'nback', 'warmup', 'simon'].includes(cfg.mode) ? ' · ⚡0ms' : '';
  const perfTag = cfg.perfMode ? ' · 🚀' : '';
  const modeShort = MODE_META[cfg.mode].label.replace(/^\d+[a-z]?\.\s*/, '');

  $('footer-summary').textContent = `${modeShort} · N${cfg.level}${turboTag}${perfTag} · ${setsStr}${goalStr} · ${totalTargets}c`;
  $('tab-gsm-count').textContent = String(devices.length);
  $('total-targets-badge').textContent = `${totalTargets} cible${totalTargets > 1 ? 's' : ''} (${devices.length} GSM)`;
}

/* =========================================================================
   2. LISTE DES APPAREILS (NOM, PING LIVE ms, ORDRE ↑/↓, FLASH, SUPPR, CASES)
   ========================================================================= */
/**
 * @param {string} id
 * @param {number} rtt
 */
function updateDevicePingBadge(id, rtt) {
  const el = $(`ping-badge-${id}`);
  if (!el) return;
  el.textContent = rtt > 0 ? `${rtt}ms` : '--';
  el.className = 'ping-badge' + (rtt > 90 ? ' bad' : rtt > 40 ? ' warn' : '');
}

function renderHostDevicesList() {
  const container = $('host-devices-list');
  container.innerHTML = '';
  const allDevices = getOrderedDevices();

  allDevices.forEach((dev, idx) => {
    const row = document.createElement('div');
    row.className = 'device-row' + (dev.active ? '' : ' inactive-host');

    const top = document.createElement('div');
    top.className = 'device-row-top';

    const orderBadge = document.createElement('span');
    orderBadge.className = 'device-order-badge';
    orderBadge.textContent = `#${idx + 1}`;
    top.appendChild(orderBadge);

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'device-name-input';
    nameInput.value = dev.name;
    nameInput.maxLength = 18;
    nameInput.addEventListener('change', () => {
      const val = nameInput.value.trim() || (dev.isHost ? 'Hôte #1' : `Tél. #${dev.num}`);
      nameInput.value = val;
      if (dev.isHost) {
        AppState.hostDevice.name = val;
      } else {
        const g = AppState.guests.get(dev.id);
        if (g) { g.name = val; syncGuestConfig(g.id); }
      }
    });
    top.appendChild(nameInput);

    if (!dev.isHost) {
      const ping = document.createElement('span');
      ping.id = `ping-badge-${dev.id}`;
      const rtt = dev.rtt || 0;
      ping.className = 'ping-badge' + (rtt > 90 ? ' bad' : rtt > 40 ? ' warn' : '');
      ping.textContent = rtt > 0 ? `${rtt}ms` : '...';
      top.appendChild(ping);
    }

    if (allDevices.length > 1) {
      const upBtn = document.createElement('button');
      upBtn.className = 'btn-icon';
      upBtn.textContent = '↑';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => { moveDeviceOrder(dev.id, -1); renderHostDevicesList(); });
      top.appendChild(upBtn);

      const downBtn = document.createElement('button');
      downBtn.className = 'btn-icon';
      downBtn.textContent = '↓';
      downBtn.disabled = idx === allDevices.length - 1;
      downBtn.addEventListener('click', () => { moveDeviceOrder(dev.id, 1); renderHostDevicesList(); });
      top.appendChild(downBtn);
    }

    const flashBtn = document.createElement('button');
    flashBtn.className = 'btn-icon';
    flashBtn.textContent = '⚡';
    flashBtn.addEventListener('click', () => flashSingleDevice(dev.id));
    top.appendChild(flashBtn);

    if (!dev.isHost) {
      const kickBtn = document.createElement('button');
      kickBtn.className = 'btn-icon danger';
      kickBtn.textContent = '✕';
      kickBtn.addEventListener('click', () => kickGuest(dev.id));
      top.appendChild(kickBtn);
    }

    row.appendChild(top);

    if (dev.active) {
      const zRow = document.createElement('div');
      zRow.className = 'device-zones-row';

      const zLbl = document.createElement('span');
      zLbl.className = 'device-zones-label';
      zLbl.textContent = 'Cases :';
      zRow.appendChild(zLbl);

      [1, 2, 4, 6].forEach((zCount) => {
        const btn = document.createElement('button');
        btn.className = 'zone-mini-btn' + (dev.zones === zCount ? ' selected' : '');
        btn.textContent = zCount === 1 ? '1 Plein' : `${zCount}`;
        btn.addEventListener('click', () => {
          if (dev.isHost) AppState.hostDevice.zones = zCount;
          else {
            const g = AppState.guests.get(dev.id);
            if (g) { g.zones = zCount; syncGuestConfig(g.id); }
          }
          renderHostDevicesList();
        });
        zRow.appendChild(btn);
      });

      row.appendChild(zRow);
    }

    container.appendChild(row);
  });

  updateFooterSummary();
}

/* =========================================================================
   3. SÉLECTEUR DES 15 MODES, SCHÉMA VISUEL SVG, NIVEAUX N1–N3 & PRESETS
   ========================================================================= */
function buildModeSelector() {
  const grid = $('mode-selector');
  grid.innerHTML = '';

  Object.entries(MODE_META).forEach(([key, meta]) => {
    const btn = document.createElement('button');
    btn.className = 'mode-option' + (AppState.config.mode === key ? ' selected' : '');
    btn.dataset.mode = key;
    btn.innerHTML = `<strong>${meta.label}</strong><small>${meta.short}</small>`;
    btn.addEventListener('click', () => selectMode(key));
    grid.appendChild(btn);
  });

  syncAllConfigControls();
}

/** @param {string} mode */
function selectMode(mode) {
  AppState.config.mode = mode;
  if (mode === 'bet' || mode === 'radiods') {
    AppState.config.goalType = 'time';
    AppState.config.goalValue = mode === 'bet' ? 1200 : 600;
    AppState.config.delayMode = 'course';
  } else if (mode === 'nback') {
    AppState.config.goalType = 'time';
    AppState.config.goalValue = 900;
    AppState.config.delayMode = 'course';
    AppState.config.betPace = 'active';
  } else if (mode === 'warmup') {
    AppState.config.goalType = 'time';
    AppState.config.goalValue = 240;
    AppState.config.sets = 1;
  } else if (mode === 'batak_flow') {
    AppState.config.delayMode = 'turbo';
    if (AppState.config.goalValue >= 240) AppState.config.goalValue = 45;
  } else if (AppState.config.goalValue >= 240) {
    AppState.config.goalValue = 45;
    AppState.config.delayMode = 'instant';
  }
  syncAllConfigControls();
}

/** @param {any} preset */
function applyPresetConfig(preset) {
  Object.assign(AppState.config, preset);
  if (AppState.role !== 'host') {
    AudioEngine.init();
    WakeLockManager.acquire();
    initHostPeer();
    if (AppState.guests.size === 0 && ['batak_flow', 'peripheral', 'breach', 'mirror', 'duel', 'sequence'].includes(AppState.config.mode)) {
      AppState.hostDevice.zones = 6;
    }
  }
  applySoftMode(AppState.config.softMode);
  applyPerfMode(AppState.config.perfMode);
  syncAllConfigControls();
  renderHostDevicesList();
  switchLobbyTab('mode');
  showView('view-host-lobby');
}

function syncAllConfigControls() {
  const cfg = AppState.config;
  const meta = MODE_META[cfg.mode];

  $$('#mode-selector .mode-option').forEach((b) => b.classList.toggle('selected', b.dataset.mode === cfg.mode));
  $$('#level-pills .pill-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.level || '2', 10) === cfg.level));

  $('mode-when-badge').textContent = meta.when;
  $('mode-tip-box').innerHTML =
    `${getModeDiagramSVG(cfg.mode)}` +
    `<div class="mode-meta-pills"><span class="mode-meta-pill">📱 ${meta.setup}</span><span class="mode-meta-pill">🧠 ${meta.when}</span></div>` +
    `<div><strong>Niveau ${cfg.level} :</strong> ${meta.levels[cfg.level - 1]}</div>` +
    `<div style="opacity:0.86; margin-top:3px;"><strong>Vélo :</strong> ${meta.develops}</div>`;

  $$('#duration-pills .pill-btn, #long-duration-pills .pill-btn').forEach((b) => {
    b.classList.toggle('selected', b.dataset.type === cfg.goalType && parseInt(b.dataset.val || '0', 10) === cfg.goalValue);
  });
  $$('#sets-pills .pill-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.sets || '1', 10) === cfg.sets));
  $('rest-wrap').classList.toggle('hidden', cfg.sets <= 1);
  $$('#rest-pills .pill-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.rest || '20', 10) === cfg.restSec));
  $$('#delay-pills .pill-btn').forEach((b) => b.classList.toggle('selected', b.dataset.delay === cfg.delayMode));
  $$('#bet-pace-pills .pill-btn').forEach((b) => b.classList.toggle('selected', b.dataset.pace === cfg.betPace));
  $$('#nogo-pills .pill-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.ms || '1050', 10) === cfg.noGoMs));
  $$('#breach-pills .pill-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.ms || '900', 10) === cfg.breachMs));
  $$('#stroop-pills .pill-btn').forEach((b) => b.classList.toggle('selected', b.dataset.rule === cfg.stroopRule));
  $$('#timeout-pills .pill-btn').forEach((b) => b.classList.toggle('selected', parseInt(b.dataset.ms || '0', 10) === cfg.timeoutMs));

  /** @type {HTMLInputElement} */ ($('chk-autoscale')).checked = !!cfg.autoScale;
  /** @type {HTMLInputElement} */ ($('chk-crash')).checked = !!cfg.crashAlert;
  /** @type {HTMLInputElement} */ ($('chk-center-dot')).checked = !!cfg.centerDot;
  /** @type {HTMLInputElement} */ ($('chk-fast-cd')).checked = !!cfg.fastCountdown;
  /** @type {HTMLInputElement} */ ($('chk-soft-mode')).checked = !!cfg.softMode;
  /** @type {HTMLInputElement} */ ($('chk-perf-mode')).checked = !!cfg.perfMode;
  /** @type {HTMLInputElement} */ ($('chk-include-host')).checked = !!cfg.includeHost;
  /** @type {HTMLInputElement} */ ($('chk-contactless')).checked = !!cfg.contactless;
  /** @type {HTMLInputElement} */ ($('chk-sensory')).checked = !!cfg.sensory;

  $('bet-pace-wrap').classList.toggle('hidden', !['bet', 'radiods', 'nback'].includes(cfg.mode));
  $('nogo-speed-wrap').classList.toggle('hidden', !['gonogo', 'bet', 'radiods', 'stroop', 'switch', 'mirror'].includes(cfg.mode));
  $('breach-wrap').classList.toggle('hidden', cfg.mode !== 'breach');
  $('stroop-wrap').classList.toggle('hidden', cfg.mode !== 'stroop');
  $('timeout-wrap').classList.toggle('hidden', !['batak', 'batak_flow', 'gonogo', 'bet', 'radiods', 'stroop', 'switch', 'sequence'].includes(cfg.mode));
  $('delay-wrap').classList.toggle('hidden', ['simon', 'breach', 'bet', 'radiods', 'nback', 'duel', 'warmup'].includes(cfg.mode));
  $('row-crash-alert').classList.toggle('hidden', !['batak', 'gonogo', 'bet', 'radiods', 'stroop'].includes(cfg.mode));
  $('row-autoscale').classList.toggle('hidden', !['gonogo', 'bet', 'radiods', 'stroop', 'breach'].includes(cfg.mode));

  updateFooterSummary();
}

/** Conseils non-bloquants au lancement pour éviter les mauvais setups */
function showSmartLaunchHints() {
  const cfg = AppState.config;
  const activeDevices = getOrderedDevices().filter((d) => d.active);
  const totalTargets = activeDevices.reduce((acc, d) => acc + d.zones, 0);

  if (cfg.mode === 'radiods') {
    showToast('📻 Radio DS : monte le volume du GSM Hôte pour entendre les ordres !', 2800);
  } else if (cfg.mode === 'breach' && totalTargets > 12) {
    showToast('💡 Astuce : Ouverture de brèche est plus lisible sur 4 à 6 cases.', 2800);
  } else if (cfg.mode === 'nback' && activeDevices.length === 1 && activeDevices[0].zones > 1) {
    showToast('💡 Astuce : N-Back est idéal en 1 case plein écran (onglet GSM).', 2800);
  }
}

/* =========================================================================
   4. MODALE RÉGLAGES API & SÉCURITÉ
   ========================================================================= */
function openSettingsModal() {
  const cfg = loadApiConfig();
  /** @type {HTMLInputElement} */ ($('set-icu-key')).value = cfg.intervalsKey;
  /** @type {HTMLInputElement} */ ($('set-icu-id')).value = cfg.intervalsId || '0';
  /** @type {HTMLInputElement} */ ($('set-gem-key')).value = cfg.geminiKey;
  /** @type {HTMLSelectElement} */ ($('set-gem-model')).value = cfg.geminiModel || 'gemini-2.5-flash';

  $('set-icu-status').textContent = cfg.intervalsKey ? '● Clé enregistrée' : 'Non configuré';
  $('set-icu-status').style.color = cfg.intervalsKey ? 'var(--green)' : 'var(--text-muted)';
  $('set-gem-status').textContent = cfg.geminiKey ? '● Clé enregistrée' : 'Optionnel';
  $('set-gem-status').style.color = cfg.geminiKey ? 'var(--green)' : 'var(--text-muted)';

  /** @type {HTMLInputElement} */ ($('set-hash-pass')).value = '';
  $('set-hash-wrap').classList.add('hidden');
  $('modal-settings').classList.remove('hidden');
}

function saveSettingsFromForm() {
  saveApiConfig({
    intervalsKey: /** @type {HTMLInputElement} */ ($('set-icu-key')).value,
    intervalsId: /** @type {HTMLInputElement} */ ($('set-icu-id')).value,
    geminiKey: /** @type {HTMLInputElement} */ ($('set-gem-key')).value,
    geminiModel: /** @type {HTMLSelectElement} */ ($('set-gem-model')).value
  });
}

/* =========================================================================
   5. RÉSULTATS (VRAIE VITESSE EN FLUX CONTINU, RÉGULARITÉ, À CÔTÉ, HEATMAP)
   ========================================================================= */
/**
 * @param {any} stats
 * @param {boolean} isHost
 */
function renderResultsView(stats, isHost) {
  $('res-mode-badge').textContent = stats.modeName;
  $('res-score').textContent = stats.mode === 'duel'
    ? `${stats.duelScores[0]} — ${stats.duelScores[1]}`
    : String(stats.score);
  $('res-score-lbl').textContent = stats.mode === 'duel' ? 'J1 (Vert) vs J2 (Bleu)' : 'Score Total';

  // En Batak Flux Continu, affiche l'intervalle médian par touche (vraie vitesse) au lieu du RT biaisé
  const isFlow = stats.mode === 'batak_flow' && stats.medianInterHitMs > 0;
  const avgValEl = $('res-avg-rt');
  avgValEl.textContent = isFlow
    ? `${stats.medianInterHitMs} ms`
    : (stats.avgRt > 0 ? `${stats.avgRt} ms` : '--');
  if (avgValEl.nextElementSibling) {
    avgValEl.nextElementSibling.textContent = isFlow ? 'Vitesse / touche' : 'Moyenne';
  }

  $('res-std-rt').textContent = stats.stdRt > 0 ? `±${stats.stdRt} ms` : '--';
  $('res-best-rt').textContent = stats.bestRt > 0 ? `${stats.bestRt} ms` : '--';
  $('res-cadence').textContent = stats.cadence > 0 ? `${stats.cadence}/m` : '--';

  $('res-errors').textContent = String(stats.errors || 0);
  $('res-misclicks').textContent = String(stats.misclicks || 0);
  $('res-missed').textContent = String(stats.missed || 0);
  $('res-pb-banner').classList.toggle('hidden', !stats.isPB);

  const benchBanner = $('res-benchmark-banner');
  if (stats.isBenchmark) {
    benchBanner.textContent = `🏆 SCORE COGNITIF BENCHMARK : ${stats.benchmarkScore} / 100`;
    benchBanner.classList.remove('hidden');
  } else {
    benchBanner.classList.add('hidden');
  }

  const canLevelUp = isHost && !stats.isBenchmark && stats.mode !== 'routine' && (stats.level || AppState.config.level) < 3;
  const lvlBtn = $('btn-level-up');
  lvlBtn.classList.toggle('hidden', !canLevelUp);
  if (canLevelUp) lvlBtn.textContent = `⬆ Passer N${(stats.level || AppState.config.level) + 1}`;

  const verdictEl = $('res-coach-verdict');
  const verdictLines = buildPostSessionVerdict(stats);
  if (verdictLines.length > 0) {
    verdictEl.innerHTML = `<strong>🧠 Analyse Coach</strong>` + verdictLines.map((l) => `<div>${l}</div>`).join('');
    verdictEl.classList.remove('hidden');
  } else {
    verdictEl.classList.add('hidden');
  }

  const hasGemini = !!loadApiConfig().geminiKey;
  $('btn-ai-debrief').classList.toggle('hidden', !isHost || !hasGemini);
  $('res-ai-debrief-box').classList.add('hidden');
  $('res-ai-debrief-box').innerHTML = '';

  const hmCard = $('res-heatmap-card');
  const hmGrid = $('res-heatmap-grid');
  hmGrid.innerHTML = '';
  const zones = Array.isArray(stats.perZone) ? stats.perZone : [];
  if (zones.length >= 2) {
    const validMs = zones.filter((/** @type {any} */ z) => z.avgMs > 0).map((/** @type {any} */ z) => z.avgMs);
    const minMs = validMs.length > 0 ? Math.min(...validMs) : 300;
    const maxMs = validMs.length > 0 ? Math.max(...validMs) : 500;
    const span = Math.max(40, maxMs - minMs);

    zones.forEach((/** @type {any} */ z) => {
      const ratio = z.avgMs > 0 ? (z.avgMs - minMs) / span : 0.5;
      const hue = Math.round(135 - ratio * 130);
      const cell = document.createElement('div');
      cell.className = 'heatmap-cell';
      cell.style.background = `hsla(${hue}, 78%, 42%, 0.28)`;
      cell.style.borderColor = `hsla(${hue}, 82%, 52%, 0.7)`;
      cell.innerHTML = `
        <small>${z.label} · Case #${z.zone}</small>
        <strong>${z.avgMs > 0 ? `${z.avgMs} ms` : '--'}</strong>
        <small>${z.hits}✓ · ${z.misses} ratées${z.misclicks ? ` · ${z.misclicks} à côté` : ''}</small>
      `;
      hmGrid.appendChild(cell);
    });
    hmCard.classList.remove('hidden');
  } else {
    hmCard.classList.add('hidden');
  }

  if (stats.drift) {
    const sign = stats.drift.pct > 0 ? '+' : '';
    const color = stats.drift.pct > 10 ? 'var(--red)' : (stats.drift.pct <= 0 ? 'var(--green)' : 'var(--amber)');
    $('res-drift-text').innerHTML =
      `1re moitié : <strong>${stats.drift.avg1} ms</strong> → 2e moitié : <strong>${stats.drift.avg2} ms</strong> ` +
      `(<span style="color:${color};">${sign}${stats.drift.pct}%</span>)`;
  } else {
    $('res-drift-text').textContent = 'Minimum 6 touches valides requis pour mesurer la dérive.';
  }

  const devList = $('res-devices-list');
  devList.innerHTML = '';
  if (stats.perDevice && stats.perDevice.length > 0) {
    stats.perDevice.forEach((/** @type {any} */ d) => {
      const item = document.createElement('div');
      item.className = 'device-stat-item';
      item.innerHTML = `<span><strong>${d.name}</strong> <small class="muted-small">(${d.hits})</small></span><strong class="color-blue">${d.avgMs} ms</strong>`;
      devList.appendChild(item);
    });
  } else {
    devList.innerHTML = '<div class="muted-small">Aucune touche enregistrée.</div>';
  }

  $$('#res-context-pills .pill-btn, #res-rpe-pills .pill-btn').forEach((b) => b.classList.remove('selected'));
  $('res-meta-card').classList.toggle('hidden', !isHost);
  $('res-host-actions').classList.toggle('hidden', !isHost);
  $('res-guest-msg').classList.toggle('hidden', isHost);

  renderWeeklyWidget($('home-weekly-widget'));
  renderHomeCoachCard();
  showView('view-results');
}

function openHistoryModal() {
  renderHistoryModal();
  $('modal-history').classList.remove('hidden');
}

function renderHistoryModal() {
  const all = loadHistory();
  const filtered = historyFilterCtx === 'ALL' ? all : all.filter((h) => h.context === historyFilterCtx);

  $('history-count-badge').textContent = `${filtered.length} séance${filtered.length > 1 ? 's' : ''}`;
  $$('#history-filter-pills .pill-btn').forEach((b) => b.classList.toggle('selected', b.dataset.hctx === historyFilterCtx));

  drawHistoryTrendChart(filtered);

  const body = $('history-content');
  body.innerHTML = '';

  if (filtered.length === 0) {
    body.innerHTML = '<p class="muted-text text-center">Aucune séance dans ce filtre.</p>';
    return;
  }

  filtered.forEach((/** @type {any} */ h) => {
    const dt = new Date(h.dateIso);
    const dateStr = dt.toLocaleDateString('fr-BE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const metaTag = [h.context, h.rpe ? `RPE ${h.rpe}/5` : '', h.isBenchmark ? `Score ${h.benchmarkScore}/100` : ''].filter(Boolean).join(' · ');
    const stdStr = h.stdRt ? ` (±${h.stdRt})` : '';
    const misStr = h.misclicks ? ` · ${h.misclicks} à côté` : '';
    const driftStr = h.drift ? ` · Dérive ${h.drift.pct > 0 ? '+' : ''}${h.drift.pct}%` : '';

    const item = document.createElement('div');
    item.className = 'history-item';
    item.innerHTML = `
      <div class="history-top">
        <span>${h.modeName}</span>
        <span class="color-green">${h.score} pts</span>
      </div>
      <div class="history-sub">${dateStr} · Moy ${h.avgRt || '--'} ms${stdStr} · ${h.errors} err${misStr}${driftStr}</div>
      ${metaTag ? `<div class="history-sub" style="color:var(--blue); margin-top:2px;">${metaTag}</div>` : ''}
    `;
    body.appendChild(item);
  });
}

/** @param {any[]} list */
function drawHistoryTrendChart(list) {
  const canvas = /** @type {HTMLCanvasElement} */ ($('history-chart'));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const pts = [...list].reverse().filter((s) => s.avgRt > 0).slice(-14);
  if (pts.length < 2) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Fais au moins 2 séances pour voir la courbe de tendance', w / 2, h / 2);
    return;
  }

  const values = pts.map((p) => p.avgRt);
  const minV = Math.max(150, Math.min(...values) - 30);
  const maxV = Math.max(...values) + 30;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  ctx.strokeStyle = 'rgba(148,163,184,0.16)';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#94A3B8';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'right';

  for (let i = 0; i <= 2; i++) {
    const val = Math.round(minV + ((maxV - minV) * i) / 2);
    const y = padT + plotH - (plotH * i) / 2;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(`${val}ms`, padL - 6, y + 4);
  }

  ctx.strokeStyle = '#00E676';
  ctx.lineWidth = 3;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = padL + (plotW * idx) / (pts.length - 1);
    const y = padT + plotH - ((p.avgRt - minV) / (maxV - minV)) * plotH;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  pts.forEach((p, idx) => {
    const x = padL + (plotW * idx) / (pts.length - 1);
    const y = padT + plotH - ((p.avgRt - minV) / (maxV - minV)) * plotH;
    ctx.fillStyle = '#00B0FF';
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fill();
  });
}

/* =========================================================================
   6. CALIBRATION CAMÉRA SANS CONTACT
   ========================================================================= */
function openCameraCalibration() {
  const sens = ContactlessSensor.loadSensitivity();
  /** @type {HTMLInputElement} */ ($('cam-cal-slider')).value = String(sens);
  $('cam-cal-val').textContent = `${sens} / 10`;
  $('modal-cam-cal').classList.remove('hidden');

  ContactlessSensor.startCalibration((score, threshold, hit) => {
    const maxScale = 60;
    const pct = Math.min(100, Math.round((score / maxScale) * 100));
    const thrPct = Math.min(100, Math.round((threshold / maxScale) * 100));

    const fill = $('cam-cal-meter');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('triggered', hit);
    $('cam-cal-threshold-line').style.left = `${thrPct}%`;
    $('cam-cal-status').textContent = hit ? '✅ MAIN DÉTECTÉE !' : 'En attente...';
    $('cam-cal-status').style.color = hit ? 'var(--green)' : 'var(--blue)';
  });
}

/* =========================================================================
   7. CONNEXION DES MODULES & ÉVÉNEMENTS UI
   ========================================================================= */
configureNetworkHooks({
  onPeersChanged: renderHostDevicesList,
  onPingUpdated: updateDevicePingBadge,
  onHostMessage: handleHostIncomingMessage,
  onGuestEnd: (/** @type {any} */ stats) => renderResultsView(stats, false),
  onGuestDisconnected: handleGuestDisconnectedInGame,
  onGuestReconnected: handleGuestReconnectedInGame
});

setHitHandler((payload) => {
  if (AppState.role === 'guest' && AppState.hostConn && AppState.hostConn.open) {
    AppState.hostConn.send(payload);
  } else if (AppState.role === 'host') {
    handleHostIncomingMessage('host', payload);
  }
});

setResultsHandler((stats, isHost) => renderResultsView(stats, isHost));
setGuidePresetHandler((preset) => applyPresetConfig(preset));
setRoutineLaunchHandler((routine) => {
  unlockSpeech();
  startRoutine(routine);
});

setCoachLaunchHandler((action) => {
  unlockSpeech();
  if (action.type === 'preset') {
    applyPresetConfig(action.preset);
  } else if (action.type === 'routine' && action.routine) {
    AudioEngine.init();
    WakeLockManager.acquire();
    if (AppState.role !== 'host') {
      cleanupPeer();
      AppState.role = 'host';
      AppState.config.includeHost = true;
      AppState.hostDevice.zones = 6;
    }
    startRoutine(action.routine);
  }
});

// Onglets Salon Hôte
$$('#lobby-tabs .lobby-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchLobbyTab(btn.dataset.tab || 'mode'));
});

// Modale Réglages API & Sécurité
$('btn-open-settings').addEventListener('click', openSettingsModal);
$('btn-close-settings').addEventListener('click', () => {
  $('modal-settings').classList.add('hidden');
  renderHomeCoachCard();
});

$('btn-save-api').addEventListener('click', async () => {
  saveSettingsFromForm();
  showToast('Clés enregistrées sur ce GSM');
  $('modal-settings').classList.add('hidden');
  await syncCoachWithIntervals(true);
});

$('btn-clear-api').addEventListener('click', () => {
  clearApiConfig();
  /** @type {HTMLInputElement} */ ($('set-icu-key')).value = '';
  /** @type {HTMLInputElement} */ ($('set-gem-key')).value = '';
  $('set-icu-status').textContent = 'Effacé';
  $('set-gem-status').textContent = 'Effacé';
  renderHomeCoachCard();
  showToast('Clés API effacées de cet appareil');
});

$('btn-test-icu').addEventListener('click', async () => {
  saveSettingsFromForm();
  $('set-icu-status').textContent = '⟳ Test...';
  $('set-icu-status').style.color = 'var(--amber)';
  try {
    await syncCoachWithIntervals(true);
    $('set-icu-status').textContent = '✅ Connecté !';
    $('set-icu-status').style.color = 'var(--green)';
  } catch (err) {
    $('set-icu-status').textContent = '✕ Échec';
    $('set-icu-status').style.color = 'var(--red)';
    showToast(/** @type {Error} */ (err).message || 'Erreur Intervals.icu');
  }
});

$('btn-test-gem').addEventListener('click', async () => {
  saveSettingsFromForm();
  $('set-gem-status').textContent = '⟳ Test...';
  $('set-gem-status').style.color = 'var(--amber)';
  try {
    const ok = await testGeminiConnection();
    $('set-gem-status').textContent = ok ? '✅ Gemini OK !' : '✕ Échec';
    $('set-gem-status').style.color = ok ? 'var(--green)' : 'var(--red)';
    if (ok) showToast('Connexion Gemini validée !');
  } catch (err) {
    $('set-gem-status').textContent = '✕ Erreur';
    $('set-gem-status').style.color = 'var(--red)';
    showToast(/** @type {Error} */ (err).message || 'Erreur Gemini');
  }
});

$('btn-gen-hash').addEventListener('click', async () => {
  const pass = /** @type {HTMLInputElement} */ ($('set-hash-pass')).value;
  if (pass.length < 6) {
    showToast('Choisis au moins 6–8 caractères !');
    return;
  }
  try {
    const hash = await generateAccessHash(pass);
    /** @type {HTMLInputElement} */ ($('set-hash-output')).value = hash;
    $('set-hash-wrap').classList.remove('hidden');
    showToast('Hash PBKDF2 généré !');
  } catch (err) {
    showToast(/** @type {Error} */ (err).message || 'HTTPS requis');
  }
});

$('btn-copy-hash').addEventListener('click', () => {
  const val = /** @type {HTMLInputElement} */ ($('set-hash-output')).value;
  if (!val) return;
  navigator.clipboard?.writeText(val);
  showToast('Hash copié ! Colle-le dans js/security.js');
});

$('btn-lock-now').addEventListener('click', () => {
  $('modal-settings').classList.add('hidden');
  lockAppNow();
});

// Débrief IA en fin de série
$('btn-ai-debrief').addEventListener('click', () => {
  if (!AppState.lastCompletedSession) return;
  const box = $('res-ai-debrief-box');
  box.classList.remove('hidden');
  requestAiPostDebrief(AppState.lastCompletedSession, box);
});

// Autres modales
$('btn-open-guide-home').addEventListener('click', openGuideModal);
$('btn-open-guide-lobby').addEventListener('click', openGuideModal);
$('btn-close-guide').addEventListener('click', () => $('modal-guide').classList.add('hidden'));

$('btn-open-history-home').addEventListener('click', openHistoryModal);
$('btn-open-history-res').addEventListener('click', openHistoryModal);
$('btn-close-history').addEventListener('click', () => $('modal-history').classList.add('hidden'));

$$('#history-filter-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    historyFilterCtx = btn.dataset.hctx || 'ALL';
    renderHistoryModal();
  });
});

// Export CSV groupé
$('btn-export-multi-5').addEventListener('click', () => {
  const n = exportMultiSessionsCSV(5);
  showToast(n ? `${n} séances exportées en CSV !` : 'Aucune séance à exporter');
});
$('btn-export-multi-10').addEventListener('click', () => {
  const n = exportMultiSessionsCSV(10);
  showToast(n ? `${n} séances exportées en CSV !` : 'Aucune séance à exporter');
});
$('btn-export-multi-all').addEventListener('click', () => {
  const n = exportMultiSessionsCSV(0);
  showToast(n ? `${n} séances exportées en CSV !` : 'Aucune séance à exporter');
});

// Calibration caméra
$('btn-open-cam-cal').addEventListener('click', openCameraCalibration);
$('btn-close-cam-cal').addEventListener('click', () => {
  ContactlessSensor.stopCalibration();
  $('modal-cam-cal').classList.add('hidden');
});
$('cam-cal-slider').addEventListener('input', (/** @type {Event} */ e) => {
  const val = parseInt(/** @type {HTMLInputElement} */ (e.target).value, 10);
  ContactlessSensor.setSensitivity(val);
  $('cam-cal-val').textContent = `${val} / 10`;
});
$('btn-cam-cal-rezero').addEventListener('click', () => {
  ContactlessSensor.rezeroCalibration();
  showToast('Image de référence recalibrée', 1400);
});

$('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
});

// Accueil
$('btn-role-host').addEventListener('click', () => {
  AudioEngine.init();
  WakeLockManager.acquire();
  AppState.hostDevice.zones = 1;
  initHostPeer();
  renderHostDevicesList();
  switchLobbyTab('mode');
  showView('view-host-lobby');
});

$('btn-role-guest').addEventListener('click', () => {
  AudioEngine.init();
  $('input-code').value = '';
  $('join-status').textContent = '';
  showView('view-join');
  setTimeout(() => $('input-code').focus(), 150);
});

$('btn-role-solo-quick').addEventListener('click', () => {
  AudioEngine.init();
  WakeLockManager.acquire();
  cleanupPeer();
  AppState.role = 'host';
  AppState.config.includeHost = true;
  AppState.hostDevice.zones = 6;
  $('host-code-display').textContent = 'SOLO';
  $('host-code-header').textContent = 'SOLO';
  $('host-peer-status').textContent = 'Hors-ligne prêt';
  $('host-peer-status').style.color = 'var(--green)';
  syncAllConfigControls();
  renderHostDevicesList();
  switchLobbyTab('mode');
  showView('view-host-lobby');
});

// Invité
$('btn-join-back').addEventListener('click', () => {
  renderHomeCoachCard();
  renderWeeklyWidget($('home-weekly-widget'));
  showView('view-home');
});
$('btn-connect-guest').addEventListener('click', () => {
  AudioEngine.init();
  const code = $('input-code').value.trim();
  if (!/^\d{4}$/.test(code)) {
    $('join-status').textContent = 'Entrez un code valide à 4 chiffres.';
    return;
  }
  connectAsGuest(code, false);
});

$('btn-guest-disconnect').addEventListener('click', () => {
  AppState.role = null;
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  showView('view-home');
});

// Hôte header
$('btn-host-home').addEventListener('click', () => {
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  renderHomeCoachCard();
  renderWeeklyWidget($('home-weekly-widget'));
  showView('view-home');
});

const copyCodeAction = () => {
  if (!AppState.sessionCode) return;
  navigator.clipboard?.writeText(AppState.sessionCode);
  showToast(`Code ${AppState.sessionCode} copié !`);
};
$('btn-copy-code').addEventListener('click', copyCodeAction);
$('btn-copy-code-top').addEventListener('click', copyCodeAction);

$('btn-test-flash').addEventListener('click', () => {
  AudioEngine.init();
  if (AppState.guests.size === 0) {
    showToast('Aucun autre GSM connecté.');
    return;
  }
  AppState.guests.forEach((/** @type {any} */ g) => flashSingleDevice(g.id));
});

// Pills de niveau et d'options
$$('#level-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.level = parseInt(btn.dataset.level || '2', 10);
    syncAllConfigControls();
  });
});

$$('#duration-pills .pill-btn, #long-duration-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.goalType = btn.dataset.type || 'time';
    AppState.config.goalValue = parseInt(btn.dataset.val || '45', 10);
    syncAllConfigControls();
  });
});

$$('#sets-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.sets = parseInt(btn.dataset.sets || '1', 10);
    syncAllConfigControls();
  });
});

$$('#rest-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.restSec = parseInt(btn.dataset.rest || '20', 10);
    syncAllConfigControls();
  });
});

$$('#delay-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.delayMode = btn.dataset.delay || 'instant';
    syncAllConfigControls();
  });
});

$$('#bet-pace-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.betPace = btn.dataset.pace || 'peloton';
    syncAllConfigControls();
  });
});

$$('#nogo-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.noGoMs = parseInt(btn.dataset.ms || '1050', 10);
    syncAllConfigControls();
  });
});

$$('#breach-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.breachMs = parseInt(btn.dataset.ms || '900', 10);
    syncAllConfigControls();
  });
});

$$('#stroop-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.stroopRule = btn.dataset.rule || 'color';
    syncAllConfigControls();
  });
});

$$('#timeout-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    AppState.config.timeoutMs = parseInt(btn.dataset.ms || '0', 10);
    syncAllConfigControls();
  });
});

// Interrupteurs
$('chk-autoscale').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.autoScale = /** @type {HTMLInputElement} */ (e.target).checked;
});

$('chk-crash').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.crashAlert = /** @type {HTMLInputElement} */ (e.target).checked;
});

$('chk-center-dot').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.centerDot = /** @type {HTMLInputElement} */ (e.target).checked;
  syncAllGuestsConfig();
});

$('chk-fast-cd').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.fastCountdown = /** @type {HTMLInputElement} */ (e.target).checked;
});

$('chk-soft-mode').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.softMode = /** @type {HTMLInputElement} */ (e.target).checked;
  applySoftMode(AppState.config.softMode);
  syncAllGuestsConfig();
});

$('chk-perf-mode').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.perfMode = /** @type {HTMLInputElement} */ (e.target).checked;
  applyPerfMode(AppState.config.perfMode);
  syncAllGuestsConfig();
  updateFooterSummary();
  if (AppState.config.perfMode) showToast('🚀 Mode Perf activé (keep-alive 75 ms)');
});

$('chk-include-host').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.includeHost = /** @type {HTMLInputElement} */ (e.target).checked;
  renderHostDevicesList();
});

$('chk-contactless').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.contactless = /** @type {HTMLInputElement} */ (e.target).checked;
  syncAllGuestsConfig();
  if (AppState.config.contactless) showToast('Sans contact activé (GSM en 1 case)');
});

$('chk-sensory').addEventListener('change', (/** @type {Event} */ e) => {
  AppState.config.sensory = /** @type {HTMLInputElement} */ (e.target).checked;
  syncAllGuestsConfig();
});

// Contexte & RPE sur l'écran des résultats
$$('#res-context-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const ctx = btn.dataset.ctx || '';
    $$('#res-context-pills .pill-btn').forEach((b) => b.classList.toggle('selected', b === btn));
    if (AppState.lastCompletedSession) {
      AppState.lastCompletedSession.context = ctx;
      updateSessionMeta(AppState.lastCompletedSession.sessionId, { context: ctx });
      showToast(`Contexte « ${ctx} » enregistré`, 1400);
    }
  });
});

$$('#res-rpe-pills .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const rpe = parseInt(btn.dataset.rpe || '0', 10);
    $$('#res-rpe-pills .pill-btn').forEach((b) => b.classList.toggle('selected', b === btn));
    if (AppState.lastCompletedSession) {
      AppState.lastCompletedSession.rpe = rpe;
      updateSessionMeta(AppState.lastCompletedSession.sessionId, { rpe });
      showToast(`Fatigue RPE ${rpe}/5 enregistrée`, 1400);
    }
  });
});

// Contrôles de série
$('btn-start-session').addEventListener('click', () => {
  unlockSpeech();
  showSmartLaunchHints();
  startSession(false);
});

$('btn-target-pause').addEventListener('pointerdown', (/** @type {PointerEvent} */ e) => {
  e.stopPropagation();
  togglePauseSession();
});
$('btn-dash-pause').addEventListener('click', () => togglePauseSession());
$('btn-resume-session').addEventListener('click', () => togglePauseSession());
$('btn-stop-from-pause').addEventListener('click', () => endSession());

$('btn-target-stop').addEventListener('pointerdown', (/** @type {PointerEvent} */ e) => {
  e.stopPropagation();
  endSession();
});
$('btn-dash-stop').addEventListener('click', () => endSession());

$('btn-replay').addEventListener('click', () => {
  unlockSpeech();
  if (AppState.lastRoutineLaunched) startRoutine(AppState.lastRoutineLaunched);
  else startSession(false);
});

$('btn-level-up').addEventListener('click', () => {
  unlockSpeech();
  AppState.config.level = Math.min(3, AppState.config.level + 1);
  syncAllConfigControls();
  startSession(false);
});

$('btn-export-csv').addEventListener('click', () => exportSessionCSV(AppState.lastCompletedSession));
$('btn-back-lobby').addEventListener('click', () => {
  broadcastGuests({ type: 'LOBBY' });
  showView('view-host-lobby');
});

// Initialisation
initSecurityGate();
initGuideBindings();
initRoutineBuilder();
buildModeSelector();
renderHostDevicesList();
renderHomeCoachCard();
renderWeeklyWidget($('home-weekly-widget'));
syncCoachWithIntervals(false);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}