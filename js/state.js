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

/**
 * Formate un temps en secondes en "45s" ou "12:05"
 * @param {number} totalSeconds
 */
export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  if (s < 100) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

/**
 * Découpe un identifiant "deviceId:zoneIndex"
 * @param {string} targetId
 */
export function splitTargetId(targetId) {
  const sep = targetId.lastIndexOf(":");
  return {
    deviceId: targetId.slice(0, sep),
    zone: parseInt(targetId.slice(sep + 1), 10),
  };
}

/**
 * Métadonnées et pré-réglages rapides des 8 modes cyclisme
 * @type {Record<string, { label: string, short: string, when: string, tip: string, standingTip: string, preset: any }>}
 */
export const MODE_META = {
  batak: {
    label: "1. Batak Classique",
    short: "1 cible verte aléatoire. Vitesse pure.",
    when: "Debout / Post-vélo",
    tip: "Idéal en échauffement ou en 3×45s debout après le vélo pour la réactivité pure.",
    standingTip: "Écartez 2 à 4 GSM de 60 cm à 1,2 m. Regard fixe au centre.",
    preset: {
      mode: "batak",
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      delayMode: "random",
    },
  },
  gonogo: {
    label: "2. Go / No-Go",
    short: "Vert (+1) ou Rouge piège (-1 si touché).",
    when: "Peloton / Post-vélo",
    tip: "Filtre les fausses attaques et freinages brusques. Essayez 0.8s + Alarme Chute.",
    standingTip:
      "Déclenchez le bras uniquement après confirmation de la couleur verte.",
    preset: {
      mode: "gonogo",
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      noGoMs: 1100,
      crashAlert: true,
      autoScale: true,
    },
  },
  peripheral: {
    label: "3. Vision Périphérique",
    short: "2 cibles simultanées (Verte + Bleue).",
    when: "Debout (2+ cibles)",
    tip: "Élargit votre champ visuel dans un peloton dense sans tourner la tête.",
    standingTip:
      "Fixez un point central et touchez gauche + droite simultanément.",
    preset: {
      mode: "peripheral",
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      delayMode: "instant",
    },
  },
  simon: {
    label: "4. Mémoire (Simon)",
    short: "Reproduire une séquence de 3 à 4 cibles.",
    when: "Jour léger / Récup",
    tip: "Travaille la mémoire de travail et l’anticipation d’enchaînements techniques.",
    standingTip:
      "Utilisez 4 à 6 cibles (ou 1 GSM en 6 cases) pour plus de défi.",
    preset: {
      mode: "simon",
      goalType: "time",
      goalValue: 60,
      sets: 2,
      restSec: 20,
    },
  },
  bet: {
    label: "5. BET Long Z2 (Home-Trainer)",
    short: "Signaux espacés 2–7s (Go/No-Go + Stroop) sur 15–45 min.",
    when: "Home-Trainer Zone 2",
    tip: "Baisse la perception de l’effort (RPE) et renforce la lucidité en fin de course. 2×/sem max.",
    standingTip:
      "1 ou 2 GSM devant le cintre avec Sans Contact ou grille 2–4 cases.",
    preset: {
      mode: "bet",
      goalType: "time",
      goalValue: 1200,
      sets: 1,
      delayMode: "course",
      noGoMs: 1100,
      crashAlert: true,
      autoScale: true,
    },
  },
  breach: {
    label: "6. Ouverture de brèche",
    short: "Tout est rouge, 1 brèche verte s’ouvre brièvement.",
    when: "Sprint / Placement",
    tip: "Entraîne le réflexe décisif avant qu’une porte ne se referme dans un final.",
    standingTip: "Mains en garde devant le torse. Fenêtre 0.7s–0.95s.",
    preset: {
      mode: "breach",
      goalType: "time",
      goalValue: 60,
      sets: 3,
      restSec: 25,
      breachMs: 950,
      autoScale: true,
    },
  },
  stroop: {
    label: "7. Conflit / Feinte (Stroop)",
    short: 'Couleur vs mot contradictoire (Vert + "STOP").',
    when: "Charge mentale",
    tip: 'Résiste aux faux signaux visuels. La règle "Suivre le MOT" est la plus exigeante.',
    standingTip:
      "Top en fin de Z2 ou en 3×60s debout les jours sans séance clé le lendemain.",
    preset: {
      mode: "stroop",
      goalType: "time",
      goalValue: 60,
      sets: 3,
      restSec: 25,
      stroopRule: "word",
      noGoMs: 1100,
    },
  },
  mirror: {
    label: "8. Miroir (Flèches ← →)",
    short: "La flèche indique la cible voisine à toucher.",
    when: "Debout / Coordination",
    tip: "Dissocie le regard central et l’action latérale. Nécessite 2+ cibles.",
    standingTip:
      "Alignez vos GSM de gauche à droite dans le même ordre que l’onglet GSM (↑ ↓).",
    preset: {
      mode: "mirror",
      goalType: "time",
      goalValue: 45,
      sets: 3,
      restSec: 20,
      delayMode: "random",
    },
  },
};

/** @type {any} */
export const AppState = {
  role: null,
  peer: null,
  sessionCode: null,
  hostConn: null,
  guestNum: 2,
  guestName: "Tél. #2",

  hostDevice: {
    id: "host",
    num: 1,
    name: "Hôte #1",
    zones: 1,
  },

  /** Ordre explicite gauche → droite des appareils (pour Miroir ← →) */
  deviceOrder: ["host"],

  guests: new Map(),

  config: {
    mode: "batak",
    goalType: "time",
    goalValue: 45,
    sets: 1,
    restSec: 20,
    delayMode: "instant",
    noGoMs: 1100,
    breachMs: 950,
    stroopRule: "color",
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
    routine: null, // { name, blocks, blockIdx } | null
    devices: [],
    targets: [],
    stimCounter: 0,
    activeStimuli: new Map(),
    lastTargetId: null,
    lastCrashAt: 0,

    // Auto-Scale en direct
    liveNoGoMs: 1100,
    liveBreachMs: 950,
    streakGood: 0,
    streakBad: 0,

    // Statistiques
    score: 0,
    validHits: 0,
    setValidHits: 0,
    errors: 0,
    missed: 0,
    reactionTimes: [],
    eventsLog: [],
    sessionStartTime: 0,
    setStartTime: 0,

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
 * Déplace un appareil vers le haut (-1) ou le bas (+1)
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

/**
 * Retourne tous les appareils (Hôte + Invités) dans l'ordre configuré
 */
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
