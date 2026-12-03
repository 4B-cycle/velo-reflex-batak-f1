import { $, MODE_META, showToast } from "./state.js";
import { getWeeklySummary, loadHistory } from "./storage.js";
import { BENCHMARK_ROUTINE, PRESET_ROUTINES } from "./routines.js";
import {
  askGeminiDailyCoach,
  askGeminiPostDebrief,
  fetchIntervalsSnapshot,
  loadApiConfig,
  loadCachedIntervals,
} from "./integrations.js";

let selectedBikeDay = "z2"; // 'rest' | 'z2' | 'hard' | 'prerace' | 'race'
let selectedFeeling = "fresh"; // 'fresh' | 'ok' | 'tired'
let selectedDesire = 3; // 1 (zéro envie) à 5 (très motivé)

/** @type {any | null} */
let intervalsData = null;
/** @type {any | null} */
let aiDailyRec = null;
let aiLoading = false;
let icuSyncing = false;

/** @type {((action: any) => void) | null} */
let coachLaunchCb = null;

/** @param {(action: any) => void} cb */
export function setCoachLaunchHandler(cb) {
  coachLaunchCb = cb;
}

/**
 * Synchronise Intervals.icu et pré-sélectionne automatiquement la journée vélo si pertinent
 * @param {boolean} [force]
 */
export async function syncCoachWithIntervals(force = false) {
  const cfg = loadApiConfig();
  if (!cfg.intervalsKey) {
    intervalsData = null;
    renderHomeCoachCard();
    return;
  }

  icuSyncing = true;
  renderHomeCoachCard();

  try {
    intervalsData = await fetchIntervalsSnapshot(force);
    if (intervalsData) {
      // Auto-détection du contexte du jour depuis le calendrier / sorties Intervals.icu
      if (intervalsData.raceToday) selectedBikeDay = "race";
      else if (intervalsData.raceTomorrow) selectedBikeDay = "prerace";
      else if (intervalsData.todayRide && intervalsData.todayRide.load >= 75)
        selectedBikeDay = "hard";
      else if (intervalsData.todayPlanned) {
        const nm = String(intervalsData.todayPlanned.name || "").toLowerCase();
        selectedBikeDay =
          nm.includes("z2") || nm.includes("endurance") || nm.includes("recup")
            ? "z2"
            : "hard";
      }

      // Auto-détection fatigue nerveuse si HRV très basse ou sommeil très court
      const w = intervalsData.wellness;
      if (
        w &&
        ((w.sleepHours && w.sleepHours < 6) ||
          (w.hrv && w.hrvAvg7d && w.hrv < w.hrvAvg7d * 0.85) ||
          (w.tsb !== null && w.tsb < -25))
      ) {
        selectedFeeling = "tired";
      }
      if (force) showToast("Intervals.icu synchronisé !");
    }
  } catch (err) {
    if (force)
      showToast(/** @type {Error} */ (err).message || "Erreur Intervals.icu");
  } finally {
    icuSyncing = false;
    renderHomeCoachCard();
  }
}

/**
 * Détecte si les marqueurs objectifs indiquent une vraie fatigue nerveuse
 */
function hasObjectiveFatigue() {
  if (!intervalsData || !intervalsData.wellness) return false;
  const w = intervalsData.wellness;
  const lowSleep = w.sleepHours !== null && w.sleepHours < 6.3;
  const lowHrv =
    w.hrv !== null && w.hrvAvg7d !== null && w.hrv < w.hrvAvg7d * 0.88;
  const deepForm = w.tsb !== null && w.tsb < -22;
  return lowSleep || lowHrv || deepForm;
}

