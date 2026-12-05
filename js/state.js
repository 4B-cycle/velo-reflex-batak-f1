/** @param {string} id @returns {any} */
export const $ = (id) => document.getElementById(id);

/** @param {string} selector @returns {HTMLElement[]} */
export const $$ = (selector) => /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll(selector)));

export const PEER_PREFIX = 'veloreflex-v2-';

/** @type {any} */
let toastTimer = null;

/**
 * @param {string} msg
 * @param {number} [duration]
 */
export function showToast(msg, duration = 2600) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

/** @param {string} viewId */
export function showView(viewId) {
  $$('.view').forEach((v) => v.classList.remove('active'));
  $(viewId).classList.add('active');
}

/** @param {number} totalSeconds */
export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  if (s < 100) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

/** @param {string} targetId */
export function splitTargetId(targetId) {
  const sep = targetId.lastIndexOf(':');
  return {
    deviceId: targetId.slice(0, sep),
    zone: parseInt(targetId.slice(sep + 1), 10)
  };
}

/**
 * Définition complète des 15 modes (niveaux N1/N2/N3, installation, bénéfices vélo & presets)
 * @type {Record<string, { label: string, short: string, when: string, setup: string, develops: string, heavy: boolean, tip: string, levels: [string, string, string], preset: any }>}
 */
