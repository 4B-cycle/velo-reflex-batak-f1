import { $, MODE_META, showToast } from './state.js';
import {
  deleteCustomRoutine,
  downloadCalendarICS,
  getWeeklySummary,
  loadCustomRoutines,
  saveCustomRoutine,
  setWeeklyGoal
} from './storage.js';

export const BENCHMARK_ROUTINE = {
  id: 'benchmark-3min',
  name: 'Test Étalon 3 min (Benchmark)',
  isBenchmark: true,
  durationLabel: '3 min fixes',
  when: 'Toutes les 2–3 semaines · Score /100',
  blocks: [
    {
      mode: 'batak',
      level: 2,
      goalType: 'time',
      goalValue: 60,
      sets: 1,
      delayMode: 'instant',
      blockRestSec: 15
    },
    {
      mode: 'gonogo',
      level: 2,
      goalType: 'time',
      goalValue: 60,
      sets: 1,
      noGoMs: 900,
      delayMode: 'instant',
      blockRestSec: 15
    },
    {
      mode: 'stroop',
      level: 2,
      goalType: 'time',
      goalValue: 60,
      sets: 1,
      stroopRule: 'word',
      noGoMs: 1000,
      delayMode: 'instant',
      blockRestSec: 15
    }
  ]
};

export const PRESET_ROUTINES = [
  {
    id: 'pre-race',
    name: 'Échauffement Avant-Course',
    durationLabel: '~4 min',
    when: 'Avant le départ (0 fatigue mentale)',
    blocks: [
      {
        mode: 'warmup',
        level: 2,
        goalType: 'time',
        goalValue: 240,
        sets: 1,
        delayMode: 'random',
        blockRestSec: 15
      }
    ]
  },
  {
    id: 'post-ride',
    name: 'Post-Séance Debout',
    durationLabel: '~12 min',
    when: 'Debout après le vélo (3+ cases)',
    blocks: [
      {
        mode: 'batak',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 35,
        delayMode: 'turbo',
        blockRestSec: 30
      },
      {
        mode: 'gonogo',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 3,
        restSec: 30,
        noGoMs: 950,
        crashAlert: true,
        autoScale: true,
        delayMode: 'turbo',
        blockRestSec: 30
      },
      {
        mode: 'peripheral',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 30,
        blockRestSec: 30
      },
      {
        mode: 'breach',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 30,
        breachMs: 800,
        autoScale: true,
        blockRestSec: 30
      }
    ]
  },
  {
    id: 'peloton',
    name: 'Peloton Nerveux & Finale Sprint',
    durationLabel: '~10 min',
    when: 'Trajectoire, placement & flexibilité (3+ cases)',
    blocks: [
      {
        mode: 'sequence',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 30,
        delayMode: 'instant',
        blockRestSec: 30
      },
      {
        mode: 'mirror',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 25,
        delayMode: 'instant',
        blockRestSec: 30
      },
      {
        mode: 'switch',
        level: 2,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 30,
        blockRestSec: 30
      },
      {
        mode: 'breach',
        level: 3,
        goalType: 'time',
        goalValue: 45,
        sets: 2,
        restSec: 30,
        breachMs: 700,
        autoScale: true,
        blockRestSec: 30
      }
    ]
  },
  {
    id: 'ht-z2',
    name: 'Home-Trainer BET Z2 + Radio DS',
    durationLabel: '~26 min',
    when: 'Endurance mentale sur rouleaux (1 GSM)',
    blocks: [
      {
        mode: 'bet',
        level: 2,
        goalType: 'time',
        goalValue: 900,
        sets: 1,
        betPace: 'peloton',
        noGoMs: 1050,
        crashAlert: true,
        autoScale: true,
        blockRestSec: 180
      },
      {
        mode: 'radiods',
        level: 2,
        goalType: 'time',
        goalValue: 600,
        sets: 1,
        betPace: 'peloton',
        noGoMs: 1050,
        autoScale: true,
        blockRestSec: 180
      }
    ]
  },
  {
    id: 'ht-nback',
    name: 'Home-Trainer BET Scientifique (N-Back)',
    durationLabel: '~22 min',
    when: 'Mémoire de travail continue Z2 (1 GSM · 1 case)',
    blocks: [
      {
        mode: 'nback',
        level: 1,
        goalType: 'time',
        goalValue: 600,
        sets: 1,
        betPace: 'active',
        blockRestSec: 120
      },
      {
        mode: 'nback',
        level: 2,
        goalType: 'time',
        goalValue: 600,
        sets: 1,
        betPace: 'active',
        blockRestSec: 120
      }
    ]
  }
];

