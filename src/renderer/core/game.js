import { PARAMS } from './params.js';

const CIGARETTE = PARAMS.cigarette;
const VAPE = PARAMS.vape;

function clamp(value, min, max, fallback = min) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function audio(name) {
  return { type: 'audio', name };
}

function particle(name, data = {}) {
  return { type: 'particles', name, ...data };
}

function stat(name, data = {}) {
  return { type: 'stat', name, ...data };
}

function activity() {
  return { type: 'activity' };
}

export function createGameState(mode = 'cigarette') {
  return {
    mode: mode === 'vape' ? 'vape' : 'cigarette',
    cigarette: {
      phase: 'closed',
      burnRemainingMs: CIGARETTE.burnMs,
      lungSmoke: 0,
      lightingRemainingMs: 0,
      ash: 0,
      finishedElapsedMs: 0,
      puffs: 0,
      coughChecked: false,
      lastPuffAt: Number.NEGATIVE_INFINITY
    },
    vape: {
      phase: 'idle',
      podPct: 100,
      batteryPct: 100,
      vapor: 0,
      chargeStartedAt: null,
      chargeStartPct: null,
      lastPuffAt: Number.NEGATIVE_INFINITY
    },
    lighter: {
      flame: false,
      attempts: 0
    }
  };
}

export function hydrateGameState(persisted, nowMs = Date.now()) {
  const state = createGameState();
  if (!persisted || typeof persisted !== 'object') return state;

  state.mode = persisted.lastMode === 'vape' ? 'vape' : 'cigarette';

  const vape = persisted.vape && typeof persisted.vape === 'object' ? persisted.vape : {};
  state.vape.podPct = clamp(vape.podPct, 0, 100, 100);
  state.vape.batteryPct = clamp(vape.batteryPct, 0, 100, 100);

  if (
    vape.phase === 'charging' &&
    typeof vape.chargeStartedAt === 'number' &&
    Number.isFinite(vape.chargeStartedAt) &&
    vape.chargeStartedAt > 0
  ) {
    state.vape.phase = 'charging';
    state.vape.chargeStartedAt = vape.chargeStartedAt;
    state.vape.chargeStartPct = clamp(
      vape.chargeStartPct,
      0,
      100,
      state.vape.batteryPct
    );
  }

  // A charge that finished while the app was closed is settled by the first
  // TICK/RESUME so that its completion effects still fire consistently.
  return state;
}

export function getPersistedVape(state) {
  const charging = state.vape.phase === 'charging';
  return {
    podPct: state.vape.podPct,
    batteryPct: state.vape.batteryPct,
    phase: charging ? 'charging' : 'idle',
    chargeStartedAt: charging ? state.vape.chargeStartedAt : null,
    chargeStartPct: charging ? state.vape.chargeStartPct : null
  };
}

function cloneState(previous) {
  return {
    mode: previous.mode,
    cigarette: { ...previous.cigarette },
    vape: { ...previous.vape },
    lighter: { ...previous.lighter }
  };
}

function resetLighter(state) {
  state.lighter.flame = false;
  state.lighter.attempts = 0;
}

function resetVapeDevice(vape) {
  vape.podPct = VAPE.podCapacityPct;
  vape.batteryPct = VAPE.batteryCapacityPct;
  vape.vapor = 0;
  vape.phase = 'idle';
  vape.chargeStartedAt = null;
  vape.chargeStartPct = null;
  vape.lastPuffAt = Number.NEGATIVE_INFINITY;
}

function resetCigarette(cigarette) {
  cigarette.phase = 'closed';
  cigarette.burnRemainingMs = CIGARETTE.burnMs;
  cigarette.lungSmoke = 0;
  cigarette.lightingRemainingMs = 0;
  cigarette.ash = 0;
  cigarette.finishedElapsedMs = 0;
  cigarette.puffs = 0;
  cigarette.coughChecked = false;
  cigarette.lastPuffAt = Number.NEGATIVE_INFINITY;
}

function finishCigarette(cigarette, effects) {
  if (cigarette.phase === 'finished') return;
  cigarette.phase = 'finished';
  cigarette.burnRemainingMs = 0;
  cigarette.lungSmoke = 0;
  cigarette.finishedElapsedMs = 0;
  cigarette.ash = 0;
  effects.push(audio('extinguish'), particle('cigaretteFinished'));
}

