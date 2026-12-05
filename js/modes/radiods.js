import { AudioEngine, speak } from '../hardware.js';

/**
 * Mode 6 : Double-Tâche Radio DS (corrigé v15)
 * - Pause vocale de 2,2 s après chaque ordre du DS avant d'allumer la cible suivante
 * - Retour à la règle normale uniquement ENTRE deux cibles (jamais en plein stimulus)
 * - Surlignage visuel rouge hachuré (⛔) des zones interdites à gauche
 * - Cadence Rapide (debout) ou Lente (HT Z2)
 */
export const radiodsModes = {
  radiods: {
    /** @param {any} _ctx */
    getInitialBanner(_ctx) {
      return '📻 RADIO DS : VERT = GO · ÉCOUTE LES ORDRES';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.radioRule = 'normal';
      ctx.g.radioRuleUntil = 0;
      ctx.g.lastRadioOrderAt = performance.now();
      clearForbiddenZones(ctx);
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const now = performance.now();

      // 1. Expiration propre d'un ordre actif (entre deux cibles uniquement)
      if (g.radioRule !== 'normal' && g.radioRuleUntil > 0 && now >= g.radioRuleUntil) {
        g.radioRule = 'normal';
        g.radioRuleUntil = 0;
        clearForbiddenZones(ctx);
        ctx.broadcastRuleBanner('📻 RADIO DS : RETOUR NORMAL (VERT = GO)');
        speak('Retour règle normale', true);
        ctx.resetLastValidHitAt();
        ctx.addGameTimer(() => spawnRadioCard(ctx), 1200);
        return;
      }

      // 2. Déclenchement d'un nouvel ordre vocal avec 2,2 s d'écoute avant la lumière
      const minGap = cfg.betPace === 'fast' ? 9500 : 13000;
      const prob = cfg.betPace === 'fast' ? 0.45 : 0.4;

      if (g.radioRule === 'normal' && now - g.lastRadioOrderAt >= minGap && Math.random() < prob) {
        g.lastRadioOrderAt = now;
        /** @type {string[]} */
        const pool = ['skip_next_green'];
        if (cfg.level >= 2) pool.push('invert');
        if (cfg.level >= 3 && g.targets.length >= 2) pool.push('no_left');

        const chosen = pool[Math.floor(Math.random() * pool.length)];
        g.radioRule = chosen;
        ctx.clearAllTargetsVisual(true);
        ctx.resetLastValidHitAt();

        if (chosen === 'skip_next_green') {
          g.radioRuleUntil = now + 18000;
          ctx.broadcastRuleBanner('📻 RADIO DS : IGNORE LE PROCHAIN VERT !', 'switch');
          speak('Radio : ignore le prochain vert !', true);
        } else if (chosen === 'invert') {
          g.radioRuleUntil = now + 13500;
          ctx.broadcastRuleBanner('📻 RADIO DS : INVERSION ! ROUGE = GO · VERT = STOP', 'switch');
          speak('Radio : inversion ! Touche le rouge, ignore le vert !', true);
        } else if (chosen === 'no_left') {
          g.radioRuleUntil = now + 14500;
          markLeftForbiddenZones(ctx);
          ctx.broadcastRuleBanner('📻 RADIO DS : ZONE GAUCHE INTERDITE (⛔) !', 'switch');
          speak('Radio : ne touche plus le côté gauche !', true);
        }

        // Laisse 2,2 s pour entendre la phrase complète avant la prochaine cible
        ctx.addGameTimer(() => spawnRadioCard(ctx), 2200);
        return;
      }

      spawnRadioCard(ctx);
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      g.activeStimuli.delete(targetId);
      ctx.sendToTarget(targetId, { type: 'OFF' });
      ctx.updateDashboardCell(targetId, null);

      if (!stim.isHitTarget) {
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(targetId, stim.color, 'error', msg.reactionMs);
        ctx.adjustAutoScale(false);
        if (stim.consumeSkipGreen) {
          g.radioRule = 'normal';
          g.radioRuleUntil = 0;
          ctx.broadcastRuleBanner('📻 RADIO DS : FALLAIT IGNORER ! (RETOUR NORMAL)');
        }
        if (!cfg.includeHost) AudioEngine.error();
        ctx.syncClockAndHUD(true);
        ctx.addGameTimer(() => ctx.spawnNextStimulus(), Math.max(300, ctx.getInterStimulusDelay()));
      } else {
        g.score += 1;
        g.validHits += 1;
        g.setValidHits += 1;
        g.reactionTimes.push(msg.reactionMs);
        ctx.recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
        ctx.adjustAutoScale(true);
        if (!cfg.includeHost) AudioEngine.hit();
        ctx.syncClockAndHUD(true);
        ctx.scheduleNext(() => ctx.spawnNextStimulus(), ctx.getInterStimulusDelay());
      }
    }
  }
};

/** @param {any} ctx */
function spawnRadioCard(ctx) {
  const { g, cfg } = ctx;
  if (!g.running || g.inRest || g.paused || g.targets.length === 0) return;

  const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
  g.lastTargetId = tId;
  const stimId = ++g.stimCounter;

  const redProb = g.radioRule === 'invert' ? 0.55 : 0.35;
  const isRed = Math.random() < redProb;
  const color = isRed ? 'red' : 'green';
  let isHitTarget = !isRed;

  if (g.radioRule === 'invert') isHitTarget = isRed;
  else if (g.radioRule === 'skip_next_green' && !isRed) isHitTarget = false;
  else if (g.radioRule === 'no_left' && ctx.isLeftTarget(tId)) isHitTarget = false;

  const label = color === 'green' ? 'VERT' : 'ROUGE';
  const consumeSkipGreen = g.radioRule === 'skip_next_green' && !isRed;
  g.activeStimuli.set(tId, { stimId, color, isHitTarget, consumeSkipGreen });

  if (!ctx.safeLightTarget(tId, {
    type: 'LIGHT',
    stimId,
    color,
    label,
    interactive: true,
    expectHit: isHitTarget
  })) return;
  ctx.updateDashboardCell(tId, color);

  if (!isHitTarget) {
    ctx.scheduleTrapClear(tId, stimId, g.liveNoGoMs, () => {
      if (consumeSkipGreen) {
        g.radioRule = 'normal';
        g.radioRuleUntil = 0;
        ctx.broadcastRuleBanner('📻 RADIO DS : VERT IGNORÉ ✓ (RETOUR NORMAL)');
      }
    });
  } else {
    const toMs = cfg.timeoutMs > 0 ? cfg.timeoutMs : (cfg.betPace === 'fast' ? 1600 : 2300);
    ctx.scheduleTimeout(tId, stimId, color, toMs);
  }
}

/** @param {any} ctx */
function markLeftForbiddenZones(ctx) {
  const leftSet = new Set(ctx.getLeftTargets());
  ctx.g.devices.forEach((/** @type {any} */ dev) => {
    /** @type {number[]} */
    const forbidden = [];
    for (let z = 0; z < dev.zones; z++) {
      if (leftSet.has(`${dev.id}:${z}`)) forbidden.push(z);
    }
    ctx.sendToDevice(dev.id, { type: 'SET_FORBIDDEN', zones: forbidden });
  });
}

/** @param {any} ctx */
function clearForbiddenZones(ctx) {
  ctx.g.devices.forEach((/** @type {any} */ dev) => {
    ctx.sendToDevice(dev.id, { type: 'SET_FORBIDDEN', zones: [] });
  });
}