/** @type {any[]} */
let builderBlocks = [];
/** @type {string[]} */
let selectedIcsDays = ['TU', 'TH', 'SA'];
let icsTime = '18:30';

/** @type {((routine: any) => void) | null} */
let launchRoutineCb = null;

/** @param {(routine: any) => void} cb */
export function setRoutineLaunchHandler(cb) {
  launchRoutineCb = cb;
}

/**
 * Widget Hebdo avec objectif réglable (2 à 6 séances/sem.) + suivi blocs lourds
 * @param {HTMLElement} container
 */
export function renderWeeklyWidget(container) {
  if (!container) return;
  const { daysDone, todayIdx, sessionsCount, heavyCount, weeklyGoal } = getWeeklySummary();
  const labels = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

  let alertHtml = '';
  if (heavyCount >= 3) {
    alertHtml = `<div class="weekly-alert warn">⚠️ ${heavyCount} blocs lourds (Z2/Stroop/Radio/N-Back) cette semaine : garde tes prochaines séances en format court (Batak/Échauffement).</div>`;
  } else if (sessionsCount >= weeklyGoal) {
    alertHtml = `<div class="weekly-alert">🏆 Objectif atteint (${sessionsCount}/${weeklyGoal}) ! Tu peux continuer en format court si tu te sens frais.</div>`;
  } else {
    alertHtml = `<div class="weekly-alert">🎯 ${sessionsCount}/${weeklyGoal} séances cette semaine (${heavyCount} bloc${heavyCount > 1 ? 's' : ''} lourd${heavyCount > 1 ? 's' : ''}). Les échauffements ne comptent pas en charge.</div>`;
  }

  container.innerHTML = `
    <div class="row-between no-margin">
      <h2 class="no-margin">Suivi semaine</h2>
      <div class="goal-stepper">
        <button class="goal-step-btn" id="btn-wgoal-minus">−</button>
        <span class="badge-green">${sessionsCount} / ${weeklyGoal}</span>
        <button class="goal-step-btn" id="btn-wgoal-plus">+</button>
      </div>
    </div>
    <div class="weekly-dots">
      ${labels
        .map(
          (l, i) => `
        <div class="week-day">
          <div class="week-dot ${daysDone[i] ? 'done' : ''} ${i === todayIdx ? 'today' : ''}">${daysDone[i] ? '✓' : ''}</div>
          <span>${l}</span>
        </div>
      `
        )
        .join('')}
    </div>
    ${alertHtml}
  `;

  $('btn-wgoal-minus').addEventListener('click', () => {
    setWeeklyGoal(weeklyGoal - 1);
    renderWeeklyWidget(container);
  });
  $('btn-wgoal-plus').addEventListener('click', () => {
    setWeeklyGoal(weeklyGoal + 1);
    renderWeeklyWidget(container);
  });
}

