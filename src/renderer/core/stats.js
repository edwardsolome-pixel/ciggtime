import { PARAMS } from './params.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function localDateKey(ms) {
  const date = new Date(ms);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createEmptyStats() {
  return {
    days: {},
    lifetime: {
      cigaretteLit: 0,
      cigarettePuffs: 0,
      vapePuffs: 0,
      podUsedPct: 0,
      activeMs: 0
    }
  };
}

function emptyDay() {
  return {
    cigarette: { lit: 0, puffs: 0, activeMs: 0 },
    vape: { puffs: 0, podPct: 0, activeMs: 0 }
  };
}

function cloneDay(day) {
  return {
    cigarette: { ...day.cigarette },
    vape: { ...day.vape }
  };
}

function nonNegative(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function normalizeDay(raw) {
  const day = raw && typeof raw === 'object' ? raw : {};
  const cigarette = day.cigarette && typeof day.cigarette === 'object' ? day.cigarette : {};
  const vape = day.vape && typeof day.vape === 'object' ? day.vape : {};
  return {
    cigarette: {
      lit: nonNegative(cigarette.lit),
      puffs: nonNegative(cigarette.puffs),
      activeMs: nonNegative(cigarette.activeMs)
    },
    vape: {
      puffs: nonNegative(vape.puffs),
      podPct: nonNegative(vape.podPct),
      activeMs: nonNegative(vape.activeMs)
    }
  };
}

export function sanitizeStats(raw) {
  const stats = createEmptyStats();
  if (!raw || typeof raw !== 'object') return stats;

  const days = raw.days && typeof raw.days === 'object' ? raw.days : {};
  for (const [key, day] of Object.entries(days)) {
    if (!DAY_RE.test(key)) continue;
    stats.days[key] = normalizeDay(day);
  }

  const lifetime = raw.lifetime && typeof raw.lifetime === 'object' ? raw.lifetime : {};
  stats.lifetime = {
    cigaretteLit: nonNegative(lifetime.cigaretteLit),
    cigarettePuffs: nonNegative(lifetime.cigarettePuffs),
    vapePuffs: nonNegative(lifetime.vapePuffs),
    podUsedPct: nonNegative(lifetime.podUsedPct),
    activeMs: nonNegative(lifetime.activeMs)
  };

  return stats;
}

/**
 * Tracks per-day and lifetime usage. Mutates its internal stats object.
 * The current active session is kept in memory and folded into snapshots
 * without double-counting when the session ends.
 */
export function createStats({ state, dateKey = localDateKey } = {}) {
  const stats = sanitizeStats(state);

  let sessionStartedAt = null;
  let sessionDateKey = null;
  let sessionMode = 'cigarette';
  let lastActivityAt = null;

  function ensureDay(key) {
    if (!stats.days[key]) stats.days[key] = emptyDay();
    return stats.days[key];
  }

  function prune(nowMs) {
    const cutoffMs = nowMs - (PARAMS.stats.retentionDays - 1) * 86_400_000;
    const cutoffKey = dateKey(cutoffMs);
    for (const key of Object.keys(stats.days)) {
      if (key < cutoffKey) delete stats.days[key];
    }
  }

  function endSession(nowMs = Date.now()) {
    if (sessionStartedAt === null) return 0;

    const elapsed = Math.max(0, nowMs - sessionStartedAt);
    if (elapsed > 0) {
      const day = ensureDay(sessionDateKey);
      if (sessionMode === 'vape') day.vape.activeMs += elapsed;
      else day.cigarette.activeMs += elapsed;
      stats.lifetime.activeMs += elapsed;
      prune(nowMs);
    }

    sessionStartedAt = null;
    sessionDateKey = null;
    lastActivityAt = null;
    return elapsed;
  }

  function touch(nowMs = Date.now(), mode = 'cigarette') {
    const key = dateKey(nowMs);
    const nextMode = mode === 'vape' ? 'vape' : 'cigarette';

    if (
      sessionStartedAt !== null &&
      (key !== sessionDateKey || nextMode !== sessionMode)
    ) {
      endSession(nowMs);
    }

    if (sessionStartedAt === null) {
      sessionStartedAt = nowMs;
      sessionDateKey = key;
      sessionMode = nextMode;
    }

    lastActivityAt = nowMs;
  }

  function tick(nowMs = Date.now(), visible = true) {
    if (sessionStartedAt === null) return;

    if (!visible) {
      endSession(nowMs);
      return;
    }

    if (dateKey(nowMs) !== sessionDateKey) {
      endSession(nowMs);
      return;
    }

    if (nowMs - lastActivityAt >= PARAMS.stats.activeTimeoutMs) {
      endSession(nowMs);
    }
  }

  function record(name, data, nowMs = Date.now(), mode = 'cigarette') {
    touch(nowMs, mode);
    const day = ensureDay(dateKey(nowMs));

    switch (name) {
      case 'cigarette-lit':
        day.cigarette.lit += 1;
        stats.lifetime.cigaretteLit += 1;
        break;
      case 'cigarette-puff':
        day.cigarette.puffs += 1;
        stats.lifetime.cigarettePuffs += 1;
        break;
      case 'vape-puff': {
        day.vape.puffs += 1;
        stats.lifetime.vapePuffs += 1;
        const used = Math.max(0, Number(data?.podUsedPct) || 0);
        if (used > 0) {
          day.vape.podPct += used;
          stats.lifetime.podUsedPct += used;
        }
        break;
      }
      default:
        break;
    }

    prune(nowMs);
  }

  function liveElapsed(nowMs) {
    return sessionStartedAt === null ? 0 : Math.max(0, nowMs - sessionStartedAt);
  }

  function today(nowMs = Date.now()) {
    const key = dateKey(nowMs);
    const day = cloneDay(stats.days[key] ?? emptyDay());

    if (sessionStartedAt !== null && sessionDateKey === key) {
      const elapsed = liveElapsed(nowMs);
      if (sessionMode === 'vape') day.vape.activeMs += elapsed;
      else day.cigarette.activeMs += elapsed;
    }

    return day;
  }

  function lifetime(nowMs = Date.now()) {
    return {
      ...stats.lifetime,
      activeMs: stats.lifetime.activeMs + liveElapsed(nowMs)
    };
  }

  function toPersisted(nowMs = Date.now()) {
    const copy = {
      days: {},
      lifetime: { ...stats.lifetime }
    };

    for (const [key, day] of Object.entries(stats.days)) {
      copy.days[key] = cloneDay(day);
    }

    if (sessionStartedAt !== null) {
      const elapsed = liveElapsed(nowMs);
      if (!copy.days[sessionDateKey]) copy.days[sessionDateKey] = emptyDay();
      if (sessionMode === 'vape') {
        copy.days[sessionDateKey].vape.activeMs += elapsed;
      } else {
        copy.days[sessionDateKey].cigarette.activeMs += elapsed;
      }
      copy.lifetime.activeMs += elapsed;
    }

    return copy;
  }

  function session(nowMs = Date.now()) {
    return {
      active: sessionStartedAt !== null,
      elapsedMs: liveElapsed(nowMs),
      mode: sessionMode
    };
  }

  return {
    touch,
    tick,
    endSession,
    record,
    today,
    lifetime,
    toPersisted,
    session
  };
}
