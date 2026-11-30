import { PARAMS } from './params.js';

/**
 * Converts a WheelEvent-like object's delta into CSS pixels.
 * deltaMode: 0 = pixel, 1 = line, 2 = page.
 */
export function wheelDeltaPx(deltaY, deltaMode = 0, wheelParams = PARAMS.wheel) {
  if (!Number.isFinite(deltaY)) return 0;
  if (deltaMode === 1) return deltaY * wheelParams.lineHeightPx;
  if (deltaMode === 2) return deltaY * wheelParams.pageHeightPx;
  return deltaY;
}

/**
 * Stateful gate that turns raw wheel events into at most one semantic
 * inhale/exhale per gesture burst. Reversing direction is always accepted
 * immediately so the toy stays responsive.
 */
export function createWheelGate({
  deadzonePx = PARAMS.wheel.deadzonePx,
  cooldownMs = PARAMS.wheel.cooldownMs,
  wheelParams = PARAMS.wheel
} = {}) {
  let lastDirection = 0;
  let lastAcceptedAt = Number.NEGATIVE_INFINITY;

  return {
    push(deltaY, deltaMode = 0, nowMs = 0) {
      const pixels = wheelDeltaPx(deltaY, deltaMode, wheelParams);
      const direction = pixels > deadzonePx ? 1 : pixels < -deadzonePx ? -1 : 0;
      if (direction === 0) return null;

      if (direction === lastDirection && nowMs - lastAcceptedAt < cooldownMs) {
        return null;
      }

      lastDirection = direction;
      lastAcceptedAt = nowMs;
      return direction > 0 ? 'down' : 'up';
    },

    reset() {
      lastDirection = 0;
      lastAcceptedAt = Number.NEGATIVE_INFINITY;
    }
  };
}
