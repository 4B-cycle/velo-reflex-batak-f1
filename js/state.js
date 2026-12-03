/** @param {string} id @returns {any} */
export const $ = (id) => document.getElementById(id);

/** @param {string} selector @returns {HTMLElement[]} */
export const $$ = (selector) =>
  /** @type {HTMLElement[]} */ (
    Array.from(document.querySelectorAll(selector))
  );

export const PEER_PREFIX = "veloreflex-v2-";

/** @type {any} */
let toastTimer = null;

/**
 * @param {string} msg
 * @param {number} [duration]
 */
export function showToast(msg, duration = 2600) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), duration);
}

/** @param {string} viewId */
export function showView(viewId) {
  $$(".view").forEach((v) => v.classList.remove("active"));
  $(viewId).classList.add("active");
}

/** @param {number} totalSeconds */
export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  if (s < 100) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

/** @param {string} targetId */
export function splitTargetId(targetId) {
  const sep = targetId.lastIndexOf(":");
  return {
    deviceId: targetId.slice(0, sep),
    zone: parseInt(targetId.slice(sep + 1), 10),
  };
}

/**
 * Définition des 12 modes avec description des 3 niveaux (N1 / N2 / N3)
 * @type {Record<string, { label: string, short: string, when: string, heavy: boolean, tip: string, levels: [string, string, string], preset: any }>}
 */
