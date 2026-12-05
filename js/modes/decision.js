import { AudioEngine, speak } from '../hardware.js';

const NBACK_SYMBOLS = [
  { id: 'green_circle', color: 'green', label: '●' },
  { id: 'blue_tri', color: 'blue', label: '▲' },
  { id: 'yellow_sq', color: 'yellow', label: '■' },
  { id: 'red_dia', color: 'red', label: '◆' }
];

/**
 * Modes : 2. Go/No-Go, 5. BET Long Z2, 7. Bascule de règle, 8. Conflit Stroop, 13. Mémoire Live N-Back
 * Correctif v15 : bascule de règle différée entre deux cibles + pause 1,1 s de lecture
 */
export const decisionModes = {
  gonogo: {
    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
      g.lastTargetId = tId;
      const trapProb = cfg.level === 1 ? 0.25 : cfg.level === 2 ? 0.3 : 0.34;
      const isTrap = Math.random() < trapProb;
      const color = isTrap ? 'red' : 'green';
      const stimId = ++g.stimCounter;

      g.activeStimuli.set(tId, { stimId, color, isHitTarget: !isTrap });
      if (!ctx.safeLightTarget(tId, { type: 'LIGHT', stimId, color, interactive: true, expectHit: !isTrap })) return;
      ctx.updateDashboardCell(tId, color);

      if (isTrap) ctx.scheduleTrapClear(tId, stimId, g.liveNoGoMs);
      else if (cfg.timeoutMs > 0) ctx.scheduleTimeout(tId, stimId, 'green', cfg.timeoutMs);
    },

    /** @param {any} ctx @param {string} tId @param {any} stim @param {any} msg */
    onHit(ctx, tId, stim, msg) {
      handleDecisionHit(ctx, tId, stim, msg);
    }
  },

  bet: {
    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
      g.lastTargetId = tId;
      const stimId = ++g.stimCounter;
      const roll = Math.random();

      let color = 'green';
      let label = 'GO !';
      let isHitTarget = true;

      if (roll < 0.28) {
        color = 'red';
        label = 'STOP !';
        isHitTarget = false;
      } else if (cfg.level >= 2 && roll < 0.5) {
        if (Math.random() < 0.5) { color = 'green'; label = 'STOP'; isHitTarget = true; }
        else { color = 'red'; label = 'GO'; isHitTarget = false; }
      }

      g.activeStimuli.set(tId, { stimId, color, isHitTarget });
      if (!ctx.safeLightTarget(tId, { type: 'LIGHT', stimId, color, label, interactive: true, expectHit: isHitTarget })) return;
      ctx.updateDashboardCell(tId, color);

      if (!isHitTarget) ctx.scheduleTrapClear(tId, stimId, g.liveNoGoMs);
      else ctx.scheduleTimeout(tId, stimId, color, cfg.timeoutMs > 0 ? cfg.timeoutMs : 2500);
    },

    /** @param {any} ctx @param {string} tId @param {any} stim @param {any} msg */
    onHit(ctx, tId, stim, msg) {
      handleDecisionHit(ctx, tId, stim, msg);
    }
  },

  switch: {
    /** @param {any} _ctx */
    getInitialBanner(_ctx) {
      return 'RÈGLE : TOUCHE LE VERT (IGNORE BLEU)';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.switchRule = 'green';
      ctx.g.lastSwitchAt = performance.now();
      ctx.g.pendingRuleSwitch = false;
    },

    /** @param {any} ctx @param {number} now */
    onTick(ctx, now) {
      const intervalMs = ctx.cfg.level === 1 ? 22000 : ctx.cfg.level === 2 ? 16000 : 12000;
      if (!ctx.g.pendingRuleSwitch && now - ctx.g.lastSwitchAt >= intervalMs) {
        // Ne bascule JAMAIS pendant qu'une cible est allumée : bascule propre entre deux cibles
        ctx.g.pendingRuleSwitch = true;
      }
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      if (g.pendingRuleSwitch) {
        g.pendingRuleSwitch = false;
        g.lastSwitchAt = performance.now();
        g.switchRule = g.switchRule === 'green' ? 'blue' : 'green';
        const txt = g.switchRule === 'green'
          ? '🔄 BASCULE : TOUCHE LE VERT !'
          : '🔄 BASCULE : TOUCHE LE BLEU !';
        ctx.clearAllTargetsVisual(true);
        ctx.broadcastRuleBanner(txt, 'switch');
        speak(g.switchRule === 'green' ? 'Touche le vert' : 'Touche le bleu');
        ctx.resetLastValidHitAt();
        ctx.addGameTimer(() => spawnSwitchCard(ctx), 1100);
        return;
      }
      spawnSwitchCard(ctx);
    },

    /** @param {any} ctx @param {string} tId @param {any} stim @param {any} msg */
    onHit(ctx, tId, stim, msg) {
      handleDecisionHit(ctx, tId, stim, msg);
    }
  },

  stroop: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      return ctx.g.stroopLiveRule === 'word' ? 'STROOP : SUIVRE LE MOT' : 'STROOP : SUIVRE LA COULEUR';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.stroopLiveRule = ctx.cfg.stroopRule === 'word' ? 'word' : 'color';
      ctx.g.lastSwitchAt = performance.now();
      ctx.g.pendingRuleSwitch = false;
    },

    /** @param {any} ctx @param {number} now */
    onTick(ctx, now) {
      if ((ctx.cfg.stroopRule === 'mixed' || ctx.cfg.level === 3) && !ctx.g.pendingRuleSwitch && now - ctx.g.lastSwitchAt >= 18000) {
        ctx.g.pendingRuleSwitch = true;
      }
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g } = ctx;
      if (g.pendingRuleSwitch) {
        g.pendingRuleSwitch = false;
        g.lastSwitchAt = performance.now();
        g.stroopLiveRule = g.stroopLiveRule === 'color' ? 'word' : 'color';
        const txt = g.stroopLiveRule === 'word'
          ? '🔄 STROOP : SUIVRE LE MOT !'
          : '🔄 STROOP : SUIVRE LA COULEUR !';
        ctx.clearAllTargetsVisual(true);
        ctx.broadcastRuleBanner(txt, 'switch');
        speak(g.stroopLiveRule === 'word' ? 'Suis le mot' : 'Suis la couleur');
        ctx.resetLastValidHitAt();
        ctx.addGameTimer(() => spawnStroopCard(ctx), 1100);
        return;
      }
      spawnStroopCard(ctx);
    },

    /** @param {any} ctx @param {string} tId @param {any} stim @param {any} msg */
    onHit(ctx, tId, stim, msg) {
      handleDecisionHit(ctx, tId, stim, msg);
    }
  },

  // --- NOUVEAU MODE 13 : MÉMOIRE LIVE N-BACK (PROTOCOLE BET CYCLISME) ---
  nback: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      return ctx.cfg.level === 3
        ? '🧠 2-BACK : TOUCHE SI IDENTIQUE À IL Y A 2 TOURS'
        : '🧠 1-BACK : TOUCHE SI IDENTIQUE AU PRÉCÉDENT';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.nbackHistory = [];
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const nBack = cfg.level === 3 ? 2 : 1;
      const hist = g.nbackHistory || [];
      const pool = cfg.level === 1 ? NBACK_SYMBOLS.slice(0, 3) : NBACK_SYMBOLS;

      let chosen = pool[Math.floor(Math.random() * pool.length)];
      if (hist.length >= nBack) {
        const refId = hist[hist.length - nBack];
        const wantMatch = Math.random() < 0.38;
        if (wantMatch) {
          chosen = pool.find((s) => s.id === refId) || chosen;
        } else {
          const others = pool.filter((s) => s.id !== refId);
          chosen = others[Math.floor(Math.random() * others.length)];
        }
      }

      const isMatch = hist.length >= nBack && chosen.id === hist[hist.length - nBack];
      hist.push(chosen.id);
      if (hist.length > 10) hist.shift();
      g.nbackHistory = hist;

      // Sur 1 GSM en 1 case ou multi-cases : utilise la cible #0 (ou aléatoire si plusieurs GSM)
      const tId = g.devices.length >= 2 ? ctx.pickRandomTarget([]) : g.targets[0];
      const stimId = ++g.stimCounter;
      const showMs = cfg.level === 1 ? 1850 : cfg.level === 2 ? 1550 : 1450;

      g.activeStimuli.set(tId, { stimId, color: chosen.color, isHitTarget: isMatch, isNBack: true });
      if (!ctx.safeLightTarget(tId, {
        type: 'LIGHT',
        stimId,
        color: chosen.color,
        label: chosen.label,
        interactive: true,
        expectHit: isMatch
      })) return;
      ctx.updateDashboardCell(tId, chosen.color);

      if (isMatch) {
        ctx.scheduleTimeout(tId, stimId, chosen.color, showMs);
      } else {
        ctx.scheduleTrapClear(tId, stimId, showMs);
      }
    },

    /** @param {any} ctx @param {string} tId @param {any} stim @param {any} msg */
    onHit(ctx, tId, stim, msg) {
      const { g, cfg } = ctx;
      g.activeStimuli.delete(tId);
      ctx.updateDashboardCell(tId, null);

      if (stim.isHitTarget) {
        g.score += 1;
        g.validHits += 1;
        g.setValidHits += 1;
        g.reactionTimes.push(msg.reactionMs);
        ctx.recordEvent(tId, stim.color, 'hit', msg.reactionMs);
        ctx.adjustAutoScale(true);
        ctx.sendToTarget(tId, { type: 'FLASH', color: 'green', duration: 180, label: 'MATCH ✓' });
        if (!cfg.includeHost) AudioEngine.hit();
      } else {
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(tId, stim.color, 'error', msg.reactionMs);
        ctx.adjustAutoScale(false);
        ctx.sendToTarget(tId, { type: 'FLASH', color: 'red', duration: 240, label: 'PAS MATCH' });
        if (!cfg.includeHost) AudioEngine.error();
      }

      ctx.syncClockAndHUD(true);
      ctx.addGameTimer(() => ctx.spawnNextStimulus(), Math.max(450, ctx.getInterStimulusDelay()));
    }
  }
};

