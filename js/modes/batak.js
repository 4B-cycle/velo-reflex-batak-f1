import { AudioEngine, speak } from '../hardware.js';

/**
 * Modes : 0. Échauffement (warmup), 1. Batak Classique (batak), 1b. Batak Flux Continu (batak_flow)
 */
export const batakModes = {
  warmup: {
    /** @param {any} _ctx */
    getInitialBanner(_ctx) {
      return 'ÉCHAUFFEMENT · PHASE 1 : BATAK DOUX';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.warmupPhase2 = false;
    },

    /**
     * @param {any} ctx
     * @param {number} _now
     * @param {number} elapsedSec
     */
    onTick(ctx, _now, elapsedSec) {
      const { cfg, g } = ctx;
      if (!g.warmupPhase2 && cfg.goalType === 'time' && elapsedSec >= cfg.goalValue * 0.5) {
        g.warmupPhase2 = true;
        ctx.broadcastRuleBanner('ÉCHAUFFEMENT · PHASE 2 : GO / NO-GO DOUX', 'switch');
        speak('Phase deux, Go No-Go doux');
      }
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const elapsed = (performance.now() - g.setStartTime) / 1000;
      const isPhase2 = cfg.goalType === 'time'
        ? elapsed >= cfg.goalValue * 0.5
        : g.setValidHits >= Math.floor(cfg.goalValue / 2);

      if (isPhase2 && !g.warmupPhase2) {
        g.warmupPhase2 = true;
        ctx.broadcastRuleBanner('ÉCHAUFFEMENT · PHASE 2 : GO / NO-GO DOUX', 'switch');
      }

      const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
      g.lastTargetId = tId;
      const isTrap = isPhase2 && Math.random() < (cfg.level === 3 ? 0.28 : 0.2);
      const color = isTrap ? 'red' : 'green';
      const stimId = ++g.stimCounter;

      g.activeStimuli.set(tId, { stimId, color, isHitTarget: !isTrap });
      if (!ctx.safeLightTarget(tId, { type: 'LIGHT', stimId, color, interactive: true, expectHit: !isTrap })) return;
      ctx.updateDashboardCell(tId, color);
      if (isTrap) ctx.scheduleTrapClear(tId, stimId, cfg.level === 3 ? 1050 : 1300);
    },

    /**
     * @param {any} ctx
     * @param {string} targetId
     * @param {any} stim
     * @param {any} msg
     */
    onHit(ctx, targetId, stim, msg) {
      handleSingleTargetHit(ctx, targetId, stim, msg);
    }
  },

  batak: {
    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
      g.lastTargetId = tId;
      const isDouble = cfg.level === 3 && Math.random() < 0.28;
      const color = isDouble ? 'blue' : 'green';
      const stimId = ++g.stimCounter;

      g.activeStimuli.set(tId, { stimId, color, isHitTarget: true });
      if (!ctx.safeLightTarget(tId, {
        type: 'LIGHT',
        stimId,
        color,
        interactive: true,
        expectHit: true,
        taps: isDouble ? 2 : 1,
        label: isDouble ? '2× !' : undefined
      })) return;
      ctx.updateDashboardCell(tId, color);

      const toMs = cfg.timeoutMs > 0
        ? cfg.timeoutMs
        : (cfg.level === 2 ? 1100 : cfg.level === 3 ? (isDouble ? 1100 : 800) : 0);
      if (toMs > 0) ctx.scheduleTimeout(tId, stimId, color, toMs);
    },

    /**
     * @param {any} ctx
     * @param {string} targetId
     * @param {any} stim
     * @param {any} msg
     */
    onHit(ctx, targetId, stim, msg) {
      handleSingleTargetHit(ctx, targetId, stim, msg);
    }
  },

  batak_flow: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      return ctx.cfg.level >= 2
        ? '⚡ FLUX CONTINU : 2 VERTES (ÉVITE ROUGE)'
        : '⚡ FLUX CONTINU : 2 VERTES EN 0ms';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.flowHitsSinceTrapMove = 0;
    },

    /** @param {any} ctx */
    spawn(ctx) {
      if (ctx.g.targets.length < 3) {
        ctx.endSession();
        return;
      }
      ctx.clearAllTargetsVisual();
      ensureFlowGreens(ctx);
      placeOrMoveFlowRedTrap(ctx);
    },

    /**
     * @param {any} ctx
     * @param {string} _deviceId
     * @param {boolean} hadActive
     */
    onDisconnect(ctx, _deviceId, hadActive) {
      if (hadActive && !ctx.g.inRest && !ctx.g.paused) {
        ensureFlowGreens(ctx);
      }
    },

    /**
     * @param {any} ctx
     * @param {string} targetId
     * @param {any} stim
     * @param {any} msg
     */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      g.activeStimuli.delete(targetId);
      ctx.sendToTarget(targetId, { type: 'OFF' });
      ctx.updateDashboardCell(targetId, null);

      if (!stim.isHitTarget) {
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(targetId, 'red', 'error', msg.reactionMs);
        if (!cfg.includeHost) AudioEngine.error();
        ctx.syncClockAndHUD(true);
        ctx.addGameTimer(() => placeOrMoveFlowRedTrap(ctx), 320);
        return;
      }

      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.flowHitsSinceTrapMove += 1;
      g.reactionTimes.push(msg.reactionMs);
      ctx.recordEvent(targetId, 'green', 'hit', msg.reactionMs);
      if (!cfg.includeHost) AudioEngine.hit();
      ctx.syncClockAndHUD(true);

      if (cfg.goalType === 'hits' && g.setValidHits >= cfg.goalValue) {
        ctx.finishCurrentSet();
        return;
      }

      if (cfg.level >= 2 && g.flowHitsSinceTrapMove >= 3) {
        g.flowHitsSinceTrapMove = 0;
        placeOrMoveFlowRedTrap(ctx);
      }

      const flowDelay = cfg.delayMode === 'turbo' ? 0 : cfg.delayMode === 'instant' ? 35 : ctx.getInterStimulusDelay();
      ctx.scheduleNext(() => spawnOneFlowGreen(ctx, targetId), flowDelay);
    }
  }
};

