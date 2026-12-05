import { splitTargetId } from '../state.js';
import { AudioEngine } from '../hardware.js';

/**
 * Modes : 3. Vision Périphérique, 4. Ouverture de brèche, 9. Miroir 2D, 12. Balayage 1→2→3
 * Correctifs v15 :
 * - Miroir utilise une vraie carte de coordonnées 2D (← → ↑ ↓ valides sur 1 GSM 6 cases ET 3 GSM)
 * - verifyOnHost sur Périphérique N3, Miroir et Balayage 1→2→3 (plus de faux bip vert sur erreur)
 */
export const spatialModes = {
  peripheral: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      return ctx.cfg.level === 3 ? 'ORDRE IMPOSÉ : VERT PUIS BLEU' : '';
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      if (g.targets.length < 2) { ctx.endSession(); return; }

      const tGreen = ctx.pickRandomTarget([]);
      const greenDev = splitTargetId(tGreen).deviceId;
      const otherDevs = g.targets.filter((/** @type {string} */ t) => splitTargetId(t).deviceId !== greenDev);
      const tBlue = otherDevs.length > 0
        ? otherDevs[Math.floor(Math.random() * otherDevs.length)]
        : ctx.pickRandomTarget([tGreen]);

      const stimId = ++g.stimCounter;
      g.periphNextColor = 'green';
      g.activeStimuli.set(tGreen, { stimId, color: 'green', isHitTarget: true });
      g.activeStimuli.set(tBlue, { stimId, color: 'blue', isHitTarget: true });

      const ordered = cfg.level === 3;
      if (!ctx.safeLightTarget(tGreen, {
        type: 'LIGHT', stimId, color: 'green', interactive: true, expectHit: true,
        label: ordered ? '1·VERT' : undefined
      })) return;

      if (!ctx.safeLightTarget(tBlue, {
        type: 'LIGHT', stimId, color: 'blue', interactive: true, expectHit: true,
        verifyOnHost: ordered, optimisticOff: !ordered,
        label: ordered ? '2·BLEU' : undefined
      })) return;

      ctx.updateDashboardCell(tGreen, 'green');
      ctx.updateDashboardCell(tBlue, 'blue');

      if (cfg.level >= 2 && g.targets.length >= 3) {
        const tRed = ctx.pickRandomTarget([tGreen, tBlue]);
        g.activeStimuli.set(tRed, { stimId, color: 'red', isHitTarget: false });
        ctx.sendToTarget(tRed, { type: 'LIGHT', stimId, color: 'red', interactive: true, expectHit: false });
        ctx.updateDashboardCell(tRed, 'red');
      }

      if (ordered) {
        ctx.addGameTimer(() => {
          const stillHasValid = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.stimId === stimId && s.isHitTarget);
          if (stillHasValid) {
            g.activeStimuli.clear();
            g.missed += 1;
            ctx.resetLastValidHitAt();
            ctx.clearAllTargetsVisual();
            ctx.recordEvent(tGreen, 'green', 'miss', 0);
            AudioEngine.miss();
            ctx.syncClockAndHUD(true);
            ctx.scheduleNext(() => ctx.spawnNextStimulus(), 150);
          }
        }, 2300);
      }
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      const wrongOrder = cfg.level === 3 && stim.isHitTarget && stim.color !== g.periphNextColor;

      if (!stim.isHitTarget || wrongOrder) {
        g.activeStimuli.clear();
        ctx.clearAllTargetsVisual();
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(targetId, stim.color, 'error', msg.reactionMs);
        ctx.sendToTarget(targetId, {
          type: 'FLASH', color: 'red', duration: 240,
          label: wrongOrder ? 'VERT D’ABORD' : '✕', sound: 'error'
        });
        if (!cfg.includeHost) AudioEngine.error();
        ctx.syncClockAndHUD(true);
        ctx.addGameTimer(() => ctx.spawnNextStimulus(), 280);
        return;
      }

      g.activeStimuli.delete(targetId);
      ctx.sendToTarget(targetId, { type: 'OFF', sound: cfg.level === 3 && stim.color === 'blue' ? 'hitBlue' : '' });
      ctx.updateDashboardCell(targetId, null);
      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      ctx.recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
      if (cfg.level === 3 && stim.color === 'green') g.periphNextColor = 'blue';
      if (!cfg.includeHost) AudioEngine.hit();
      ctx.syncClockAndHUD(true);

      const remainingValid = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.isHitTarget);
      if (!remainingValid) {
        g.activeStimuli.clear();
        ctx.clearAllTargetsVisual();
        ctx.scheduleNext(() => ctx.spawnNextStimulus(), ctx.getInterStimulusDelay());
      }
    }
  },

  breach: {
    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      const stimId = ++g.stimCounter;

      g.targets.forEach((/** @type {string} */ tId) => {
        g.activeStimuli.set(tId, { stimId, color: 'red', isHitTarget: false });
        ctx.updateDashboardCell(tId, 'red');
      });
      g.devices.forEach((/** @type {any} */ dev) => {
        ctx.sendToDevice(dev.id, {
          type: 'LIGHT', zone: 'all', stimId, color: 'red',
          interactive: true, expectHit: false, optimisticOff: false,
          label: dev.zones === 1 ? 'BLOQUÉ' : '✕'
        });
      });

      const waitMs = cfg.level === 3
        ? 250 + Math.floor(Math.random() * 420)
        : 420 + Math.floor(Math.random() * 780);

      ctx.addGameTimer(() => {
        const check = g.activeStimuli.values().next().value;
        if (!check || check.stimId !== stimId || g.targets.length === 0) return;

        const openTarget = ctx.pickRandomTarget(g.targets.length > 1 && g.lastTargetId ? [g.lastTargetId] : []);
        g.lastTargetId = openTarget;
        const openStimId = ++g.stimCounter;

        const isFake = cfg.level >= 2 && Math.random() < (cfg.level === 3 ? 0.28 : 0.22);
        const gapColor = isFake ? 'yellow' : 'green';

        g.targets.forEach((/** @type {string} */ tId) => {
          const isGap = tId === openTarget;
          g.activeStimuli.set(tId, { stimId: openStimId, color: isGap ? gapColor : 'red', isHitTarget: isGap && !isFake });
        });

        g.devices.forEach((/** @type {any} */ dev) => {
          /** @type {any[]} */
          const items = [];
          for (let z = 0; z < dev.zones; z++) {
            const tId = `${dev.id}:${z}`;
            const isGap = tId === openTarget;
            items.push({
              zone: z,
              stimId: openStimId,
              color: isGap ? gapColor : 'red',
              interactive: true,
              expectHit: isGap && !isFake,
              optimisticOff: false,
              label: isGap
                ? (isFake ? (dev.zones === 1 ? 'PIÈGE !' : '!') : (dev.zones === 1 ? 'BRÈCHE !' : 'GO'))
                : (dev.zones === 1 ? 'BLOQUÉ' : '✕')
            });
            ctx.updateDashboardCell(tId, isGap ? gapColor : 'red');
          }
          ctx.sendToDevice(dev.id, { type: 'SET_ZONES', items });
        });

        ctx.addGameTimer(() => {
          const gap = g.activeStimuli.get(openTarget);
          if (gap && gap.stimId === openStimId) {
            g.activeStimuli.clear();
            if (isFake) {
              ctx.recordEvent(openTarget, 'yellow', 'inhibit', 0);
              ctx.adjustAutoScale(true);
              AudioEngine.inhibitOk();
            } else {
              g.missed += 1;
              ctx.resetLastValidHitAt();
              ctx.recordEvent(openTarget, 'green', 'miss', 0);
              ctx.adjustAutoScale(false);
              AudioEngine.miss();
              ctx.syncClockAndHUD(true);
            }
            ctx.addGameTimer(() => ctx.spawnNextStimulus(), cfg.level === 3 ? 140 : 200);
          }
        }, g.liveBreachMs);
      }, waitMs);
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      g.activeStimuli.clear();
      ctx.clearAllTargetsVisual();

      if (stim.isHitTarget) {
        g.score += 1;
        g.validHits += 1;
        g.setValidHits += 1;
        g.reactionTimes.push(msg.reactionMs);
        ctx.recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
        ctx.adjustAutoScale(true);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: 'green', duration: 140, label: '✓' });
        if (!cfg.includeHost) AudioEngine.hit();
      } else {
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(targetId, stim.color, 'error', msg.reactionMs);
        ctx.adjustAutoScale(false);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 240, label: '✕', sound: 'error' });
        if (!cfg.includeHost) AudioEngine.error();
      }
      ctx.syncClockAndHUD(true);
      ctx.addGameTimer(() => ctx.spawnNextStimulus(), cfg.level === 3 ? 150 : 190);
    }
  },

  mirror: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      if (ctx.cfg.level === 3) return 'BLEU = SUIS FLÈCHE · JAUNE = SENS OPPOSÉ · ROUGE = STOP';
      if (ctx.cfg.level === 2) return 'BLEU = TOUCHE LA CASE INDIQUÉE · ROUGE = STOP';
      return 'TOUCHE LA CASE INDIQUÉE PAR LA FLÈCHE';
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      if (g.targets.length < 2) { ctx.endSession(); return; }

      const grid = buildSpatialGrid(g.devices);
      const isRedTrap = cfg.level >= 2 && Math.random() < 0.22;
      const wantYellowOpp = !isRedTrap && cfg.level === 3 && Math.random() < 0.35;

      const dirs = [
        { dc: 1, dr: 0, arrow: '→' },
        { dc: -1, dr: 0, arrow: '←' },
        { dc: 0, dr: 1, arrow: '↓' },
        { dc: 0, dr: -1, arrow: '↑' }
      ];

      /** @type {Array<{ cue: string, target: string, arrow: string, opp: boolean }>} */
      const candidates = [];
      grid.nodes.forEach((n) => {
        dirs.forEach((d) => {
          const direct = grid.byCoord.get(`${n.col + d.dc},${n.row + d.dr}`);
          const opposite = grid.byCoord.get(`${n.col - d.dc},${n.row - d.dr}`);
          if (wantYellowOpp && direct && opposite) {
            candidates.push({ cue: n.id, target: opposite.id, arrow: d.arrow, opp: true });
          } else if (!wantYellowOpp && direct) {
            candidates.push({ cue: n.id, target: direct.id, arrow: d.arrow, opp: false });
          }
        });
      });

      // Fallback si la disposition ne permet pas d'opposé (ex: 2 cases seulement)
      if (candidates.length === 0) {
        grid.nodes.forEach((n) => {
          dirs.forEach((d) => {
            const direct = grid.byCoord.get(`${n.col + d.dc},${n.row + d.dr}`);
            if (direct) candidates.push({ cue: n.id, target: direct.id, arrow: d.arrow, opp: false });
          });
        });
      }

      if (candidates.length === 0) { ctx.endSession(); return; }
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      const cueColor = isRedTrap ? 'red' : pick.opp ? 'yellow' : 'blue';
      const expectedTarget = isRedTrap ? null : pick.target;
      const stimId = ++g.stimCounter;

      g.targets.forEach((/** @type {string} */ tId) => {
        g.activeStimuli.set(tId, {
          stimId,
          color: tId === pick.cue ? cueColor : 'mirror',
          isHitTarget: !isRedTrap && tId === expectedTarget
        });
      });

      // verifyOnHost = true : l'Invité attend la validation de l'Hôte pour le bip sonore
      g.devices.forEach((/** @type {any} */ dev) => {
        ctx.sendToDevice(dev.id, { type: 'MIRROR_INPUT', zone: 'all', stimId, verifyOnHost: true });
      });
      g.targets.forEach((/** @type {string} */ t) => ctx.updateDashboardCell(t, null));

      if (!ctx.safeLightTarget(pick.cue, {
        type: 'LIGHT', stimId, color: cueColor,
        interactive: true, expectHit: false, optimisticOff: false, verifyOnHost: true,
        label: pick.arrow
      })) return;
      ctx.updateDashboardCell(pick.cue, cueColor);

      if (isRedTrap) {
        ctx.addGameTimer(() => {
          const first = g.activeStimuli.values().next().value;
          if (first && first.stimId === stimId) {
            g.activeStimuli.clear();
            ctx.clearAllTargetsVisual();
            ctx.recordEvent(pick.cue, 'red', 'inhibit', 0);
            AudioEngine.inhibitOk();
            ctx.scheduleNext(() => ctx.spawnNextStimulus(), ctx.getInterStimulusDelay());
          }
        }, g.liveNoGoMs);
      }
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      g.activeStimuli.clear();
      ctx.clearAllTargetsVisual();

      if (stim.isHitTarget) {
        g.score += 1;
        g.validHits += 1;
        g.setValidHits += 1;
        g.reactionTimes.push(msg.reactionMs);
        ctx.recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
        ctx.adjustAutoScale(true);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: 'green', duration: 150, label: '✓', sound: 'hit' });
        if (!cfg.includeHost) AudioEngine.hit();
      } else {
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(targetId, stim.color, 'error', msg.reactionMs);
        ctx.adjustAutoScale(false);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 250, label: '✕', sound: 'error' });
        if (!cfg.includeHost) AudioEngine.error();
      }
      ctx.syncClockAndHUD(true);
      const nextMs = Math.max(cfg.delayMode === 'turbo' ? 140 : 210, ctx.getInterStimulusDelay());
      ctx.addGameTimer(() => ctx.spawnNextStimulus(), nextMs);
    }
  },

  // --- NOUVEAU MODE 12 : BALAYAGE 1 → 2 → 3 (SPRINT & TRAJECTOIRE) ---
  sequence: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      const n = ctx.cfg.level === 3 && ctx.g.targets.length >= 5 ? 4 : 3;
      const trap = ctx.cfg.level >= 2 ? ' (ÉVITE ✕)' : '';
      return `👀 BALAYAGE : TOUCHE DANS L’ORDRE 1 → ${n}${trap}`;
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      if (g.targets.length < 3) { ctx.endSession(); return; }

      const count = cfg.level === 3 && g.targets.length >= 5 ? 4 : 3;
      /** @type {string[]} */
      const chosen = [];
      for (let i = 0; i < count; i++) {
        chosen.push(ctx.pickRandomTarget(chosen));
      }

      const stimId = ++g.stimCounter;
      g.seqOrder = chosen;
      g.seqStep = 0;

      chosen.forEach((tId, idx) => {
        const color = idx === 0 ? 'blue' : 'green';
        g.activeStimuli.set(tId, { stimId, color, isHitTarget: true, orderIdx: idx });
        ctx.safeLightTarget(tId, {
          type: 'LIGHT', stimId, color,
          interactive: true, expectHit: true,
          verifyOnHost: true, optimisticOff: false,
          label: String(idx + 1)
        });
        ctx.updateDashboardCell(tId, color);
      });

      if (cfg.level >= 2 && g.targets.length > count) {
        const trapId = ctx.pickRandomTarget(chosen);
        g.activeStimuli.set(trapId, { stimId, color: 'red', isHitTarget: false, orderIdx: -1 });
        ctx.sendToTarget(trapId, {
          type: 'LIGHT', stimId, color: 'red',
          interactive: true, expectHit: false,
          verifyOnHost: true, optimisticOff: false, label: '✕'
        });
        ctx.updateDashboardCell(trapId, 'red');
      }

      const toMs = cfg.timeoutMs > 0 ? cfg.timeoutMs : (cfg.level === 2 ? 3200 : cfg.level === 3 ? 2500 : 0);
      if (toMs > 0) {
        ctx.addGameTimer(() => {
          const stillActive = Array.from(g.activeStimuli.values()).some((/** @type {any} */ s) => s.stimId === stimId && s.isHitTarget);
          if (stillActive) {
            g.activeStimuli.clear();
            g.missed += 1;
            ctx.resetLastValidHitAt();
            ctx.clearAllTargetsVisual();
            ctx.recordEvent(chosen[g.seqStep] || chosen[0], 'green', 'miss', 0);
            AudioEngine.miss();
            ctx.syncClockAndHUD(true);
            ctx.addGameTimer(() => ctx.spawnNextStimulus(), 180);
          }
        }, toMs);
      }
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      const expectedTarget = g.seqOrder[g.seqStep];

      if (!stim.isHitTarget || targetId !== expectedTarget) {
        g.activeStimuli.clear();
        ctx.clearAllTargetsVisual();
        g.score -= 1;
        g.errors += 1;
        ctx.recordEvent(targetId, stim.color, 'error', msg.reactionMs);
        ctx.sendToTarget(targetId, {
          type: 'FLASH', color: 'red', duration: 240,
          label: stim.isHitTarget ? `ORDRE (${g.seqStep + 1}) !` : '✕',
          sound: 'error'
        });
        if (!cfg.includeHost) AudioEngine.error();
        ctx.syncClockAndHUD(true);
        ctx.addGameTimer(() => ctx.spawnNextStimulus(), 280);
        return;
      }

      g.activeStimuli.delete(targetId);
      ctx.sendToTarget(targetId, { type: 'OFF', sound: g.seqStep === 0 ? 'hitBlue' : 'hit' });
      ctx.updateDashboardCell(targetId, null);

      g.score += 1;
      g.validHits += 1;
      g.setValidHits += 1;
      g.reactionTimes.push(msg.reactionMs);
      ctx.recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
      if (!cfg.includeHost) AudioEngine.hit();
      g.seqStep += 1;
      ctx.syncClockAndHUD(true);

      if (g.seqStep >= g.seqOrder.length) {
        g.activeStimuli.clear();
        ctx.clearAllTargetsVisual();
        ctx.scheduleNext(() => ctx.spawnNextStimulus(), ctx.getInterStimulusDelay());
      }
    }
  }
};

/**
 * Construit la vraie carte 2D des cibles (multi-GSM de gauche à droite + colonnes/lignes internes)
 * @param {any[]} devices
 */
function buildSpatialGrid(devices) {
  /** @type {Array<{ id: string, col: number, row: number }>} */
  const nodes = [];
  /** @type {Map<string, { id: string, col: number, row: number }>} */
  const byCoord = new Map();

  let colOffset = 0;
  devices.forEach((dev) => {
    const cols = dev.zones >= 4 ? 2 : 1;
    for (let z = 0; z < dev.zones; z++) {
      const col = colOffset + (z % cols);
      const row = Math.floor(z / cols);
      const node = { id: `${dev.id}:${z}`, col, row };
      nodes.push(node);
      byCoord.set(`${col},${row}`, node);
    }
    colOffset += cols;
  });

  return { nodes, byCoord };
}