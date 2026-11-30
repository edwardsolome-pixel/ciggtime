import { PALETTE as P } from './palette.js';

export const LIGHTER_LOGICAL = Object.freeze({ width: 26, height: 54 });

export function drawLighter(
  ctx,
  rect,
  { flame = false, nowMs = 0, sparkUntil = 0, sparkSuccess = false } = {}
) {
  const { x, y, scale } = rect;

  const block = (lx, ly, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x + lx * scale, y + ly * scale, w * scale, h * scale);
  };
  const clear = (lx, ly, w, h) => {
    ctx.clearRect(x + lx * scale, y + ly * scale, w * scale, h * scale);
  };

  // Contact shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.fillRect(x + 4 * scale, y + 53 * scale, 18 * scale, scale);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
  ctx.fillRect(x + 7 * scale, y + 54 * scale, 12 * scale, scale);

  // Red plastic body.
  block(2, 14, 22, 40, P.outline);
  clear(2, 14, 1, 1);
  clear(23, 14, 1, 1);
  clear(2, 53, 1, 1);
  clear(23, 53, 1, 1);

  block(3, 15, 20, 38, P.red);
  block(4, 16, 2, 34, P.redLight);
  block(20, 16, 2, 34, P.redDark);
  block(4, 50, 18, 3, P.redDark);
  block(5, 15, 18, 1, P.redLight);
  block(4, 16, 18, 1, P.redLight);

  for (let row = 18; row < 49; row += 3) {
    block(21, row, 1, 1, P.red);
  }
  for (let col = 6; col < 20; col += 4) {
    block(col, 49, 2, 1, P.redDark);
  }

  // Cream label with a tiny flame emblem.
  block(6, 32, 15, 9, P.outlineSoft);
  block(7, 33, 13, 7, P.creamLight);
  block(8, 34, 11, 1, P.gold);
  block(7, 39, 13, 1, P.creamShade);
  block(12, 35, 3, 3, P.red);
  block(13, 36, 1, 1, P.goldLight);
  block(10, 37, 7, 1, P.creamShade);

  // Metal hood.
  block(2, 5, 22, 11, P.outline);
  clear(2, 5, 1, 1);
  clear(23, 5, 1, 1);
  block(3, 6, 20, 9, P.metalLight);
  block(4, 7, 18, 1, P.metalWhite);
  block(4, 8, 18, 4, P.metal);
  block(4, 12, 18, 2, P.metalDark);
  block(21, 6, 2, 8, P.metalDark);
  block(3, 6, 1, 8, P.metalWhite);
  block(4, 5, 18, 1, P.metalLight);

  // Cutout behind the wheel.
  block(14, 4, 10, 10, P.outline);
  block(15, 5, 8, 8, P.metalDark);
  block(16, 6, 6, 6, P.metal);

  // Serrated flint wheel; the stripes spin briefly after a flick.
  block(15, 2, 8, 8, P.outline);
  block(16, 3, 6, 6, P.metal);
  const spinning = nowMs < sparkUntil;
  const spin = spinning ? Math.floor(nowMs / 45) % 2 : 0;
  for (let column = 16; column < 22; column += 1) {
    block(
      column,
      3,
      1,
      6,
      (column + spin) % 2 === 0 ? P.metalWhite : P.metalDark
    );
  }
  block(17, 4, 4, 4, P.metalDark);
  block(18, 5, 2, 2, P.metalLight);
  block(19, 3, 1, 1, P.metalWhite);

  // Flame guard and lever.
  block(11, 4, 3, 10, P.outlineSoft);
  block(12, 5, 1, 8, P.metalLight);
  block(13, 6, 1, 7, P.metalDark);
  block(5, 9, 7, 5, P.outlineSoft);
  block(6, 10, 5, 3, P.metalDark);
  block(6, 10, 5, 1, P.metalLight);

  // Flint sparks after a flick.
  if (nowMs < sparkUntil) {
    const tick = Math.floor(nowMs / 40);
    block(17 + (tick % 3), (tick % 2), 1, 1, P.emberHot);
    block(21 - (tick % 4), 1 + (tick % 2), 1, 1, P.ember);
    block(19, 6, 1, 1, P.emberCore);
    if (sparkSuccess) {
      block(16, 1, 7, 1, P.ember);
      block(17, 0, 5, 1, P.emberHot);
    }
  }

  // Flame.
  if (flame) {
    const flicker = Math.floor(nowMs / 80) % 3;
    const height = 9 + flicker;

    ctx.globalAlpha = 0.16;
    block(14, -6, 11, 15, P.ember);
    ctx.globalAlpha = 1;

    block(17, 2 - height, 4, height, P.ember);
    block(16, 0, 6, 3, P.ember);
    block(18, 2 - height + 1, 2, height - 2, P.emberHot);
    block(18, 0, 1, 2, P.emberCore);
    block(17, 1, 1, 1, P.emberHot);
  }
}

export function getLighterFlamePoint(rect) {
  return {
    x: rect.x + 19 * rect.scale,
    y: rect.y + 1 * rect.scale
  };
}
