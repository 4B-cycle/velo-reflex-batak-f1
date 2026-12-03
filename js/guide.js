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
        <h3>🚲 Pourquoi les temps morts (2–7s) en Zone 2 ?</h3>
        <ul class="guide-bullets">
          <li><strong>Vigilance soutenue :</strong> rester prêt pendant un vide imprévisible sollicite le cortex préfrontal — la zone qui régule ta perception de l'effort (RPE).</li>
          <li><strong>Effet concret :</strong> après 4–6 semaines, à watts égaux dans la dernière heure, l'effort paraît moins dur mentalement.</li>
          <li><strong>Dosage :</strong> 20–35 min en Z2 (<em>BET Long Z2</em> ou <em>Radio DS</em>). Évite la veille d'une course ou d'une séance clé PMA/seuil.</li>
          <li><strong>Confort :</strong> utilise le bouton <strong>⏸ Pause</strong> si tu dois boire ou ajuster le ventilateur.</li>
        </ul>
        <div class="grid-2" style="margin-top:6px;">
          <button class="btn-primary" id="btn-g-bet" style="min-height:40px; font-size:0.84rem;">⚡ BET Z2</button>
          <button class="btn-secondary" id="btn-g-radio" style="min-height:40px; font-size:0.84rem;">📻 Radio DS</button>
        </div>
      </div>
    `;
    $("btn-g-bet").addEventListener("click", () =>
      applyAndClose(MODE_META.bet.preset, "BET Long Z2 configuré !"),
    );
    $("btn-g-radio").addEventListener("click", () =>
      applyAndClose(
        MODE_META.radiods.preset,
        "Double-Tâche Radio DS configuré !",
      ),
    );
  } else if (tab === "stand") {
    body.innerHTML = `
      <div class="guide-card">
        <h3>🧍 Utilisation debout (Post-séance)</h3>
        <ul class="guide-bullets">
          <li><strong>Installation :</strong> écarte 2 à 4 GSM de <strong>60 cm à 1,20 m</strong> (mur avec Patafix/velcro, rack ou table large).</li>
          <li><strong>Avec 2 GSM :</strong> mets 2 ou 4 cases sur chaque téléphone dans l'onglet <em>📱 GSM</em>.</li>
          <li><strong>Posture :</strong> à longueur de bras, genoux souples, mains au torse, regard fixé au centre.</li>
          <li><strong>Progression :</strong> dès que tu dépasses <strong>90% de réussite</strong>, passe au Niveau supérieur (N1 → N2 → N3).</li>
        </ul>
      </div>
      <div class="guide-card">
        <h3>🏁 Avant une course</h3>
        <p class="muted-small">Utilise uniquement le <strong>Mode 0 · Échauffement (4 min)</strong> pour réveiller les réflexes sans fatiguer le système nerveux.</p>
        <button class="btn-secondary" id="btn-g-warm" style="margin-top:4px;">⚡ Appliquer Mode Échauffement</button>
      </div>
    `;
    $("btn-g-warm").addEventListener("click", () =>
      applyAndClose(MODE_META.warmup.preset, "Mode Échauffement configuré !"),
    );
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
          <div class="muted-small">
            <strong>N1 :</strong> ${m.levels[0]}<br/>
            <strong>N2 :</strong> ${m.levels[1]}<br/>
            <strong>N3 :</strong> ${m.levels[2]}
          </div>
          <button class="btn-secondary" data-apply="${key}">⚡ Appliquer ce mode</button>
        </div>
      `;
      det
        .querySelector("button")
        ?.addEventListener("click", () =>
          applyAndClose(m.preset, `${m.label} appliqué !`),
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
