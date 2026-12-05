import { MODE_META } from './state.js';
import { getWeeklySummary, loadHistory } from './storage.js';

const KEY_ICU_TOKEN = 'veloreflex_byok_icu_key_v1';
const KEY_ICU_ID = 'veloreflex_byok_icu_id_v1';
const KEY_GEM_TOKEN = 'veloreflex_byok_gem_key_v1';
const KEY_GEM_MODEL = 'veloreflex_byok_gem_model_v1';
const KEY_ICU_CACHE = 'veloreflex_icu_cache_v1';

const DEFAULT_MODEL = 'gemini-2.5-flash';
const CACHE_TTL_MS = 20 * 60 * 1000;

/** @returns {{ intervalsKey: string, intervalsId: string, geminiKey: string, geminiModel: string }} */
export function loadApiConfig() {
  try {
    return {
      intervalsKey: localStorage.getItem(KEY_ICU_TOKEN) || '',
      intervalsId: localStorage.getItem(KEY_ICU_ID) || '0',
      geminiKey: localStorage.getItem(KEY_GEM_TOKEN) || '',
      geminiModel: localStorage.getItem(KEY_GEM_MODEL) || DEFAULT_MODEL
    };
  } catch (_) {
    return { intervalsKey: '', intervalsId: '0', geminiKey: '', geminiModel: DEFAULT_MODEL };
  }
}

/** @param {{ intervalsKey: string, intervalsId: string, geminiKey: string, geminiModel: string }} cfg */
export function saveApiConfig(cfg) {
  try {
    localStorage.setItem(KEY_ICU_TOKEN, cfg.intervalsKey.trim());
    localStorage.setItem(KEY_ICU_ID, cfg.intervalsId.trim() || '0');
    localStorage.setItem(KEY_GEM_TOKEN, cfg.geminiKey.trim());
    localStorage.setItem(KEY_GEM_MODEL, cfg.geminiModel.trim() || DEFAULT_MODEL);
  } catch (_) {}
}

export function clearApiConfig() {
  [KEY_ICU_TOKEN, KEY_ICU_ID, KEY_GEM_TOKEN, KEY_GEM_MODEL, KEY_ICU_CACHE].forEach((k) => {
    try { localStorage.removeItem(k); } catch (_) {}
  });
}