function advanceCharging(vape, nowMs, effects) {
  if (vape.phase !== 'charging') return;
  if (!vape.chargeStartedAt) {
    vape.phase = 'idle';
    return;
  }

  if (nowMs < vape.chargeStartedAt) {
    vape.chargeStartedAt = nowMs;
    vape.chargeStartPct = vape.batteryPct;
  }

  const start = clamp(vape.chargeStartPct, 0, 100, 0);
  const elapsedMinutes = Math.max(0, (nowMs - vape.chargeStartedAt) / 60_000);
  const pct = start + elapsedMinutes * VAPE.chargePctPerMinute;

  if (pct >= 100) {
    vape.batteryPct = 100;
    vape.phase = 'idle';
    vape.chargeStartedAt = null;
    vape.chargeStartPct = null;
    effects.push(audio('chargeComplete'));
  } else {
    vape.batteryPct = Math.min(99.99, pct);
  }
}

function switchMode(state, mode, effects) {
  if (mode !== 'cigarette' && mode !== 'vape') return;
  if (mode === state.mode) return;

  resetCigarette(state.cigarette);
  resetLighter(state);
  state.cigarette.lungSmoke = 0;
  state.vape.vapor = 0;
  if (state.vape.phase !== 'charging') {
    if (state.vape.batteryPct <= 0) {
      state.vape.phase = 'dead';
    } else if (state.vape.podPct <= 0) {
      state.vape.phase = 'podEmpty';
    } else {
      state.vape.phase = 'idle';
    }
  }

  state.mode = mode;
  effects.push(
    particle('clear'),
    { type: 'session', action: 'end' },
    { type: 'mode', mode }
  );
}

