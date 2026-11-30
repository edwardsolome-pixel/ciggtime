import { computeLayout, expandRect, pointInRect } from './layout.js';
import { PALETTE as P } from './palette.js';

const SPRITE_URL = 'assets/sprites/vape-270.png';
const SCREEN = Object.freeze({ x: 28, y: 146, w: 50, h: 94 });
const PORT = Object.freeze({ x: 77, y: 235, w: 28, h: 35 });
const BLOCK = 3;

const DIGITS = Object.freeze({
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '%': ['#.#', '..#', '.#.', '#..', '#.#']
});

const COLORS = Object.freeze({
  screenBg: '#111426',
  screenText: '#eafffb',
  green: '#9bff6a',
  yellow: '#ffe45c',
  orange: '#ff9f43',
  red: '#ff6b57',
  purple: '#b38cff',
  cyan: '#7af5e2',
  amber: '#ffb24f',
  darkAmber: '#8a5a26',
  darkRed: '#6e352e'
});

const sprite = new Image();
let spriteReady = false;
sprite.decoding = 'async';
sprite.src = SPRITE_URL;
sprite.onload = () => {
  spriteReady = true;
};
sprite.onerror = () => {
  console.error('[vape] sprite load failed:', SPRITE_URL);
};

function drawGlyph(px, x, y, pattern, color) {
  for (let row = 0; row < pattern.length; row += 1) {
    for (let col = 0; col < pattern[row].length; col += 1) {
      if (pattern[row][col] === '#') {
        px(x + col * BLOCK, y + row * BLOCK, BLOCK, BLOCK, color);
      }
    }
  }
}

function drawNumber(px, x, y, value, color) {
  const text = String(Math.round(Math.max(0, Math.min(100, value)))).padStart(
    2,
    '0'
  );
  for (let index = 0; index < text.length; index += 1) {
    drawGlyph(px, x + index * (BLOCK * 4), y, DIGITS[text[index]], color);
  }
}

