import { $, AppState } from './state.js';
import { AudioEngine, ContactlessSensor, triggerVibrate } from './hardware.js';

/** @type {((payload: any) => void) | null} */
let hitCallback = null;

/** @param {(payload: any) => void} cb */
export function setHitHandler(cb) {
  hitCallback = cb;
}

/** @param {boolean} enabled */
export function applySoftMode(enabled) {
  document.body.classList.toggle('soft-mode', !!enabled);
}

/** @param {boolean} enabled */
export function applyPerfMode(enabled) {
  document.body.classList.toggle('perf-mode', !!enabled);
}

/** @param {boolean} show */
export function setCenterDotVisible(show) {
  const dot = $('target-center-dot');
  if (!dot) return;
  const visible = !!show && AppState.localZones.length >= 2;
  dot.classList.toggle('hidden', !visible);
}

/** @param {number} zonesCount */
export function buildLocalTargetGrid(zonesCount) {
  const view = $('view-target');
  const grid = $('target-grid');

  view.classList.toggle('single-zone', zonesCount === 1);
  grid.dataset.zones = String(zonesCount);
  grid.innerHTML = '';

  AppState.localZones.forEach((/** @type {any} */ z) => clearTimeout(z.flashTimer));
  AppState.localZones = [];

  for (let i = 0; i < zonesCount; i++) {
    const pad = document.createElement('div');
    pad.className = 'target-zone';
    pad.textContent = zonesCount === 1 ? '' : String(i + 1);

    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      triggerLocalZoneHit(i);
    });

    grid.appendChild(pad);
    AppState.localZones.push({
      el: pad,
      interactive: false,
      stimId: 0,
      litAt: 0,
      lastOffAt: 0,
      lastMisclickAt: 0,
      ignoreMisclick: false,
      optimisticOff: true,
      verifyOnHost: false,
      forbidden: false,
      color: null,
      expectHit: true,
      tapsLeft: 1,
      flashTimer: null
    });
  }
}