/** @param {any} ctx */
function spawnSwitchCard(ctx) {
  const { g, cfg } = ctx;
  const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
  g.lastTargetId = tId;
  const stimId = ++g.stimCounter;
  const roll = Math.random();

  let color = 'green';
  if (cfg.level === 3 && roll < 0.2) color = 'red';
  else color = Math.random() < 0.5 ? 'green' : 'blue';

  const isHitTarget = color === g.switchRule;
  g.activeStimuli.set(tId, { stimId, color, isHitTarget });
  if (!ctx.safeLightTarget(tId, { type: 'LIGHT', stimId, color, interactive: true, expectHit: isHitTarget })) return;
  ctx.updateDashboardCell(tId, color);

  if (!isHitTarget) ctx.scheduleTrapClear(tId, stimId, g.liveNoGoMs);
  else if (cfg.level >= 2 || cfg.timeoutMs > 0) ctx.scheduleTimeout(tId, stimId, color, cfg.timeoutMs > 0 ? cfg.timeoutMs : 1400);
}

/** @param {any} ctx */
function spawnStroopCard(ctx) {
  const { g, cfg } = ctx;
  const tId = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
  g.lastTargetId = tId;
  const stimId = ++g.stimCounter;

  const bgGreen = Math.random() < 0.55;
  const color = bgGreen ? 'green' : 'red';
  const conflict = Math.random() < 0.68;
  const word = conflict ? (bgGreen ? 'STOP' : 'GO') : (bgGreen ? 'GO' : 'STOP');
  const activeRule = (cfg.stroopRule === 'mixed' || cfg.level === 3) ? g.stroopLiveRule : cfg.stroopRule;
  const isHitTarget = activeRule === 'word' ? (word === 'GO') : bgGreen;

  g.activeStimuli.set(tId, { stimId, color, isHitTarget });
  if (!ctx.safeLightTarget(tId, { type: 'LIGHT', stimId, color, label: word, interactive: true, expectHit: isHitTarget })) return;
  ctx.updateDashboardCell(tId, color);

  if (!isHitTarget) ctx.scheduleTrapClear(tId, stimId, g.liveNoGoMs);
  else if (cfg.timeoutMs > 0) ctx.scheduleTimeout(tId, stimId, color, cfg.timeoutMs);
}

/**
 * @param {any} ctx
 * @param {string} targetId
 * @param {any} stim
 * @param {any} msg
 */
function handleDecisionHit(ctx, targetId, stim, msg) {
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