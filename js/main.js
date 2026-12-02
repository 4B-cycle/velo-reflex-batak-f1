import { $, $$, AppState, MODE_META, showToast, showView } from "./state.js";
import { AudioEngine, ContactlessSensor, WakeLockManager } from "./hardware.js";
import {
  broadcastGuests,
  cleanupPeer,
  configureNetworkHooks,
  connectAsGuest,
  flashSingleDevice,
  initHostPeer,
  kickGuest,
  syncAllGuestsConfig,
  syncGuestConfig,
} from "./network.js";
import { setHitHandler } from "./target-ui.js";
import {
  endSession,
  handleHostIncomingMessage,
  setResultsHandler,
  startSession,
} from "./engine.js";
import { exportSessionCSV, loadHistory } from "./storage.js";

/* =========================================================================
   1. RENDU DYNAMIQUE DES APPAREILS (NOM, CASES INDIVIDUELLES, FLASH, SUPPR)
   ========================================================================= */
function renderHostDevicesList() {
  const container = $("host-devices-list");
  container.innerHTML = "";

  const allDevices = [
    {
      ...AppState.hostDevice,
      isHost: true,
      active: AppState.config.includeHost,
    },
    ...Array.from(AppState.guests.values()).map((/** @type {any} */ g) => ({
      ...g,
      isHost: false,
      active: true,
    })),
  ];

  let totalTargets = 0;
  let activePhones = 0;
  allDevices.forEach((d) => {
    if (d.active) {
      totalTargets += d.zones;
      activePhones += 1;
    }
  });
  $("total-targets-badge").textContent =
    `${totalTargets} cible${totalTargets > 1 ? "s" : ""} (${activePhones} GSM)`;

  allDevices.forEach((dev) => {
    const row = document.createElement("div");
    row.className = "device-row" + (dev.active ? "" : " inactive-host");

    // Ligne du haut : pastille + nom modifiable + Flash + Supprimer
    const top = document.createElement("div");
    top.className = "device-row-top";

    const dot = document.createElement("span");
    dot.className = "device-dot";
    if (!dev.active) dot.style.background = "var(--text-muted)";
    top.appendChild(dot);

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "device-name-input";
    nameInput.value = dev.name;
    nameInput.maxLength = 18;
    nameInput.placeholder = "Nom du GSM";
    nameInput.addEventListener("change", () => {
      const val =
        nameInput.value.trim() || (dev.isHost ? "Hôte #1" : `Tél. #${dev.num}`);
      nameInput.value = val;
      if (dev.isHost) {
        AppState.hostDevice.name = val;
      } else {
        const g = AppState.guests.get(dev.id);
        if (g) {
          g.name = val;
          syncGuestConfig(g.id);
        }
      }
    });
    top.appendChild(nameInput);

    const flashBtn = document.createElement("button");
    flashBtn.className = "btn-icon";
    flashBtn.title = "Faire flasher cet appareil";
    flashBtn.textContent = "⚡";
    flashBtn.addEventListener("click", () => flashSingleDevice(dev.id));
    top.appendChild(flashBtn);

    if (!dev.isHost) {
      const kickBtn = document.createElement("button");
      kickBtn.className = "btn-icon danger";
      kickBtn.title = "Supprimer cet appareil";
      kickBtn.textContent = "✕";
      kickBtn.addEventListener("click", () => kickGuest(dev.id));
      top.appendChild(kickBtn);
    }

    row.appendChild(top);

    // Ligne du bas : choix du nombre de cases (1, 2, 4 ou 6) pour CET appareil
    if (dev.active) {
      const zRow = document.createElement("div");
      zRow.className = "device-zones-row";

      const zLbl = document.createElement("span");
      zLbl.className = "device-zones-label";
      zLbl.textContent = "Cases :";
      zRow.appendChild(zLbl);

      [1, 2, 4, 6].forEach((zCount) => {
        const btn = document.createElement("button");
        btn.className =
          "zone-mini-btn" + (dev.zones === zCount ? " selected" : "");
        btn.textContent = zCount === 1 ? "1 (Plein)" : `${zCount}`;
        btn.addEventListener("click", () => {
          if (dev.isHost) {
            AppState.hostDevice.zones = zCount;
          } else {
            const g = AppState.guests.get(dev.id);
            if (g) {
              g.zones = zCount;
              syncGuestConfig(g.id);
            }
          }
          renderHostDevicesList();
        });
        zRow.appendChild(btn);
      });

      row.appendChild(zRow);
    }

    container.appendChild(row);
  });
}

/* =========================================================================
   2. SÉLECTEUR DES 8 MODES & VISIBILITÉ DES OPTIONS
   ========================================================================= */
