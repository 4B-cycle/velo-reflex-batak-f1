const HISTORY_KEY = "veloreflex_history_v2";
const MAX_HISTORY = 20;

/**
 * Calcule les statistiques complètes : dérive cognitive + moyenne par appareil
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

  // Indice de dérive cognitive (1re moitié vs 2e moitié)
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

  // Temps de réaction par appareil (asymétrie gauche/droite)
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
 * Enregistre la session et indique si c'est un nouveau record (PB) dans ce mode
 * @param {any} summary
 * @returns {boolean}
 */
export function saveSessionToHistory(summary) {
  const history = loadHistory();
  const sameMode = history.filter((h) => h.mode === summary.mode);
  const prevBestScore =
    sameMode.length > 0 ? Math.max(...sameMode.map((h) => h.score)) : -Infinity;
  const isPB = sameMode.length > 0 && summary.score > prevBestScore;

  const entry = {
    ...summary,
    dateIso: new Date().toISOString(),
  };

  history.unshift(entry);
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;

  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (_) {}

  return isPB;
}

/**
 * Exporte le journal détaillé touche par touche en fichier CSV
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
  ];
  const rows = sessionData.eventsLog.map((/** @type {any} */ e) =>
    [
      e.tSec,
      e.set,
      `"${String(e.deviceName).replace(/"/g, '""')}"`,
      e.zone + 1,
      e.color || "",
      e.action,
      e.reactionMs || "",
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
