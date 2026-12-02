import { $, $$, MODE_META, showToast } from "./state.js";

/** @type {((preset: any) => void) | null} */
let applyPresetCb = null;

/** @param {(preset: any) => void} cb */
export function setGuidePresetHandler(cb) {
  applyPresetCb = cb;
}

/** @param {string} tab */
function renderGuideTab(tab) {
  $$("#guide-tabs .seg-tab").forEach((b) =>
    b.classList.toggle("active", b.dataset.gtab === tab),
  );
  const body = $("guide-content");
  body.innerHTML = "";

  if (tab === "ht") {
    body.innerHTML = `
      <div class="guide-card">
        <h3>🚲 Pourquoi en Zone 2 (Home-Trainer) ?</h3>
        <ul class="guide-bullets">
          <li><strong>Effet BET :</strong> habitue le cerveau à la fatigue centrale et réduit la perception de l'effort (RPE) en fin de course.</li>
          <li><strong>Dosage idéal :</strong> 20 à 45 min, <strong>2× par semaine max</strong>. Évitez la veille d'une séance clé intense ou d'une course.</li>
          <li><strong>Installation :</strong> 1 ou 2 GSM devant le cintre avec <em>Sans Contact</em> activé, ou 1 GSM en 4–6 cases.</li>
          <li><strong>Bouton ⏸ Pause :</strong> disponible en haut à droite pour boire ou régler le ventilateur sans perdre la série.</li>
        </ul>
        <button class="btn-primary" id="btn-guide-apply-z2" style="margin-top:6px;">⚡ Appliquer réglage BET Z2 (20 min)</button>
      </div>
    `;
    $("btn-guide-apply-z2").addEventListener("click", () => {
      applyAndClose(
        MODE_META.bet.preset,
        "Réglage BET Long Z2 (20 min) appliqué !",
      );
    });
  } else if (tab === "stand") {
    body.innerHTML = `
      <div class="guide-card">
        <h3>🧍 Comment s'installer debout ?</h3>
        <ul class="guide-bullets">
          <li><strong>Placement :</strong> écartez 2 à 4 GSM de <strong>60 cm à 1,20 m</strong> (mur avec Patafix/velcro, rack de muscu ou table large).</li>
          <li><strong>Avec 2 GSM seulement :</strong> mettez 2 ou 4 cases sur chaque téléphone dans l'onglet <em>GSM</em>.</li>
          <li><strong>Posture :</strong> à longueur de bras tendu, genoux souples, mains en garde au torse. Fixez un point neutre au centre.</li>
          <li><strong>Quand :</strong> 10–12 min juste après une sortie vélo pour travailler la lucidité sous fatigue résiduelle.</li>
        </ul>
      </div>
      <div class="guide-card">
        <h3>⏱️ Enchaînement type (12 min)</h3>
        <ul class="guide-bullets">
          <li>2×45s Batak Classique (échauffement)</li>
          <li>3×45s Go / No-Go + Alarme Chute (filtrage peloton)</li>
          <li>2×45s Vision Périphérique + 2×45s Ouverture de brèche</li>
        </ul>
        <p class="muted-small">Astuce : lancez directement la routine <strong>« Post-Séance Debout »</strong> dans l'onglet <em>🔁 Routines</em> pour tout enchaîner en mains libres.</p>
      </div>
    `;
  } else {
    Object.entries(MODE_META).forEach(([key, m]) => {
      const det = document.createElement("details");
      det.className = "guide-acc";
      det.innerHTML = `
        <summary>
          <span>${m.label}</span>
          <span class="badge-blue">${m.when}</span>
        </summary>
        <div class="acc-body">
          <p>${m.tip}</p>
          <p class="muted-small"><strong>Placement :</strong> ${m.standingTip}</p>
          <button class="btn-secondary" data-apply="${key}">⚡ Appliquer ce réglage</button>
        </div>
      `;
      const btn = det.querySelector("button");
      btn?.addEventListener("click", () =>
        applyAndClose(m.preset, `${m.label} configuré !`),
      );
      body.appendChild(det);
    });
  }
}

/**
 * @param {any} preset
 * @param {string} msg
 */
function applyAndClose(preset, msg) {
  $("modal-guide").classList.add("hidden");
  if (applyPresetCb) applyPresetCb(preset);
  showToast(msg);
}

export function initGuideBindings() {
  $$("#guide-tabs .seg-tab").forEach((btn) => {
    btn.addEventListener("click", () =>
      renderGuideTab(btn.dataset.gtab || "ht"),
    );
  });
}

export function openGuideModal() {
  renderGuideTab("ht");
  $("modal-guide").classList.remove("hidden");
}
