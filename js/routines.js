import { $, MODE_META, showToast } from "./state.js";
import {
  deleteCustomRoutine,
  downloadCalendarICS,
  getWeeklySummary,
  loadCustomRoutines,
  saveCustomRoutine,
} from "./storage.js";

export const PRESET_ROUTINES = [
  {
    id: "pre-race",
    name: "Activation Avant-Course",
    durationLabel: "~4 min",
    when: "Échauffement nerveux (sans fatigue)",
    blocks: [
      {
        mode: "batak",
        goalType: "time",
        goalValue: 30,
        sets: 2,
        restSec: 15,
        delayMode: "instant",
        blockRestSec: 20,
      },
      {
        mode: "gonogo",
        goalType: "time",
        goalValue: 30,
        sets: 2,
        restSec: 15,
        noGoMs: 1100,
        delayMode: "random",
        blockRestSec: 20,
      },
    ],
  },
  {
    id: "post-ride",
    name: "Post-Séance Debout",
    durationLabel: "~12 min",
    when: "Debout après le vélo (2+ cibles)",
    blocks: [
      {
        mode: "batak",
        goalType: "time",
        goalValue: 45,
        sets: 2,
        restSec: 20,
        delayMode: "random",
        blockRestSec: 25,
      },
      {
        mode: "gonogo",
        goalType: "time",
        goalValue: 45,
        sets: 3,
        restSec: 20,
        noGoMs: 1000,
        crashAlert: true,
        autoScale: true,
        blockRestSec: 25,
      },
      {
        mode: "peripheral",
        goalType: "time",
        goalValue: 45,
        sets: 2,
        restSec: 20,
        delayMode: "instant",
        blockRestSec: 25,
      },
      {
        mode: "breach",
        goalType: "time",
        goalValue: 45,
        sets: 2,
        restSec: 20,
        breachMs: 950,
        autoScale: true,
        blockRestSec: 25,
      },
    ],
  },
  {
    id: "peloton",
    name: "Peloton Nerveux & Sprint",
    durationLabel: "~9 min",
    when: "Placement, feintes & vision (2+ cibles)",
    blocks: [
      {
        mode: "mirror",
        goalType: "time",
        goalValue: 45,
        sets: 2,
        restSec: 20,
        delayMode: "random",
        blockRestSec: 25,
      },
      {
        mode: "stroop",
        goalType: "time",
        goalValue: 45,
        sets: 2,
        restSec: 20,
        stroopRule: "word",
        noGoMs: 1100,
        blockRestSec: 25,
      },
      {
        mode: "breach",
        goalType: "time",
        goalValue: 45,
        sets: 2,
        restSec: 20,
        breachMs: 850,
        autoScale: true,
        blockRestSec: 25,
      },
    ],
  },
  {
    id: "ht-z2",
    name: "Home-Trainer BET Z2",
    durationLabel: "~30 min",
    when: "Endurance mentale sur rouleaux",
    blocks: [
      {
        mode: "bet",
        goalType: "time",
        goalValue: 900,
        sets: 1,
        delayMode: "course",
        noGoMs: 1100,
        crashAlert: true,
        autoScale: true,
        blockRestSec: 240,
      },
      {
        mode: "stroop",
        goalType: "time",
        goalValue: 660,
        sets: 1,
        delayMode: "course",
        stroopRule: "color",
        noGoMs: 1100,
        autoScale: true,
        blockRestSec: 240,
      },
    ],
  },
];

/** @type {any[]} */
let builderBlocks = [];
/** @type {string[]} */
let selectedIcsDays = ["TU", "TH"];
let icsTime = "18:30";

/** @type {((routine: any) => void) | null} */
let launchRoutineCb = null;

/** @param {(routine: any) => void} cb */
export function setRoutineLaunchHandler(cb) {
  launchRoutineCb = cb;
}

/**
 * Affiche le widget de suivi hebdo + garde-fou mental dans un conteneur donné
 * @param {HTMLElement} container
 */