function analyzeRecentWeakness() {
  const history = loadHistory().slice(0, 8);
  if (history.length === 0)
    return { highErrors: false, highDrift: false, needBenchmark: true };

  const avgErr =
    history.reduce((a, h) => a + (h.errors || 0), 0) / history.length;
  const drifts = history.filter((h) => h.drift).map((h) => h.drift.pct);
  const avgDrift =
    drifts.length > 0 ? drifts.reduce((a, b) => a + b, 0) / drifts.length : 0;

  const lastBench = history.find((h) => h.isBenchmark);
  const daysSinceBench = lastBench
    ? (Date.now() - new Date(lastBench.dateIso).getTime()) / (1000 * 3600 * 24)
    : 99;

  return {
    highErrors: avgErr >= 4,
    highDrift: avgDrift >= 10,
    needBenchmark: daysSinceBench >= 14,
  };
}

/**
 * Coach local amélioré (distingue manque d'envie vs vraie fatigue nerveuse + utilise Intervals.icu)
 */
function computeLocalRecommendation() {
  const week = getWeeklySummary();
  const weak = analyzeRecentWeakness();
  const objFatigue = hasObjectiveFatigue();

  if (selectedBikeDay === "prerace") {
    return {
      title: "Repos mental (Veille de course)",
      diagnosis: "Course demain : priorité absolue à la fraîcheur nerveuse.",
      why: "Évite les blocs cognitifs lourds aujourd’hui. Garde uniquement l’Échauffement (4 min) pour demain matin.",
      btnLabel: "⚡ Préparer l’Échauffement (4 min)",
      action: { type: "preset", preset: MODE_META.warmup.preset },
    };
  }

  if (selectedBikeDay === "race") {
    return {
      title: "Échauffement Progressif (4 min)",
      diagnosis:
        "Jour de course : on réveille le système visuel sans aucune fatigue.",
      why: "À faire 30–60 min avant le départ pour entrer tout de suite dans le rythme du peloton.",
      btnLabel: "▶ Lancer l’Échauffement",
      action: { type: "preset", preset: MODE_META.warmup.preset },
    };
  }

  // Cas critique : manque d'envie (1-2/5) → on sépare VRAIE FATIGUE vs COUP DE MOU
  if (selectedDesire <= 2) {
    if (selectedFeeling === "tired" || objFatigue || week.heavyCount >= 3) {
      return {
        title: "Vraie fatigue nerveuse → Coupe ou Simon doux",
        diagnosis: objFatigue
          ? "Ton manque d’envie correspond à tes marqueurs (HRV/sommeil/forme) : c’est un vrai signal de fatigue."
          : "Fatigue accumulée + envie basse : forcer un bloc lourd aujourd’hui serait contre-productif.",
        why: "Prends du repos mental ou fais juste 2 min de Mémoire N1 très cool sans aucune pression de score.",
        btnLabel: "▶ Option douce : Simon N1 (2×45s)",
        action: {
          type: "preset",
          preset: {
            mode: "simon",
            level: 1,
            goalType: "time",
            goalValue: 45,
            sets: 2,
            restSec: 20,
          },
        },
      };
    }

    return {
      title: "Coup de mou mental → Format Express Ludique (3 min)",
      diagnosis:
        "Physiquement tu es correct : ton « pas envie » est surtout de la friction au démarrage.",
      why: "Ne vise pas un gros bloc. Lance 3×45s d’Ouverture de brèche ludique : le focus externe sur le jeu coupe l’ennui et relance l’envie.",
      btnLabel: "▶ Lancer Express Brèche (3×45s)",
      action: {
        type: "preset",
        preset: {
          mode: "breach",
          level: 2,
          goalType: "time",
          goalValue: 45,
          sets: 3,
          restSec: 20,
          breachMs: 850,
          autoScale: true,
        },
      },
    };
  }

  if (selectedBikeDay === "z2") {
    if (selectedFeeling === "tired" || objFatigue) {
      return {
        title: "BET Long Z2 — Niveau 1 (15 min)",
        diagnosis:
          "Un peu de fatigue présente : on reste en vigilance calme sur home-trainer.",
        why: "Un bloc Z2 N1 (signaux toutes les 2–6s) entretient ta lucidité sans alourdir la récupération.",
        btnLabel: "▶ Configurer BET Z2 (15 min)",
        action: {
          type: "preset",
          preset: {
            mode: "bet",
            level: 1,
            goalType: "time",
            goalValue: 900,
            sets: 1,
            betPace: "peloton",
            autoScale: true,
          },
        },
      };
    }
    if (weak.highErrors || selectedDesire >= 4) {
      return {
        title: "Double-Tâche Radio DS (20 min · N2)",
        diagnosis:
          "Bonne dispo mentale pour ta sortie Z2 : on passe en surcharge réaliste peloton.",
        why: "Le cumul Go/No-Go visuel + ordres vocaux occupe ton cerveau sur les rouleaux et abaisse le RPE sur la durée.",
        btnLabel: "▶ Configurer Radio DS (20 min)",
        action: {
          type: "preset",
          preset: {
            mode: "radiods",
            level: 2,
            goalType: "time",
            goalValue: 1200,
            sets: 1,
            betPace: "peloton",
            autoScale: true,
          },
        },
      };
    }
    return {
      title: "Routine Home-Trainer BET Z2 (~26 min)",
      diagnosis: "Créneau idéal pour travailler l’endurance mentale en Zone 2.",
      why: "Enchaîne BET Z2 puis Radio DS pour habituer ton cerveau à encaisser l’inconfort mental à watts stables.",
      btnLabel: "▶ Lancer Routine BET Z2",
      action: {
        type: "routine",
        routine: PRESET_ROUTINES.find((r) => r.id === "ht-z2"),
      },
    };
  }

  if (selectedBikeDay === "hard") {
    if (selectedFeeling === "tired" || objFatigue) {
      return {
        title: "Post-séance court : Go/No-Go (3×45s)",
        diagnosis: "Déjà bien entamé après ta sortie : format court et ciblé.",
        why: "3 minutes suffisent pour entraîner ton filtrage d’erreurs sous fatigue physique résiduelle.",
        btnLabel: "▶ Configurer Go/No-Go N2",
        action: { type: "preset", preset: MODE_META.gonogo.preset },
      };
    }
    return {
      title: "Routine Post-Séance Debout (~12 min)",
      diagnosis:
        "Système prêt pour un bloc debout complet juste après le vélo.",
      why: "Enchaîne Batak, Go/No-Go, Vision Périphérique et Brèche pour ancrer la lucidité quand les jambes sont chaudes.",
      btnLabel: "▶ Lancer Routine Debout",
      action: {
        type: "routine",
        routine: PRESET_ROUTINES.find((r) => r.id === "post-ride"),
      },
    };
  }

  if (weak.needBenchmark && selectedFeeling === "fresh") {
    return {
      title: "Test Étalon 3 min (Benchmark)",
      diagnosis: "Tu es frais et ton dernier test date de plus de 2 semaines.",
      why: "Fais ce protocole fixe (Batak + Go/No-Go + Stroop) pour obtenir ton Score Cognitif /100 de référence.",
      btnLabel: "🏆 Lancer le Test Étalon 3 min",
      action: { type: "routine", routine: BENCHMARK_ROUTINE },
    };
  }

  return {
    title: "Routine Peloton Nerveux (~9 min)",
    diagnosis:
      "Jour léger vélo : parfait pour travailler la qualité pure et la flexibilité.",
    why: "Enchaîne Miroir (Flèches), Bascule de règle et Brèche N3 sans fatigue physique parasite.",
    btnLabel: "▶ Lancer Peloton Nerveux",
    action: {
      type: "routine",
      routine: PRESET_ROUTINES.find((r) => r.id === "peloton"),
    },
  };
}