function drawHoverBrackets(ctx, rect, nowMs, color = P.hover) {
  const pulse = 0.6 + 0.25 * Math.sin(nowMs / 170);
  const length = 9;
  const thickness = 2;
  const pad = 4;

  ctx.globalAlpha = pulse;
  ctx.fillStyle = color;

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

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export function createVapeScene() {
  let layout = computeLayout(window.innerWidth, window.innerHeight);
  let vapeRect = { ...layout.vape };
  let hoverDevice = false;
  let hoverPort = false;
  let tapUntil = 0;
  let hideProgress = 0;
  let hideTarget = false;
  let lastNow = 0;
  let vapeDragging = false;
  let vapeDragOffset = { x: 0, y: 0 };

  function clampVape(rect) {
    const visible = 28;
    return {
      ...rect,
      x: Math.round(
        Math.min(
          layout.width - visible,
          Math.max(visible - rect.w, rect.x)
        )
      ),
      y: Math.round(
        Math.min(
          layout.height - visible,
          Math.max(visible - rect.h, rect.y)
        )
      )
    };
  }

  function resize() {
    const offset = {
      x: vapeRect.x - layout.vape.x,
      y: vapeRect.y - layout.vape.y
    };
    layout = computeLayout(window.innerWidth, window.innerHeight);
    vapeRect = clampVape({
      ...layout.vape,
      x: layout.vape.x + offset.x,
      y: layout.vape.y + offset.y
    });
  }

  function setHover(device, port) {
    hoverDevice = Boolean(device);
    hoverPort = Boolean(port);
  }

  function tap(nowMs) {
    tapUntil = nowMs + 170;
  }

  function reset() {
    hoverDevice = false;
    hoverPort = false;
    tapUntil = 0;
    hideTarget = false;
    hideProgress = 0;
    lastNow = 0;
    vapeDragging = false;
  }

  function setHidden(hidden) {
    hideTarget = Boolean(hidden);
  }

  function startVapeDrag(x, y) {
    if (vapeDragging) return false;
    vapeDragging = true;
    vapeDragOffset = {
      x: x - vapeRect.x,
      y: y - vapeRect.y
    };
    return true;
  }

  function dragVape(x, y) {
    if (!vapeDragging) return;
    vapeRect = clampVape({
      ...vapeRect,
      x: Math.round(x - vapeDragOffset.x),
      y: Math.round(y - vapeDragOffset.y)
    });
  }

  function endVapeDrag() {
    vapeDragging = false;
  }

  function setVapePosition(position) {
    if (
      !position ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y)
    ) {
      return;
    }
    vapeRect = clampVape({
      ...vapeRect,
      x: Math.round(position.x),
      y: Math.round(position.y)
    });
  }

  function drawScreen(ctx, vape, sx, sy, nowMs) {
    const phase = vape.phase;
    const pod = Math.max(0, Math.min(100, vape.podPct));
    const battery = Math.max(0, Math.min(100, vape.batteryPct));
    const podEmpty = pod <= 0.001 && phase !== 'charging';
    const batteryDead = battery <= 0 && phase !== 'charging';
    const charging = phase === 'charging';
    const blink = Math.floor(nowMs / 280) % 2 === 0;
    const dim = phase === 'idle' && !podEmpty && !batteryDead ? 0.55 : 1;

    ctx.save();
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(sx, sy, SCREEN.w, SCREEN.h, 4);
    } else {
      ctx.rect(sx, sy, SCREEN.w, SCREEN.h);
    }
    ctx.clip();
    ctx.fillStyle = COLORS.screenBg;
    ctx.fillRect(sx, sy, SCREEN.w, SCREEN.h);

    const px = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(
        sx + Math.round(x),
        sy + Math.round(y),
        Math.round(w),
        Math.round(h)
      );
    };

    ctx.globalAlpha = dim;

    const oilTone = podEmpty
      ? blink
        ? COLORS.amber
        : COLORS.darkAmber
      : COLORS.screenText;
    const plusTone = podEmpty ? COLORS.amber : COLORS.green;

    // Plus sign and oil percentage.
    px(3, 11, BLOCK, BLOCK * 3, plusTone);
    px(0, 14, BLOCK * 3, BLOCK, plusTone);
    drawNumber(px, 15, 8, pod, oilTone);

    // Colored spectrum rows, denser than the cigarette smoke.
    const waveColors = [
      COLORS.green,
      COLORS.yellow,
      COLORS.orange,
      COLORS.red,
      COLORS.purple
    ];
    const energy = 0.45 + (Math.max(0, Math.min(100, vape.vapor)) / 100) * 0.55;
    for (let row = 0; row < 5; row += 1) {
      const y = 30 + row * 6;
      for (let segment = 0; segment < 8; segment += 1) {
        const wave = Math.sin(
          segment * 1.3 + row * 1.8 + nowMs / 260
        );
        px(
          3 + segment * 6,
          y + (wave > 0.25 ? 1 : 0),
          4,
          2,
          energy > row * 0.13 ? waveColors[row] : '#1b2340'
        );
      }
    }

    const batteryTone = batteryDead
      ? blink
        ? COLORS.red
        : COLORS.darkRed
      : charging
        ? COLORS.cyan
        : battery < 20
          ? COLORS.amber
          : COLORS.screenText;
    drawNumber(px, 4, 72, battery, batteryTone);
    drawGlyph(px, 39, 72, DIGITS['%'], batteryTone);

    if (charging) {
      const boltTone = blink ? COLORS.cyan : COLORS.green;
      px(2, 2, 46, 1, COLORS.cyan);
      px(2, 91, 46, 1, COLORS.cyan);
      px(2, 2, 1, 90, COLORS.cyan);
      px(47, 2, 1, 90, COLORS.cyan);
      px(35, 24, 10, 20, '#071115');
      px(40, 25, 3, 6, boltTone);
      px(36, 30, 7, 3, boltTone);
      px(40, 30, 3, 3, boltTone);
      px(36, 33, 3, 3, boltTone);
      px(40, 34, 3, 6, boltTone);
    } else if (batteryDead) {
      const tone = blink ? COLORS.red : COLORS.darkRed;
      px(3, 2, 44, 1, tone);
      px(3, 91, 44, 1, tone);
    } else if (podEmpty) {
      const tone = blink ? COLORS.amber : COLORS.darkAmber;
      px(3, 2, 44, 1, tone);
      px(3, 91, 44, 1, tone);
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function chargePortPoint(rect) {
    // The socket lives on the lower-right side of the device. Its position
    // never depends on which screen edge the cable comes from.
    return {
      x: Math.round(rect.x + PORT.x + PORT.w),
      y: Math.round(rect.y + PORT.y + PORT.h * 0.5)
    };
  }

  function nearestScreenEdge(point) {
    const distances = {
      left: point.x,
      right: layout.width - point.x,
      top: point.y,
      bottom: layout.height - point.y
    };
    return Object.keys(distances).reduce((best, key) =>
      distances[key] < distances[best] ? key : best
    );
  }

  function cableRoute(rect, port, edge) {
    const clearance = 8;
    const right = Math.min(
      layout.width,
      Math.round(rect.x + rect.w + clearance)
    );
    const top = Math.max(0, Math.round(rect.y - clearance));
    const bottom = Math.min(
      layout.height,
      Math.round(rect.y + rect.h + clearance)
    );

    if (edge === 'right') {
      return [
        { x: layout.width, y: port.y },
        { x: port.x, y: port.y }
      ];
    }
    if (edge === 'top') {
      return [
        { x: right, y: 0 },
        { x: right, y: port.y },
        { x: port.x, y: port.y }
      ];
    }
    if (edge === 'bottom') {
      return [
        { x: right, y: layout.height },
        { x: right, y: port.y },
        { x: port.x, y: port.y }
      ];
    }

    // From the left, pass below the device, then up its right side into the
    // socket. If there is no room below, pass above it instead.
    const hasRoomBelow = rect.y + rect.h + clearance <= layout.height;
    const aroundY = hasRoomBelow ? bottom : top;
    return [
      { x: 0, y: aroundY },
      { x: right, y: aroundY },
      { x: right, y: port.y },
      { x: port.x, y: port.y }
    ];
  }

  function paintCableSegments(ctx, points, color, grow) {
    ctx.fillStyle = color;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      if (a.y === b.y) {
        ctx.fillRect(
          Math.min(a.x, b.x),
          a.y - grow,
          Math.abs(b.x - a.x),
          grow * 2 + 1
        );
      } else {
        ctx.fillRect(
          a.x - grow,
          Math.min(a.y, b.y),
          grow * 2 + 1,
          Math.abs(b.y - a.y)
        );
      }
    }
  }

  function drawCablePath(ctx, rect) {
    // Cable starts at the nearest screen edge and reaches the fixed
    // lower-right socket without crossing the device body.
    const port = chargePortPoint(rect);
    const edge = nearestScreenEdge(port);
    const points = cableRoute(rect, port, edge);

    paintCableSegments(ctx, points, '#050a0d', 3);
    paintCableSegments(ctx, points, '#c4d1d4', 1);
    ctx.fillStyle = '#f3ffff';
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      if (a.y === b.y) {
        ctx.fillRect(Math.min(a.x, b.x), a.y - 1, Math.abs(b.x - a.x), 1);
      } else {
        ctx.fillRect(a.x - 1, Math.min(a.y, b.y), 1, Math.abs(b.y - a.y));
      }
    }

    // Socket at the screen edge where the cable enters the desktop.
    const wall = points[0];
    const horizontal = edge === 'left' || edge === 'right';
    ctx.fillStyle = '#050a0d';
    if (horizontal) {
      ctx.fillRect(edge === 'left' ? 0 : layout.width - 8, wall.y - 6, 8, 13);
    } else {
      ctx.fillRect(wall.x - 6, edge === 'top' ? 0 : layout.height - 8, 13, 8);
    }
    ctx.fillStyle = '#d8e3e5';
    if (horizontal) {
      ctx.fillRect(edge === 'left' ? 2 : layout.width - 6, wall.y - 3, 4, 7);
    } else {
      ctx.fillRect(wall.x - 3, edge === 'top' ? 2 : layout.height - 6, 7, 4);
    }
  }

  function drawCablePlug(ctx, rect) {
    // Fixed connector on the device's lower-right charging port.
    const port = chargePortPoint(rect);
    ctx.fillStyle = '#050a0d';
    ctx.fillRect(port.x - 4, port.y - 6, 17, 13);
    ctx.fillStyle = '#d8e3e5';
    ctx.fillRect(port.x - 2, port.y - 3, 13, 7);
    ctx.fillStyle = '#f3ffff';
    ctx.fillRect(port.x - 2, port.y - 2, 8, 1);
    ctx.fillStyle = '#9bff6a';
    ctx.fillRect(port.x + 9, port.y - 5, 2, 2);
  }

  function draw(ctx, state, nowMs) {
    if (!state || state.mode !== 'vape') return;

    const dt = lastNow ? Math.min(100, Math.max(0, nowMs - lastNow)) : 16;
    lastNow = nowMs;
    const hideDelta = (hideTarget ? 1 : 0) - hideProgress;
    hideProgress +=
      Math.sign(hideDelta) * Math.min(Math.abs(hideDelta), dt / 280);
    if (hideProgress < 0.001) hideProgress = 0;

    const hideOffset =
      easeInOutCubic(hideProgress) *
      (layout.height - vapeRect.y + 40);
    const rect = {
      ...vapeRect,
      y: vapeRect.y + hideOffset
    };
    const bob = nowMs < tapUntil ? 1 : 0;
    ctx.clearRect(0, 0, layout.width, layout.height);

    if (state.vape.phase === 'charging') {
      drawCablePath(ctx, rect);
    }

    if (spriteReady) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, rect.x, rect.y + bob);
      drawScreen(
        ctx,
        state.vape,
        rect.x + SCREEN.x,
        rect.y + bob + SCREEN.y,
        nowMs
      );
    }

    if (state.vape.phase === 'charging') {
      drawCablePlug(ctx, rect);
    }

    if (hideTarget || hideProgress > 0.01) return;

    if (hoverPort) {
      drawHoverBrackets(
        ctx,
        {
          x: rect.x + PORT.x,
          y: rect.y + PORT.y,
          w: PORT.w,
          h: PORT.h
        },
        nowMs,
        COLORS.cyan
      );
    } else if (hoverDevice) {
      drawHoverBrackets(ctx, rect, nowMs);
    }
  }

  function getHitboxes(state) {
    if (!state || state.mode !== 'vape') return [];
    return [expandRect(vapeRect, 8)];
  }

  function hitDevice(x, y, state) {
    if (!state || state.mode !== 'vape') return false;
    return pointInRect(x, y, expandRect(vapeRect, 8));
  }

  function getChargePortRect() {
    return {
      x: vapeRect.x + PORT.x,
      y: vapeRect.y + PORT.y,
      w: PORT.w,
      h: PORT.h
    };
  }

  function hitChargePort(x, y, state) {
    if (!state || state.mode !== 'vape') return false;
    return pointInRect(x, y, expandRect(getChargePortRect(), 4));
  }

  function getMouthPoint() {
    return {
      x: vapeRect.x + vapeRect.w * 0.5,
      y: vapeRect.y
    };
  }

  function getLayout() {
    return { ...layout, vape: { ...vapeRect } };
  }

  return {
    resize,
    draw,
    setHover,
    tap,
    reset,
    setHidden,
    startVapeDrag,
    dragVape,
    endVapeDrag,
    setVapePosition,
    isVapeDragging: () => vapeDragging,
    getVapeRect: () => ({ ...vapeRect }),
    getHitboxes,
    hitDevice,
    hitChargePort,
    getChargePortRect,
    getMouthPoint,
    getLayout
  };
}
