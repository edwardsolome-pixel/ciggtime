/**
 * Single source of truth for tunable game values.
 * The DEVLOG "关键参数事实表" must stay in sync with this file.
 */
export const PARAMS = Object.freeze({
  wheel: Object.freeze({
    deadzonePx: 4,
    cooldownMs: 110,
    lineHeightPx: 33,
    pageHeightPx: 240
  }),

  cigarette: Object.freeze({
    burnMs: 300_000,
    igniteHoldMs: 1_500,
    extraBurnPerPuffMs: 2_500,
    lungCapacity: 100,
    inhaleAmount: 25,
    ashFullMs: 30_000,
    ashMinFlick: 0.08,
    finishedHoldMs: 2_500,
    extinguishMoveMs: 300,
    extinguishTwistMs: 760,
    firstPuffCoughChance: 0.05
  }),

  vape: Object.freeze({
    podCapacityPct: 100,
    puffsPerDevice: 2000,
    podPerPuffPct: 100 / 2000,
    batteryCapacityPct: 100,
    batteryLifeMs: 10 * 60 * 60 * 1000,
    vaporCapacity: 100,
    inhaleVapor: 25,
    exhaleVisualMultiplier: 1.6,
    chargePctPerMinute: 100 / 30,
    chargeFullMs: 30 * 60 * 1000
  }),

  stats: Object.freeze({
    activeTimeoutMs: 120_000,
    retentionDays: 30
  }),

  audio: Object.freeze({
    defaultVolume: 0.6,
    maxVoices: 16,
    perSoundCooldownMs: 80
  })
});
