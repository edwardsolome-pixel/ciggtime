import { PALETTE as P } from './palette.js';

export const ASHTRAY_LOGICAL = Object.freeze({ width: 50, height: 26 });

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function ellipse(block, cx, cy, rx, ry, color) {
  const top = Math.ceil(cy - ry);
  const bottom = Math.floor(cy + ry);

  for (let y = top; y <= bottom; y += 1) {
    const dy = (y - cy) / ry;
    if (Math.abs(dy) > 1) continue;
    const half = Math.sqrt(1 - dy * dy) * rx;
    const x0 = Math.round(cx - half);
    const x1 = Math.round(cx + half);
    if (x1 >= x0) block(x0, y, x1 - x0 + 1, 1, color);
  }
}

export function drawAshtray(
  ctx,
  rect,
  { tapOffset = 0, nowMs = 0, ashLevel = 0, stub = false } = {}
) {
  const { x, y, scale } = rect;
  const ox = x + tapOffset;

  const block = (lx, ly, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(ox + lx * scale, y + ly * scale, w * scale, h * scale);
  };

  // Contact shadow.
  ellipse(block, 25, 24, 22, 2.2, 'rgba(0, 0, 0, 0.16)');
  ellipse(block, 25, 25, 16, 1.5, 'rgba(0, 0, 0, 0.08)');

  // Shallow cyan ceramic body.
  ellipse(block, 25, 15, 23, 8.5, P.ceramicDeep);
  ellipse(block, 25, 15, 22, 7.7, P.ceramicDark);
  ellipse(block, 25, 16, 21, 6, P.ceramicShadow);
  ellipse(block, 25, 17, 18, 4.5, P.ceramic);
  block(6, 19, 6, 2, P.ceramicLight);
  block(36, 20, 6, 1, P.ceramicShadow);
  block(13, 22, 24, 1, P.ceramicDeep);

  // Thick top rim.
  ellipse(block, 25, 10, 23, 7.5, P.ceramicDeep);
  ellipse(block, 25, 10, 22, 6.8, P.ceramic);
  ellipse(block, 25, 10, 20, 5.8, P.ceramicLight);
  ellipse(block, 25, 10, 18, 5, P.ceramic);
  ellipse(block, 25, 10.5, 17, 4.6, P.ceramicShadow);

  // Inner bowl.
  ellipse(block, 25, 10, 14, 4.1, P.ceramicDeep);
  ellipse(block, 25, 10, 12.5, 3.4, '#0b222b');
  ellipse(block, 25, 9.5, 10, 2.5, '#123843');
  ellipse(block, 25, 9, 6, 1.5, '#0d2d38');

  // Two notches in the left and right rim.
  ellipse(block, 8, 11, 4, 2.1, P.ceramicDeep);
  ellipse(block, 8, 11, 3, 1.3, '#0b222b');
  ellipse(block, 42, 11, 4, 2.1, P.ceramicDeep);
  ellipse(block, 42, 11, 3, 1.3, '#0b222b');
  block(4, 9, 4, 1, P.ceramicBright);
  block(10, 8, 3, 1, P.ceramicLight);
  block(38, 8, 3, 1, P.ceramicLight);
  block(43, 9, 4, 1, P.ceramicBright);
  block(3, 14, 3, 1, P.ceramicShadow);
  block(44, 14, 3, 1, P.ceramicShadow);

  // Rim shine and ceramic dithering.
  block(8, 6, 7, 1, P.ceramicBright);
  block(9, 7, 4, 1, 'rgba(255, 255, 255, 0.55)');
  block(20, 5, 4, 1, P.ceramicLight);
  block(32, 6, 4, 1, P.ceramicLight);
  block(11, 13, 2, 1, P.ceramicShadow);
  block(37, 12, 2, 1, P.ceramicShadow);
  block(17, 20, 2, 1, P.ceramicLight);
  block(30, 21, 2, 1, P.ceramicShadow);

  // Ash knocked into the bowl stays here.
  const ash = clamp(ashLevel, 0, 1);
  if (ash > 0.01) {
    const width = 3 + ash * 11;
    const height = 1 + ash * 3.2;

    ellipse(block, 25, 10, width / 2 + 1, height / 2 + 0.6, P.ceramicDeep);
    ellipse(block, 25, 10, width / 2, height / 2, P.ashDark);
    ellipse(block, 25, 9.5, width / 2 - 1, height / 2 - 0.4, P.ash);
    block(24, 8, 2, 1, P.ashLight);
    block(22 + Math.round(ash * 4), 10, 1, 1, P.ashDark);
    block(28, 9, 1, 1, P.ashLight);
  }

  // Finished cigarette stub resting across the bowl.
  if (stub) {
    block(13, 9, 2, 3, P.ashDark);
    block(15, 9, 17, 3, P.paper);
    block(15, 9, 17, 1, P.paperLight);
    block(15, 11, 17, 1, P.paperShade);
    block(32, 9, 7, 3, P.filter);
    block(32, 9, 7, 1, P.filterLight);
    block(32, 11, 7, 1, P.filterDark);
    block(34, 9, 1, 3, P.filterLight);
    block(13, 9, 1, 3, P.outlineSoft);
    block(39, 9, 1, 3, P.outlineSoft);
    block(18, 8, 2, 1, P.ash);
    block(27, 12, 3, 1, P.ash);
    block(22, 12, 1, 1, P.ashDark);
  }

  // A soft cyan sheen across the body.
  block(7, 17, 7, 1, 'rgba(184, 244, 245, 0.35)');
  block(10, 18, 4, 1, 'rgba(184, 244, 245, 0.20)');

  if (tapOffset !== 0) {
    ctx.globalAlpha = 0.3 + 0.2 * Math.sin(nowMs / 45);
    block(4, 5, 42, 2, P.ceramicBright);
    ctx.globalAlpha = 1;
  }
}
