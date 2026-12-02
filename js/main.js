import {
  $,
  $$,
  AppState,
  MODE_META,
  formatClock,
  getOrderedDevices,
  moveDeviceOrder,
  showToast,
  showView,
} from "./state.js";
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
  startRoutine,
  startSession,
  togglePauseSession,
} from "./engine.js";
import { exportSessionCSV, loadHistory, updateSessionMeta } from "./storage.js";
import {
  initGuideBindings,
  openGuideModal,
  setGuidePresetHandler,
} from "./guide.js";
import {
  initRoutineBuilder,
  renderRoutinesTab,
  renderWeeklyWidget,
  setRoutineLaunchHandler,
} from "./routines.js";

/* =========================================================================
   1. NAVIGATION PAR ONGLETS DU SALON HÔTE (MOBILE-FIRST)
   ========================================================================= */
/** @param {string} tabName */
function switchLobbyTab(tabName) {
  $$("#lobby-tabs .lobby-tab").forEach((t) =>
    t.classList.toggle("active", t.dataset.tab === tabName),
  );
  $$(".lobby-body .tab-panel").forEach((p) =>
    p.classList.toggle("active", p.id === `tab-panel-${tabName}`),
  );
  if (tabName === "routines") renderRoutinesTab();
}

function updateFooterSummary() {
  const cfg = AppState.config;
  const devices = getOrderedDevices().filter((d) => d.active);
  const totalTargets = devices.reduce((acc, d) => acc + d.zones, 0);
  const goalStr =
    cfg.goalType === "time"
      ? formatClock(cfg.goalValue)
      : `${cfg.goalValue} cibles`;
  const setsStr = cfg.sets > 1 ? `${cfg.sets}×` : "";
  const modeShort = MODE_META[cfg.mode].label.replace(/^\d+\.\s*/, "");

  $("footer-summary").textContent =
    `${modeShort} · ${setsStr}${goalStr} · ${totalTargets} cible${totalTargets > 1 ? "s" : ""}`;
  $("tab-gsm-count").textContent = String(devices.length);
  $("total-targets-badge").textContent =
    `${totalTargets} cible${totalTargets > 1 ? "s" : ""} (${devices.length} GSM)`;
}

/* =========================================================================
   2. LISTE DES APPAREILS (NOM, ORDRE ↑/↓, FLASH, SUPPR, CASES 1/2/4/6)
   ========================================================================= */
