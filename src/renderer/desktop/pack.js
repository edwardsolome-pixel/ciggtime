import { PALETTE as P } from './palette.js';

function withAlpha(ctx, alpha, fn) {
  ctx.globalAlpha = alpha;
  fn();
  ctx.globalAlpha = 1;
}

export function drawPack(ctx, pack, { openProgress = 0, hover = false, nowMs = 0 } = {}) {
  const { x, y, scale } = pack;
  const progress = Math.min(1, Math.max(0, openProgress));

  const block = (px, py, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x + px * scale, y + py * scale, w * scale, h * scale);
  };
  const clear = (px, py, w, h) => {
    ctx.clearRect(x + px * scale, y + py * scale, w * scale, h * scale);
  };

  // Contact shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.17)';
  ctx.fillRect(x + 5 * scale, y + 45 * scale, 28 * scale, scale);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
  ctx.fillRect(x + 8 * scale, y + 46 * scale, 22 * scale, scale);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.06)';
  ctx.fillRect(x + 12 * scale, y + 47 * scale, 14 * scale, scale);

  // Front-only silhouette with clipped pixel corners.
  block(2, 3, 32, 42, P.outline);
  clear(2, 3, 1, 1);
  clear(33, 3, 1, 1);
  clear(3, 3, 1, 1);
  clear(32, 3, 1, 1);
  clear(2, 44, 1, 1);
  clear(33, 44, 1, 1);

  // Front face and inner bevels. No side plane.
  block(3, 4, 30, 40, P.cream);
  block(4, 4, 28, 1, P.creamLight);
  block(4, 5, 26, 1, P.creamLight);
  block(4, 6, 1, 36, P.creamLight);
  block(31, 5, 1, 38, P.creamShade);
  block(30, 7, 1, 34, P.creamShade);
  block(4, 42, 28, 1, P.creamShade);
  block(5, 43, 26, 1, P.creamDark);

  // Shading texture and a faint diagonal sheen.
  for (let row = 8; row < 41; row += 3) {
    block(30, row, 1, 1, P.cream);
  }
  for (let col = 5; col < 30; col += 4) {
    block(col, 41, 2, 1, P.creamShade);
  }
  block(6, 8, 1, 1, P.creamShade);
  block(9, 13, 1, 1, P.creamShade);
  block(26, 11, 1, 1, P.creamShade);
  block(7, 38, 1, 1, P.creamShade);
  block(27, 36, 1, 1, P.creamShade);
  block(5, 16, 1, 1, P.creamLight);
  block(6, 17, 1, 1, P.creamLight);
  block(7, 18, 1, 1, P.creamLight);

  // Gold pinstripes, red band and its shading.
  block(3, 23, 30, 1, P.goldDark);
  block(3, 24, 30, 1, P.gold);
  block(3, 25, 30, 9, P.red);
  block(3, 25, 30, 1, P.redLight);
  block(3, 26, 30, 1, 'rgba(255, 255, 255, 0.10)');
  block(3, 33, 30, 1, P.redDark);
  block(3, 34, 30, 1, P.goldDark);
  block(3, 35, 30, 1, P.gold);
  block(30, 26, 2, 7, P.redDark);
  block(29, 26, 1, 7, P.redLight);
  for (let col = 6; col < 29; col += 5) {
    block(col, 32, 2, 1, P.redDark);
  }
  for (let col = 8; col < 29; col += 4) {
    block(col, 27, 1, 1, P.redLight);
  }

  // Small diamond emblem above the band.
  block(17, 17, 2, 1, P.goldDark);
  block(16, 18, 4, 1, P.gold);
  block(15, 19, 6, 2, P.gold);
  block(16, 21, 4, 1, P.goldDark);
  block(17, 22, 2, 1, P.goldDark);
  block(17, 19, 2, 2, P.goldLight);

  // Cream label with a tiny cigarette glyph.
  block(7, 27, 20, 5, P.goldDark);
  block(8, 28, 18, 3, P.creamLight);
  block(8, 31, 18, 1, P.creamShade);
  block(8, 32, 18, 1, P.redDark);
  block(9, 29, 2, 1, P.red);
  block(12, 29, 9, 1, P.paperShade);
  block(12, 30, 9, 1, P.paperLight);
  block(21, 29, 3, 1, P.filter);
  block(21, 30, 3, 1, P.filterDark);
  block(23, 29, 1, 1, P.emberHot);

  // Closed lid fades out while the pack opens.
  const closedAlpha = 1 - progress;
  if (closedAlpha > 0.01) {
    withAlpha(ctx, closedAlpha, () => {
      block(3, 3, 30, 10, P.creamLight);
      block(4, 4, 28, 1, P.creamLight);
      block(4, 5, 28, 6, P.cream);
      block(3, 11, 30, 1, P.creamShade);
      block(4, 12, 28, 1, P.outlineSoft);
      block(30, 4, 2, 7, P.creamShade);
      block(31, 5, 1, 5, P.creamDark);
      block(4, 4, 1, 7, P.creamLight);
      block(28, 5, 4, 4, P.red);
      block(29, 6, 2, 2, P.redLight);
      block(6, 6, 3, 1, 'rgba(255, 255, 255, 0.30)');
      block(10, 9, 1, 1, P.creamShade);
      block(20, 8, 1, 1, P.creamShade);
      block(25, 9, 1, 1, P.creamShade);
    });
  }

  // Open lid sits behind the cigarette row, showing its inner paper face.
  if (progress > 0.01) {
    withAlpha(ctx, progress, () => {
      const lift = Math.round(progress * 9);
      const lidTop = 3 - lift;

      block(3, lidTop, 30, 1, P.outline);
      block(3, lidTop + 1, 30, 8, P.outline);
      block(4, lidTop + 1, 28, 8, P.paper);
      block(4, lidTop + 1, 28, 1, P.paperLight);
      block(5, lidTop + 2, 26, 4, P.paper);
      block(5, lidTop + 6, 26, 2, P.creamShade);
      block(4, lidTop + 8, 28, 1, P.creamDark);
      block(30, lidTop + 1, 2, 8, P.creamShade);
      block(6, lidTop + 2, 3, 1, P.paperLight);
      block(6, lidTop + 4, 24, 1, P.paperShade);
      block(6, lidTop + 6, 24, 1, P.paperShade);
      block(28, lidTop + 1, 4, 2, P.redDark);
      block(5, 2, 3, 1, P.outlineSoft);
      block(28, 2, 3, 1, P.outlineSoft);
    });
  }

  // Open cavity and the full row of cigarettes.
  if (progress > 0.01) {
    withAlpha(ctx, progress, () => {
      block(4, 3, 28, 14, P.tobaccoDark);
      block(5, 4, 26, 2, P.outlineSoft);
      block(5, 6, 26, 10, P.tobacco);
      block(6, 5, 24, 1, P.tobaccoLight);
      block(29, 4, 2, 12, P.outlineSoft);
      block(4, 3, 28, 1, P.creamLight);

      // All cigarettes sit on one line; their paper continues down behind
      // the interior wall and is cut off at the same place.
      const rowTop = Math.round((Math.sin(nowMs / 1000) + 1) / 2);

      for (let index = 0; index < 7; index += 1) {
        const stickX = 4 + index * 4;

        // White paper runs down into the pack, not just a floating sliver.
        block(stickX, rowTop + 6, 3, 6, P.paper);
        block(stickX + 1, rowTop + 6, 1, 6, P.paperLight);
        block(stickX + 2, rowTop + 6, 1, 6, P.paperShade);

        // Longer orange filter with a soft highlight and shadow.
        block(stickX, rowTop, 3, 6, P.filter);
        block(stickX, rowTop, 3, 1, P.filterLight);
        block(stickX, rowTop + 5, 3, 1, P.filterDark);
        block(stickX + 1, rowTop, 1, 3, P.filterLight);
        block(stickX + 2, rowTop + 1, 1, 3, P.filterDark);

        // Tiny ragged filter edge.
        if (index % 3 === 0) block(stickX, rowTop - 1, 1, 1, P.filterDark);
        if (index % 3 === 1) block(stickX + 2, rowTop - 1, 1, 1, P.filterLight);

        if (index < 6) {
          block(stickX + 3, rowTop, 1, 11, P.outlineSoft);
        }
      }

      // Brown interior wall: restores the v3 cavity and cuts every white
      // paper at one clean horizontal line.
      block(4, 8, 28, 9, P.tobaccoDark);
      block(4, 8, 28, 1, P.outlineSoft);
      block(5, 9, 26, 2, P.outlineSoft);
      block(5, 11, 26, 5, P.tobacco);
      block(6, 12, 24, 1, P.tobaccoLight);
      block(29, 9, 2, 7, P.outlineSoft);
      block(4, 16, 28, 1, P.tobaccoDark);
    });
  }

  // Hover corner brackets.
  if (hover) {
    const pulse = 0.62 + 0.25 * Math.sin(nowMs / 170);
    ctx.globalAlpha = pulse;

    const thickness = 1;
    const length = 6;
    const left = -1;
    const top = 2;
    const right = 35;
    const bottom = 47;

    block(left, top, length, thickness, P.hover);
    block(left, top, thickness, length, P.hover);
    block(right - length + 1, top, length, thickness, P.hover);
    block(right, top, thickness, length, P.hover);
    block(left, bottom, length, thickness, P.hover);
    block(left, bottom - length + 1, thickness, length, P.hover);
    block(right - length + 1, bottom, length, thickness, P.hover);
    block(right, bottom - length + 1, thickness, length, P.hover);

    ctx.globalAlpha = 1;
  }
}
