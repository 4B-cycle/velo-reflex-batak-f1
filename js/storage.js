import { MODE_META } from './state.js';

const HISTORY_KEY = 'veloreflex_history_v4';
const ROUTINES_KEY = 'veloreflex_custom_routines_v2';
const WEEKLY_GOAL_KEY = 'veloreflex_weekly_goal_v1';
const MAX_HISTORY = 25;

/**
 * Calcule moyennes, régularité (± ms), cadence (/min), dérive, stats appareil et Heatmap
 * @param {any[]} eventsLog
 * @param {number[]} reactionTimes
 * @param {number} [durationSec]
 */
export function computeAnalytics(eventsLog, reactionTimes, durationSec = 0) {
  const avgRt = reactionTimes.length > 0
    ? Math.round(reactionTimes.reduce((a, b) => a + b, 0) / reactionTimes.length)
    : 0;
  const bestRt = reactionTimes.length > 0 ? Math.min(...reactionTimes) : 0;

  let stdRt = 0;
  if (reactionTimes.length >= 2) {
    const mean = reactionTimes.reduce((a, b) => a + b, 0) / reactionTimes.length;
    const variance = reactionTimes.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / reactionTimes.length;
    stdRt = Math.round(Math.sqrt(variance));
  }

  const cadence = durationSec >= 5 && reactionTimes.length > 0
    ? Math.round((reactionTimes.length / durationSec) * 60)
    : 0;

  let drift = null;
  if (reactionTimes.length >= 6) {
    const mid = Math.floor(reactionTimes.length / 2);
    const first = reactionTimes.slice(0, mid);
    const second = reactionTimes.slice(mid);
    const avg1 = Math.round(first.reduce((a, b) => a + b, 0) / first.length);
    const avg2 = Math.round(second.reduce((a, b) => a + b, 0) / second.length);
    const pct = avg1 > 0 ? Math.round(((avg2 - avg1) / avg1) * 100) : 0;
    drift = { avg1, avg2, pct };
  }

  /** @type {Record<string, { name: string, sum: number, count: number }>} */
  const devMap = {};
  /** @type {Record<string, { key: string, label: string, zone: number, sum: number, hits: number, misses: number, errors: number, misclicks: number }>} */
  const zoneMap = {};

  eventsLog.forEach((ev) => {
    const zKey = `${ev.deviceId}:${ev.zone}`;
    if (!zoneMap[zKey]) {
      zoneMap[zKey] = {
        key: zKey,
        label: ev.deviceName,
        zone: ev.zone + 1,
        sum: 0,
        hits: 0,
        misses: 0,
        errors: 0,
        misclicks: 0
      };
    }

    if (ev.action === 'hit' && ev.reactionMs > 0) {
      if (!devMap[ev.deviceId]) devMap[ev.deviceId] = { name: ev.deviceName, sum: 0, count: 0 };
      devMap[ev.deviceId].sum += ev.reactionMs;
      devMap[ev.deviceId].count += 1;
      zoneMap[zKey].sum += ev.reactionMs;
      zoneMap[zKey].hits += 1;
    } else if (ev.action === 'miss') {
      zoneMap[zKey].misses += 1;
    } else if (ev.action === 'error') {
      zoneMap[zKey].errors += 1;
    } else if (ev.action === 'misclick') {
      zoneMap[zKey].misclicks += 1;
    }
  });

  const perDevice = Object.values(devMap).map((d) => ({
    name: d.name,
    avgMs: Math.round(d.sum / d.count),
    hits: d.count
  }));

  const perZone = Object.values(zoneMap)
    .map((z) => ({
      ...z,
      avgMs: z.hits > 0 ? Math.round(z.sum / z.hits) : 0
    }))
    .sort((a, b) => a.zone - b.zone);

  return { avgRt, bestRt, stdRt, cadence, drift, perDevice, perZone };
}

/**
 * @param {number} validHits
 * @param {number} avgRt
 * @param {number} errors
 * @param {number} missed
 */
export function computeBenchmarkScore(validHits, avgRt, errors, missed) {
  if (validHits === 0 || avgRt === 0) return 0;
  const speedScore = Math.max(0, Math.min(50, ((750 - avgRt) / 450) * 50));
  const totalAttempts = validHits + errors + missed;
  const accuracy = totalAttempts > 0 ? validHits / totalAttempts : 0;
  const accScore = accuracy * 35;
  const volScore = Math.min(15, (validHits / 110) * 15);
  return Math.max(1, Math.min(100, Math.round(speedScore + accScore + volScore)));
}

/** @returns {number} */
export function getWeeklyGoal() {
  try {
    const v = parseInt(localStorage.getItem(WEEKLY_GOAL_KEY) || '4', 10);
    if (v >= 2 && v <= 6) return v;
  } catch (_) {}
  return 4;
}