function renderHostDevicesList() {
  const container = $("host-devices-list");
  container.innerHTML = "";

  const allDevices = getOrderedDevices();

  allDevices.forEach((dev, idx) => {
    const row = document.createElement("div");
    row.className = "device-row" + (dev.active ? "" : " inactive-host");

    const top = document.createElement("div");
    top.className = "device-row-top";

    const orderBadge = document.createElement("span");
    orderBadge.className = "device-order-badge";
    orderBadge.textContent = `#${idx + 1}`;
    top.appendChild(orderBadge);

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "device-name-input";
    nameInput.value = dev.name;
    nameInput.maxLength = 18;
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

    // Boutons d'ordre ↑ / ↓ (utile pour Miroir ← →)
    if (allDevices.length > 1) {
      const upBtn = document.createElement("button");
      upBtn.className = "btn-icon";
      upBtn.textContent = "↑";
      upBtn.disabled = idx === 0;
      upBtn.addEventListener("click", () => {
        moveDeviceOrder(dev.id, -1);
        renderHostDevicesList();
      });
      top.appendChild(upBtn);

      const downBtn = document.createElement("button");
      downBtn.className = "btn-icon";
      downBtn.textContent = "↓";
      downBtn.disabled = idx === allDevices.length - 1;
      downBtn.addEventListener("click", () => {
        moveDeviceOrder(dev.id, 1);
        renderHostDevicesList();
      });
      top.appendChild(downBtn);
    }

    const flashBtn = document.createElement("button");
    flashBtn.className = "btn-icon";
    flashBtn.textContent = "⚡";
    flashBtn.title = "Identifier";
    flashBtn.addEventListener("click", () => flashSingleDevice(dev.id));
    top.appendChild(flashBtn);

    if (!dev.isHost) {
      const kickBtn = document.createElement("button");
      kickBtn.className = "btn-icon danger";
      kickBtn.textContent = "✕";
      kickBtn.title = "Supprimer";
      kickBtn.addEventListener("click", () => kickGuest(dev.id));
      top.appendChild(kickBtn);
    }

    row.appendChild(top);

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
        btn.textContent = zCount === 1 ? "1 Plein" : `${zCount}`;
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

  updateFooterSummary();
}

/* =========================================================================
   3. MODES, OPTIONS & APPLICATION DE PRÉ-RÉGLAGES DEPUIS LE GUIDE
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

  syncAllConfigControls();
}

/** @param {string} mode */
function selectMode(mode) {
  AppState.config.mode = mode;
  if (mode === "bet") {
    AppState.config.goalType = "time";
    AppState.config.goalValue = 900;
    AppState.config.delayMode = "course";
  } else if (AppState.config.delayMode === "course") {
    AppState.config.delayMode = "instant";
    if (AppState.config.goalValue >= 300) AppState.config.goalValue = 45;
  }
  syncAllConfigControls();
}

/**
 * Applique un preset (depuis le Guide) et ouvre le salon Hôte
 * @param {any} preset
 */
function applyPresetConfig(preset) {
  Object.assign(AppState.config, preset);
  if (AppState.role !== "host") {
    AudioEngine.init();
    WakeLockManager.acquire();
    initHostPeer();
  }
  syncAllConfigControls();
  renderHostDevicesList();
  switchLobbyTab("mode");
  showView("view-host-lobby");
}

function syncAllConfigControls() {
  const cfg = AppState.config;
  const meta = MODE_META[cfg.mode];

  $$("#mode-selector .mode-option").forEach((b) =>
    b.classList.toggle("selected", b.dataset.mode === cfg.mode),
  );
  $("mode-when-badge").textContent = meta.when;
  $("mode-tip-box").innerHTML =
    `<strong>Conseil :</strong> ${meta.tip}<br/><span style="opacity:0.85;">${meta.standingTip}</span>`;

  $$("#duration-pills .pill-btn, #long-duration-pills .pill-btn").forEach(
    (b) => {
      b.classList.toggle(
        "selected",
        b.dataset.type === cfg.goalType &&
          parseInt(b.dataset.val || "0", 10) === cfg.goalValue,
      );
    },
  );
  $$("#sets-pills .pill-btn").forEach((b) =>
    b.classList.toggle(
      "selected",
      parseInt(b.dataset.sets || "1", 10) === cfg.sets,
    ),
  );
  $("rest-wrap").classList.toggle("hidden", cfg.sets <= 1);
  $$("#rest-pills .pill-btn").forEach((b) =>
    b.classList.toggle(
      "selected",
      parseInt(b.dataset.rest || "20", 10) === cfg.restSec,
    ),
  );
  $$("#delay-pills .pill-btn").forEach((b) =>
    b.classList.toggle("selected", b.dataset.delay === cfg.delayMode),
  );
  $$("#nogo-pills .pill-btn").forEach((b) =>
    b.classList.toggle(
      "selected",
      parseInt(b.dataset.ms || "1100", 10) === cfg.noGoMs,
    ),
  );
  $$("#breach-pills .pill-btn").forEach((b) =>
    b.classList.toggle(
      "selected",
      parseInt(b.dataset.ms || "950", 10) === cfg.breachMs,
    ),
  );
  $$("#stroop-pills .pill-btn").forEach((b) =>
    b.classList.toggle("selected", b.dataset.rule === cfg.stroopRule),
  );
  $$("#timeout-pills .pill-btn").forEach((b) =>
    b.classList.toggle(
      "selected",
      parseInt(b.dataset.ms || "0", 10) === cfg.timeoutMs,
    ),
  );

  /** @type {HTMLInputElement} */ ($("chk-autoscale")).checked =
    !!cfg.autoScale;
  /** @type {HTMLInputElement} */ ($("chk-crash")).checked = !!cfg.crashAlert;
  /** @type {HTMLInputElement} */ ($("chk-include-host")).checked =
    !!cfg.includeHost;
  /** @type {HTMLInputElement} */ ($("chk-contactless")).checked =
    !!cfg.contactless;
  /** @type {HTMLInputElement} */ ($("chk-sensory")).checked = !!cfg.sensory;

  $("nogo-speed-wrap").classList.toggle(
    "hidden",
    !["gonogo", "bet", "stroop"].includes(cfg.mode),
  );
  $("breach-wrap").classList.toggle("hidden", cfg.mode !== "breach");
  $("stroop-wrap").classList.toggle("hidden", cfg.mode !== "stroop");
  $("timeout-wrap").classList.toggle(
    "hidden",
    !["batak", "gonogo", "bet", "stroop"].includes(cfg.mode),
  );
  $("delay-wrap").classList.toggle(
    "hidden",
    ["simon", "breach"].includes(cfg.mode),
  );
  $("row-crash-alert").classList.toggle(
    "hidden",
    !["batak", "gonogo", "bet", "stroop"].includes(cfg.mode),
  );
  $("row-autoscale").classList.toggle(
    "hidden",
    !["gonogo", "bet", "stroop", "breach"].includes(cfg.mode),
  );

  updateFooterSummary();
}

/* =========================================================================
   4. RÉSULTATS (CONTEXTE, RPE) & HISTORIQUE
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

  // Reset visuel des boutons Contexte & RPE
  $$("#res-context-pills .pill-btn, #res-rpe-pills .pill-btn").forEach((b) =>
    b.classList.remove("selected"),
  );
  $("res-meta-card").classList.toggle("hidden", !isHost);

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
      "Minimum 6 touches valides requis pour mesurer la dérive.";
  }

  const devList = $("res-devices-list");
  devList.innerHTML = "";
  if (stats.perDevice && stats.perDevice.length > 0) {
    stats.perDevice.forEach((/** @type {any} */ d) => {
      const item = document.createElement("div");
      item.className = "device-stat-item";
      item.innerHTML = `<span><strong>${d.name}</strong> <small class="muted-small">(${d.hits})</small></span><strong class="color-blue">${d.avgMs} ms</strong>`;
      devList.appendChild(item);
    });
  } else {
    devList.innerHTML =
      '<div class="muted-small">Aucune touche enregistrée.</div>';
  }

  $("res-host-actions").classList.toggle("hidden", !isHost);
  $("res-guest-msg").classList.toggle("hidden", isHost);
  renderWeeklyWidget($("home-weekly-widget"));
  showView("view-results");
}

