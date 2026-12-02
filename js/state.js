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
 * Définition complète des 8 modes + conseils d'utilisation cyclisme
 * @type {Record<string, { label: string, short: string, when: string, tip: string, standingTip: string }>}
 */
export const MODE_META = {
  batak: {
    label: "1. Batak Classique",
    short: "1 cible verte aléatoire. Vitesse pure et réactivité.",
    when: "Debout / Post-séance",
    tip: "Idéal en échauffement cognitif ou en 3×45s debout juste après le vélo pour travailler la réactivité pure sous fatigue.",
    standingTip:
      "Écartez 2 à 4 GSM entre 60 cm et 1,2 m. Gardez le regard centré.",
  },
  gonogo: {
    label: "2. Go / No-Go (Inhibition)",
    short: "Vert (+1) ou Rouge piège (~28%, -1 si touché).",
    when: "Post-vélo / Peloton",
    tip: "Reproduit le filtrage des fausses attaques et des coups de frein. Essayez 0.8s en niveau avancé avec Alarme Chute.",
    standingTip:
      "Ne tendez le bras qu’après confirmation visuelle de la couleur verte.",
  },
  peripheral: {
    label: "3. Vision Périphérique",
    short: "2 cibles simultanées (Verte + Bleue). Éteindre les deux.",
    when: "Debout (2+ cibles)",
    tip: "Parfait pour élargir votre champ visuel dans un peloton dense sans tourner la tête à chaque mouvement.",
    standingTip:
      "Fixez un point central entre vos GSM et déclenchez main gauche + main droite.",
  },
  simon: {
    label: "4. Séquence Mémoire",
    short: "3 à 4 cibles s’allument à la suite. Reproduire l’ordre.",
    when: "Jour léger / Récup",
    tip: "Travaille la mémoire de travail et la lecture d’enchaînements (virages techniques, placements avant un final).",
    standingTip: "Utilisez 4 à 6 cibles pour augmenter le challenge spatial.",
  },
  bet: {
    label: "5. BET Long Z2 (Home-Trainer)",
    short: "Stimuli espacés 2–7s (Go/No-Go + Stroop) pour 10 à 45 min.",
    when: "Home-Trainer Zone 2",
    tip: "Brain Endurance Training : habitue le cerveau à rester lucide sous fatigue prolongée et baisse la perception de l’effort (RPE). 2×/sem max.",
    standingTip:
      "Posez 1 ou 2 GSM devant le cintre avec Sans Contact activé (ou en 2–4 cases tactiles).",
  },
  breach: {
    label: "6. Ouverture de brèche",
    short: "Tout est rouge (bloqué), 1 brèche verte s’ouvre brièvement.",
    when: "Sprint / Placement",
    tip: "Entraîne la prise de décision ultra-rapide avant qu’une porte ne se referme dans un sprint ou une bordure.",
    standingTip:
      "Mains prêtes devant le torse. Si vous hésitez plus de 0.7s–0.95s, la brèche se ferme.",
  },
  stroop: {
    label: "7. Conflit / Feinte (Stroop)",
    short: 'Couleur vs mot contradictoire (ex: Vert + "STOP").',
    when: "Charge mentale",
    tip: 'Force le cerveau à ignorer un faux signal. La consigne "Suivre le MOT" est la plus exigeante mentalement.',
    standingTip:
      "Excellent sur 15–20 min en fin de Z2 ou en 3×60s debout après séance.",
  },
  mirror: {
    label: "8. Miroir / Dissociation",
    short: "Une flèche ← ou → indique la cible voisine à toucher.",
    when: "Debout / Coordination",
    tip: "Dissocie l’endroit où apparaît le signal et l’endroit où vous agissez. Nécessite au moins 2 cibles.",
    standingTip:
      "Alignez vos GSM de gauche à droite dans l’ordre de la liste Hôte (#1, #2, #3...).",
  },
};

/** @type {any} */
export const AppState = {
  role: null, // 'host' | 'guest'
  peer: null,
  sessionCode: null,
  hostConn: null,
  guestNum: 2,
  guestName: "Tél. #2",

  // Appareil Hôte (toujours stocké avec son nom et son nombre de cases)
  hostDevice: {
    id: "host",
    num: 1,
    name: "Hôte #1",
    zones: 1,
  },

  // Map<peerId, { id, num, name, zones, conn }>
  guests: new Map(),

  config: {
    mode: "batak",
    goalType: "time", // 'time' | 'hits'
    goalValue: 45, // secondes ou cibles
    sets: 1,
    restSec: 20,
    delayMode: "instant", // 'instant' | 'random' | 'course'
    noGoMs: 1100,
    breachMs: 950,
    stroopRule: "color", // 'color' | 'word'
    timeoutMs: 0, // 0 = désactivé
    crashAlert: false,
    includeHost: true,
    contactless: false,
    sensory: true,
  },

  /** @type {Array<{ el: HTMLElement, interactive: boolean, stimId: number, litAt: number, color: string | null, flashTimer: any }>} */
  localZones: [],

  // État d'une session en cours (Hôte)
  game: {
    running: false,
    inRest: false,
    currentSet: 1,
    devices: [], // [{ id, name, zones }]
    targets: [], // ['host:0', 'peerA:0', 'peerA:1', ...]
    stimCounter: 0,
    activeStimuli: new Map(), // targetId -> { stimId, color, isHitTarget }
    lastTargetId: null,
    lastCrashAt: 0,

    // Statistiques cumulées de la session
    score: 0,
    validHits: 0,
    setValidHits: 0,
    errors: 0,
    missed: 0,
    reactionTimes: [],
    eventsLog: [], // Pour dérive, stats par appareil et export CSV
    sessionStartTime: 0,
    setStartTime: 0,

    // Simon & Miroir
    simonSeq: [],
    simonStep: 0,
    simonAccepting: false,
    simonSuccessCount: 0,
    mirrorExpected: null,

    timers: [],
    clockInterval: null,
    lastClockBroadcast: 0,
    announcedTenSec: false,
  },

  lastCompletedSession: null,
};