/** @param {number} goal */
export function setWeeklyGoal(goal) {
  const clamped = Math.max(2, Math.min(6, goal));
  try { localStorage.setItem(WEEKLY_GOAL_KEY, String(clamped)); } catch (_) {}
  return clamped;
}

/** @returns {any[]} */
export function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
}

/**
 * Compacte les événements (incluant ping_ms et inter_hit_ms) pour l'export CSV groupé
 * @param {any[]} eventsLog
 */
function compactEvents(eventsLog) {
  return eventsLog.slice(0, 700).map((e) => [
    e.tSec,
    e.set,
    e.deviceName,
    e.zone + 1,
    e.color || '',
    e.action,
    e.reactionMs || 0,
    e.speedMode || '',
    e.windowMs || 0,
    e.pingMs || 0,
    e.interHitMs || 0
  ]);
}

/**
 * @param {any} summary
 * @param {any[]} eventsLog
 * @returns {{ isPB: boolean, sessionId: string }}
 */
export function saveSessionToHistory(summary, eventsLog) {
  const history = loadHistory();
  const sameMode = history.filter((h) => h.mode === summary.mode);
  const prevBestScore = sameMode.length > 0 ? Math.max(...sameMode.map((h) => h.score)) : -Infinity;
  const isPB = sameMode.length > 0 && summary.score > prevBestScore;
  const sessionId = `s_${Date.now()}`;

  const entry = {
    ...summary,
    id: sessionId,
    context: summary.context || '',
    rpe: summary.rpe || 0,
    dateIso: new Date().toISOString(),
    ev: compactEvents(eventsLog)
  };

  history.unshift(entry);
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;

  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (_) {
    for (let i = history.length - 1; i >= 5; i--) delete history[i].ev;
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch (_) {}
  }

  return { isPB, sessionId };
}

/**
 * @param {string} sessionId
 * @param {{ context?: string, rpe?: number }} meta
 */
export function updateSessionMeta(sessionId, meta) {
  const history = loadHistory();
  const item = history.find((h) => h.id === sessionId);
  if (!item) return;
  if (meta.context !== undefined) item.context = meta.context;
  if (meta.rpe !== undefined) item.rpe = meta.rpe;
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch (_) {}
}

export function getWeeklySummary() {
  const history = loadHistory();
  const weeklyGoal = getWeeklyGoal();
  const now = new Date();
  const dayOfWeek = (now.getDay() + 6) % 7;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() - dayOfWeek);

  const daysDone = [false, false, false, false, false, false, false];
  let sessionsCount = 0;
  let heavyCount = 0;

  history.forEach((h) => {
    const d = new Date(h.dateIso);
    if (d >= monday) {
      const idx = (d.getDay() + 6) % 7;
      daysDone[idx] = true;
      if (h.mode !== 'warmup') sessionsCount += 1;
      const meta = MODE_META[h.mode];
      if ((meta && meta.heavy) || h.mode === 'routine' || parseFloat(h.duration || '0') >= 500) {
        heavyCount += 1;
      }
    }
  });

  return {
    daysDone,
    todayIdx: dayOfWeek,
    sessionsCount,
    heavyCount,
    activeDays: daysDone.filter(Boolean).length,
    weeklyGoal
  };
}

/**
 * Exporte la dernière séance en CSV (avec ping_ms, inter_hit_ms et perf_mode)
 * @param {any} sessionData
 */