export const MODE_META = {
  warmup: {
    label: '0. Échauffement',
    short: 'Progressif 4 min (Batak doux → Go/No-Go) sans fatigue.',
    when: '30–60 min avant course',
    setup: '1 GSM (6c) ou 3 GSM',
    develops: 'Réveil des saccades oculaires et réflexes sans entamer le capital nerveux.',
    heavy: false,
    tip: 'À faire avant un départ ou une séance clé pour rentrer tout de suite dans le rythme.',
    levels: ['Doux (0 pression)', 'Standard avant séance', 'Tonique avant course'],
    preset: { mode: 'warmup', level: 2, goalType: 'time', goalValue: 240, sets: 1, delayMode: 'random' }
  },
  batak: {
    label: '1. Batak Classique',
    short: 'Vitesse pure (0 ms en Turbo). N3 ajoute double-tap bleu.',
    when: 'Debout / Post-vélo',
    setup: '3 GSM (2–4c) + Mode Perf',
    develops: 'Vitesse brute de réaction simple et coordination œil-main.',
    heavy: false,
    tip: 'Active ⚡ Turbo 0ms + 🚀 Mode Perf. Fais 3×45 s avec 45 s de pause visuelle.',
    levels: ['1 cible verte simple', 'Time-out 1.1s (rythme choisi)', 'Time-out 0.8s + Bleu = Double-Tap ! (À côté = -1)'],
    preset: { mode: 'batak', level: 2, goalType: 'time', goalValue: 45, sets: 3, restSec: 45, delayMode: 'turbo' }
  },
  batak_flow: {
    label: '1b. Batak Flux Continu',
    short: '2 vertes en permanence en 0 ms ! Anticipation max.',
    when: 'Debout (à frais)',
    setup: '3 GSM (4c) ou 1 GSM (6c)',
    develops: 'Anticipation visuelle : repérer la cible suivante avant de finir la première.',
    heavy: false,
    tip: 'Le bilan affiche ta vraie vitesse par touche (intervalle médian). Nécessite 3+ cases.',
    levels: ['2 vertes en flux continu (0ms)', '2 vertes + 1 piège Rouge mobile', '2 vertes (time-out 1.3s) + piège Rouge + À côté -1'],
    preset: { mode: 'batak_flow', level: 2, goalType: 'time', goalValue: 45, sets: 3, restSec: 45, delayMode: 'turbo' }
  },
  gonogo: {
    label: '2. Go / No-Go',
    short: 'Vert (+1) ou Rouge piège (-1). Filtrage peloton.',
    when: 'Juste après le vélo',
    setup: '3 GSM (4c) ou 1 GSM (6c)',
    develops: 'Inhibition motrice : filtrer fausses attaques et freinages sous fatigue.',
    heavy: false,
    tip: 'Idéal juste après une sortie pour tester si ton filtrage d’erreurs tient avec les jambes lourdes.',
    levels: ['Piège 1.2s (25% rouge)', 'Piège 0.95s (30%) + Alarme Chute', 'Piège 0.75s + Auto-Scale + Chute + À côté -1'],
    preset: { mode: 'gonogo', level: 2, goalType: 'time', goalValue: 45, sets: 3, restSec: 30, noGoMs: 950, crashAlert: true, delayMode: 'turbo' }
  },
  peripheral: {
    label: '3. Vision Périphérique',
    short: '2 cibles simultanées + pièges rouges en N2/N3.',
    when: 'Debout (frais / post-vélo)',
    setup: '3 GSM écartés ou 1 GSM + Point +',
    develops: 'Champ visuel utile : capter les côtés tout en gardant les yeux devant.',
    heavy: false,
    tip: 'Garde la tête fixe au centre (active le Point + sur 1 GSM ou écarte tes 3 GSM de 50 cm).',
    levels: ['1 Vert + 1 Bleu (ordre libre)', 'Vert + Bleu + 1 piège Rouge à éviter', 'Ordre imposé (Vert PUIS Bleu) + Rouge + Time-out'],
    preset: { mode: 'peripheral', level: 2, goalType: 'time', goalValue: 45, sets: 3, restSec: 30, centerDot: true }
  },
  breach: {
    label: '4. Ouverture de brèche',
    short: 'Tout rouge, 1 brèche verte s’ouvre (+ pièges jaunes N2/N3).',
    when: 'Sprint / Placement',
    setup: '1 GSM (4–6c) ou 3 GSM (1–2c)',
    develops: 'Décision ultra-rapide sur fenêtre courte : saisir un trou réel sans tomber dans une feinte.',
    heavy: false,
    tip: 'Évite 18 cases ici (trop petit). En N3, Auto-Scale descend la fenêtre jusqu’à 300 ms.',
    levels: ['Brèche verte 0.95s', '0.75s + fausses ouvertures jaunes', 'Attente courte + Auto-Scale jusqu’à 300ms + pièges jaunes'],
    preset: { mode: 'breach', level: 2, goalType: 'time', goalValue: 60, sets: 3, restSec: 30, breachMs: 750, autoScale: true }
  },
  bet: {
    label: '5. BET Long Z2',
    short: 'Vigilance soutenue 15–30 min (signaux espacés 2–6 s).',
    when: 'Home-Trainer Zone 2',
    setup: '🚲 1 GSM devant cintre (1–4c)',
    develops: 'Endurance mentale (cortex préfrontal) pour abaisser la perception d’effort (RPE) en fin de course.',
    heavy: true,
    tip: 'Active 🌙 Luminosité douce. Les temps morts imprévisibles sont volontaires : c’est eux qui travaillent.',
    levels: ['Go/No-Go simple (2–6s)', 'Go/No-Go + Stroop + Alarme Chute', 'Rythme imprévisible + Auto-Scale + Stroop'],
    preset: { mode: 'bet', level: 2, goalType: 'time', goalValue: 1200, sets: 1, betPace: 'peloton', autoScale: true, crashAlert: true, softMode: true }
  },
  radiods: {
    label: '6. Double-Tâche Radio DS',
    short: 'Go/No-Go + ordres vocaux (pause 2.2s) & zone ⛔ gauche.',
    when: 'HT Z2 ou Debout (Rapide)',
    setup: '🚲 1 GSM (Z2) ou 3 GSM · Son ON',
    develops: 'Attention divisée vue + oreillette : appliquer une consigne tactique sans paniquer.',
    heavy: true,
    tip: 'Laisse le son du GSM Hôte activé ! Choisis « Rapide » dans Options pour le faire debout en 3×60 s.',
    levels: ['Ordres ponctuels ("Ignore prochain vert")', '+ Inversions 13s (Rouge=GO, Vert=STOP)', '+ Zone gauche interdite (bordure rouge ⛔)'],
    preset: { mode: 'radiods', level: 2, goalType: 'time', goalValue: 600, sets: 1, betPace: 'active', autoScale: true }
  },
  switch: {
    label: '7. Bascule de règle',
    short: 'Vert et Bleu inversent leur rôle entre deux cibles (pause 1.1s).',
    when: 'Jour léger / Frais',
    setup: '1 GSM (6c) ou 3 GSM (2c)',
    develops: 'Flexibilité cognitive : changer instantanément de plan sur bordure ou chute.',
    heavy: true,
    tip: 'Ne bascule jamais pendant une lumière allumée : tu as 1,1 s de battement pour lire la nouvelle règle.',
    levels: ['Bascule lente (22s), rythme posé', 'Bascule 16s + time-out 1.4s', 'Bascule rapide (12s) + piège Rouge permanent'],
    preset: { mode: 'switch', level: 2, goalType: 'time', goalValue: 60, sets: 3, restSec: 30, delayMode: 'instant' }
  },
  stroop: {
    label: '8. Conflit Stroop',
    short: 'Couleur vs mot contradictoire (ex: Vert + "STOP").',
    when: 'Jour léger / Frais',
    setup: '1 GSM (4–6c)',
    develops: 'Résistance aux interférences visuelles et contrôle de l’impulsivité.',
    heavy: true,
    tip: 'Lis bien le bandeau jaune en haut : en N3 la règle bascule automatiquement Couleur ↔ Mot.',
    levels: ['Suivre la COULEUR (1.2s)', 'Suivre le MOT (1.0s)', 'Bascule auto Couleur ↔ Mot toutes les 18s'],
    preset: { mode: 'stroop', level: 2, goalType: 'time', goalValue: 60, sets: 3, restSec: 30, stroopRule: 'word' }
  },
  mirror: {
    label: '9. Miroir (Flèches 2D)',
    short: 'La flèche (← → ↑ ↓) indique la vraie case voisine (ou opposée N3).',
    when: 'Debout / Coordination',
    setup: '3 GSM (1c) ou 1 GSM (4–6c)',
    develops: 'Dissociation regard / action motrice : éviter un obstacle dans la bonne direction.',
    heavy: false,
    tip: 'Fonctionne maintenant en vraie 2D ! Range bien tes GSM de gauche à droite (↑/↓) dans l’onglet GSM.',
    levels: ['Flèche bleue = cible voisine', '+ Flèche rouge = piège (ne pas toucher)', '+ Flèche jaune = cible opposée'],
    preset: { mode: 'mirror', level: 2, goalType: 'time', goalValue: 45, sets: 3, restSec: 25, delayMode: 'instant' }
  },
  simon: {
    label: '10. Mémoire (Simon)',
    short: 'Reproduire 3–4 cibles (ou à l’envers en N3 !).',
    when: 'Jour de récup / Fatigué',
    setup: '1 GSM (4–6c) ou 3 GSM (1c)',
    develops: 'Mémoire de travail calme et lecture d’enchaînements de virages sans fatigue oculaire.',
    heavy: false,
    tip: 'Parfait quand tu es fatigué physiquement : stimulation douce sans flashs rapides.',
    levels: ['3 cases, rythme normal', '4 cases, rythme rapide', 'ORDRE INVERSÉ (refaire la séquence à l’envers)'],
    preset: { mode: 'simon', level: 2, goalType: 'time', goalValue: 60, sets: 2, restSec: 20 }
  },
  duel: {
    label: '11. Duel 2 Joueurs',
    short: 'J1 = Vert vs J2 = Bleu (+ pièges -1 pt attribués).',
    when: 'Stage / Coéquipier',
    setup: '3 GSM posés sur table (2–4c)',
    develops: 'Vitesse sous pression compétitive et émulation en stage.',
    heavy: false,
    tip: 'Le premier sur sa couleur marque +1. En N2/N3, un piège ✕ J1 ou ✕ J2 retire -1 pt au joueur piégé.',
    levels: ['Classique (Vert vs Bleu)', 'Rapide + piège Rouge (-1 pt)', 'Sprint + piège Rouge'],
    preset: { mode: 'duel', level: 1, goalType: 'time', goalValue: 45, sets: 3, restSec: 20 }
  },
  sequence: {
    label: '12. Balayage 1 → 2 → 3',
    short: '3–4 cibles numérotées ensemble : éteins-les dans l’ordre exact.',
    when: 'Debout / Finale & Sprint',
    setup: '3 GSM (2c) ou 1 GSM (6c)',
    develops: 'Balayage panoramique + planification de trajectoire (rond-point, dernier km).',
    heavy: false,
    tip: 'Scanne immédiatement 1, 2 et 3 d’un coup d’œil avant d’enchaîner. Nécessite 3+ cases.',
    levels: ['1 → 2 → 3 sans chrono', '1 → 2 → 3 + piège Rouge ✕ + time-out 3.2s', '1 → 4 + piège Rouge + time-out 2.5s'],
    preset: { mode: 'sequence', level: 2, goalType: 'time', goalValue: 45, sets: 3, restSec: 30, delayMode: 'instant' }
  },
  nback: {
    label: '13. Mémoire Live N-Back',
    short: 'Protocole scientifique BET : touche si le symbole = précédent.',
    when: 'Home-Trainer Zone 2',
    setup: '🚲 1 GSM (1 case plein écran)',
    develops: 'Mémoire de travail continue sous effort (référence scientifique du BET cyclisme).',
    heavy: true,
    tip: 'Idéal en Z2 sur 1 case plein écran avec 🌙 Luminosité douce. Maîtrise N1/N2 (1-Back) avant N3 (2-Back).',
    levels: ['1-Back doux (3 symboles · 1.85s)', '1-Back standard (4 symboles · 1.55s)', '2-Back Pro (identique à il y a 2 tours !)'],
    preset: { mode: 'nback', level: 1, goalType: 'time', goalValue: 900, sets: 1, betPace: 'active', softMode: true }
  }
};