export function reduce(previous, event) {
  const effects = [];
  const state = cloneState(previous);
  const nowMs = Number.isFinite(event?.nowMs) ? event.nowMs : 0;

  switch (event?.type) {
    case 'TICK': {
      const dtMs = clamp(event.dtMs, 0, 250, 0);

      advanceCharging(state.vape, nowMs, effects);

      if (state.mode === 'cigarette') {
        const cigarette = state.cigarette;

        if (cigarette.phase === 'lighting') {
          cigarette.lightingRemainingMs -= dtMs;
          if (cigarette.lightingRemainingMs <= 0) {
            cigarette.phase = 'lit';
            cigarette.lightingRemainingMs = 0;
            cigarette.burnRemainingMs = CIGARETTE.burnMs;
            cigarette.ash = 0;
            cigarette.lungSmoke = 0;
            effects.push(
              audio('ignite'),
              particle('ignite'),
              stat('cigarette-lit')
            );
          }
        } else if (cigarette.phase === 'lit') {
          cigarette.burnRemainingMs -= dtMs;

          if (cigarette.burnRemainingMs <= 0) {
            finishCigarette(cigarette, effects);
          } else {
            cigarette.ash = Math.min(
              1,
              cigarette.ash + dtMs / CIGARETTE.ashFullMs
            );
            if (cigarette.ash >= 1) {
              cigarette.ash = 0;
              effects.push(particle('ashDrop'));
            }
          }
        } else if (cigarette.phase === 'finished') {
          cigarette.finishedElapsedMs += dtMs;
          if (cigarette.finishedElapsedMs >= CIGARETTE.finishedHoldMs) {
            resetCigarette(cigarette);
            resetLighter(state);
            effects.push(particle('clear'));
          }
        }
      }

      break;
    }

    case 'BATTERY_TICK': {
      const vape = state.vape;
      const wasCharging = vape.phase === 'charging';
      advanceCharging(vape, nowMs, effects);

      if (
        !wasCharging &&
        vape.phase !== 'charging' &&
        vape.podPct < VAPE.podCapacityPct &&
        vape.batteryPct > 0
      ) {
        const dtMs = Math.max(0, Number(event.dtMs) || 0);
        vape.batteryPct = Math.max(
          0,
          vape.batteryPct - (dtMs / VAPE.batteryLifeMs) * 100
        );
        if (vape.batteryPct <= 0) {
          vape.batteryPct = 0;
          vape.phase = 'dead';
          effects.push(audio('vapeError'));
        }
      }
      break;
    }

    case 'RESUME': {
      advanceCharging(state.vape, nowMs, effects);
      break;
    }

    case 'SUSPEND':
      break;

    case 'CLICK_PACK': {
      if (state.mode !== 'cigarette') break;
      const cigarette = state.cigarette;

      if (cigarette.phase === 'closed') {
        cigarette.phase = 'open';
        resetLighter(state);
        effects.push(audio('packOpen'), activity());
      } else if (cigarette.phase === 'open') {
        cigarette.phase = 'closed';
        resetLighter(state);
        effects.push(audio('packClose'), activity());
      } else if (cigarette.phase === 'finished') {
        resetCigarette(cigarette);
        resetLighter(state);
        effects.push(
          audio('packClose'),
          particle('clearCigarette'),
          activity()
        );
      }
      break;
    }

    case 'CLICK_STICK': {
      if (state.mode !== 'cigarette') break;
      if (state.cigarette.phase !== 'open') break;
      state.cigarette.phase = 'drawn';
      resetLighter(state);
      effects.push(audio('stickDraw'), activity());
      break;
    }

    case 'PUT_BACK_CIGARETTE': {
      if (state.mode !== 'cigarette') break;
      if (
        state.cigarette.phase !== 'drawn' &&
        state.cigarette.phase !== 'open'
      ) {
        break;
      }
      state.cigarette.phase = 'closed';
      state.cigarette.lungSmoke = 0;
      resetLighter(state);
      effects.push(audio('packClose'));
      break;
    }

    case 'EXTINGUISH_LIGHTER': {
      if (state.mode !== 'cigarette') break;
      if (state.cigarette.phase !== 'drawn') break;
      if (!state.lighter.flame) break;

      state.lighter.flame = false;
      effects.push(audio('lighterOut'), activity());
      break;
    }

    case 'FLICK_LIGHTER': {
      if (state.mode !== 'cigarette') break;
      if (state.cigarette.phase !== 'drawn') break;
      if (state.lighter.flame) break;

      state.lighter.attempts += 1;
      const roll = Number.isFinite(event.roll)
        ? Math.min(1, Math.max(0, event.roll))
        : 0.5;
      const success =
        state.lighter.attempts >= 3 ||
        roll < (state.lighter.attempts === 1 ? 0.5 : 0.8);

      if (success) {
        state.lighter.flame = true;
        effects.push(
          audio('lighter'),
          particle('lighterSpark', { success: true }),
          activity()
        );
      } else {
        effects.push(
          audio('lighterFlick'),
          particle('lighterSpark', { success: false }),
          activity()
        );
      }
      break;
    }

    case 'LIGHT_CIGARETTE': {
      if (state.mode !== 'cigarette') break;
      if (state.cigarette.phase !== 'drawn') break;
      if (!state.lighter.flame) break;

      state.cigarette.phase = 'lighting';
      state.cigarette.lightingRemainingMs = 300;
      state.lighter.flame = false;
      effects.push(activity());
      break;
    }

    case 'CLICK_DEVICE': {
      if (state.mode !== 'vape') break;
      const vape = state.vape;

      if (vape.phase === 'idle') {
        if (vape.batteryPct <= 0) {
          vape.phase = 'dead';
          effects.push(audio('vapeError'));
        } else if (vape.podPct <= 0) {
          vape.phase = 'podEmpty';
          effects.push(audio('vapeError'));
        } else {
          vape.phase = 'ready';
          effects.push(audio('vapePickup'), activity());
        }
      } else if (vape.phase === 'ready') {
        vape.phase = 'idle';
        effects.push(audio('vapePutDown'), activity());
      }
      break;
    }

    case 'DISCARD_DEVICE': {
      if (state.mode !== 'vape') break;
      const vape = state.vape;
      if (vape.podPct > 1e-6 && vape.phase !== 'podEmpty') break;

      resetVapeDevice(vape);
      effects.push(audio('podSwap'), activity());
      break;
    }

    case 'START_CHARGE': {
      if (state.mode !== 'vape') break;
      const vape = state.vape;
      if (vape.batteryPct >= VAPE.batteryCapacityPct) break;
      if (vape.phase === 'charging') break;

      vape.phase = 'charging';
      vape.chargeStartedAt = nowMs;
      vape.chargeStartPct = vape.batteryPct;
      effects.push(audio('chargeStart'), activity());
      break;
    }

    case 'STOP_CHARGE': {
      if (state.mode !== 'vape') break;
      const vape = state.vape;
      if (vape.phase !== 'charging') break;

      vape.phase = 'idle';
      vape.chargeStartedAt = null;
      vape.chargeStartPct = null;
      effects.push(audio('vapePutDown'), activity());
      break;
    }

    case 'EXTINGUISH': {
      if (state.mode !== 'cigarette') break;
      if (state.cigarette.phase !== 'lit') break;

      const cigarette = state.cigarette;
      cigarette.phase = 'finished';
      cigarette.burnRemainingMs = 0;
      cigarette.lungSmoke = 0;
      cigarette.ash = 0;
      cigarette.finishedElapsedMs = 0;

      effects.push(audio('extinguish'), activity());
      break;
    }

    case 'FLICK_ASH': {
      if (state.mode !== 'cigarette') break;
      if (state.cigarette.phase !== 'lit') break;

      const hadAsh = state.cigarette.ash > CIGARETTE.ashMinFlick;
      effects.push(audio('ashTap'), activity());

      if (hadAsh) {
        state.cigarette.ash = 0;
        effects.push(particle('ashFlick'));
      }
      break;
    }

    case 'INHALE': {
      if (state.mode === 'cigarette') {
        const cigarette = state.cigarette;
        if (cigarette.phase !== 'lit') break;
        if (cigarette.lungSmoke >= CIGARETTE.lungCapacity) break;

        cigarette.puffs += 1;
        cigarette.lungSmoke = Math.min(
          CIGARETTE.lungCapacity,
          cigarette.lungSmoke + CIGARETTE.inhaleAmount
        );
        cigarette.burnRemainingMs = Math.max(
          0,
          cigarette.burnRemainingMs - CIGARETTE.extraBurnPerPuffMs
        );
        cigarette.lastPuffAt = nowMs;
        effects.push(
          audio('cigaretteInhale'),
          stat('cigarette-puff'),
          activity()
        );

        if (cigarette.burnRemainingMs <= 0) {
          finishCigarette(cigarette, effects);
        } else {
          cigarette.ash = Math.min(1, cigarette.ash + 0.035);
          if (cigarette.ash >= 1) {
            cigarette.ash = 0;
            effects.push(particle('ashDrop'));
          }
        }
      } else if (state.mode === 'vape') {
        const vape = state.vape;

        if (vape.phase === 'podEmpty') {
          effects.push(audio('vapeError'));
          break;
        }
        if (vape.phase === 'dead' || vape.batteryPct <= 0) {
          vape.phase = 'dead';
          effects.push(audio('vapeError'));
          break;
        }
        if (vape.phase === 'charging') {
          break;
        }
        if (vape.phase !== 'ready') {
          break;
        }

        vape.podPct = Math.max(0, vape.podPct - VAPE.podPerPuffPct);
        vape.vapor = Math.min(
          VAPE.vaporCapacity,
          vape.vapor + VAPE.inhaleVapor
        );
        vape.lastPuffAt = nowMs;
        effects.push(
          audio('vapeInhale'),
          stat('vape-puff', { podUsedPct: VAPE.podPerPuffPct }),
          activity()
        );

        if (vape.podPct <= 1e-6) {
          vape.podPct = 0;
          vape.phase = 'podEmpty';
          effects.push(audio('vapeError'));
        }
      }
      break;
    }

    case 'EXHALE': {
      if (state.mode === 'cigarette') {
        const cigarette = state.cigarette;
        if (cigarette.phase !== 'lit') break;
        if (cigarette.lungSmoke <= 0) break;

        const released = cigarette.lungSmoke;
        const isFirstExhale = !cigarette.coughChecked;
        cigarette.lungSmoke = 0;
        cigarette.coughChecked = true;

        const power = clamp(released / CIGARETTE.lungCapacity, 0.15, 1);
        effects.push(
          audio('cigaretteExhale'),
          particle('exhale-cigarette', {
            amount: released,
            power
          }),
          activity()
        );

        if (
          isFirstExhale &&
          Number.isFinite(event.coughRoll) &&
          clamp(event.coughRoll, 0, 1, 1) < CIGARETTE.firstPuffCoughChance
        ) {
          effects.push(audio('cough'));
        }
      } else if (state.mode === 'vape') {
        const vape = state.vape;
        if (vape.phase === 'charging') {
          break;
        }
        if (vape.vapor <= 0) {
          break;
        }

        const released = vape.vapor;
        vape.vapor = 0;

        const power = clamp(released / VAPE.vaporCapacity, 0.15, 1);
        effects.push(
          audio('vapeExhale'),
          particle('exhale-vape', {
            amount: Math.round(released * VAPE.exhaleVisualMultiplier),
            power
          }),
          activity()
        );
      }
      break;
    }

    case 'SWITCH_MODE':
      switchMode(state, event.mode, effects);
      break;

    default:
      break;
  }

  return { state, effects };
}