/**
 * Construit le bandeau de santé Intervals.icu affiché dans la carte Coach
 */
function buildIntervalsStripHTML() {
  const cfg = loadApiConfig();
  if (!cfg.intervalsKey) {
    return `<div class="icu-strip muted-small"><span>Intervals.icu non connecté</span><button class="btn-inline" id="btn-coach-open-cfg">Connecter</button></div>`;
  }
  if (!intervalsData) {
    intervalsData = loadCachedIntervals();
  }
  if (!intervalsData) {
    return `<div class="icu-strip"><span>${icuSyncing ? "⟳ Synchro Intervals.icu..." : "Intervals.icu prêt"}</span><button class="btn-inline" id="btn-coach-sync-icu">🔄 Sync</button></div>`;
  }

  const w = intervalsData.wellness;
  /** @type {string[]} */
  const pills = [];
  if (w.tsb !== null) {
    const cls =
      w.tsb < -20 ? "color-red" : w.tsb > 5 ? "color-green" : "color-blue";
    pills.push(
      `<span class="icu-pill">Forme <strong class="${cls}">${w.tsb > 0 ? "+" : ""}${w.tsb}</strong></span>`,
    );
  }
  if (w.hrv !== null)
    pills.push(`<span class="icu-pill">HRV <strong>${w.hrv}</strong></span>`);
  if (w.sleepHours !== null)
    pills.push(
      `<span class="icu-pill">Dodo <strong>${w.sleepHours}h</strong></span>`,
    );
  if (intervalsData.raceTomorrow)
    pills.push(
      `<span class="icu-pill" style="color:var(--amber);">🏁 Course demain</span>`,
    );
  else if (intervalsData.raceToday)
    pills.push(
      `<span class="icu-pill" style="color:var(--green);">🏁 Course ajd</span>`,
    );
  else if (intervalsData.todayRide)
    pills.push(
      `<span class="icu-pill">🚲 ${intervalsData.todayRide.durationMin}m (Load ${intervalsData.todayRide.load})</span>`,
    );

  return `
    <div class="icu-strip">
      <div class="icu-pills-wrap">${pills.length > 0 ? pills.join("") : '<span class="muted-small">Connecté</span>'}</div>
      <button class="btn-inline" id="btn-coach-sync-icu" ${icuSyncing ? "disabled" : ""}>${icuSyncing ? "⟳" : "🔄"}</button>
    </div>
  `;
}

