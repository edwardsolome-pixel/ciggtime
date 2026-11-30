import { PARAMS } from '../core/params.js';
import { computeLayout, expandRect, pointInRect } from './layout.js';
import { drawPack } from './pack.js';
import { drawCigarette, getTipPoint } from './cigarette.js';
import {
  drawLighter,
  getLighterFlamePoint
} from './lighter.js';
import { drawAshtray } from './ashtray.js';
import { PALETTE as P } from './palette.js';

const LATER_PHASES = new Set(['drawn', 'lighting', 'lit', 'finished']);
const CONTACT_DISTANCE = 54;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function lerp(from, to, t) {
  return from + (to - from) * t;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function createDesktopScene() {
  let layout = computeLayout(window.innerWidth, window.innerHeight);
  let ashtrayRect = { ...layout.ashtray };
  let openProgress = 0;
  let extractProgress = 0;
  let retractProgress = 0;
  let packHideProgress = 0;
  let packHideTarget = false;
  let packReturning = false;
  let lastNow = 0;

  let hoverPack = false;
  let hoverStick = false;
  let hoverLighter = false;

  let lighterRect = { ...layout.lighter };
  let lighterAppear = 0;
  let lighterExit = 0;
  let lighterDragging = false;
  let dragOffset = { x: 0, y: 0 };

  let lastPhase = null;
  let lastAttempts = 0;
  let sparkUntil = 0;
  let sparkSuccess = false;
  let igniteUntil = 0;
  let contactMs = 0;
  let remainingRatio = 1;

  let hoverAshtray = false;
  let ashtrayProgress = 0;
  let ashtrayTapUntil = 0;
  let ashtrayAsh = 0;
  let ashtrayDragging = false;
  let ashtrayDragOffset = { x: 0, y: 0 };
  const ashBursts = [];

  let ashTapAnim = null;
  let displayAngle = null;
  let displayFilterPoint = null;

  let cigaretteDragging = false;
  let cigDragFilter = null;
  let cigDragOffset = { x: 0, y: 0 };
  let cigReturn = null;
  let extinguishAnim = null;

  function clampAshtray(rect) {
    const visible = 28;
    return {
      ...rect,
      x: Math.round(
        clamp(rect.x, visible - rect.w, layout.width - visible)
      ),
      y: Math.round(
        clamp(rect.y, visible - rect.h, layout.height - visible)
      )
    };
  }

  function setPackHidden(hidden) {
    packHideTarget = Boolean(hidden);
  }

  function setPackReturning(returning) {
    packReturning = Boolean(returning);
  }

  function resize() {
    const offset = {
      x: ashtrayRect.x - layout.ashtray.x,
      y: ashtrayRect.y - layout.ashtray.y
    };
    layout = computeLayout(window.innerWidth, window.innerHeight);
    ashtrayRect = clampAshtray({
      ...layout.ashtray,
      x: layout.ashtray.x + offset.x,
      y: layout.ashtray.y + offset.y
    });
    lighterRect = { ...layout.lighter };
    lighterDragging = false;
  }

  function isOpenPhase(state) {
    return (
      state.mode === 'cigarette' &&
      (state.cigarette.phase === 'open' || state.cigarette.phase === 'drawn')
    );
  }

  function hasCigarette(state) {
    return (
      state.mode === 'cigarette' &&
      LATER_PHASES.has(state.cigarette.phase)
    );
  }

  function currentPose() {
    const t = easeOutCubic(extractProgress);
    return {
      filterPoint: {
        x: lerp(layout.cigarette.start.x, layout.cigarette.final.x, t),
        y: lerp(layout.cigarette.start.y, layout.cigarette.final.y, t)
      },
      angle: lerp(
        layout.cigarette.startAngle,
        layout.cigarette.angle,
        t
      ),
      scale: layout.cigarette.scale
    };
  }

  function currentTip() {
    const pose = currentPose();
    return getTipPoint(
      displayFilterPoint ?? pose.filterPoint,
      displayAngle ?? pose.angle,
      pose.scale,
      remainingRatio
    );
  }

  function getExtinguishTarget() {
    const ashtray = ashtrayRect;
    const bowlX = ashtray.x + 25 * ashtray.scale;
    const bowlY = ashtray.y + 10 * ashtray.scale;
    const angle = Math.PI / 2;
    const tipOffset = getTipPoint(
      { x: 0, y: 0 },
      angle,
      layout.cigarette.scale,
      remainingRatio
    );

    return {
      angle,
      filter: {
        x: bowlX - tipOffset.x,
        y: bowlY + 6 - tipOffset.y
      }
    };
  }

  function getExtinguishPose(nowMs) {
    const anim = extinguishAnim;
    const moveMs = PARAMS.cigarette.extinguishMoveMs;
    const twistMs = PARAMS.cigarette.extinguishTwistMs;
    const elapsed = Math.max(0, nowMs - anim.start);
    const moveT = clamp(elapsed / moveMs, 0, 1);
    const moveEase = easeInOutCubic(moveT);

    let filter = {
      x: lerp(anim.fromFilter.x, anim.target.filter.x, moveEase),
      y: lerp(anim.fromFilter.y, anim.target.filter.y, moveEase)
    };
    let angle = lerp(anim.fromAngle, anim.target.angle, moveEase);

    if (elapsed > moveMs) {
      const twistT = clamp((elapsed - moveMs) / twistMs, 0, 1);
      const envelope = Math.sin(Math.PI * twistT);
      const wobble = Math.sin(twistT * Math.PI * 6);

      angle = anim.target.angle + wobble * 0.16 * envelope;
      filter = {
        x: filter.x + Math.sin(twistT * Math.PI * 6 + 0.9) * 2 * envelope,
        y: filter.y + wobble * 3 * envelope
      };
    }

    return { filter, angle };
  }

  function startExtinguishAnimation(nowMs) {
    if (extinguishAnim) return false;

    const pose = currentPose();
    const fromFilter = cigDragFilter
      ? { ...cigDragFilter }
      : displayFilterPoint
        ? { ...displayFilterPoint }
        : { ...pose.filterPoint };

    extinguishAnim = {
      start: nowMs,
      fromFilter,
      fromAngle: displayAngle ?? pose.angle,
      target: getExtinguishTarget()
    };

    cigaretteDragging = false;
    cigDragFilter = null;
    cigReturn = null;
    ashTapAnim = null;
    displayFilterPoint = fromFilter;
    displayAngle = extinguishAnim.fromAngle;
    ashtrayAsh = Math.min(1, ashtrayAsh + 0.18);
    return true;
  }

  function isExtinguishAnimationDone(nowMs) {
    if (!extinguishAnim) return false;
    return (
      nowMs - extinguishAnim.start >=
      PARAMS.cigarette.extinguishMoveMs + PARAMS.cigarette.extinguishTwistMs
    );
  }

  function cancelExtinguishAnimation() {
    extinguishAnim = null;
  }

  function startCigaretteDrag(x, y, state) {
    if (state.mode !== 'cigarette') return false;
    if (state.cigarette.phase !== 'lit') return false;
    if (cigaretteDragging) return false;

    const pose = currentPose();
    cigaretteDragging = true;
    cigReturn = null;
    ashTapAnim = null;
    cigDragFilter = { ...pose.filterPoint };
    cigDragOffset = {
      x: x - pose.filterPoint.x,
      y: y - pose.filterPoint.y
    };
    return true;
  }

  function dragCigarette(x, y) {
    if (!cigaretteDragging) return;

    cigDragFilter = {
      x: Math.round(
        Math.min(layout.width + 120, Math.max(-120, x - cigDragOffset.x))
      ),
      y: Math.round(
        Math.min(layout.height + 120, Math.max(-120, y - cigDragOffset.y))
      )
    };
  }

  function endCigaretteDrag(nowMs, returnToNormal = true) {
    if (!cigaretteDragging) return;

    if (returnToNormal && cigDragFilter) {
      cigReturn = {
        from: { ...cigDragFilter },
        start: nowMs,
        duration: 240
      };
    } else {
      cigReturn = null;
    }

    cigaretteDragging = false;
    cigDragFilter = null;
  }

  function isCigaretteOverAshtray(x, y) {
    const area = expandRect(ashtrayRect, 24);
    if (pointInRect(x, y, area)) return true;

    const tip = currentTip();
    return pointInRect(tip.x, tip.y, area);
  }

  function startAshtrayDrag(x, y) {
    if (ashtrayDragging) return false;
    ashtrayDragging = true;
    ashtrayDragOffset = {
      x: x - ashtrayRect.x,
      y: y - ashtrayRect.y
    };
    return true;
  }

  function dragAshtray(x, y) {
    if (!ashtrayDragging) return;
    ashtrayRect = clampAshtray({
      ...ashtrayRect,
      x: Math.round(x - ashtrayDragOffset.x),
      y: Math.round(y - ashtrayDragOffset.y)
    });
  }

  function endAshtrayDrag() {
    ashtrayDragging = false;
  }

  function getAshTapPose(nowMs) {
    const anim = ashTapAnim;
    const t = clamp((nowMs - anim.start) / anim.duration, 0, 1);

    if (t < 0.28) {
      const k = easeInOutCubic(t / 0.28);
      return {
        filter: {
          x: lerp(anim.fromFilter.x, anim.targetFilter.x, k),
          y: lerp(anim.fromFilter.y, anim.targetFilter.y, k)
        },
        angle: lerp(anim.fromAngle, anim.targetAngle, k)
      };
    }

    if (t < 0.5) {
      const k = clamp((t - 0.28) / 0.22, 0, 1);
      const dip = Math.sin(Math.PI * clamp((t - 0.28) / 0.14, 0, 1));
      return {
        filter: {
          x: anim.targetFilter.x,
          y: anim.targetFilter.y + dip * 5
        },
        angle: anim.targetAngle + Math.sin(Math.PI * k) * 0.04
      };
    }

    const k = easeInOutCubic((t - 0.5) / 0.5);
    return {
      filter: {
        x: lerp(anim.targetFilter.x, anim.fromFilter.x, k),
        y: lerp(anim.targetFilter.y, anim.fromFilter.y, k)
      },
      angle: lerp(anim.targetAngle, anim.fromAngle, k)
    };
  }

  function startAshTap(nowMs) {
    if (ashTapAnim || extinguishAnim || cigaretteDragging) return false;

    const pose = currentPose();
    const fromFilter = displayFilterPoint
      ? { ...displayFilterPoint }
      : { ...pose.filterPoint };
    const fromAngle = displayAngle ?? pose.angle;
    const tip = getTipPoint(
      fromFilter,
      fromAngle,
      pose.scale,
      remainingRatio
    );

    const ashtrayCenterX = ashtrayRect.x + ashtrayRect.w * 0.5;
    const ashtrayCenterY = ashtrayRect.y + ashtrayRect.h * 0.42;
    const direction = ashtrayCenterX < tip.x ? -1 : 1;
    const targetAngle = direction < 0 ? -Math.PI : 0;
    const targetTip = {
      x: ashtrayCenterX,
      y: ashtrayCenterY - 3
    };
    const tipOffset = getTipPoint(
      { x: 0, y: 0 },
      targetAngle,
      pose.scale,
      remainingRatio
    );

    ashTapAnim = {
      start: nowMs,
      duration: 900,
      fromFilter,
      fromAngle,
      targetAngle,
      targetFilter: {
        x: targetTip.x - tipOffset.x,
        y: targetTip.y - tipOffset.y
      }
    };

    return true;
  }

  function lighterAtCigaretteTip(state) {
    if (state.mode !== 'cigarette') return false;
    if (state.cigarette.phase !== 'drawn') return false;
    if (!state.lighter.flame) return false;
    if (extractProgress < 0.75) return false;

    return (
      distance(getLighterFlamePoint(lighterRect), currentTip()) <
      CONTACT_DISTANCE
    );
  }

  function updateContact(state, dtMs) {
    if (!lighterAtCigaretteTip(state)) {
      contactMs = 0;
      return false;
    }

    contactMs = Math.min(
      PARAMS.cigarette.igniteHoldMs,
      contactMs + Math.max(0, dtMs)
    );

    return contactMs >= PARAMS.cigarette.igniteHoldMs;
  }

  function drawContactHeat(ctx, tip, scale, nowMs) {
    const progress = Math.min(1, contactMs / PARAMS.cigarette.igniteHoldMs);
    if (progress <= 0) return;

    const pulse = 0.7 + 0.3 * Math.sin(nowMs / 120);
    const width = (4 + progress * 3) * scale;
    const height = (2 + progress * 2) * scale;

    ctx.globalAlpha = 0.12 + progress * 0.35 * pulse;
    ctx.fillStyle = P.ember;
    ctx.fillRect(
      tip.x - width * 0.75,
      tip.y - height * 1.3,
      width * 1.5,
      height * 2.2
    );
    ctx.globalAlpha = 1;

    ctx.fillStyle = P.emberHot;
    ctx.fillRect(
      tip.x - width / 4,
      tip.y - height,
      width / 2,
      height
    );

    if (progress > 0.35) {
      const tick = Math.floor(nowMs / 70);
      for (let index = 0; index < 4; index += 1) {
        const offsetX = ((tick + index * 3) % 7) - 3;
        const offsetY = ((tick * 2 + index * 5) % 6) - 2;
        ctx.fillStyle = index % 2 === 0 ? P.emberHot : P.ember;
        ctx.fillRect(
          tip.x + offsetX * scale * 0.45,
          tip.y + offsetY * scale * 0.45,
          scale,
          scale
        );
      }
    }
  }

  function drawEmber(ctx, tip, scale, nowMs, lighting, ashAmount) {
    const flicker = (Math.floor(nowMs / 90) * 7) % 3;
    const emberW = 6 * scale;
    const emberH = 2 * scale;
    const ash = clamp(ashAmount, 0, 1);
    const capHeight = Math.round(ash * 8 * scale);

    if (capHeight > 0) {
      const top = tip.y - capHeight;
      const rowHeight = Math.max(1, scale);

      for (let row = 0; row < capHeight; row += rowHeight) {
        const progress = row / Math.max(1, capHeight);
        const width = Math.round(emberW * (0.66 + 0.34 * (1 - progress)));
        const tone =
          row + rowHeight >= capHeight
            ? P.ashDark
            : row % (rowHeight * 2) === 0
              ? P.ash
              : P.ashLight;
        ctx.fillStyle = tone;
        ctx.fillRect(
          tip.x - width / 2 + (progress > 0.5 ? 1 : 0),
          top + row,
          width,
          Math.min(rowHeight, capHeight - row)
        );
      }

      ctx.fillStyle = P.ash;
      ctx.fillRect(tip.x - emberW / 2, top, emberW, Math.max(1, scale));
      ctx.fillStyle = P.ashDark;
      ctx.fillRect(
        tip.x - emberW / 2,
        tip.y - 1,
        emberW,
        Math.max(1, scale * 0.5)
      );
      ctx.fillStyle = P.ashLight;
      ctx.fillRect(
        tip.x - emberW / 3,
        top + 1,
        Math.max(1, scale),
        Math.max(1, scale)
      );
    }

    ctx.globalAlpha = 0.12 + flicker * 0.035;
    ctx.fillStyle = P.ember;
    ctx.fillRect(
      tip.x - emberW * 0.72,
      tip.y - emberH * 1.4,
      emberW * 1.44,
      emberH * 2.6
    );
    ctx.globalAlpha = 1;

    ctx.fillStyle = P.ember;
    ctx.fillRect(tip.x - emberW / 2, tip.y - emberH / 2, emberW, emberH);
    ctx.fillStyle = P.emberHot;
    ctx.fillRect(
      tip.x - emberW / 4,
      tip.y - emberH / 2,
      emberW / 2,
      emberH
    );
    ctx.fillStyle = P.emberCore;
    ctx.fillRect(tip.x - scale / 2, tip.y - scale / 2, scale, scale);

    if (lighting && nowMs < igniteUntil) {
      const tick = Math.floor(nowMs / 55);
      for (let index = 0; index < 5; index += 1) {
        const offsetX = ((tick + index * 3) % 9) - 4;
        const offsetY = ((tick * 2 + index * 5) % 8) - 3;
        ctx.fillStyle = index % 2 === 0 ? P.emberHot : P.ember;
        ctx.fillRect(
          tip.x + offsetX * scale * 0.5,
          tip.y + offsetY * scale * 0.5,
          scale,
          scale
        );
      }
    }
  }

  function updateAshBursts(dtMs) {
    const dt = Math.max(0, dtMs) / 1000;

    for (let index = ashBursts.length - 1; index >= 0; index -= 1) {
      const particle = ashBursts[index];
      particle.life -= dt;
      if (particle.life <= 0) {
        ashBursts.splice(index, 1);
        continue;
      }
      particle.vy += 260 * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
    }
  }

  function drawAshBursts(ctx) {
    for (const particle of ashBursts) {
      ctx.globalAlpha = Math.min(1, (particle.life / particle.maxLife) * 2);
      ctx.fillStyle = particle.color;
      ctx.fillRect(
        Math.round(particle.x),
        Math.round(particle.y),
        particle.size,
        particle.size
      );
    }
    ctx.globalAlpha = 1;
  }

  function tapAshtray(nowMs, spawnAsh = true) {
    ashtrayTapUntil = nowMs + 220;
    if (!spawnAsh) return;

    ashtrayAsh = Math.min(1, ashtrayAsh + 0.28);

    const tip = currentTip();
    const targetX = ashtrayRect.x + ashtrayRect.w * 0.5;
    const targetY = ashtrayRect.y + ashtrayRect.h * 0.42;

    for (let index = 0; index < 8; index += 1) {
      const dx = targetX - tip.x;
      const dy = targetY - tip.y;
      const length = Math.hypot(dx, dy) || 1;
      const speed = 180 + Math.random() * 100;
      const life = 0.4 + Math.random() * 0.25;

      ashBursts.push({
        x: tip.x + (Math.random() * 8 - 4),
        y: tip.y + (Math.random() * 6 - 3),
        vx: (dx / length) * speed + (Math.random() * 16 - 8),
        vy: (dy / length) * speed + (Math.random() * 12 - 6),
        life,
        maxLife: life,
        size: 2 + Math.round(Math.random() * 2),
        color: Math.random() > 0.5 ? P.ash : P.ashDark
      });
    }
  }

  function getMouthPoint() {
    const pose = currentPose();
    const localX = -16 * pose.scale;
    const localY = 8 * pose.scale;
    const cos = Math.cos(pose.angle);
    const sin = Math.sin(pose.angle);
    return {
      x: pose.filterPoint.x + localX * cos - localY * sin,
      y: pose.filterPoint.y + localX * sin + localY * cos
    };
  }

  function getCigaretteHitbox() {
    const pose = currentPose();
    const tip = currentTip();
    return {
      x: tip.x - 30,
      y: tip.y - 24,
      w: 60,
      h: Math.max(70, pose.filterPoint.y - tip.y + 52)
    };
  }

  function drawHoverBrackets(ctx, rect, nowMs) {
    const pulse = 0.6 + 0.25 * Math.sin(nowMs / 170);
    const length = 10;
    const thickness = 2;
    const pad = 3;

    ctx.globalAlpha = pulse;
    ctx.fillStyle = P.hover;

    const left = rect.x - pad;
    const top = rect.y - pad;
    const right = rect.x + rect.w + pad;
    const bottom = rect.y + rect.h + pad;

    ctx.fillRect(left, top, length, thickness);
    ctx.fillRect(left, top, thickness, length);
    ctx.fillRect(right - length, top, length, thickness);
    ctx.fillRect(right - thickness, top, thickness, length);
    ctx.fillRect(left, bottom - thickness, length, thickness);
    ctx.fillRect(left, bottom - length, thickness, length);
    ctx.fillRect(right - length, bottom - thickness, length, thickness);
    ctx.fillRect(right - thickness, bottom - length, thickness, length);

    ctx.globalAlpha = 1;
  }

  function draw(ctx, state, nowMs) {
    const dt = lastNow ? Math.min(100, Math.max(0, nowMs - lastNow)) : 16;
    lastNow = nowMs;

    const phase = state.cigarette.phase;
    if (phase !== 'lit' && extinguishAnim) {
      extinguishAnim = null;
    }
    if (phase === 'lit' || phase === 'finished') {
      remainingRatio = clamp(
        state.cigarette.burnRemainingMs / PARAMS.cigarette.burnMs,
        0,
        1
      );
    } else {
      remainingRatio = 1;
    }
    const openTarget = isOpenPhase(state) ? 1 : 0;
    const openDelta = openTarget - openProgress;
    openProgress += Math.sign(openDelta) * Math.min(Math.abs(openDelta), dt / 170);

    const later = hasCigarette(state);
    const extractDelta = (later ? 1 : 0) - extractProgress;
    extractProgress +=
      Math.sign(extractDelta) * Math.min(Math.abs(extractDelta), dt / 420);

    const retractDelta = (later ? 1 : 0) - retractProgress;
    retractProgress +=
      Math.sign(retractDelta) * Math.min(Math.abs(retractDelta), dt / 520);

    const ashtrayTarget =
      phase === 'lighting' || phase === 'lit' || phase === 'finished' ? 1 : 0;
    const ashtrayDelta = ashtrayTarget - ashtrayProgress;
    ashtrayProgress +=
      Math.sign(ashtrayDelta) * Math.min(Math.abs(ashtrayDelta), dt / 320);

    if (openProgress < 0.001) openProgress = 0;
    if (extractProgress < 0.001) extractProgress = 0;
    if (retractProgress < 0.001) retractProgress = 0;
    if (ashtrayProgress < 0.001) ashtrayProgress = 0;

    if (
      phase !== 'lighting' &&
      phase !== 'lit' &&
      phase !== 'finished' &&
      ashtrayProgress === 0
    ) {
      ashtrayAsh = 0;
      ashBursts.length = 0;
    }

    // Phase transitions that reset or start the lighter.
    if (phase === 'drawn' && lastPhase !== 'drawn') {
      lighterRect = { ...layout.lighter };
      lighterAppear = 0;
      lighterExit = 0;
      lighterDragging = false;
      lastAttempts = state.lighter.attempts;
    }
    if (phase === 'closed' || phase === 'open') {
      lighterRect = { ...layout.lighter };
      lighterAppear = 0;
      lighterExit = 0;
      lighterDragging = false;
      lastAttempts = state.lighter.attempts;
      igniteUntil = 0;
    }
    if (phase === 'lighting' && lastPhase === 'drawn') {
      lighterExit = 0;
      igniteUntil = nowMs + 500;
    }

    const lighterWanted = phase === 'drawn' && extractProgress > 0.45;
    if (lighterWanted) {
      lighterAppear = Math.min(1, lighterAppear + dt / 260);
      lighterExit = 0;
    } else if (
      (phase === 'lighting' || phase === 'lit') &&
      lighterAppear > 0
    ) {
      lighterExit = Math.min(1, lighterExit + dt / 320);
    }

    if (state.lighter.attempts > lastAttempts) {
      sparkUntil = nowMs + 190;
      sparkSuccess = state.lighter.flame;
      lastAttempts = state.lighter.attempts;
    }

    const packHideDelta = (packHideTarget ? 1 : 0) - packHideProgress;
    packHideProgress +=
      Math.sign(packHideDelta) * Math.min(Math.abs(packHideDelta), dt / 280);
    if (packHideProgress < 0.001) packHideProgress = 0;

    const packOffsetY =
      easeInOutCubic(retractProgress) *
        (layout.height - layout.pack.y + 80) +
      easeInOutCubic(packHideProgress) *
        (layout.height - layout.pack.y + layout.pack.h + 40);
    const shiftedPack = {
      ...layout.pack,
      y: layout.pack.y + packOffsetY
    };

    const pose = currentPose();
    const held =
      phase === 'drawn' ||
      phase === 'lighting' ||
      phase === 'lit' ||
      packReturning;

    let filterPoint = pose.filterPoint;

    if (cigaretteDragging && cigDragFilter) {
      filterPoint = cigDragFilter;
    } else if (cigReturn) {
      const t = Math.min(1, (nowMs - cigReturn.start) / cigReturn.duration);
      if (t >= 1) {
        cigReturn = null;
      } else {
        const ease = easeOutCubic(t);
        filterPoint = {
          x: lerp(cigReturn.from.x, pose.filterPoint.x, ease),
          y: lerp(cigReturn.from.y, pose.filterPoint.y, ease)
        };
      }
    }

    if (phase !== 'lit' && ashTapAnim) {
      ashTapAnim = null;
    }

    let activeAngle = pose.angle;

    if (ashTapAnim) {
      const t = (nowMs - ashTapAnim.start) / ashTapAnim.duration;
      if (t >= 1) {
        ashTapAnim = null;
      } else {
        const tapPose = getAshTapPose(nowMs);
        filterPoint = tapPose.filter;
        activeAngle = tapPose.angle;
      }
    }

    if (extinguishAnim) {
      const extPose = getExtinguishPose(nowMs);
      filterPoint = extPose.filter;
      activeAngle = extPose.angle;
    }

    displayFilterPoint = filterPoint;
    displayAngle = activeAngle;

    const tip = getTipPoint(
      filterPoint,
      activeAngle,
      pose.scale,
      remainingRatio
    );

    ctx.clearRect(0, 0, layout.width, layout.height);

    const packVisible =
      phase === 'closed' ||
      phase === 'open' ||
      (later && retractProgress < 1 && shiftedPack.y < layout.height);

    if (packVisible) {
      drawPack(ctx, shiftedPack, {
        openProgress: later || phase === 'open' ? 1 : openProgress,
        hover: hoverPack && !hoverStick && (phase === 'closed' || phase === 'open'),
        nowMs
      });
    }

    if (ashtrayProgress > 0) {
      const ashtrayDrawRect = {
        ...ashtrayRect,
        y: ashtrayRect.y + (1 - ashtrayProgress) * 22
      };
      const tapOffset =
        nowMs < ashtrayTapUntil
          ? Math.round(Math.sin(nowMs / 35) * 3)
          : 0;

      drawAshtray(ctx, ashtrayDrawRect, {
        tapOffset,
        nowMs,
        ashLevel: ashtrayAsh,
        stub: phase === 'finished' && !extinguishAnim
      });

      if (phase === 'lit' && hoverAshtray && !extinguishAnim) {
        drawHoverBrackets(ctx, ashtrayRect, nowMs);
      }
    }

    if (held && extractProgress > 0) {
      const fade = Math.min(1, extractProgress * 2.2);
      ctx.globalAlpha = fade;
      drawCigarette(
        ctx,
        filterPoint,
        activeAngle,
        pose.scale,
        remainingRatio
      );
      ctx.globalAlpha = 1;
    }

    const showLighter =
      (phase === 'drawn' && lighterAppear > 0) ||
      ((phase === 'lighting' || phase === 'lit') && lighterExit < 1);

    if (showLighter) {
      const appearOffset = phase === 'drawn' ? (1 - lighterAppear) * 24 : 0;
      const exitOffset = lighterExit * 48;
      const lighterDrawRect = {
        ...lighterRect,
        y: lighterRect.y + appearOffset + exitOffset
      };

      drawLighter(ctx, lighterDrawRect, {
        flame: phase === 'drawn' && state.lighter.flame,
        nowMs,
        sparkUntil,
        sparkSuccess
      });

      if (phase === 'drawn' && hoverLighter && !lighterDragging) {
        drawHoverBrackets(ctx, lighterRect, nowMs);
      }
    }

    if (phase === 'drawn' && contactMs > 0) {
      drawContactHeat(ctx, tip, pose.scale, nowMs);
    }

    if (phase === 'lighting' || phase === 'lit') {
      drawEmber(
        ctx,
        tip,
        pose.scale,
        nowMs,
        phase === 'lighting',
        state.cigarette.ash
      );
    }

    updateAshBursts(dt);
    drawAshBursts(ctx);

    if (phase === 'open' && hoverStick) {
      const pulse = 0.55 + 0.25 * Math.sin(nowMs / 150);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = P.hover;
      ctx.fillRect(
        layout.pack.x + 4 * layout.pack.scale,
        layout.pack.y + 8 * layout.pack.scale,
        28 * layout.pack.scale,
        layout.pack.scale
      );
      ctx.globalAlpha = 1;
    }

    lastPhase = phase;
  }

  function getHitboxes(state) {
    if (state.mode !== 'cigarette') return [];
    if (extinguishAnim) return [];

    if (state.cigarette.phase === 'closed') {
      return [expandRect(layout.pack, 8)];
    }

    if (state.cigarette.phase === 'open') {
      return [
        expandRect(layout.pack, 8),
        expandRect(layout.exposedRow, 4)
      ];
    }

    if (state.cigarette.phase === 'drawn') {
      return [expandRect(lighterRect, 8)];
    }

    if (state.cigarette.phase === 'lit') {
      return [
        expandRect(ashtrayRect, 8),
        getCigaretteHitbox()
      ];
    }

    return [];
  }

  function hitPack(x, y, state) {
    if (state.mode !== 'cigarette') return false;
    if (
      state.cigarette.phase !== 'closed' &&
      state.cigarette.phase !== 'open'
    ) {
      return false;
    }
    return pointInRect(x, y, layout.pack);
  }

  function hitStick(x, y, state) {
    if (state.mode !== 'cigarette') return false;
    if (state.cigarette.phase !== 'open') return false;
    return pointInRect(x, y, layout.exposedRow);
  }

  function hitLighter(x, y, state) {
    if (state.mode !== 'cigarette') return false;
    if (state.cigarette.phase !== 'drawn') return false;
    if (lighterAppear < 0.2) return false;
    return pointInRect(x, y, expandRect(lighterRect, 6));
  }

  function hitAshtray(x, y, state) {
    if (state.mode !== 'cigarette') return false;
    if (state.cigarette.phase !== 'lit') return false;
    if (ashtrayProgress < 0.4) return false;
    return pointInRect(x, y, expandRect(ashtrayRect, 8));
  }

  function hitCigarette(x, y, state) {
    if (state.mode !== 'cigarette') return false;
    if (state.cigarette.phase !== 'lit') return false;
    return pointInRect(x, y, getCigaretteHitbox());
  }

  function beginLighterDrag(x, y, state) {
    if (!hitLighter(x, y, state)) return false;
    lighterDragging = true;
    dragOffset = { x: x - lighterRect.x, y: y - lighterRect.y };
    return true;
  }

  function dragLighter(x, y) {
    if (!lighterDragging) return;
    lighterRect = {
      ...lighterRect,
      x: Math.round(
        clamp(x - dragOffset.x, 0, layout.width - lighterRect.w)
      ),
      y: Math.round(
        clamp(y - dragOffset.y, 0, layout.height - lighterRect.h)
      )
    };
  }

  function endLighterDrag() {
    lighterDragging = false;
  }

  function setHover(pack, stick, lighter, ashtray) {
    hoverPack = Boolean(pack);
    hoverStick = Boolean(stick);
    hoverLighter = Boolean(lighter);
    hoverAshtray = Boolean(ashtray);
  }

  function getLayout() {
    return { ...layout, ashtray: { ...ashtrayRect } };
  }

  return {
    resize,
    draw,
    getHitboxes,
    hitPack,
    hitStick,
    hitLighter,
    hitAshtray,
    hitCigarette,
    setPackHidden,
    setPackReturning,
    tapAshtray,
    startAshtrayDrag,
    dragAshtray,
    endAshtrayDrag,
    isAshtrayDragging: () => ashtrayDragging,
    startAshTap,
    beginLighterDrag,
    dragLighter,
    endLighterDrag,
    isLighterDragging: () => lighterDragging,
    startCigaretteDrag,
    dragCigarette,
    endCigaretteDrag,
    isCigaretteDragging: () => cigaretteDragging,
    startExtinguishAnimation,
    isExtinguishAnimationDone,
    cancelExtinguishAnimation,
    isCigaretteOverAshtray,
    lighterAtCigaretteTip,
    updateContact,
    currentTip,
    getMouthPoint,
    getCigaretteHitbox,
    getLighterRect: () => ({ ...lighterRect }),
    getLighterFlamePoint: () => getLighterFlamePoint(lighterRect),
    setHover,
    getLayout
  };
}