function buildModeSelector() {
  const grid = $("mode-selector");
  grid.innerHTML = "";

  Object.entries(MODE_META).forEach(([key, meta]) => {
    const btn = document.createElement("button");
    btn.className =
      "mode-option" + (AppState.config.mode === key ? " selected" : "");
    btn.dataset.mode = key;
    btn.innerHTML = `<strong>${meta.label}</strong><small>${meta.short}</small>`;
    btn.addEventListener("click", () => selectMode(key));
    grid.appendChild(btn);
  });

  updateModePanels();
}

/** @param {string} mode */
function selectMode(mode) {
  AppState.config.mode = mode;
  $$("#mode-selector .mode-option").forEach((b) =>
    b.classList.toggle("selected", b.dataset.mode === mode),
  );

  // Pré-réglage intelligent quand on sélectionne BET Long Z2
  if (mode === "bet") {
    setDurationSelection("time", 900); // 15 min par défaut
    setDelaySelection("course"); // 2-7s imprévisible
  } else if (AppState.config.delayMode === "course") {
    setDelaySelection("instant");
    if (AppState.config.goalValue >= 300) setDurationSelection("time", 45);
  }

  updateModePanels();
}

function updateModePanels() {
  const mode = AppState.config.mode;
  const meta = MODE_META[mode];

  $("mode-when-badge").textContent = meta.when;
  $("mode-tip-box").innerHTML =
    `<strong>Conseil :</strong> ${meta.tip}<br/><span style="opacity:0.85;"><strong>Placement :</strong> ${meta.standingTip}</span>`;

  $("nogo-speed-wrap").classList.toggle(
    "hidden",
    !["gonogo", "bet", "stroop"].includes(mode),
  );
  $("breach-wrap").classList.toggle("hidden", mode !== "breach");
  $("stroop-wrap").classList.toggle("hidden", mode !== "stroop");
  $("timeout-wrap").classList.toggle(
    "hidden",
    !["batak", "gonogo", "bet", "stroop"].includes(mode),
  );
  $("delay-wrap").classList.toggle(
    "hidden",
    ["simon", "breach"].includes(mode),
  );
  $("row-crash-alert").classList.toggle(
    "hidden",
    !["batak", "gonogo", "bet", "stroop"].includes(mode),
  );
}

/**
 * @param {string} type
 * @param {number} val
 */
function setDurationSelection(type, val) {
  AppState.config.goalType = type;
  AppState.config.goalValue = val;
  $$("#duration-pills .pill-btn, #long-duration-pills .pill-btn").forEach(
    (b) => {
      const match =
        b.dataset.type === type && parseInt(b.dataset.val || "0", 10) === val;
      b.classList.toggle("selected", match);
    },
  );
}

/** @param {string} delay */
function setDelaySelection(delay) {
  AppState.config.delayMode = delay;
  $$("#delay-pills .pill-btn").forEach((b) =>
    b.classList.toggle("selected", b.dataset.delay === delay),
  );
}

/* =========================================================================
   3. RENDU DES RÉSULTATS, DU GUIDE INTÉGRÉ ET DE L'HISTORIQUE
   ========================================================================= */
/**
 * @param {any} stats
 * @param {boolean} isHost
 */
function renderResultsView(stats, isHost) {
  $("res-mode-badge").textContent = stats.modeName;
  $("res-score").textContent = String(stats.score);
  $("res-errors").textContent = String(stats.errors);
  $("res-missed").textContent = String(stats.missed || 0);
  $("res-avg-rt").textContent = stats.avgRt > 0 ? `${stats.avgRt} ms` : "--";
  $("res-best-rt").textContent = stats.bestRt > 0 ? `${stats.bestRt} ms` : "--";
  $("res-pb-banner").classList.toggle("hidden", !stats.isPB);

  // Dérive cognitive
  if (stats.drift) {
    const sign = stats.drift.pct > 0 ? "+" : "";
    const color =
      stats.drift.pct > 10
        ? "var(--red)"
        : stats.drift.pct <= 0
          ? "var(--green)"
          : "var(--amber)";
    $("res-drift-text").innerHTML =
      `1re moitié : <strong>${stats.drift.avg1} ms</strong> → 2e moitié : <strong>${stats.drift.avg2} ms</strong> ` +
      `(<span style="color:${color};">${sign}${stats.drift.pct}%</span>)`;
  } else {
    $("res-drift-text").textContent =
      "Pas assez de touches valides (minimum 6) pour calculer la dérive.";
  }

  // Temps par appareil
  const devList = $("res-devices-list");
  devList.innerHTML = "";
  if (stats.perDevice && stats.perDevice.length > 0) {
    stats.perDevice.forEach((/** @type {any} */ d) => {
      const item = document.createElement("div");
      item.className = "device-stat-item";
      item.innerHTML = `<span><strong>${d.name}</strong> <small class="muted-small">(${d.hits} touches)</small></span><strong class="color-blue">${d.avgMs} ms</strong>`;
      devList.appendChild(item);
    });
  } else {
    devList.innerHTML =
      '<div class="muted-small">Aucune donnée enregistrée.</div>';
  }

  $("res-host-actions").classList.toggle("hidden", !isHost);
  $("res-guest-msg").classList.toggle("hidden", isHost);
  showView("view-results");
}