/** @param {number} offsetDays */
function isoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** @returns {any | null} */
export function loadCachedIntervals() {
  try {
    const raw = localStorage.getItem(KEY_ICU_CACHE);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

/**
 * @param {boolean} [force]
 * @returns {Promise<any | null>}
 */
export async function fetchIntervalsSnapshot(force = false) {
  const cfg = loadApiConfig();
  if (!cfg.intervalsKey) return null;

  const cached = loadCachedIntervals();
  if (!force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached;
  }

  const athleteId = encodeURIComponent(cfg.intervalsId || '0');
  const auth = 'Basic ' + btoa(`API_KEY:${cfg.intervalsKey}`);
  const headers = { Authorization: auth, Accept: 'application/json' };

  const today = isoDate(0);
  const tomorrow = isoDate(1);
  const weekAgo = isoDate(-7);
  const twoDaysAgo = isoDate(-2);

  const base = `https://intervals.icu/api/v1/athlete/${athleteId}`;

  const [wellRes, actRes, evtRes] = await Promise.all([
    fetch(`${base}/wellness?oldest=${weekAgo}&newest=${today}`, { headers }),
    fetch(`${base}/activities?oldest=${twoDaysAgo}&newest=${today}`, { headers }),
    fetch(`${base}/events?oldest=${today}&newest=${tomorrow}`, { headers })
  ]);

  if (!wellRes.ok) {
    throw new Error(`Intervals.icu erreur HTTP ${wellRes.status} (vérifie ta clé API)`);
  }

  const wellnessList = await wellRes.json();
  const activities = actRes.ok ? await actRes.json() : [];
  const events = evtRes.ok ? await evtRes.json() : [];

  const latestWell = Array.isArray(wellnessList) && wellnessList.length > 0
    ? wellnessList[wellnessList.length - 1]
    : null;

  /** @type {number[]} */
  const hrvs = (Array.isArray(wellnessList) ? wellnessList : [])
    .map((/** @type {any} */ w) => w.hrv)
    .filter((/** @type {any} */ v) => typeof v === 'number' && v > 0);
  const hrvAvg7d = hrvs.length >= 2 ? Math.round(hrvs.reduce((a, b) => a + b, 0) / hrvs.length) : null;

  const ctl = latestWell && typeof latestWell.ctl === 'number' ? Math.round(latestWell.ctl) : null;
  const atl = latestWell && typeof latestWell.atl === 'number' ? Math.round(latestWell.atl) : null;
  const tsb = ctl !== null && atl !== null ? ctl - atl : null;
  const hrv = latestWell && typeof latestWell.hrv === 'number' ? Math.round(latestWell.hrv) : null;
  const restingHR = latestWell && typeof latestWell.restingHR === 'number' ? Math.round(latestWell.restingHR) : null;
  const sleepHours = latestWell && typeof latestWell.sleepSecs === 'number' && latestWell.sleepSecs > 0
    ? Number((latestWell.sleepSecs / 3600).toFixed(1))
    : null;

  const rides = (Array.isArray(activities) ? activities : []).map((/** @type {any} */ a) => ({
    date: String(a.start_date_local || '').slice(0, 10),
    name: a.name || a.type || 'Sortie',
    type: a.type || 'Ride',
    durationMin: Math.round((a.moving_time || 0) / 60),
    load: Math.round(a.icu_training_load || 0),
    intensity: a.icu_intensity ? Math.round(a.icu_intensity) : null
  }));

  const planned = (Array.isArray(events) ? events : []).map((/** @type {any} */ e) => ({
    date: String(e.start_date_local || '').slice(0, 10),
    category: e.category || 'WORKOUT',
    name: e.name || 'Événement',
    load: Math.round(e.icu_training_load || 0)
  }));

  const raceToday = planned.some((/** @type {any} */ e) => e.date === today && String(e.category).startsWith('RACE'));
  const raceTomorrow = planned.some((/** @type {any} */ e) => e.date === tomorrow && String(e.category).startsWith('RACE'));
  const todayRide = rides.find((/** @type {any} */ r) => r.date === today) || null;
  const todayPlanned = planned.find((/** @type {any} */ e) => e.date === today && e.category === 'WORKOUT') || null;

  const snapshot = {
    fetchedAt: Date.now(),
    today,
    wellness: { ctl, atl, tsb, hrv, hrvAvg7d, restingHR, sleepHours },
    todayRide,
    recentRides: rides,
    todayPlanned,
    planned,
    raceToday,
    raceTomorrow
  };

  try { localStorage.setItem(KEY_ICU_CACHE, JSON.stringify(snapshot)); } catch (_) {}
  return snapshot;
}

/**
 * @param {string} systemPrompt
 * @param {string} userPrompt
 * @returns {Promise<any>}
 */
async function callGeminiJSON(systemPrompt, userPrompt) {
  const cfg = loadApiConfig();
  if (!cfg.geminiKey) throw new Error('Clé API Gemini non configurée.');

  const model = encodeURIComponent(cfg.geminiModel || DEFAULT_MODEL);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.geminiKey
    },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: { responseMimeType: 'application/json' }
    })
  });

  if (!res.ok) {
    let msg = `Gemini HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) msg = errJson.error.message;
    } catch (_) {}
    throw new Error(msg);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) throw new Error('Réponse vide de Gemini.');

  const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  return JSON.parse(cleaned);
}

export async function testGeminiConnection() {
  const res = await callGeminiJSON(
    'Réponds uniquement en JSON valide.',
    'Retourne {"ok": true, "msg": "Connexion Gemini OK"}'
  );
  return !!res.ok;
}

/** @param {{ bikeDay: string, feeling: string, desire: number, intervals: any }} ctx */
export async function askGeminiDailyCoach(ctx) {
  const history = loadHistory().slice(0, 10).map((h) => ({
    date: String(h.dateIso || '').slice(0, 10),
    mode: h.mode,
    level: h.level || 2,
    score: h.score,
    avgRt: h.avgRt,
    stdRt: h.stdRt || null,
    errors: h.errors,
    misclicks: h.misclicks || 0,
    driftPct: h.drift ? h.drift.pct : null,
    context: h.context,
    rpe: h.rpe
  }));

  const week = getWeeklySummary();
  const validModes = Object.keys(MODE_META);

  const systemPrompt = [
    'Tu es un préparateur mental et entraîneur cyclisme route (niveau Élite/Espoir).',
    'Distingue bien un manque d’envie/monotonie (marqueurs santé OK -> format court et ludique) d’une vraie fatigue nerveuse (HRV en baisse, sommeil court, TSB très négatif -> repos ou séance douce).',
    'Modes autorisés : ' + validModes.join(', ') + '.',
    'Routines autorisées : pre-race, post-ride, peloton, ht-z2, benchmark-3min.',
    'Réponds UNIQUEMENT en JSON strict :',
    '{ "title": "...", "diagnosis": "...", "why": "...", "btnLabel": "...", "actionType": "preset"|"routine"|"rest", "routineId": "...", "preset": { "mode": "...", "level": 2, "goalType": "time", "goalValue": 45, "sets": 3, "restSec": 20, "delayMode": "turbo", "autoScale": true, "crashAlert": false } }'
  ].join('\n');

  const userPrompt = JSON.stringify({
    journeeVelo: ctx.bikeDay,
    ressentiPhysique: ctx.feeling,
    envieDeSeFaireMalSur5: ctx.desire,
    semaineCognitive: { seancesFaites: week.sessionsCount, objectifHebdo: week.weeklyGoal, blocsLourds: week.heavyCount },
    intervalsIcu: ctx.intervals ? {
      wellness: ctx.intervals.wellness,
      sortieDuJour: ctx.intervals.todayRide,
      sorties48h: ctx.intervals.recentRides,
      prevuAujourdhui: ctx.intervals.todayPlanned,
      courseAujourdhui: ctx.intervals.raceToday,
      courseDemain: ctx.intervals.raceTomorrow
    } : 'Non connecté',
    historiqueRecentVeloReflex: history
  });

  const raw = await callGeminiJSON(systemPrompt, userPrompt);

  const safeMode = validModes.includes(raw?.preset?.mode) ? raw.preset.mode : 'gonogo';
  const safeLevel = Math.max(1, Math.min(3, parseInt(raw?.preset?.level || '2', 10) || 2));
  const safeVal = Math.max(20, Math.min(2700, parseInt(raw?.preset?.goalValue || '45', 10) || 45));
  const safeSets = Math.max(1, Math.min(6, parseInt(raw?.preset?.sets || '3', 10) || 1));
  const safeRest = Math.max(10, Math.min(120, parseInt(raw?.preset?.restSec || '20', 10) || 20));
  const safeDelay = ['turbo', 'instant', 'random', 'course'].includes(raw?.preset?.delayMode) ? raw.preset.delayMode : 'instant';

  return {
    title: String(raw.title || 'Séance recommandée'),
    diagnosis: String(raw.diagnosis || ''),
    why: String(raw.why || ''),
    btnLabel: String(raw.btnLabel || '▶ Lancer la séance IA'),
    actionType: ['preset', 'routine', 'rest'].includes(raw.actionType) ? raw.actionType : 'preset',
    routineId: String(raw.routineId || ''),
    preset: {
      mode: safeMode,
      level: safeLevel,
      goalType: raw?.preset?.goalType === 'hits' ? 'hits' : 'time',
      goalValue: safeVal,
      sets: safeSets,
      restSec: safeRest,
      delayMode: safeDelay,
      autoScale: !!raw?.preset?.autoScale,
      crashAlert: !!raw?.preset?.crashAlert
    }
  };
}

/** @param {any} stats */
export async function askGeminiPostDebrief(stats) {
  const intervals = loadCachedIntervals();
  const systemPrompt = [
    'Tu es un coach cognitif cyclisme. Analyse cette séance VeloReflex de manière franche, concrète et courte (en français).',
    'Réponds en JSON strict : { "summary": "1 phrase de verdict", "bullets": ["point 1", "point 2", "conseil prochaine séance"] }'
  ].join('\n');

  const userPrompt = JSON.stringify({
    seance: {
      mode: stats.modeName,
      niveau: stats.level,
      vitesse: stats.speedMode,
      score: stats.score,
      validHits: stats.validHits,
      errorsPieges: stats.errors,
      clicsACote: stats.misclicks || 0,
      missed: stats.missed,
      avgRtMs: stats.avgRt,
      regulariteStdMs: stats.stdRt || 0,
      cadenceParMin: stats.cadence || 0,
      bestRtMs: stats.bestRt,
      drift: stats.drift,
      perDevice: stats.perDevice,
      perZone: stats.perZone,
      contexte: stats.context,
      rpe: stats.rpe,
      benchmarkScore: stats.isBenchmark ? stats.benchmarkScore : null
    },
    intervalsIcu: intervals ? {
      wellness: intervals.wellness,
      sortieDuJour: intervals.todayRide,
      courseDemain: intervals.raceTomorrow
    } : null
  });

  const res = await callGeminiJSON(systemPrompt, userPrompt);
  return {
    summary: String(res.summary || 'Analyse terminée.'),
    bullets: Array.isArray(res.bullets) ? res.bullets.map(String).slice(0, 4) : []
  };
}