export function renderRoutinesTab() {
  const root = $('routines-tab-content');
  root.innerHTML = '';

  root.appendChild(createRoutineCard(BENCHMARK_ROUTINE, false, true));

  const createBtn = document.createElement('button');
  createBtn.className = 'btn-secondary';
  createBtn.textContent = '➕ Créer ma routine personnalisée';
  createBtn.addEventListener('click', openRoutineBuilder);
  root.appendChild(createBtn);

  const custom = loadCustomRoutines();
  if (custom.length > 0) {
    const h = document.createElement('h2');
    h.textContent = 'Mes routines perso';
    h.className = 'no-margin';
    root.appendChild(h);
    custom.forEach((r) => root.appendChild(createRoutineCard(r, true, false)));
  }

  const hPreset = document.createElement('h2');
  hPreset.textContent = 'Routines cyclisme (mains libres)';
  hPreset.className = 'no-margin';
  root.appendChild(hPreset);
  PRESET_ROUTINES.forEach((r) =>
    root.appendChild(createRoutineCard(r, false, false))
  );

  const icsCard = document.createElement('div');
  icsCard.className = 'card stack-10';
  icsCard.innerHTML = `
    <h2 class="no-margin">🔔 Rappel Agenda (iOS / Android)</h2>
    <p class="muted-small">Crée un rappel récurrent dans ton calendrier avec le lien direct vers VeloReflex.</p>
    <div class="day-picker" id="ics-days"></div>
    <div class="grid-2" style="align-items:end;">
      <div>
        <label class="field-label" for="ics-time">Heure</label>
        <input type="time" id="ics-time" class="text-input" value="${icsTime}" />
      </div>
      <button class="btn-primary" id="btn-download-ics" style="min-height:44px;">📅 Créer .ics</button>
    </div>
  `;
  root.appendChild(icsCard);

  const dayDefs = [
    { code: 'MO', lbl: 'Lun' },
    { code: 'TU', lbl: 'Mar' },
    { code: 'WE', lbl: 'Mer' },
    { code: 'TH', lbl: 'Jeu' },
    { code: 'FR', lbl: 'Ven' },
    { code: 'SA', lbl: 'Sam' },
    { code: 'SU', lbl: 'Dim' }
  ];

  const daysWrap = $('ics-days');
  dayDefs.forEach((d) => {
    const b = document.createElement('button');
    b.className = 'day-btn' + (selectedIcsDays.includes(d.code) ? ' selected' : '');
    b.textContent = d.lbl;
    b.addEventListener('click', () => {
      if (selectedIcsDays.includes(d.code)) selectedIcsDays = selectedIcsDays.filter((x) => x !== d.code);
      else selectedIcsDays.push(d.code);
      b.classList.toggle('selected', selectedIcsDays.includes(d.code));
    });
    daysWrap.appendChild(b);
  });

  $('ics-time').addEventListener('change', (/** @type {Event} */ e) => {
    icsTime = /** @type {HTMLInputElement} */ (e.target).value || '18:30';
  });

  $('btn-download-ics').addEventListener('click', () => {
    if (selectedIcsDays.length === 0) {
      showToast('Sélectionne au moins un jour !');
      return;
    }
    downloadCalendarICS(selectedIcsDays, icsTime, 'VeloReflex — Routine Cognitive');
    showToast('Fichier calendrier (.ics) téléchargé !');
  });
}

/**
 * @param {any} routine
 * @param {boolean} isCustom
 * @param {boolean} isBench
 */
function createRoutineCard(routine, isCustom, isBench) {
  const card = document.createElement('div');
  card.className = 'routine-card' + (isBench ? ' benchmark' : '');

  const summary = routine.blocks
    .map((/** @type {any} */ b) => {
      const name = MODE_META[b.mode]?.label.replace(/^\d+[a-z]?\.\s*/, '') || b.mode;
      const dur = b.goalValue >= 120 ? `${Math.round(b.goalValue / 60)}min` : `${b.goalValue}s`;
      return `${b.sets > 1 ? `${b.sets}×` : ''}${dur} ${name} N${b.level || 2}`;
    })
    .join(' → ');

  card.innerHTML = `
    <div class="routine-top">
      <div>
        <div class="routine-title">${isBench ? '🏆 ' : ''}${routine.name}</div>
        <div class="routine-meta">${routine.durationLabel || `${routine.blocks.length} bloc(s)`} · ${routine.when || 'Routine perso'}</div>
      </div>
      ${isCustom ? '<button class="btn-icon danger" data-del="1">✕</button>' : ''}
    </div>
    <div class="routine-steps">${summary}</div>
    <button class="btn-primary" data-run="1" style="min-height:42px; font-size:0.9rem;">▶ Lancer</button>
  `;

  card.querySelector('[data-run]')?.addEventListener('click', () => {
    if (launchRoutineCb) launchRoutineCb(routine);
  });

  card.querySelector('[data-del]')?.addEventListener('click', () => {
    deleteCustomRoutine(routine.id);
    showToast('Routine supprimée');
    renderRoutinesTab();
  });

  return card;
}