function openGuideModal() {
  const body = $("guide-content");
  body.innerHTML = `
    <div class="guide-item">
      <h3>🚲 Sur Home-Trainer (Zone 2)</h3>
      <p>Utilisez <strong>BET Long Z2</strong> (20 à 45 min, 2×/semaine max). Posez 1 ou 2 téléphones devant le cintre avec la caméra sans contact ou en grille 2–4 cases. Évitez de l'utiliser la veille d'une séance clé intense.</p>
    </div>
    <div class="guide-item">
      <h3>🧍 Debout (Post-séance — 10 à 12 min)</h3>
      <p>Écartez 2 à 4 GSM (60 cm à 1,2 m) sur un mur, des chaises ou un rack. Fixez un point neutre au centre, genoux souples, mains en garde au torse. Enchaînez <em>Batak → Go/No-Go → Vision Périphérique / Brèche</em>.</p>
    </div>
  `;

  Object.values(MODE_META).forEach((m) => {
    const item = document.createElement("div");
    item.className = "guide-item";
    item.innerHTML = `
      <h3>${m.label}</h3>
      <div class="guide-meta">Quand : ${m.when}</div>
      <p>${m.tip}</p>
      <p style="margin-top:4px; color:var(--text-muted); font-size:0.8rem;">${m.standingTip}</p>
    `;
    body.appendChild(item);
  });

  $("modal-guide").classList.remove("hidden");
}

function openHistoryModal() {
  const list = loadHistory();
  const body = $("history-content");
  body.innerHTML = "";

  if (list.length === 0) {
    body.innerHTML =
      '<p class="muted-text text-center">Aucune série enregistrée pour le moment.</p>';
  } else {
    list.forEach((/** @type {any} */ h) => {
      const dt = new Date(h.dateIso);
      const dateStr = dt.toLocaleDateString("fr-BE", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      const driftStr = h.drift
        ? ` · Dérive ${h.drift.pct > 0 ? "+" : ""}${h.drift.pct}%`
        : "";

      const item = document.createElement("div");
      item.className = "history-item";
      item.innerHTML = `
        <div class="history-top">
          <span>${h.modeName}</span>
          <span class="color-green">${h.score} pts</span>
        </div>
        <div class="history-sub">${dateStr} · Moy ${h.avgRt || "--"} ms · Best ${h.bestRt || "--"} ms · ${h.errors} err${driftStr}</div>
      `;
      body.appendChild(item);
    });
  }

  $("modal-history").classList.remove("hidden");
}

/* =========================================================================
   4. CONNEXION DES MODULES & ÉVÉNEMENTS UI
   ========================================================================= */
configureNetworkHooks({
  onPeersChanged: renderHostDevicesList,
  onHostMessage: handleHostIncomingMessage,
  onGuestEnd: (/** @type {any} */ stats) => renderResultsView(stats, false),
});

setHitHandler((payload) => {
  if (
    AppState.role === "guest" &&
    AppState.hostConn &&
    AppState.hostConn.open
  ) {
    AppState.hostConn.send(payload);
  } else if (AppState.role === "host") {
    handleHostIncomingMessage("host", payload);
  }
});

setResultsHandler((stats, isHost) => renderResultsView(stats, isHost));

// Modales
$("btn-open-guide-home").addEventListener("click", openGuideModal);
$("btn-open-guide-lobby").addEventListener("click", openGuideModal);
$("btn-close-guide").addEventListener("click", () =>
  $("modal-guide").classList.add("hidden"),
);

$("btn-open-history-home").addEventListener("click", openHistoryModal);
$("btn-open-history-res").addEventListener("click", openHistoryModal);
$("btn-close-history").addEventListener("click", () =>
  $("modal-history").classList.add("hidden"),
);

// Plein écran
$("btn-fullscreen").addEventListener("click", () => {
  if (!document.fullscreenElement)
    document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
});

// Accueil
$("btn-role-host").addEventListener("click", () => {
  AudioEngine.init();
  WakeLockManager.acquire();
  AppState.hostDevice.zones = 1;
  initHostPeer();
  renderHostDevicesList();
  showView("view-host-lobby");
});

$("btn-role-guest").addEventListener("click", () => {
  AudioEngine.init();
  $("input-code").value = "";
  $("join-status").textContent = "";
  showView("view-join");
  setTimeout(() => $("input-code").focus(), 150);
});

$("btn-role-solo-quick").addEventListener("click", () => {
  AudioEngine.init();
  WakeLockManager.acquire();
  cleanupPeer();
  AppState.role = "host";
  AppState.config.includeHost = true;
  AppState.hostDevice.zones = 6;
  /** @type {HTMLInputElement} */ ($("chk-include-host")).checked = true;
  $("host-code-display").textContent = "SOLO";
  $("host-peer-status").textContent = "Hors-ligne prêt";
  $("host-peer-status").style.color = "var(--green)";
  renderHostDevicesList();
  showView("view-host-lobby");
});

// Invité
$("btn-join-back").addEventListener("click", () => showView("view-home"));
$("btn-connect-guest").addEventListener("click", () => {
  AudioEngine.init();
  const code = $("input-code").value.trim();
  if (!/^\d{4}$/.test(code)) {
    $("join-status").textContent =
      "Veuillez entrer un code valide à 4 chiffres.";
    return;
  }
  connectAsGuest(code);
});

$("btn-guest-disconnect").addEventListener("click", () => {
  AppState.role = null;
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  showView("view-home");
});

// Hôte header
$("btn-host-home").addEventListener("click", () => {
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  showView("view-home");
});

$("btn-copy-code").addEventListener("click", () => {
  if (!AppState.sessionCode) return;
  navigator.clipboard?.writeText(AppState.sessionCode);
  showToast(`Code ${AppState.sessionCode} copié !`);
});

$("btn-test-flash").addEventListener("click", () => {
  AudioEngine.init();
  if (AppState.guests.size === 0) {
    showToast("Aucun autre GSM connecté.");
    return;
  }
  AppState.guests.forEach((/** @type {any} */ g) => flashSingleDevice(g.id));
});

// Pills de configuration
$$("#duration-pills .pill-btn, #long-duration-pills .pill-btn").forEach(
  (btn) => {
    btn.addEventListener("click", () => {
      setDurationSelection(
        btn.dataset.type || "time",
        parseInt(btn.dataset.val || "45", 10),
      );
    });
  },
);

$$("#sets-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const sets = parseInt(btn.dataset.sets || "1", 10);
    AppState.config.sets = sets;
    $$("#sets-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
    $("rest-wrap").classList.toggle("hidden", sets <= 1);
  });
});