export const MODE_META = {
  warmup: {
    label: "0. Échauffement",
    short: "Progressif 3–4 min (Batak doux → Go/No-Go) sans fatigue.",
    when: "Avant course / séance",
    heavy: false,
    tip: "Réveille la vitesse visuelle avant le départ sans entamer ton capital nerveux.",
    levels: [
      "Doux (0 pression)",
      "Standard avant séance",
      "Tonique avant course",
    ],
    preset: {
      mode: "warmup",
      level: 2,
      goalType: "time",
      goalValue: 240,
      sets: 1,
      delayMode: "random",
    },
  },
  batak: {
    label: "1. Batak Classique",
    short: "Vitesse pure. N3 ajoute le double-tap sur le bleu.",
    when: "Debout / Post-vélo",
    heavy: false,
    tip: "Travail de vitesse brute et de réactivité périphérique.",
    levels: [
      "1 cible verte simple",
      "Time-out 1.2s + rythme aléatoire",
      "Time-out 0.85s + Bleu = Double-Tap !",
    ],
    preset: {
      mode: "batak",
      level: 2,
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      delayMode: "random",
    },
  },
  gonogo: {
    label: "2. Go / No-Go",
    short: "Vert (+1) ou Rouge piège (-1). Filtrage peloton.",
    when: "Peloton / Post-vélo",
    heavy: false,
    tip: "Filtre les fausses attaques et les coups de frein sous fatigue.",
    levels: [
      "Piège 1.2s (25% rouge)",
      "Piège 0.95s (30%) + Alarme Chute",
      "Piège 0.75s + Auto-Scale + Chute",
    ],
    preset: {
      mode: "gonogo",
      level: 2,
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      noGoMs: 950,
      crashAlert: true,
    },
  },
  peripheral: {
    label: "3. Vision Périphérique",
    short: "2 cibles simultanées + pièges rouges en N2/N3.",
    when: "Debout (2+ cibles)",
    heavy: false,
    tip: "Élargit ton champ visuel sans quitter l’axe central des yeux.",
    levels: [
      "1 Vert + 1 Bleu (ordre libre)",
      "Vert + Bleu + 1 piège Rouge à éviter",
      "Ordre imposé (Vert PUIS Bleu) + Rouge + Time-out",
    ],
    preset: {
      mode: "peripheral",
      level: 2,
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
    },
  },
  breach: {
    label: "4. Ouverture de brèche",
    short: "Tout rouge, 1 brèche verte s’ouvre (+ faux pièges jaunes N2/N3).",
    when: "Sprint / Placement",
    heavy: false,
    tip: "Saisir une ouverture minuscule avant qu’elle ne se referme dans un final.",
    levels: [
      "Brèche verte 0.95s",
      "0.75s + fausses ouvertures jaunes (piège)",
      "Auto-Scale jusqu’à 350ms + pièges jaunes",
    ],
    preset: {
      mode: "breach",
      level: 2,
      goalType: "time",
      goalValue: 60,
      sets: 3,
      restSec: 25,
      breachMs: 750,
      autoScale: true,
    },
  },
  bet: {
    label: "5. BET Long Z2",
    short: "Vigilance soutenue 15–45 min (signaux espacés 2–6s).",
    when: "Home-Trainer Zone 2",
    heavy: true,
    tip: "Les temps morts imprévisibles sollicitent le cortex préfrontal et abaissent ton RPE en fin de course.",
    levels: [
      "Go/No-Go simple (2–6s)",
      "Go/No-Go + Stroop + Alarme Chute",
      "Rythme imprévisible + Auto-Scale + Stroop",
    ],
    preset: {
      mode: "bet",
      level: 2,
      goalType: "time",
      goalValue: 1200,
      sets: 1,
      betPace: "peloton",
      autoScale: true,
      crashAlert: true,
    },
  },
  radiods: {
    label: "6. Double-Tâche Radio DS",
    short: "Go/No-Go visuel + consignes vocales & inversions en direct.",
    when: "Z2 / Surcharge course",
    heavy: true,
    tip: "Reproduit le cumul vue + oreillette en peloton. Laisse le son activé !",
    levels: [
      'Ordres ponctuels ("Ignore prochain vert")',
      "+ Inversions temporaires 10s (Rouge=GO)",
      "+ Interdiction de zone (ex: colonne gauche)",
    ],
    preset: {
      mode: "radiods",
      level: 2,
      goalType: "time",
      goalValue: 600,
      sets: 1,
      betPace: "active",
      autoScale: true,
    },
  },
  switch: {
    label: "7. Bascule de règle",
    short: "Toutes les 15–22s, Vert et Bleu inversent leur rôle sans pause.",
    when: "Flexibilité cognitive",
    heavy: true,
    tip: "Entraîne le changement de décision instantané sur bordure ou chute.",
    levels: [
      "Bascule lente (22s), rythme posé",
      "Bascule 16s + time-out 1.4s",
      "Bascule rapide (12s) + piège Rouge permanent",
    ],
    preset: {
      mode: "switch",
      level: 2,
      goalType: "time",
      goalValue: 60,
      sets: 3,
      restSec: 25,
    },
  },
  stroop: {
    label: "8. Conflit Stroop",
    short: 'Couleur vs mot contradictoire (ex: Vert + "STOP").',
    when: "Charge mentale",
    heavy: true,
    tip: "Force le cerveau à inhiber un faux signal visuel.",
    levels: [
      "Suivre la COULEUR (1.2s)",
      "Suivre le MOT (1.0s)",
      "Bascule auto Couleur ↔ Mot toutes les 20s",
    ],
    preset: {
      mode: "stroop",
      level: 2,
      goalType: "time",
      goalValue: 60,
      sets: 3,
      restSec: 25,
      stroopRule: "word",
    },
  },
  mirror: {
    label: "9. Miroir (Flèches ← →)",
    short: "La flèche indique la cible voisine (ou opposée en N3).",
    when: "Debout / Coordination",
    heavy: false,
    tip: "Dissocie regard central et action latérale. Range tes GSM dans l’ordre ↑/↓.",
    levels: [
      "Flèche bleue = cible voisine",
      "+ Flèche rouge = piège (ne pas toucher)",
      "+ Flèche jaune = cible opposée",
    ],
    preset: {
      mode: "mirror",
      level: 2,
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      delayMode: "random",
    },
  },
  simon: {
    label: "10. Mémoire (Simon)",
    short: "Reproduire 3–4 cibles (ou à l’envers en N3 !).",
    when: "Jour léger / Récup",
    heavy: false,
    tip: "Développe la mémoire de travail et la lecture d’enchaînements.",
    levels: [
      "3 cases, rythme normal",
      "4 cases, rythme rapide",
      "ORDRE INVERSÉ (refaire la séquence à l’envers)",
    ],
    preset: {
      mode: "simon",
      level: 2,
      goalType: "time",
      goalValue: 60,
      sets: 2,
      restSec: 20,
    },
  },
  duel: {
    label: "11. Duel 2 Joueurs",
    short: "J1 = Vert vs J2 = Bleu sur les mêmes écrans.",
    when: "Stage / Coéquipier",
    heavy: false,
    tip: "Les deux couleurs s’allument ensemble : premier sur sa couleur marque 1 point !",
    levels: [
      "Classique (Vert vs Bleu)",
      "Rapide + piège Rouge (-1 pt)",
      "Sprint + inversion surprise",
    ],
    preset: {
      mode: "duel",
      level: 1,
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
    },
  },
};