/** @type {any} */
export const AppState = {
  role: null,
  peer: null,
  sessionCode: null,
  lastGuestCode: null,
  hostConn: null,
  guestNum: 2,
  guestName: 'Tél. #2',

  hostDevice: {
    id: 'host',
    num: 1,
    name: 'Hôte #1',
    zones: 1
  },

  deviceOrder: ['host'],
  guests: new Map(),

  config: {
    mode: 'batak',
    level: 2,
    goalType: 'time',
    goalValue: 45,
    sets: 1,
    restSec: 20,
    delayMode: 'instant',   // 'turbo' | 'instant' | 'random' | 'course'
    betPace: 'peloton',     // 'fast' | 'active' | 'peloton' | 'vigilance'
    noGoMs: 1050,
    breachMs: 900,
    stroopRule: 'color',
    timeoutMs: 0,
    autoScale: false,
    crashAlert: false,
    centerDot: false,
    fastCountdown: false,
    softMode: false,
    perfMode: false,
    includeHost: true,
    contactless: false,
    sensory: true
  },

  /** @type {Array<{ el: HTMLElement, interactive: boolean, stimId: number, litAt: number, lastOffAt: number, lastMisclickAt: number, ignoreMisclick: boolean, optimisticOff: boolean, verifyOnHost: boolean, forbidden: boolean, color: string | null, expectHit: boolean, tapsLeft: number, flashTimer: any }>} */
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

    // États dynamiques des modes
    liveNoGoMs: 1050,
    liveBreachMs: 900,
    streakGood: 0,
    streakBad: 0,
    flowHitsSinceTrapMove: 0,
    warmupPhase2: false,
    pendingRuleSwitch: false,
    switchRule: 'green',
    lastSwitchAt: 0,
    stroopLiveRule: 'color',
    radioRule: 'normal',
    radioRuleUntil: 0,
    lastRadioOrderAt: 0,
    periphNextColor: 'green',
    duelScores: [0, 0],
    seqOrder: [],
    seqStep: 0,
    nbackHistory: [],

    // Stats
    score: 0,
    validHits: 0,
    setValidHits: 0,
    errors: 0,
    misclicks: 0,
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
    announcedTenSec: false
  },

  lastCompletedSession: null,
  lastRoutineLaunched: null
};

/** @param {string} id */
export function ensureDeviceInOrder(id) {
  if (!AppState.deviceOrder.includes(id)) AppState.deviceOrder.push(id);
}

/** @param {string} id */
export function removeDeviceFromOrder(id) {
  AppState.deviceOrder = AppState.deviceOrder.filter((/** @type {string} */ x) => x !== id);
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
    if (id === 'host') {
      list.push({ ...AppState.hostDevice, isHost: true, active: AppState.config.includeHost, rtt: 0 });
    } else if (AppState.guests.has(id)) {
      const g = AppState.guests.get(id);
      list.push({ ...g, isHost: false, active: true });
    }
  });
  return list;
}