$$("#rest-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.restSec = parseInt(btn.dataset.rest || "20", 10);
    $$("#rest-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
  });
});

$$("#delay-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () =>
    setDelaySelection(btn.dataset.delay || "instant"),
  );
});

$$("#nogo-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.noGoMs = parseInt(btn.dataset.ms || "1100", 10);
    $$("#nogo-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
  });
});

$$("#breach-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.breachMs = parseInt(btn.dataset.ms || "950", 10);
    $$("#breach-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
  });
});

$$("#stroop-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.stroopRule = btn.dataset.rule || "color";
    $$("#stroop-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
  });
});

$$("#timeout-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.timeoutMs = parseInt(btn.dataset.ms || "0", 10);
    $$("#timeout-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
  });
});

// Interrupteurs
$("chk-crash").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.crashAlert = /** @type {HTMLInputElement} */ (
    e.target
  ).checked;
});

$("chk-include-host").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.includeHost = /** @type {HTMLInputElement} */ (
    e.target
  ).checked;
  renderHostDevicesList();
});

$("chk-contactless").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.contactless = /** @type {HTMLInputElement} */ (
    e.target
  ).checked;
  syncAllGuestsConfig();
  if (AppState.config.contactless)
    showToast("Caméra sans contact activée sur les GSM en 1 case");
});

$("chk-sensory").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.sensory = /** @type {HTMLInputElement} */ (e.target).checked;
  syncAllGuestsConfig();
});

// Contrôles de série
$("btn-start-session").addEventListener("click", () => startSession());
$("btn-target-stop").addEventListener(
  "pointerdown",
  (/** @type {PointerEvent} */ e) => {
    e.stopPropagation();
    endSession();
  },
);
$("btn-dash-stop").addEventListener("click", () => endSession());

$("btn-replay").addEventListener("click", () => startSession());
$("btn-export-csv").addEventListener("click", () =>
  exportSessionCSV(AppState.lastCompletedSession),
);
$("btn-back-lobby").addEventListener("click", () => {
  broadcastGuests({ type: "LOBBY" });
  showView("view-host-lobby");
});

// Initialisation
buildModeSelector();
renderHostDevicesList();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