/**
 * @param {any} ctx
 * @param {string} targetId
 * @param {any} stim
 * @param {any} msg
 */
function handleSingleTargetHit(ctx, targetId, stim, msg) {
  const { g, cfg } = ctx;
  g.activeStimuli.delete(targetId);
  ctx.sendToTarget(targetId, { type: 'OFF' });
  ctx.updateDashboardCell(targetId, null);

  if (!stim.isHitTarget) {
    g.score -= 1;
    g.errors += 1;
    ctx.recordEvent(targetId, stim.color, 'error', msg.reactionMs);
    ctx.adjustAutoScale(false);
    if (!cfg.includeHost) AudioEngine.error();
    ctx.syncClockAndHUD(true);
    ctx.addGameTimer(() => ctx.spawnNextStimulus(), Math.max(220, ctx.getInterStimulusDelay()));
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

/**
 * @param {any} ctx
 * @param {string | null} [justFreedId]
 */
function spawnOneFlowGreen(ctx, justFreedId = null) {
  const { g, cfg } = ctx;
  if (!g.running || g.inRest || g.paused) return;

  const busy = Array.from(g.activeStimuli.keys());
  if (justFreedId) busy.push(justFreedId);
  const tId = ctx.pickRandomTarget(busy);
  if (!tId || g.activeStimuli.has(tId)) return;

  const stimId = ++g.stimCounter;
  g.activeStimuli.set(tId, { stimId, color: 'green', isHitTarget: true });
  if (!ctx.safeLightTarget(tId, { type: 'LIGHT', stimId, color: 'green', interactive: true, expectHit: true })) return;
  ctx.updateDashboardCell(tId, 'green');

  const toMs = cfg.timeoutMs > 0 ? cfg.timeoutMs : (cfg.level === 3 ? 1300 : 0);
  if (toMs > 0) {
    ctx.addGameTimer(() => {
      const curr = g.activeStimuli.get(tId);
      if (curr && curr.stimId === stimId) {
        g.activeStimuli.delete(tId);
        g.missed += 1;
        ctx.resetLastValidHitAt();
        ctx.sendToTarget(tId, { type: 'OFF' });
        ctx.updateDashboardCell(tId, null);
        ctx.recordEvent(tId, 'green', 'miss', 0);
        AudioEngine.miss();
        ctx.syncClockAndHUD(true);
        spawnOneFlowGreen(ctx, tId);
      }
    }, toMs);
  }
}

/** @param {any} ctx */
function ensureFlowGreens(ctx) {
  const { g } = ctx;
  const countGreens = () => Array.from(g.activeStimuli.values()).filter((/** @type {any} */ s) => s.color === 'green').length;
  let safety = 0;
  while (countGreens() < 2 && g.targets.length > g.activeStimuli.size && safety < 4) {
    spawnOneFlowGreen(ctx, null);
    safety += 1;
  }
}

/** @param {any} ctx */
function placeOrMoveFlowRedTrap(ctx) {
  const { g, cfg } = ctx;
  if (cfg.level < 2 || g.targets.length < 4) return;

  Array.from(g.activeStimuli.entries()).forEach(([tId, st]) => {
    if (st.color === 'red') {
      g.activeStimuli.delete(tId);
      ctx.sendToTarget(tId, { type: 'OFF' });
      ctx.updateDashboardCell(tId, null);
    }
  });

  const busy = Array.from(g.activeStimuli.keys());
  const redId = ctx.pickRandomTarget(busy);
  if (!redId || g.activeStimuli.has(redId)) return;

  const stimId = ++g.stimCounter;
  g.activeStimuli.set(redId, { stimId, color: 'red', isHitTarget: false });
  ctx.sendToTarget(redId, { type: 'LIGHT', stimId, color: 'red', interactive: true, expectHit: false });
  ctx.updateDashboardCell(redId, 'red');
}