export function renderWeeklyWidget(container) {
  const { daysDone, todayIdx, sessionsCount, activeDays } = getWeeklySummary();
  const labels = ["L", "M", "M", "J", "V", "S", "D"];

  let alertHtml = "";
  if (sessionsCount >= 3) {
    alertHtml = `<div class="weekly-alert warn">⚠️ ${sessionsCount} séances cette semaine : charge mentale suffisante, privilégie la fraîcheur avant tes séances clés.</div>`;
  } else if (sessionsCount === 0) {
    alertHtml = `<div class="weekly-alert">🎯 Objectif conseillé : 2 à 3 séances cognitives / semaine (Z2 ou post-vélo).</div>`;
  } else {
    alertHtml = `<div class="weekly-alert">✅ ${sessionsCount} séance${sessionsCount > 1 ? "s" : ""} (${activeDays} j) cette semaine. Encore ${3 - sessionsCount} max recommandée${3 - sessionsCount > 1 ? "s" : ""}.</div>`;
  }

  container.innerHTML = `
    <div class="row-between no-margin">
      <h2 class="no-margin">Charge cognitive hebdo</h2>
      <span class="badge-green">${sessionsCount} / 3 sem.</span>
    </div>
    <div class="weekly-dots">
      ${labels
        .map(
          (l, i) => `
        <div class="week-day">
          <div class="week-dot ${daysDone[i] ? "done" : ""} ${i === todayIdx ? "today" : ""}">${daysDone[i] ? "✓" : ""}</div>
          <span>${l}</span>
        </div>
      `,
        )
        .join("")}
    </div>
    ${alertHtml}
  `;
}

/**
 * Rendu complet de l'onglet Routines (Pré-faites + Perso + Rappel Agenda .ics)
 */
export function renderRoutinesTab() {
  const root = $("routines-tab-content");
  root.innerHTML = "";

  // 1) Bouton créer routine perso
  const createBtn = document.createElement("button");
  createBtn.className = "btn-secondary";
  createBtn.textContent = "➕ Créer ma routine personnalisée";
  createBtn.addEventListener("click", openRoutineBuilder);
  root.appendChild(createBtn);

  // 2) Routines perso sauvegardées
  const custom = loadCustomRoutines();
  if (custom.length > 0) {
    const h = document.createElement("h2");
    h.textContent = "Mes routines perso";
    h.className = "no-margin";
    root.appendChild(h);
    custom.forEach((r) => root.appendChild(createRoutineCard(r, true)));
  }

  // 3) Routines cyclisme prêtes à l'emploi
  const hPreset = document.createElement("h2");
  hPreset.textContent = "Routines cyclisme (mains libres)";
  hPreset.className = "no-margin";
  root.appendChild(hPreset);
  PRESET_ROUTINES.forEach((r) => root.appendChild(createRoutineCard(r, false)));

  // 4) Rappel Agenda .ics (100% natif iOS & Android sans serveur)
  const icsCard = document.createElement("div");
  icsCard.className = "card stack-10";
  icsCard.innerHTML = `
    <h2 class="no-margin">🔔 Rappel Agenda (iOS / Android)</h2>
    <p class="muted-small">Crée un rappel récurrent natif dans ton calendrier avec le lien direct vers VeloReflex.</p>
    <div class="day-picker" id="ics-days"></div>
    <div class="grid-2" style="align-items:end;">
      <div>
        <label class="field-label" for="ics-time">Heure du rappel</label>
        <input type="time" id="ics-time" class="text-input" value="${icsTime}" />
      </div>
      <button class="btn-primary" id="btn-download-ics" style="min-height:44px;">📅 Créer .ics</button>
    </div>
  `;
  root.appendChild(icsCard);

  const dayDefs = [
    { code: "MO", lbl: "Lun" },
    { code: "TU", lbl: "Mar" },
    { code: "WE", lbl: "Mer" },
    { code: "TH", lbl: "Jeu" },
    { code: "FR", lbl: "Ven" },
    { code: "SA", lbl: "Sam" },
    { code: "SU", lbl: "Dim" },
  ];

  const daysWrap = $("ics-days");
  dayDefs.forEach((d) => {
    const b = document.createElement("button");
    b.className =
      "day-btn" + (selectedIcsDays.includes(d.code) ? " selected" : "");
    b.textContent = d.lbl;
    b.addEventListener("click", () => {
      if (selectedIcsDays.includes(d.code)) {
        selectedIcsDays = selectedIcsDays.filter((x) => x !== d.code);
      } else {
        selectedIcsDays.push(d.code);
      }
      b.classList.toggle("selected", selectedIcsDays.includes(d.code));
    });
    daysWrap.appendChild(b);
  });

  $("ics-time").addEventListener("change", (/** @type {Event} */ e) => {
    icsTime = /** @type {HTMLInputElement} */ (e.target).value || "18:30";
  });

  $("btn-download-ics").addEventListener("click", () => {
    if (selectedIcsDays.length === 0) {
      showToast("Sélectionne au moins un jour !");
      return;
    }
    downloadCalendarICS(
      selectedIcsDays,
      icsTime,
      "VeloReflex — Routine Cognitive",
    );
    showToast("Fichier calendrier (.ics) téléchargé !");
  });
}

/**
 * @param {any} routine
 * @param {boolean} isCustom
 */