export function exportSessionCSV(sessionData) {
  if (!sessionData || !sessionData.eventsLog || sessionData.eventsLog.length === 0) return;

  const headers = ['date', 'mode', 'niveau', 'vitesse', 'contexte', 'rpe', 'timestamp_s', 'serie', 'appareil', 'case', 'couleur', 'action', 'reaction_ms', 'fenetre_ms', 'ping_ms', 'inter_hit_ms', 'perf_mode'];
  const dt = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const ctx = String(sessionData.context || '').replace(/"/g, '""');
  const rpe = sessionData.rpe || '';
  const lvl = sessionData.level || 2;
  const spd = sessionData.speedMode || '';
  const perf = sessionData.perfMode ? 1 : 0;

  const rows = sessionData.eventsLog.map((/** @type {any} */ e) => [
    `"${dt}"`,
    sessionData.mode,
    lvl,
    e.speedMode || spd,
    `"${ctx}"`,
    rpe,
    e.tSec,
    e.set,
    `"${String(e.deviceName).replace(/"/g, '""')}"`,
    e.zone + 1,
    e.color || '',
    e.action,
    e.reactionMs || '',
    e.windowMs || '',
    e.pingMs !== undefined ? e.pingMs : '',
    e.interHitMs || '',
    perf
  ].join(','));

  triggerCSVDownload([headers.join(','), ...rows].join('\n'), `veloreflex_${sessionData.mode}_${dateStamp()}.csv`);
}

/**
 * Exporte les X dernières séances (5, 10 ou toutes) dans un seul CSV consolidé
 * @param {number} limit (0 = toutes)
 */
export function exportMultiSessionsCSV(limit) {
  const history = loadHistory();
  const subset = limit > 0 ? history.slice(0, limit) : history;
  if (subset.length === 0) return 0;

  const headers = ['session_id', 'date', 'mode', 'mode_nom', 'niveau', 'vitesse', 'score', 'misclicks', 'std_ms', 'contexte', 'rpe', 'timestamp_s', 'serie', 'appareil', 'case', 'couleur', 'action', 'reaction_ms', 'fenetre_ms', 'ping_ms', 'inter_hit_ms', 'perf_mode'];
  /** @type {string[]} */
  const rows = [];

  subset.forEach((h) => {
    const dt = (h.dateIso || '').slice(0, 16).replace('T', ' ');
    const ctx = String(h.context || '').replace(/"/g, '""');
    const mName = String(h.modeName || h.mode).replace(/"/g, '""');
    const lvl = h.level || 2;
    const spd = h.speedMode || '';
    const mis = h.misclicks || 0;
    const std = h.stdRt || '';
    const perf = h.perfMode ? 1 : 0;

    if (Array.isArray(h.ev) && h.ev.length > 0) {
      h.ev.forEach((/** @type {any[]} */ row) => {
        rows.push([
          h.id || '',
          `"${dt}"`,
          h.mode,
          `"${mName}"`,
          lvl,
          row[7] || spd,
          h.score,
          mis,
          std,
          `"${ctx}"`,
          h.rpe || '',
          row[0],
          row[1],
          `"${String(row[2]).replace(/"/g, '""')}"`,
          row[3],
          row[4],
          row[5],
          row[6] || '',
          row[8] || '',
          row[9] !== undefined ? row[9] : '',
          row[10] || '',
          perf
        ].join(','));
      });
    } else {
      rows.push([
        h.id || '', `"${dt}"`, h.mode, `"${mName}"`, lvl, spd, h.score, mis, std, `"${ctx}"`, h.rpe || '',
        h.duration || '', 1, '"Resume"', 0, '', 'summary', h.avgRt || '', '', '', '', perf
      ].join(','));
    }
  });

  const tag = limit > 0 ? `${subset.length}seances` : 'complet';
  triggerCSVDownload([headers.join(','), ...rows].join('\n'), `veloreflex_multi_${tag}_${dateStamp()}.csv`);
  return subset.length;
}

function dateStamp() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}h${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * @param {string} content
 * @param {string} filename
 */
function triggerCSVDownload(content, filename) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* =========================================================================
   ROUTINES PERSONNALISÉES & GÉNÉRATEUR AGENDA .ICS
   ========================================================================= */
/** @returns {any[]} */
export function loadCustomRoutines() {
  try {
    const raw = localStorage.getItem(ROUTINES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
}

/** @param {any} routine */
export function saveCustomRoutine(routine) {
  const list = loadCustomRoutines();
  list.unshift(routine);
  try { localStorage.setItem(ROUTINES_KEY, JSON.stringify(list)); } catch (_) {}
}

/** @param {string} id */
export function deleteCustomRoutine(id) {
  const list = loadCustomRoutines().filter((r) => r.id !== id);
  try { localStorage.setItem(ROUTINES_KEY, JSON.stringify(list)); } catch (_) {}
}

/**
 * @param {string[]} byDays
 * @param {string} timeHHMM
 * @param {string} title
 */
export function downloadCalendarICS(byDays, timeHHMM, title) {
  const [hhStr, mmStr] = timeHHMM.split(':');
  const hh = parseInt(hhStr || '18', 10);
  const mm = parseInt(mmStr || '30', 10);

  const start = new Date();
  start.setHours(hh, mm, 0, 0);
  if (start < new Date()) start.setDate(start.getDate() + 1);
  const end = new Date(start.getTime() + 20 * 60000);

  /** @param {Date} d */
  const fmt = (d) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;

  const appUrl = window.location.href.split('#')[0];
  const uid = `veloreflex-${Date.now()}@veloreflex.app`;

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VeloReflex//Entrainement Cognitif//FR',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${fmt(new Date())}Z`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${byDays.join(',')}`,
    `SUMMARY:⚡ ${title}`,
    `DESCRIPTION:Lance ta séance cognitive sur VeloReflex : ${appUrl}`,
    `URL:${appUrl}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    `DESCRIPTION:Séance ${title} dans 10 min`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'veloreflex-rappel.ics';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}