export function initRoutineBuilder() {
  $('rb-mode').innerHTML = Object.entries(MODE_META)
    .map(([k, m]) => `<option value="${k}">${m.label}</option>`)
    .join('');

  $('btn-close-builder').addEventListener('click', () =>
    $('modal-routine-builder').classList.add('hidden')
  );

  $('btn-rb-add-block').addEventListener('click', () => {
    const mode = /** @type {HTMLSelectElement} */ ($('rb-mode')).value;
    const level = parseInt(/** @type {HTMLSelectElement} */ ($('rb-level')).value, 10);
    const goalValue = parseInt(/** @type {HTMLSelectElement} */ ($('rb-dur')).value, 10);
    const sets = parseInt(/** @type {HTMLSelectElement} */ ($('rb-sets')).value, 10);
    const restSec = parseInt(/** @type {HTMLSelectElement} */ ($('rb-rest')).value, 10);
    const blockRestSec = parseInt(/** @type {HTMLSelectElement} */ ($('rb-block-rest')).value, 10);

    builderBlocks.push({
      mode,
      level,
      goalType: 'time',
      goalValue,
      sets,
      restSec,
      blockRestSec,
      delayMode: ['bet', 'radiods', 'nback'].includes(mode) ? 'course' : 'instant'
    });
    renderBuilderBlocks();
  });

  $('btn-rb-save').addEventListener('click', () => {
    const name = /** @type {HTMLInputElement} */ ($('rb-name')).value.trim() || 'Ma Routine';
    if (builderBlocks.length === 0) {
      showToast('Ajoute au moins 1 bloc !');
      return;
    }
    const totalSec = builderBlocks.reduce(
      (acc, b) => acc + b.goalValue * b.sets + b.restSec * Math.max(0, b.sets - 1),
      0
    );
    saveCustomRoutine({
      id: `cust_${Date.now()}`,
      name,
      durationLabel: `~${Math.max(1, Math.round(totalSec / 60))} min`,
      when: 'Routine personnalisée',
      blocks: [...builderBlocks]
    });
    $('modal-routine-builder').classList.add('hidden');
    showToast(`Routine « ${name} » enregistrée !`);
    renderRoutinesTab();
  });
}

export function openRoutineBuilder() {
  builderBlocks = [];
  /** @type {HTMLInputElement} */ ($('rb-name')).value = '';
  renderBuilderBlocks();
  $('modal-routine-builder').classList.remove('hidden');
}

function renderBuilderBlocks() {
  const wrap = $('rb-blocks-list');
  if (builderBlocks.length === 0) {
    wrap.innerHTML = '<div class="muted-small">Aucun bloc ajouté.</div>';
    return;
  }
  wrap.innerHTML = '';
  builderBlocks.forEach((b, idx) => {
    const div = document.createElement('div');
    div.className = 'rb-block-chip';
    const dur = b.goalValue >= 120 ? `${Math.round(b.goalValue / 60)}min` : `${b.goalValue}s`;
    div.innerHTML = `<span><strong>${idx + 1}.</strong> ${MODE_META[b.mode].label} N${b.level} · ${b.sets}×${dur}</span>`;
    const del = document.createElement('button');
    del.className = 'btn-icon danger';
    del.textContent = '✕';
    del.addEventListener('click', () => {
      builderBlocks.splice(idx, 1);
      renderBuilderBlocks();
    });
    div.appendChild(del);
    wrap.appendChild(div);
  });
}