function openHistoryModal() {
  const list = loadHistory();
  const body = $("history-content");
  body.innerHTML = "";

  if (list.length === 0) {
    body.innerHTML =
      '<p class="muted-text text-center">Aucune série enregistrée.</p>';
  } else {
    list.forEach((/** @type {any} */ h) => {
      const dt = new Date(h.dateIso);
      const dateStr = dt.toLocaleDateString("fr-BE", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      const metaTag = [h.context, h.rpe ? `RPE ${h.rpe}/5` : ""]
        .filter(Boolean)
        .join(" · ");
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
        ${metaTag ? `<div class="history-sub" style="color:var(--blue); margin-top:2px;">${metaTag}</div>` : ""}
      `;
      body.appendChild(item);
    });
  }

  $("modal-history").classList.remove("hidden");
}

/* =========================================================================
   5. CONNEXION DES MODULES & ÉVÉNEMENTS UI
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
setGuidePresetHandler((preset) => applyPresetConfig(preset));
setRoutineLaunchHandler((routine) => startRoutine(routine));

// Onglets Salon Hôte
$$("#lobby-tabs .lobby-tab").forEach((btn) => {
  btn.addEventListener("click", () =>
    switchLobbyTab(btn.dataset.tab || "mode"),
  );
});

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
  switchLobbyTab("mode");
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
  $("host-code-display").textContent = "SOLO";
  $("host-code-header").textContent = "SOLO";
  $("host-peer-status").textContent = "Hors-ligne prêt";
  $("host-peer-status").style.color = "var(--green)";
  syncAllConfigControls();
  renderHostDevicesList();
  switchLobbyTab("mode");
  showView("view-host-lobby");
});

// Invité
$("btn-join-back").addEventListener("click", () => {
  renderWeeklyWidget($("home-weekly-widget"));
  showView("view-home");
});
$("btn-connect-guest").addEventListener("click", () => {
  AudioEngine.init();
  const code = $("input-code").value.trim();
  if (!/^\d{4}$/.test(code)) {
    $("join-status").textContent = "Entrez un code valide à 4 chiffres.";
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

// Hôte header & actions
$("btn-host-home").addEventListener("click", () => {
  ContactlessSensor.disable();
  WakeLockManager.release();
  cleanupPeer();
  renderWeeklyWidget($("home-weekly-widget"));
  showView("view-home");
});

const copyCodeAction = () => {
  if (!AppState.sessionCode) return;
  navigator.clipboard?.writeText(AppState.sessionCode);
  showToast(`Code ${AppState.sessionCode} copié !`);
};
$("btn-copy-code").addEventListener("click", copyCodeAction);
$("btn-copy-code-top").addEventListener("click", copyCodeAction);

$("btn-test-flash").addEventListener("click", () => {
  AudioEngine.init();
  if (AppState.guests.size === 0) {
    showToast("Aucun autre GSM connecté.");
    return;
  }
  AppState.guests.forEach((/** @type {any} */ g) => flashSingleDevice(g.id));
});

// Pills options
$$("#duration-pills .pill-btn, #long-duration-pills .pill-btn").forEach(
  (btn) => {
    btn.addEventListener("click", () => {
      AppState.config.goalType = btn.dataset.type || "time";
      AppState.config.goalValue = parseInt(btn.dataset.val || "45", 10);
      syncAllConfigControls();
    });
  },
);

$$("#sets-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.sets = parseInt(btn.dataset.sets || "1", 10);
    syncAllConfigControls();
  });
});

$$("#rest-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.restSec = parseInt(btn.dataset.rest || "20", 10);
    syncAllConfigControls();
  });
});

$$("#delay-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.delayMode = btn.dataset.delay || "instant";
    syncAllConfigControls();
  });
});

$$("#nogo-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.noGoMs = parseInt(btn.dataset.ms || "1100", 10);
    syncAllConfigControls();
  });
});

$$("#breach-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.breachMs = parseInt(btn.dataset.ms || "950", 10);
    syncAllConfigControls();
  });
});

$$("#stroop-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.stroopRule = btn.dataset.rule || "color";
    syncAllConfigControls();
  });
});

$$("#timeout-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    AppState.config.timeoutMs = parseInt(btn.dataset.ms || "0", 10);
    syncAllConfigControls();
  });
});

// Switches
$("chk-autoscale").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.autoScale = /** @type {HTMLInputElement} */ (
    e.target
  ).checked;
});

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
    showToast("Caméra sans contact activée (mode 1 case)");
});

$("chk-sensory").addEventListener("change", (/** @type {Event} */ e) => {
  AppState.config.sensory = /** @type {HTMLInputElement} */ (e.target).checked;
  syncAllGuestsConfig();
});

// Contexte & RPE sur l'écran des résultats
$$("#res-context-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const ctx = btn.dataset.ctx || "";
    $$("#res-context-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
    if (AppState.lastCompletedSession) {
      AppState.lastCompletedSession.context = ctx;
      updateSessionMeta(AppState.lastCompletedSession.sessionId, {
        context: ctx,
      });
      showToast(`Contexte « ${ctx} » enregistré`, 1400);
    }
  });
});

$$("#res-rpe-pills .pill-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const rpe = parseInt(btn.dataset.rpe || "0", 10);
    $$("#res-rpe-pills .pill-btn").forEach((b) =>
      b.classList.toggle("selected", b === btn),
    );
    if (AppState.lastCompletedSession) {
      AppState.lastCompletedSession.rpe = rpe;
      updateSessionMeta(AppState.lastCompletedSession.sessionId, { rpe });
      showToast(`Fatigue RPE ${rpe}/5 enregistrée`, 1400);
    }
  });
});

// Contrôles de jeu (Lancer, Pause, Stop, Rejouer)
$("btn-start-session").addEventListener("click", () => startSession(false));

$("btn-target-pause").addEventListener(
  "pointerdown",
  (/** @type {PointerEvent} */ e) => {
    e.stopPropagation();
    togglePauseSession();
  },
);
$("btn-dash-pause").addEventListener("click", () => togglePauseSession());
$("btn-resume-session").addEventListener("click", () => togglePauseSession());
$("btn-stop-from-pause").addEventListener("click", () => endSession());

$("btn-target-stop").addEventListener(
  "pointerdown",
  (/** @type {PointerEvent} */ e) => {
    e.stopPropagation();
    endSession();
  },
);
$("btn-dash-stop").addEventListener("click", () => endSession());

$("btn-replay").addEventListener("click", () => {
  if (AppState.lastRoutineLaunched) startRoutine(AppState.lastRoutineLaunched);
  else startSession(false);
});
$("btn-export-csv").addEventListener("click", () =>
  exportSessionCSV(AppState.lastCompletedSession),
);
$("btn-back-lobby").addEventListener("click", () => {
  broadcastGuests({ type: "LOBBY" });
  showView("view-host-lobby");
});

// Initialisation
initGuideBindings();
initRoutineBuilder();
buildModeSelector();
renderHostDevicesList();
renderWeeklyWidget($("home-weekly-widget"));

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
