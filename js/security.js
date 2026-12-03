import { $, showToast } from "./state.js";

/**
 * Colle ici le hash généré dans "⚙️ Réglages → Sécurité" pour verrouiller l'accès au site.
 * Laisse vide ('') si tu ne veux pas d'écran de verrouillage.
 */
export const ACCESS_HASH = "";

const SALT = "veloreflex-pbkdf2-salt-v7";
const ITERATIONS = 150000;
const MAX_ATTEMPTS = 3;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

const UNLOCK_KEY = "veloreflex_unlocked_hash_v7";
const FAIL_KEY = "veloreflex_lock_fails_v7";

/** @type {any} */
let lockoutTimer = null;

/**
 * Dérive un hash hexadécimal PBKDF2-SHA256 (150 000 itérations) via Web Crypto API
 * @param {string} passphrase
 * @returns {Promise<string>}
 */
export async function generateAccessHash(passphrase) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error("Web Crypto nécessite HTTPS ou localhost.");
  }
  const enc = new TextEncoder();
  const keyMat = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await window.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode(SALT),
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    keyMat,
    256,
  );
  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** @returns {{ count: number, lockedUntil: number }} */
function loadFailState() {
  try {
    const raw = localStorage.getItem(FAIL_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return { count: 0, lockedUntil: 0 };
}

/** @param {{ count: number, lockedUntil: number }} st */
function saveFailState(st) {
  try {
    localStorage.setItem(FAIL_KEY, JSON.stringify(st));
  } catch (_) {}
}

function updateLockUIState() {
  const st = loadFailState();
  const now = Date.now();
  const errEl = $("lock-error");
  const attEl = $("lock-attempts");
  const btn = /** @type {HTMLButtonElement} */ ($("btn-lock-submit"));
  const input = /** @type {HTMLInputElement} */ ($("lock-input"));

  clearInterval(lockoutTimer);

  if (st.lockedUntil > now) {
    btn.disabled = true;
    input.disabled = true;
    attEl.textContent = "0 essai restant";

    const tick = () => {
      const remSec = Math.ceil((st.lockedUntil - Date.now()) / 1000);
      if (remSec <= 0) {
        clearInterval(lockoutTimer);
        saveFailState({ count: 0, lockedUntil: 0 });
        btn.disabled = false;
        input.disabled = false;
        errEl.textContent = "";
        attEl.textContent = `${MAX_ATTEMPTS} essais disponibles`;
      } else {
        const m = Math.floor(remSec / 60);
        const s = remSec % 60;
        errEl.textContent = `Trop d'essais. Bloqué pendant ${m}:${String(s).padStart(2, "0")}`;
      }
    };
    tick();
    lockoutTimer = setInterval(tick, 1000);
  } else {
    if (st.lockedUntil > 0 && st.lockedUntil <= now) {
      saveFailState({ count: 0, lockedUntil: 0 });
      st.count = 0;
    }
    btn.disabled = false;
    input.disabled = false;
    const rem = Math.max(0, MAX_ATTEMPTS - st.count);
    attEl.textContent = `${rem} essai${rem > 1 ? "s" : ""} restant${rem > 1 ? "s" : ""}`;
  }
}

/**
 * Vérifie si l'accès doit être verrouillé au démarrage
 */
export function initSecurityGate() {
  const screen = $("lock-screen");
  if (!screen) return;

  const isUnlocked =
    ACCESS_HASH === "" || localStorage.getItem(UNLOCK_KEY) === ACCESS_HASH;
  if (isUnlocked) {
    screen.classList.add("hidden");
    return;
  }

  screen.classList.remove("hidden");
  updateLockUIState();

  const submit = async () => {
    const st = loadFailState();
    if (st.lockedUntil > Date.now()) return;

    const input = /** @type {HTMLInputElement} */ ($("lock-input"));
    const btn = /** @type {HTMLButtonElement} */ ($("btn-lock-submit"));
    const errEl = $("lock-error");
    const code = input.value;

    if (!code) {
      errEl.textContent = "Entrez votre code d’accès.";
      return;
    }

    btn.disabled = true;
    btn.textContent = "Vérification...";

    try {
      const hash = await generateAccessHash(code);
      if (hash === ACCESS_HASH) {
        localStorage.setItem(UNLOCK_KEY, ACCESS_HASH);
        saveFailState({ count: 0, lockedUntil: 0 });
        input.value = "";
        errEl.textContent = "";
        screen.classList.add("hidden");
        showToast("Accès autorisé");
      } else {
        const nextCount = st.count + 1;
        const lockedUntil =
          nextCount >= MAX_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0;
        saveFailState({ count: nextCount, lockedUntil });
        input.value = "";
        errEl.textContent = lockedUntil
          ? "3 erreurs : accès bloqué pendant 15 minutes."
          : "Code incorrect.";
        updateLockUIState();
      }
    } catch (e) {
      errEl.textContent = /** @type {Error} */ (e).message || "Erreur crypto";
      btn.disabled = false;
    } finally {
      btn.textContent = "🔓 Déverrouiller";
    }
  };

  $("btn-lock-submit").addEventListener("click", submit);
  $("lock-input").addEventListener(
    "keydown",
    (/** @type {KeyboardEvent} */ e) => {
      if (e.key === "Enter") submit();
    },
  );
}

export function lockAppNow() {
  if (!ACCESS_HASH) {
    showToast("Définis d’abord ACCESS_HASH dans js/security.js");
    return;
  }
  localStorage.removeItem(UNLOCK_KEY);
  $("lock-screen").classList.remove("hidden");
  updateLockUIState();
}
