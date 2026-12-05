import { splitTargetId } from '../state.js';
import { AudioEngine } from '../hardware.js';

/**
 * Modes : 10. Mémoire (Simon) & 11. Duel 2 Joueurs
 * Correctifs v15 :
 * - Simon utilise verifyOnHost pour jouer uniquement le vrai son (hit ou erreur)
 * - Duel attribue chaque piège rouge à J1 ou J2 (✕ J1 / ✕ J2) pour retirer -1 pt au joueur piégé
 */
export const specialModes = {
  simon: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      return ctx.cfg.level === 3 ? "SIMON INVERSÉ : REFAIS À L'ENVERS !" : '';
    },

    /** @param {any} ctx */
    onStartSet(ctx) {
      ctx.g.simonSeq = [];
      ctx.g.simonStep = 0;
      ctx.g.simonAccepting = false;
      ctx.g.simonSuccessCount = 0;
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      g.simonAccepting = false;
      g.simonStep = 0;
      const seqLen = cfg.level === 1 ? 3 : cfg.level === 2 ? 4 : (g.simonSuccessCount >= 2 ? 4 : 3);
      g.simonSeq = [];

      for (let i = 0; i < seqLen; i++) {
        const prev = i > 0 && g.targets.length > 1 ? [g.simonSeq[i - 1]] : [];
        g.simonSeq.push(ctx.pickRandomTarget(prev));
      }

      g.devices.forEach((/** @type {any} */ dev) => {
        ctx.sendToDevice(dev.id, { type: 'OFF', zone: 'all', ignoreMisclick: true, label: dev.zones === 1 ? 'OBSERVEZ' : undefined });
      });
      g.targets.forEach((/** @type {string} */ t) => ctx.updateDashboardCell(t, null));

      const stepMs = cfg.level >= 2 ? 520 : 660;
      const litMs = cfg.level >= 2 ? 320 : 420;

      g.simonSeq.forEach((/** @type {string} */ tId, /** @type {number} */ idx) => {
        const noteIdx = g.targets.indexOf(tId);
        ctx.addGameTimer(() => {
          ctx.sendToTarget(tId, {
            type: 'LIGHT', stimId: 0, color: 'blue',
            interactive: false, ignoreMisclick: true,
            label: `${idx + 1}`, sound: 'simon', noteIdx
          });
          ctx.updateDashboardCell(tId, 'blue');
          if (!cfg.includeHost) AudioEngine.simonNote(noteIdx);
        }, 280 + idx * stepMs);

        ctx.addGameTimer(() => {
          const dev = g.devices.find((/** @type {any} */ d) => d.id === splitTargetId(tId).deviceId);
          ctx.sendToTarget(tId, { type: 'OFF', ignoreMisclick: true, label: dev && dev.zones === 1 ? 'OBSERVEZ' : undefined });
          ctx.updateDashboardCell(tId, null);
        }, 280 + idx * stepMs + litMs);
      });

      ctx.addGameTimer(() => {
        if (cfg.level === 3) g.simonSeq = [...g.simonSeq].reverse();
        const stimId = ++g.stimCounter;
        g.simonAccepting = true;
        AudioEngine.tick();
        g.targets.forEach((/** @type {string} */ tId) => g.activeStimuli.set(tId, { stimId, color: 'simon', isHitTarget: true }));
        g.devices.forEach((/** @type {any} */ dev) => {
          ctx.sendToDevice(dev.id, { type: 'SIMON_INPUT', zone: 'all', stimId, verifyOnHost: true });
        });
      }, 280 + seqLen * stepMs + 110);
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g, cfg } = ctx;
      if (!g.simonAccepting) return;
      const expectedTarget = g.simonSeq[g.simonStep];

      if (targetId === expectedTarget) {
        g.score += 1;
        g.validHits += 1;
        g.setValidHits += 1;
        g.reactionTimes.push(msg.reactionMs);
        ctx.recordEvent(targetId, 'blue', 'hit', msg.reactionMs);
        g.simonStep += 1;

        const noteIdx = g.targets.indexOf(targetId);
        const finishedSeq = g.simonStep >= g.simonSeq.length;

        ctx.sendToTarget(targetId, {
          type: 'FLASH', color: 'green', duration: 180,
          label: '✓', sound: 'simon', noteIdx,
          rearmStimId: finishedSeq ? 0 : stim.stimId,
          verifyOnHost: true
        });
        ctx.updateDashboardCell(targetId, 'green');
        ctx.addGameTimer(() => ctx.updateDashboardCell(targetId, null), 180);

        if (finishedSeq) {
          g.simonAccepting = false;
          g.simonSuccessCount += 1;
          g.devices.forEach((/** @type {any} */ dev) => {
            ctx.sendToDevice(dev.id, { type: 'OFF', zone: 'all', ignoreMisclick: true, label: dev.zones === 1 ? 'BRAVO !' : undefined });
          });
          ctx.syncClockAndHUD(true);
          ctx.addGameTimer(() => ctx.spawnNextStimulus(), 460);
        } else {
          ctx.syncClockAndHUD(true);
        }
      } else {
        g.simonAccepting = false;
        g.errors += 1;
        ctx.recordEvent(targetId, 'red', 'error', msg.reactionMs);
        ctx.clearAllTargetsVisual(true);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 340, label: '✕', sound: 'error' });
        if (!cfg.includeHost) AudioEngine.error();
        ctx.syncClockAndHUD(true);
        ctx.addGameTimer(() => ctx.spawnNextStimulus(), 540);
      }
    }
  },

  duel: {
    /** @param {any} ctx */
    getInitialBanner(ctx) {
      return `DUEL · J1 VERT ${ctx.g.duelScores[0]} — ${ctx.g.duelScores[1]} BLEU J2`;
    },

    /** @param {any} ctx */
    spawn(ctx) {
      const { g, cfg } = ctx;
      if (g.targets.length < 2) { ctx.endSession(); return; }

      const tGreen = ctx.pickRandomTarget([]);
      const tBlue = ctx.pickRandomTarget([tGreen]);
      const stimId = ++g.stimCounter;

      g.activeStimuli.set(tGreen, { stimId, color: 'green', isHitTarget: true, player: 1 });
      g.activeStimuli.set(tBlue, { stimId, color: 'blue', isHitTarget: true, player: 2 });

      if (!ctx.safeLightTarget(tGreen, { type: 'LIGHT', stimId, color: 'green', interactive: true, expectHit: true, label: 'J1' })) return;
      if (!ctx.safeLightTarget(tBlue, { type: 'LIGHT', stimId, color: 'blue', interactive: true, expectHit: true, label: 'J2' })) return;
      ctx.updateDashboardCell(tGreen, 'green');
      ctx.updateDashboardCell(tBlue, 'blue');

      if (cfg.level >= 2 && g.targets.length >= 3) {
        const tRed = ctx.pickRandomTarget([tGreen, tBlue]);
        const trapPlayer = Math.random() < 0.5 ? 1 : 2;
        g.activeStimuli.set(tRed, { stimId, color: 'red', isHitTarget: false, player: trapPlayer });
        ctx.sendToTarget(tRed, {
          type: 'LIGHT', stimId, color: 'red',
          interactive: true, expectHit: false,
          label: `✕ J${trapPlayer}`
        });
        ctx.updateDashboardCell(tRed, 'red');
      }
    },

    /** @param {any} ctx @param {string} targetId @param {any} stim @param {any} msg */
    onHit(ctx, targetId, stim, msg) {
      const { g } = ctx;
      g.activeStimuli.clear();
      ctx.clearAllTargetsVisual();

      if (stim.isHitTarget) {
        const pIdx = stim.player === 2 ? 1 : 0;
        g.duelScores[pIdx] += 1;
        g.score = Math.max(g.duelScores[0], g.duelScores[1]);
        g.validHits += 1;
        g.setValidHits += 1;
        g.reactionTimes.push(msg.reactionMs);
        ctx.recordEvent(targetId, stim.color, 'hit', msg.reactionMs);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: stim.color, duration: 160, label: '+1 !' });
      } else {
        const pIdx = stim.player === 2 ? 1 : 0;
        g.duelScores[pIdx] = Math.max(0, g.duelScores[pIdx] - 1);
        g.score = Math.max(g.duelScores[0], g.duelScores[1]);
        g.errors += 1;
        ctx.recordEvent(targetId, 'red', 'error', msg.reactionMs);
        ctx.sendToTarget(targetId, { type: 'FLASH', color: 'red', duration: 240, label: `-1 J${pIdx + 1}`, sound: 'error' });
      }

      ctx.broadcastRuleBanner(`DUEL · J1 VERT ${g.duelScores[0]} — ${g.duelScores[1]} BLEU J2`);
      ctx.syncClockAndHUD(true);
      ctx.addGameTimer(() => ctx.spawnNextStimulus(), 220);
    }
  }
};