/** @type {any} */
export const AppState = {
  role: null,
  peer: null,
  sessionCode: null,
  lastGuestCode: null,
  hostConn: null,
  guestNum: 2,
  guestName: "Tél. #2",

  hostDevice: {
    id: "host",
    num: 1,
    name: "Hôte #1",
    zones: 1,
  },

  deviceOrder: ["host"],
  guests: new Map(),

  config: {
    mode: "batak",
    level: 2, // 1 | 2 | 3
    goalType: "time",
    goalValue: 45,
    sets: 1,
    restSec: 20,
    delayMode: "instant", // 'instant' | 'random' | 'course'
    betPace: "peloton", // 'active' | 'peloton' | 'vigilance'
    noGoMs: 1050,
    breachMs: 900,
    stroopRule: "color", // 'color' | 'word' | 'mixed'
    timeoutMs: 0,
    autoScale: false,
    crashAlert: false,
    includeHost: true,
    contactless: false,
    sensory: true,
  },

  /** @type {Array<{ el: HTMLElement, interactive: boolean, stimId: number, litAt: number, color: string | null, flashTimer: any }>} */
  localZones: [],

  game: {
    running: false,
    paused: false,
    pausedAt: 0,
    inRest: false,
    currentSet: 1,
    routine: null,
    devices: [],
    targets: [],
    stimCounter: 0,
    activeStimuli: new Map(),
    lastTargetId: null,
    lastCrashAt: 0,

    // États dynamiques des modes avancés
    liveNoGoMs: 1050,
    liveBreachMs: 900,
    streakGood: 0,
    streakBad: 0,
    switchRule: "green", // 'green' | 'blue'
    lastSwitchAt: 0,
    stroopLiveRule: "color", // 'color' | 'word'
    radioRule: "normal", // 'normal' | 'invert' | 'skip_next_green' | 'no_left'
    radioRuleUntil: 0,
    lastRadioOrderAt: 0,
    periphNextColor: "green", // Pour Vision Périph N3 (Vert puis Bleu)
    duelScores: [0, 0], // [J1 Vert, J2 Bleu]

    // Stats
    score: 0,
    validHits: 0,
    setValidHits: 0,
    errors: 0,
    missed: 0,
    reactionTimes: [],
    eventsLog: [],
    sessionStartTime: 0,
    setStartTime: 0,

    // Simon
    simonSeq: [],
    simonStep: 0,
    simonAccepting: false,
    simonSuccessCount: 0,

    timers: [],
    clockInterval: null,
    lastClockBroadcast: 0,
    announcedTenSec: false,
  },

  lastCompletedSession: null,
  lastRoutineLaunched: null,
};

/** @param {string} id */
export function ensureDeviceInOrder(id) {
  if (!AppState.deviceOrder.includes(id)) AppState.deviceOrder.push(id);
}

/** @param {string} id */
export function removeDeviceFromOrder(id) {
  AppState.deviceOrder = AppState.deviceOrder.filter(
    (/** @type {string} */ x) => x !== id,
  );
}

/**
 * @param {string} id
 * @param {number} dir
 */
export function moveDeviceOrder(id, dir) {
  const idx = AppState.deviceOrder.indexOf(id);
  const next = idx + dir;
  if (idx < 0 || next < 0 || next >= AppState.deviceOrder.length) return;
  const arr = AppState.deviceOrder;
  const tmp = arr[idx];
  arr[idx] = arr[next];
  arr[next] = tmp;
}

export function getOrderedDevices() {
  /** @type {any[]} */
  const list = [];
  AppState.deviceOrder.forEach((/** @type {string} */ id) => {
    if (id === "host") {
      list.push({
        ...AppState.hostDevice,
        isHost: true,
        active: AppState.config.includeHost,
      });
    } else if (AppState.guests.has(id)) {
      const g = AppState.guests.get(id);
      list.push({ ...g, isHost: false, active: true });
    }
  });
  return list;
}