function createRoutineCard(routine, isCustom) {
  const card = document.createElement("div");
  card.className = "routine-card";

  const summary = routine.blocks
    .map((/** @type {any} */ b) => {
      const name = MODE_META[b.mode]?.label.replace(/^\d+\.\s*/, "") || b.mode;
      const dur =
        b.goalValue >= 120
          ? `${Math.round(b.goalValue / 60)}min`
          : `${b.goalValue}s`;
      return `${b.sets > 1 ? `${b.sets}×` : ""}${dur} ${name}`;
    })
    .join(" → ");

  card.innerHTML = `
    <div class="routine-top">
      <div>
        <div class="routine-title">${routine.name}</div>
        <div class="routine-meta">${routine.durationLabel || `${routine.blocks.length} bloc(s)`} · ${routine.when || "Routine perso"}</div>
      </div>
      ${isCustom ? '<button class="btn-icon danger" data-del="1" title="Supprimer">✕</button>' : ""}
    </div>
    <div class="routine-steps">${summary}</div>
    <button class="btn-primary" data-run="1" style="min-height:42px; font-size:0.9rem;">▶ Lancer cette routine</button>
  `;

  card.querySelector("[data-run]")?.addEventListener("click", () => {
    if (launchRoutineCb) launchRoutineCb(routine);
  });

  card.querySelector("[data-del]")?.addEventListener("click", () => {
    deleteCustomRoutine(routine.id);
    showToast("Routine supprimée");
    renderRoutinesTab();
  });

  return card;
}

/* =========================================================================
   CRÉATEUR DE ROUTINE PERSO
   ========================================================================= */
export function initRoutineBuilder() {
  const select = $("rb-mode");
  select.innerHTML = Object.entries(MODE_META)
    .map(([k, m]) => `<option value="${k}">${m.label}</option>`)
    .join("");

  $("btn-close-builder").addEventListener("click", () =>
    $("modal-routine-builder").classList.add("hidden"),
  );

  $("btn-rb-add-block").addEventListener("click", () => {
    const mode = /** @type {HTMLSelectElement} */ ($("rb-mode")).value;
    const goalValue = parseInt(
      /** @type {HTMLSelectElement} */ ($("rb-dur")).value,
      10,
    );
    const sets = parseInt(
      /** @type {HTMLSelectElement} */ ($("rb-sets")).value,
      10,
    );
    const restSec = parseInt(
      /** @type {HTMLSelectElement} */ ($("rb-rest")).value,
      10,
    );
    const blockRestSec = parseInt(
      /** @type {HTMLSelectElement} */ ($("rb-block-rest")).value,
      10,
    );

    builderBlocks.push({
      mode,
      goalType: "time",
      goalValue,
      sets,
      restSec,
      blockRestSec,
      delayMode: mode === "bet" ? "course" : "instant",
    });
    renderBuilderBlocks();
  });

  $("btn-rb-save").addEventListener("click", () => {
    const name =
      /** @type {HTMLInputElement} */ ($("rb-name")).value.trim() ||
      "Ma Routine";
    if (builderBlocks.length === 0) {
      showToast("Ajoute au moins 1 bloc !");
      return;
    }
    const totalSec = builderBlocks.reduce(
      (acc, b) =>
        acc + b.goalValue * b.sets + b.restSec * Math.max(0, b.sets - 1),
      0,
    );
    saveCustomRoutine({
      id: `cust_${Date.now()}`,
      name,
      durationLabel: `~${Math.max(1, Math.round(totalSec / 60))} min`,
      when: "Routine personnalisée",
      blocks: [...builderBlocks],
    });
    $("modal-routine-builder").classList.add("hidden");
    showToast(`Routine « ${name} » enregistrée !`);
    renderRoutinesTab();
  });
}

export function openRoutineBuilder() {
  builderBlocks = [];
  /** @type {HTMLInputElement} */ ($("rb-name")).value = "";
  renderBuilderBlocks();
  $("modal-routine-builder").classList.remove("hidden");
}

function renderBuilderBlocks() {
  const wrap = $("rb-blocks-list");
  if (builderBlocks.length === 0) {
    wrap.innerHTML =
      '<div class="muted-small">Aucun bloc ajouté pour le moment.</div>';
    return;
  }
  wrap.innerHTML = "";
  builderBlocks.forEach((b, idx) => {
    const div = document.createElement("div");
    div.className = "rb-block-chip";
    const dur =
      b.goalValue >= 120
        ? `${Math.round(b.goalValue / 60)}min`
        : `${b.goalValue}s`;
    div.innerHTML = `<span><strong>${idx + 1}.</strong> ${MODE_META[b.mode].label} · ${b.sets}×${dur}</span>`;
    const del = document.createElement("button");
    del.className = "btn-icon danger";
    del.textContent = "✕";
    del.addEventListener("click", () => {
      builderBlocks.splice(idx, 1);
      renderBuilderBlocks();
    });
    div.appendChild(del);
    wrap.appendChild(div);
  });
}