/**
 * Rend la carte Coach du jour sur l'accueil (Envie 1-5 + Intervals.icu + Gemini)
 */
export function renderHomeCoachCard() {
  const container = $("home-coach-card");
  if (!container) return;

  const apiCfg = loadApiConfig();
  const rec = aiDailyRec || computeLocalRecommendation();
  const isAi = !!aiDailyRec;

  const bikeOpts = [
    { id: "rest", lbl: "Repos" },
    { id: "z2", lbl: "HT Z2" },
    { id: "hard", lbl: "Dure" },
    { id: "prerace", lbl: "Veille" },
    { id: "race", lbl: "Course" },
  ];
  const feelOpts = [
    { id: "fresh", lbl: "😊 Frais" },
    { id: "ok", lbl: "😐 Moyen" },
    { id: "tired", lbl: "😮‍💨 Fatigué" },
  ];

  container.innerHTML = `
    <div class="row-between no-margin">
      <h2 class="no-margin" style="color:var(--green);">🧠 Coach du jour ${isAi ? '<span class="ai-badge">IA</span>' : ""}</h2>
      ${
        apiCfg.geminiKey
          ? `<button class="btn-inline ai" id="btn-ask-ai-coach" ${aiLoading ? "disabled" : ""}>${aiLoading ? "⟳ IA..." : "✨ Avis IA"}</button>`
          : `<button class="btn-inline" id="btn-coach-open-cfg-top">⚙️ API</button>`
      }
    </div>

    ${buildIntervalsStripHTML()}

    <div class="pill-grid-5">
      ${bikeOpts.map((o) => `<button class="pill-btn ${selectedBikeDay === o.id ? "selected" : ""}" data-cbike="${o.id}">${o.lbl}</button>`).join("")}
    </div>

    <div class="pill-grid-3">
      ${feelOpts.map((o) => `<button class="pill-btn ${selectedFeeling === o.id ? "selected" : ""}" data-cfeel="${o.id}">${o.lbl}</button>`).join("")}
    </div>

    <div class="desire-row">
      <span class="muted-small">Envie de se faire mal :</span>
      <div class="desire-pills">
        ${[1, 2, 3, 4, 5].map((n) => `<button class="desire-btn ${selectedDesire === n ? "selected" : ""}" data-cdesire="${n}">${n}</button>`).join("")}
      </div>
    </div>

    <div class="coach-rec-box">
      <div class="coach-rec-title">${rec.title}</div>
      ${rec.diagnosis ? `<div class="coach-rec-diag">${rec.diagnosis}</div>` : ""}
      <div class="coach-rec-why">${rec.why}</div>
      ${
        rec.actionType !== "rest"
          ? `<button class="btn-primary" id="btn-coach-launch" style="margin-top:4px; min-height:42px; font-size:0.9rem;">${rec.btnLabel}</button>`
          : ""
      }
    </div>
  `;

  container
    .querySelectorAll("[data-cbike]")
    .forEach((/** @type {Element} */ btn) => {
      btn.addEventListener("click", () => {
        selectedBikeDay =
          /** @type {HTMLElement} */ (btn).dataset.cbike || "z2";
        aiDailyRec = null;
        renderHomeCoachCard();
      });
    });

  container
    .querySelectorAll("[data-cfeel]")
    .forEach((/** @type {Element} */ btn) => {
      btn.addEventListener("click", () => {
        selectedFeeling =
          /** @type {HTMLElement} */ (btn).dataset.cfeel || "fresh";
        aiDailyRec = null;
        renderHomeCoachCard();
      });
    });

  container
    .querySelectorAll("[data-cdesire]")
    .forEach((/** @type {Element} */ btn) => {
      btn.addEventListener("click", () => {
        selectedDesire = parseInt(
          /** @type {HTMLElement} */ (btn).dataset.cdesire || "3",
          10,
        );
        aiDailyRec = null;
        renderHomeCoachCard();
      });
    });
  $("btn-coach-open-cfg")?.addEventListener("click", () =>
    $("btn-open-settings")?.click(),
  );
  $("btn-coach-open-cfg-top")?.addEventListener("click", () =>
    $("btn-open-settings")?.click(),
  );
  $("btn-coach-sync-icu")?.addEventListener("click", () =>
    syncCoachWithIntervals(true),
  );

  $("btn-ask-ai-coach")?.addEventListener("click", async () => {
    aiLoading = true;
    renderHomeCoachCard();
    try {
      const ai = await askGeminiDailyCoach({
        bikeDay: selectedBikeDay,
        feeling: selectedFeeling,
        desire: selectedDesire,
        intervals: intervalsData,
      });
      let action = null;
      if (ai.actionType === "routine") {
        const allRoutines = [BENCHMARK_ROUTINE, ...PRESET_ROUTINES];
        const found =
          allRoutines.find((r) => r.id === ai.routineId) || PRESET_ROUTINES[1];
        action = { type: "routine", routine: found };
      } else if (ai.actionType === "preset") {
        action = { type: "preset", preset: ai.preset };
      }
      aiDailyRec = { ...ai, action };
      showToast("Briefing IA prêt !");
    } catch (err) {
      showToast(/** @type {Error} */ (err).message || "Erreur Gemini");
    } finally {
      aiLoading = false;
      renderHomeCoachCard();
    }
  });

  $("btn-coach-launch")?.addEventListener("click", () => {
    if (coachLaunchCb && rec.action) coachLaunchCb(rec.action);
  });
}

