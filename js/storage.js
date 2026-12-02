const HISTORY_KEY = "veloreflex_history_v3";
const ROUTINES_KEY = "veloreflex_custom_routines_v1";
const MAX_HISTORY = 20;

/**
 * Calcule les stats globales, dérive cognitive et temps par appareil
 * @param {any[]} eventsLog
 * @param {number[]} reactionTimes
 */
export function computeAnalytics(eventsLog, reactionTimes) {
  const avgRt =
    reactionTimes.length > 0
      ? Math.round(
          reactionTimes.reduce((a, b) => a + b, 0) / reactionTimes.length,
        )
      : 0;
  const bestRt = reactionTimes.length > 0 ? Math.min(...reactionTimes) : 0;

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
  const map = {};
  eventsLog.forEach((ev) => {
    if (ev.action === "hit" && ev.reactionMs > 0) {
      if (!map[ev.deviceId])
        map[ev.deviceId] = { name: ev.deviceName, sum: 0, count: 0 };
      map[ev.deviceId].sum += ev.reactionMs;
      map[ev.deviceId].count += 1;
    }
  });

  const perDevice = Object.values(map).map((d) => ({
    name: d.name,
    avgMs: Math.round(d.sum / d.count),
    hits: d.count,
  }));

  return { avgRt, bestRt, drift, perDevice };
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
 * @param {any} summary
 * @returns {{ isPB: boolean, sessionId: string }}
 */
export function saveSessionToHistory(summary) {
  const history = loadHistory();
  const sameMode = history.filter((h) => h.mode === summary.mode);
  const prevBestScore =
    sameMode.length > 0 ? Math.max(...sameMode.map((h) => h.score)) : -Infinity;
  const isPB = sameMode.length > 0 && summary.score > prevBestScore;
  const sessionId = `s_${Date.now()}`;

  const entry = {
    ...summary,
    id: sessionId,
    context: summary.context || "",
    rpe: summary.rpe || 0,
    dateIso: new Date().toISOString(),
  };

  history.unshift(entry);
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;

  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (_) {}

  return { isPB, sessionId };
}

/**
 * Met à jour le Contexte et la fatigue RPE de la dernière série enregistrée
 * @param {string} sessionId
 * @param {{ context?: string, rpe?: number }} meta
 */
export function updateSessionMeta(sessionId, meta) {
  const history = loadHistory();
  const item = history.find((h) => h.id === sessionId);
  if (!item) return;
  if (meta.context !== undefined) item.context = meta.context;
  if (meta.rpe !== undefined) item.rpe = meta.rpe;
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (_) {}
}

/**
 * Calcule le suivi de la semaine en cours (Lundi → Dimanche)
 */
export function getWeeklySummary() {
  const history = loadHistory();
  const now = new Date();
  const dayOfWeek = (now.getDay() + 6) % 7; // 0 = Lundi ... 6 = Dimanche
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() - dayOfWeek);

  const daysDone = [false, false, false, false, false, false, false];
  let sessionsCount = 0;

  history.forEach((h) => {
    const d = new Date(h.dateIso);
    if (d >= monday) {
      const idx = (d.getDay() + 6) % 7;
      daysDone[idx] = true;
      sessionsCount += 1;
    }
  });

  const activeDays = daysDone.filter(Boolean).length;
  return { daysDone, todayIdx: dayOfWeek, sessionsCount, activeDays };
}

/**
 * Exporte le journal touche par touche en CSV (avec contexte & RPE)
 * @param {any} sessionData
 */
export function exportSessionCSV(sessionData) {
  if (
    !sessionData ||
    !sessionData.eventsLog ||
    sessionData.eventsLog.length === 0
  )
    return;

  const headers = [
    "timestamp_s",
    "serie",
    "appareil",
    "case",
    "couleur",
    "action",
    "reaction_ms",
    "contexte",
    "rpe",
  ];
  const ctx = String(sessionData.context || "").replace(/"/g, '""');
  const rpe = sessionData.rpe || "";

  const rows = sessionData.eventsLog.map((/** @type {any} */ e) =>
    [
      e.tSec,
      e.set,
      `"${String(e.deviceName).replace(/"/g, '""')}"`,
      e.zone + 1,
      e.color || "",
      e.action,
      e.reactionMs || "",
      `"${ctx}"`,
      rpe,
    ].join(","),
  );

  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}h${String(now.getMinutes()).padStart(2, "0")}`;

  const a = document.createElement("a");
  a.href = url;
  a.download = `veloreflex_${sessionData.mode}_${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* =========================================================================
   ROUTINES PERSONNALISÉES & GÉNÉRATEUR RAPPEL AGENDA (.ICS)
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
  try {
    localStorage.setItem(ROUTINES_KEY, JSON.stringify(list));
  } catch (_) {}
}

/** @param {string} id */
export function deleteCustomRoutine(id) {
  const list = loadCustomRoutines().filter((r) => r.id !== id);
  try {
    localStorage.setItem(ROUTINES_KEY, JSON.stringify(list));
  } catch (_) {}
}

/**
 * Génère et télécharge un rappel récurrent .ics (Google Calendar / Apple Calendrier)
 * @param {string[]} byDays ex: ['TU', 'TH']
 * @param {string} timeHHMM ex: '18:30'
 * @param {string} title
 */
export function downloadCalendarICS(byDays, timeHHMM, title) {
  const [hhStr, mmStr] = timeHHMM.split(":");
  const hh = parseInt(hhStr || "18", 10);
  const mm = parseInt(mmStr || "30", 10);

  const start = new Date();
  start.setHours(hh, mm, 0, 0);
  if (start < new Date()) start.setDate(start.getDate() + 1);

  const end = new Date(start.getTime() + 20 * 60000);

  /** @param {Date} d */
  const fmt = (d) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}00`;

  const appUrl = window.location.href.split("#")[0];
  const uid = `veloreflex-${Date.now()}@veloreflex.app`;

  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//VeloReflex//Entrainement Cognitif//FR",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${fmt(new Date())}Z`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${byDays.join(",")}`,
    `SUMMARY:⚡ ${title}`,
    `DESCRIPTION:Lance ta séance cognitive sur VeloReflex : ${appUrl}`,
    `URL:${appUrl}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT10M",
    "ACTION:DISPLAY",
    `DESCRIPTION:Séance ${title} dans 10 min`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "veloreflex-rappel.ics";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