/** @param {string} text */
export function setRuleBanner(text) {
  const b1 = $('target-rule-banner');
  const b2 = $('dash-rule-banner');
  [b1, b2].forEach((el) => {
    if (!el) return;
    if (text) {
      el.textContent = text;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  });
}

/**
 * @param {boolean} show
 * @param {boolean} isHost
 */
export function setPauseOverlay(show, isHost) {
  $('pause-overlay').classList.toggle('hidden', !show);
  $('pause-host-btns').classList.toggle('hidden', !isHost);
  $('pause-subtitle').textContent = isHost
    ? 'Chrono et cibles figés. Reprenez quand vous êtes prêt.'
    : "En pause — l'Hôte relancera la série.";
}

/**
 * @param {string} timeStr
 * @param {string} [setInfo]
 * @param {number} [score]
 * @param {number} [errors]
 * @param {string} [speedStr]
 */
export function updateTargetClockHUD(timeStr, setInfo = '', score, errors, speedStr = '') {
  $('target-timer').textContent = timeStr;

  const setEl = $('target-set-badge');
  if (setInfo) {
    setEl.textContent = setInfo;
    setEl.classList.remove('hidden');
  } else {
    setEl.classList.add('hidden');
  }

  const spdEl = $('target-speed-badge');
  if (speedStr) {
    spdEl.textContent = speedStr;
    spdEl.classList.remove('hidden');
  } else {
    spdEl.classList.add('hidden');
  }

  if (typeof score === 'number') {
    $('target-score').textContent = `${score}`;
    $('target-score').classList.remove('hidden');
  }
  if (typeof errors === 'number') {
    $('target-errors').textContent = `${errors}✕`;
    $('target-errors').classList.remove('hidden');
  }
}

/**
 * @param {number} zoneIdx
 * @param {string} state
 * @param {string} [text]
 */
export function setZoneVisual(zoneIdx, state, text) {
  const z = AppState.localZones[zoneIdx];
  if (!z) return;
  const forbClass = z.forbidden ? ' zone-forbidden' : '';
  z.el.className = 'target-zone' + (state !== 'idle' ? ` state-${state}` : '') + forbClass;

  if (text !== undefined) {
    z.el.textContent = text;
  } else if (state === 'idle' && z.forbidden) {
    z.el.textContent = '⛔';
  } else {
    z.el.textContent = AppState.localZones.length === 1 ? '' : String(zoneIdx + 1);
  }
}

/**
 * @param {number} idx
 * @param {any} msg
 */
function applyLightToZone(idx, msg) {
  const z = AppState.localZones[idx];
  if (!z) return;
  clearTimeout(z.flashTimer);
  z.flashTimer = null;

  z.stimId = msg.stimId;
  z.color = msg.color;
  z.interactive = !!msg.interactive;
  z.ignoreMisclick = !!msg.ignoreMisclick;
  z.verifyOnHost = !!msg.verifyOnHost;
  z.optimisticOff = msg.optimisticOff !== false;
  z.expectHit = typeof msg.expectHit === 'boolean' ? msg.expectHit : (msg.color !== 'red' && msg.color !== 'yellow');
  z.tapsLeft = msg.taps || 1;
  z.litAt = performance.now();

  const single = AppState.localZones.length === 1;
  const defaultLbl = msg.color === 'red'
    ? (single ? 'STOP !' : '✕')
    : msg.color === 'yellow'
      ? (single ? 'PIÈGE !' : '!')
      : (single ? (msg.color === 'blue' ? 'BLEU !' : 'GO !') : String(idx + 1));

  setZoneVisual(idx, msg.color, msg.label !== undefined ? msg.label : defaultLbl);

  if (msg.sound === 'simon') AudioEngine.simonNote(msg.noteIdx || 0);
  else if (msg.sound === 'alarm') AudioEngine.alarm();

  if (z.interactive && AppState.localZones.length === 1 && ContactlessSensor.running) {
    ContactlessSensor.arm(() => triggerLocalZoneHit(0));
  } else if (AppState.localZones.length === 1 && !z.interactive) {
    ContactlessSensor.disarm();
  }
}

/** @param {any} msg */
export function handleLocalDeviceCommand(msg) {
  if (msg.type === 'SET_ZONES' && Array.isArray(msg.items)) {
    msg.items.forEach((/** @type {any} */ item) => applyLightToZone(item.zone, item));
    return;
  }

  // Zones interdites visuelles (ex: Radio DS "Interdit à gauche")
  if (msg.type === 'SET_FORBIDDEN' && Array.isArray(msg.zones)) {
    const forbSet = new Set(msg.zones);
    AppState.localZones.forEach((/** @type {any} */ z, /** @type {number} */ i) => {
      z.forbidden = forbSet.has(i);
      z.el.classList.toggle('zone-forbidden', z.forbidden);
      if (!z.interactive) setZoneVisual(i, 'idle');
    });
    return;
  }

  const indices = msg.zone === 'all'
    ? AppState.localZones.map((/** @type {any} */ _, /** @type {number} */ i) => i)
    : [typeof msg.zone === 'number' ? msg.zone : 0];

  indices.forEach((/** @type {number} */ idx) => {
    const z = AppState.localZones[idx];
    if (!z) return;

    clearTimeout(z.flashTimer);
    z.flashTimer = null;

    if (msg.type === 'LIGHT') {
      applyLightToZone(idx, msg);
    } else if (msg.type === 'OFF') {
      if (z.interactive) z.lastOffAt = performance.now();
      z.interactive = false;
      z.verifyOnHost = false;
      z.ignoreMisclick = !!msg.ignoreMisclick;
      z.color = null;
      z.tapsLeft = 1;
      if (msg.sound === 'hit') { AudioEngine.hit(); triggerVibrate(20); }
      else if (msg.sound === 'hitBlue') { AudioEngine.hitBlue(); triggerVibrate(20); }
      if (AppState.localZones.length === 1) ContactlessSensor.disarm();
      setZoneVisual(idx, 'idle', msg.label);
    } else if (msg.type === 'SIMON_INPUT' || msg.type === 'MIRROR_INPUT') {
      z.stimId = msg.stimId;
      z.color = msg.type === 'SIMON_INPUT' ? 'simon' : 'mirror';
      z.interactive = true;
      z.ignoreMisclick = false;
      z.optimisticOff = false;
      z.verifyOnHost = !!msg.verifyOnHost;
      z.expectHit = true;
      z.tapsLeft = 1;
      z.litAt = performance.now();
      const defaultLbl = AppState.localZones.length === 1
        ? (msg.type === 'SIMON_INPUT' ? 'À VOUS' : '')
        : String(idx + 1);
      setZoneVisual(idx, msg.type === 'SIMON_INPUT' ? 'simon-ready' : 'idle', msg.label !== undefined ? msg.label : defaultLbl);
      if (AppState.localZones.length === 1 && ContactlessSensor.running) {
        ContactlessSensor.arm(() => triggerLocalZoneHit(0));
      }
    } else if (msg.type === 'FLASH') {
      z.interactive = false;
      z.verifyOnHost = false;
      z.lastOffAt = performance.now();
      if (AppState.localZones.length === 1) ContactlessSensor.disarm();
      setZoneVisual(idx, msg.color, msg.label !== undefined ? msg.label : '');
      if (msg.sound === 'hit') { AudioEngine.hit(); triggerVibrate(20); }
      else if (msg.sound === 'hitBlue') { AudioEngine.hitBlue(); triggerVibrate(20); }
      else if (msg.sound === 'error') { AudioEngine.error(); triggerVibrate([60, 40, 60]); }
      else if (msg.sound === 'simon') AudioEngine.simonNote(msg.noteIdx || 0);

      z.flashTimer = setTimeout(() => {
        if (msg.rearmStimId) {
          z.stimId = msg.rearmStimId;
          z.color = 'simon';
          z.interactive = true;
          z.ignoreMisclick = false;
          z.optimisticOff = false;
          z.verifyOnHost = !!msg.verifyOnHost;
          z.expectHit = true;
          z.tapsLeft = 1;
          z.litAt = performance.now();
          setZoneVisual(idx, 'simon-ready', AppState.localZones.length === 1 ? 'À VOUS' : String(idx + 1));
          if (AppState.localZones.length === 1 && ContactlessSensor.running) {
            ContactlessSensor.arm(() => triggerLocalZoneHit(0));
          }
        } else if (!z.interactive) {
          setZoneVisual(idx, 'idle');
        }
      }, msg.duration || 200);
    }
  });
}

/** @param {number} zoneIdx */
export function triggerLocalZoneHit(zoneIdx) {
  AudioEngine.init();
  const z = AppState.localZones[zoneIdx];
  if (!z) return;

  const now = performance.now();

  // Clic dans le vide (À côté) avec anti-rebond 200 ms
  if (!z.interactive) {
    if (z.ignoreMisclick) return;
    if (now - z.lastOffAt < 200 || now - z.lastMisclickAt < 200) return;

    z.lastMisclickAt = now;
    AudioEngine.misclick();
    triggerVibrate(15);

    clearTimeout(z.flashTimer);
    setZoneVisual(zoneIdx, 'misclick', AppState.localZones.length === 1 ? 'À CÔTÉ' : '·');
    z.flashTimer = setTimeout(() => {
      if (!z.interactive) setZoneVisual(zoneIdx, 'idle');
    }, 140);

    if (hitCallback) hitCallback({ type: 'MISCLICK', zone: zoneIdx });
    return;
  }

  // Double-tap (Batak N3 bleu)
  if (z.tapsLeft > 1) {
    z.tapsLeft -= 1;
    AudioEngine.hitBlue();
    triggerVibrate(20);
    z.el.textContent = '1× !';
    return;
  }

  const reactionMs = Math.max(40, Math.round(now - z.litAt));
  const stimId = z.stimId;
  const expectHit = z.expectHit;
  const color = z.color;
  const verifyOnHost = z.verifyOnHost;

  z.interactive = false;
  z.lastOffAt = now;
  if (AppState.localZones.length === 1) ContactlessSensor.disarm();

  if (z.optimisticOff) {
    setZoneVisual(zoneIdx, 'idle');
  }

  // Sur les modes à validation Hôte (Miroir, Simon, Périphérique N3, Balayage), attend le vrai son
  if (!verifyOnHost) {
    if (!expectHit) {
      AudioEngine.error();
      triggerVibrate([60, 40, 60]);
    } else if (color === 'blue') {
      AudioEngine.hitBlue();
      triggerVibrate(22);
    } else {
      AudioEngine.hit();
      triggerVibrate(22);
    }
  }

  if (hitCallback) {
    hitCallback({ type: 'HIT', zone: zoneIdx, stimId, reactionMs });
  }
}

/**
 * @param {string} val
 * @param {string} [sub]
 * @param {string} [hint]
 */
export function renderCountdownScreen(val, sub = '', hint = '') {
  $('countdown-sub').textContent = sub;
  $('countdown-hint').textContent = hint;
  const el = $('countdown-display');
  el.textContent = val;
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = 'pop 0.28s ease';
}