/**
 * Verdict instantané local en fin de séance
 * @param {any} stats
 * @returns {string[]}
 */
export function buildPostSessionVerdict(stats) {
  /** @type {string[]} */
  const lines = [];
  const total =
    (stats.validHits || 0) + (stats.errors || 0) + (stats.missed || 0);
  const acc =
    total > 0 ? Math.round(((stats.validHits || 0) / total) * 100) : 0;

  if (stats.mode === "duel") {
    const [p1, p2] = stats.duelScores || [0, 0];
    if (p1 > p2)
      lines.push(
        `🏆 Victoire <strong>Joueur 1 (Vert)</strong> ${p1} à ${p2} !`,
      );
    else if (p2 > p1)
      lines.push(
        `🏆 Victoire <strong>Joueur 2 (Bleu)</strong> ${p2} à ${p1} !`,
      );
    else lines.push(`🤝 Égalité parfaite ${p1} partout !`);
  } else if (total >= 8) {
    if (acc >= 92 && stats.level < 3) {
      lines.push(
        `🚀 <strong>${acc}% de réussite</strong> : passe au <strong>Niveau ${stats.level + 1}</strong> la prochaine fois.`,
      );
    } else if (acc >= 90 && stats.level === 3) {
      lines.push(
        `🔥 <strong>${acc}% en Niveau 3 (Pro)</strong> — excellente lucidité !`,
      );
    } else if (acc < 70 && stats.level > 1) {
      lines.push(
        `🎯 <strong>${acc}% de réussite</strong> : descends d’un cran pour travailler autour de 80–85%.`,
      );
    } else {
      lines.push(
        `✅ <strong>${acc}% de réussite</strong> : pile dans la zone optimale (75–90%).`,
      );
    }
  }

  if (stats.drift) {
    if (stats.drift.pct >= 12) {
      lines.push(
        `⚠️ Dérive de <strong>+${stats.drift.pct}%</strong> en fin de série : perte de lucidité sur la durée.`,
      );
    } else if (stats.drift.pct <= -4) {
      lines.push(
        `⚡ Accélération de <strong>${Math.abs(stats.drift.pct)}%</strong> entre début et fin : bonne montée en régime.`,
      );
    }
  }

  if (Array.isArray(stats.perZone) && stats.perZone.length >= 2) {
    const validZones = stats.perZone.filter(
      (/** @type {any} */ z) => z.hits >= 2 && z.avgMs > 0,
    );
    if (validZones.length >= 2) {
      const sorted = [...validZones].sort((a, b) => b.avgMs - a.avgMs);
      const slowest = sorted[0];
      const fastest = sorted[sorted.length - 1];
      if (slowest.avgMs - fastest.avgMs >= 55) {
        lines.push(
          `👀 Zone la plus lente : <strong>${slowest.label} — Case #${slowest.zone} (${slowest.avgMs} ms)</strong> (+${slowest.avgMs - fastest.avgMs} ms vs ta meilleure zone).`,
        );
      }
    }
  }

  return lines;
}

/**
 * Lance un débrief IA post-séance croisé avec Intervals.icu
 * @param {any} stats
 * @param {HTMLElement} targetEl
 */
export async function requestAiPostDebrief(stats, targetEl) {
  targetEl.innerHTML = "<strong>✨ Analyse IA en cours...</strong>";
  try {
    const res = await askGeminiPostDebrief(stats);
    targetEl.innerHTML = `
      <strong>✨ Débrief Coach IA</strong>
      <div>${res.summary}</div>
      <ul class="guide-bullets" style="margin-top:4px;">
        ${res.bullets.map((/** @type {string} */ b) => `<li>${b}</li>`).join("")}
      </ul>
    `;
  } catch (err) {
    targetEl.innerHTML = `<span class="color-red">Erreur IA : ${/** @type {Error} */ (err).message || "échec"}</span>`;
  }
}
