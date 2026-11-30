export const SCHEMA_VERSION = 1;

const MODES = new Set(['cigarette', 'vape']);
const VAPE_PHASES = new Set(['idle', 'charging']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_VOLUME = 0.6;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clampNumber(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function nonNegativeInt(value, fallback = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.round(value));
}

function nonNegativeNumber(value, fallback = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, value);
}

export function createDefaultState(now = new Date()) {
  return {
    schemaVersion: SCHEMA_VERSION,
    savedAt: now.toISOString(),
    lastMode: 'cigarette',
    settings: {
      muted: false,
      volume: DEFAULT_VOLUME,
      showIntro: true,
      autoHideSec: 60
    },
    vape: {
      podPct: 100,
      batteryPct: 100,
      phase: 'idle',
      chargeStartedAt: null,
      chargeStartPct: null
    },
    stats: {
      days: {},
      lifetime: {
        cigaretteLit: 0,
        cigarettePuffs: 0,
        vapePuffs: 0,
        podUsedPct: 0,
        activeMs: 0
      }
    }
  };
}

function normalizeDay(raw) {
  const day = isPlainObject(raw) ? raw : {};
  const cigarette = isPlainObject(day.cigarette) ? day.cigarette : {};
  const vape = isPlainObject(day.vape) ? day.vape : {};

  return {
    cigarette: {
      lit: nonNegativeInt(cigarette.lit),
      puffs: nonNegativeInt(cigarette.puffs),
      activeMs: nonNegativeInt(cigarette.activeMs)
    },
    vape: {
      puffs: nonNegativeInt(vape.puffs),
      podPct: nonNegativeNumber(vape.podPct),
      activeMs: nonNegativeInt(vape.activeMs)
    }
  };
}

/**
 * Validates and normalizes a persisted state snapshot.
 * Throws when the payload is not usable at all; unknown future schema versions
 * must never be overwritten silently, so they throw as well.
 */
export function normalizeState(raw, now = new Date()) {
  if (!isPlainObject(raw)) throw new Error('State must be an object');
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported state schema: ${String(raw.schemaVersion)}`);
  }

  const defaults = createDefaultState(now);
  const settings = isPlainObject(raw.settings) ? raw.settings : {};
  const vape = isPlainObject(raw.vape) ? raw.vape : {};
  const stats = isPlainObject(raw.stats) ? raw.stats : {};
  const lifetime = isPlainObject(stats.lifetime) ? stats.lifetime : {};
  const rawDays = isPlainObject(stats.days) ? stats.days : {};

  const days = {};
  for (const [date, day] of Object.entries(rawDays)) {
    if (!DATE_RE.test(date)) continue;
    days[date] = normalizeDay(day);
  }

  let phase = VAPE_PHASES.has(vape.phase) ? vape.phase : 'idle';
  let chargeStartedAt =
    typeof vape.chargeStartedAt === 'number' &&
    Number.isFinite(vape.chargeStartedAt) &&
    vape.chargeStartedAt > 0
      ? vape.chargeStartedAt
      : null;
  let chargeStartPct = clampNumber(vape.chargeStartPct, 0, 100, 0);

  if (phase === 'charging' && (chargeStartedAt === null || vape.batteryPct >= 100)) {
    phase = 'idle';
    chargeStartedAt = null;
    chargeStartPct = null;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    savedAt:
      typeof raw.savedAt === 'string' && !Number.isNaN(Date.parse(raw.savedAt))
        ? raw.savedAt
        : defaults.savedAt,
    lastMode: MODES.has(raw.lastMode) ? raw.lastMode : 'cigarette',
    settings: {
      muted: typeof settings.muted === 'boolean' ? settings.muted : defaults.settings.muted,
      volume: clampNumber(settings.volume, 0, 1, defaults.settings.volume),
      showIntro:
        typeof settings.showIntro === 'boolean'
          ? settings.showIntro
          : defaults.settings.showIntro,
      autoHideSec: clampNumber(
        settings.autoHideSec,
        0,
        600,
        defaults.settings.autoHideSec
      )
    },
    vape: {
      podPct: clampNumber(vape.podPct, 0, 100, 100),
      batteryPct: clampNumber(vape.batteryPct, 0, 100, 100),
      phase,
      chargeStartedAt: phase === 'charging' ? chargeStartedAt : null,
      chargeStartPct: phase === 'charging' ? chargeStartPct : null
    },
    stats: {
      days,
      lifetime: {
        cigaretteLit: nonNegativeInt(lifetime.cigaretteLit),
        cigarettePuffs: nonNegativeInt(lifetime.cigarettePuffs),
        vapePuffs: nonNegativeInt(lifetime.vapePuffs),
        podUsedPct: nonNegativeNumber(lifetime.podUsedPct),
        activeMs: nonNegativeInt(lifetime.activeMs)
      }
    }
  };
}
