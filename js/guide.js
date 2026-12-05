import { $, $$, MODE_META, showToast } from './state.js';
import { getModeDiagramSVG, getSetupDiagramSVG } from './mode-diagrams.js';

/** @type {((preset: any) => void) | null} */
let applyPresetCb = null;

/** @param {(preset: any) => void} cb */
export function setGuidePresetHandler(cb) {
  applyPresetCb = cb;
}

/** @param {string} tab */
function renderGuideTab(tab) {
  $$('#guide-tabs .seg-tab').forEach((b) =>
    b.classList.toggle('active', b.dataset.gtab === tab)
  );
  const body = $('guide-content');
  body.innerHTML = '';

  if (tab === 'ht') {
    body.innerHTML = `
      <div class="guide-card">
        <h3>🚲 Home-Trainer (Endurance Mentale BET Z2)</h3>
        ${getSetupDiagramSVG('ht')}
        <ul class="guide-bullets">
          <li><strong>Pourquoi 1 seul GSM en Z2 ?</strong> Le BET travaille la vigilance soutenue face à la monotonie, pas le balayage spatial. Un écran bien centré devant le cintre évite de tourner le cou pendant 20–30 min.</li>
          <li><strong>Effet concret en course :</strong> solliciter le cortex préfrontal à watts stables habitue ton cerveau à encaisser la fatigue mentale et fait baisser ta perception d'effort (RPE) dans la dernière heure.</li>
          <li><strong>3 modes clés sur rouleaux :</strong> <em>BET Long Z2</em> (vigilance), <em>Mémoire Live N-Back</em> (protocole scientifique BET) et <em>Radio DS</em> (double-tâche oreillette).</li>
          <li><strong>Dosage :</strong> 15 à 30 min max, 1 à 2 fois/semaine, avec <strong>🌙 Luminosité douce</strong> activée. Jamais la veille d'une course.</li>
        </ul>
        <div class="pill-grid-3" style="margin-top:6px;">
          <button class="btn-primary" id="btn-g-bet" style="min-height:40px; font-size:0.8rem;">⚡ BET Z2</button>
          <button class="btn-secondary" id="btn-g-nback" style="min-height:40px; font-size:0.8rem;">🧠 N-Back</button>
          <button class="btn-secondary" id="btn-g-radio" style="min-height:40px; font-size:0.8rem;">📻 Radio DS</button>
        </div>
      </div>

      <div class="guide-card">
        <h3>📅 Semaine type (3–4 séances max)</h3>
        <ul class="guide-bullets">
          <li><strong>Mardi (HT Z2) :</strong> BET Long Z2 ou N-Back (15–20 min).</li>
          <li><strong>Mercredi (Post-vélo) :</strong> Batak + Go/No-Go debout (8–10 min).</li>
          <li><strong>Jeudi (HT Z2) :</strong> Double-Tâche Radio DS (15 min).</li>
          <li><strong>Samedi (Veille course) :</strong> Repos mental total.</li>
          <li><strong>Dimanche (Course) :</strong> Échauffement Progressif 4 min (30–60 min avant départ).</li>
        </ul>
      </div>
    `;
    $('btn-g-bet').addEventListener('click', () =>
      applyAndClose(MODE_META.bet.preset, 'BET Long Z2 configuré !')
    );
    $('btn-g-nback').addEventListener('click', () =>
      applyAndClose(MODE_META.nback.preset, 'Mémoire Live N-Back configuré !')
    );
    $('btn-g-radio').addEventListener('click', () =>
      applyAndClose(MODE_META.radiods.preset, 'Double-Tâche Radio DS configuré !')
    );
  } else if (tab === 'stand') {
    body.innerHTML = `
      <div class="guide-card">
        <h3>🧍 Mur Batak Multi-GSM (Sans percer le mur)</h3>
        ${getSetupDiagramSVG('wall')}
        <ul class="guide-bullets">
          <li><strong>Fixation facile :</strong> sangles vélo en silicone sur les montants d'un rack ou d'une étagère, ou bandes Velcro amovibles sur de vieilles coques.</li>
          <li><strong>Alternative zéro choc :</strong> utilise le <strong>Mode Sans Contact</strong> (1 case plein écran par GSM posé sur une étagère) pour déclencher en passant la main devant la caméra.</li>
          <li><strong>Hauteur & yeux :</strong> place les GSM entre le haut du torse et la hauteur des yeux (évite de baisser la tête). En Turbo, prends <strong>45–60 s de pause</strong> en regardant au loin entre les séries.</li>
          <li><strong>Latence minimale :</strong> active <strong>🚀 Mode Perf</strong> + <strong>⚡ Turbo 0ms</strong>.</li>
        </ul>
        <div class="grid-2" style="margin-top:6px;">
          <button class="btn-primary" id="btn-g-flow" style="min-height:40px; font-size:0.82rem;">⚡ Flux Continu</button>
          <button class="btn-secondary" id="btn-g-seq" style="min-height:40px; font-size:0.82rem;">👀 Balayage 1→2→3</button>
        </div>
      </div>

      <div class="guide-card">
        <h3>🎯 Solo 1 GSM (6 cases) & Avant-course</h3>
        ${getSetupDiagramSVG('solo')}
        <p class="muted-small">100 % hors-ligne : idéal avant une course (<em>Mode 0 · Échauffement 4 min</em>) ou pour le <em>Test Étalon 3 min</em>.</p>
        <button class="btn-secondary" id="btn-g-warm" style="margin-top:4px;">⚡ Appliquer Mode Échauffement</button>
      </div>
    `;
    $('btn-g-flow').addEventListener('click', () =>
      applyAndClose(MODE_META.batak_flow.preset, 'Batak Flux Continu configuré !')
    );
    $('btn-g-seq').addEventListener('click', () =>
      applyAndClose(MODE_META.sequence.preset, 'Balayage 1→2→3 configuré !')
    );
    $('btn-g-warm').addEventListener('click', () =>
      applyAndClose(MODE_META.warmup.preset, 'Mode Échauffement configuré !')
    );
  } else {
    Object.entries(MODE_META).forEach(([key, m]) => {
      const det = document.createElement('details');
      det.className = 'guide-acc';
      det.innerHTML = `
        <summary>
          <span>${m.label}</span>
          <span class="badge-blue">${m.when}</span>
        </summary>
        <div class="acc-body">
          ${getModeDiagramSVG(key)}
          <div class="mode-meta-pills">
            <span class="mode-meta-pill">📱 ${m.setup}</span>
            <span class="mode-meta-pill">🕒 ${m.when}</span>
          </div>
          <p><strong>Développe :</strong> ${m.develops}</p>
          <p class="muted-small">${m.tip}</p>
          <div class="muted-small">
            <strong>N1 :</strong> ${m.levels[0]}<br/>
            <strong>N2 :</strong> ${m.levels[1]}<br/>
            <strong>N3 :</strong> ${m.levels[2]}
          </div>
          <button class="btn-secondary" data-apply="${key}">⚡ Appliquer ce mode</button>
        </div>
      `;
      det
        .querySelector('button')
        ?.addEventListener('click', () =>
          applyAndClose(m.preset, `${m.label} appliqué !`)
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
  $('modal-guide').classList.add('hidden');
  if (applyPresetCb) applyPresetCb(preset);
  showToast(msg);
}

export function initGuideBindings() {
  $$('#guide-tabs .seg-tab').forEach((btn) => {
    btn.addEventListener('click', () =>
      renderGuideTab(btn.dataset.gtab || 'ht')
    );
  });
}

export function openGuideModal() {
  renderGuideTab('ht');
  $('modal-guide').classList.remove('hidden');
}