import { PALETTE as P } from './palette.js';

export const SPRITE_WIDTH = 100;
export const SPRITE_HEIGHT = 16;
export const BODY_TOP = 4;
export const BODY_HEIGHT = 8;
const FILTER_END = 22;
const END_X = 99;

let cachedSprite = null;

function createSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_WIDTH;
  canvas.height = SPRITE_HEIGHT;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const px = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };

  // White paper body with subtle dithering and seams.
  px(FILTER_END, BODY_TOP, END_X - FILTER_END, BODY_HEIGHT, P.paper);
  px(FILTER_END, BODY_TOP, END_X - FILTER_END, 1, P.paperLight);
  px(FILTER_END, BODY_TOP + 1, END_X - FILTER_END, 1, P.paperLight);
  px(FILTER_END, BODY_TOP + BODY_HEIGHT - 2, END_X - FILTER_END, 1, P.paperShade);
  px(FILTER_END, BODY_TOP + BODY_HEIGHT - 1, END_X - FILTER_END, 1, P.creamShade);

  for (let x = FILTER_END + 1; x < END_X - 1; x += 3) {
    px(x, BODY_TOP + BODY_HEIGHT - 3, 1, 1, P.paperShade);
  }
  for (let x = FILTER_END + 2; x < END_X - 1; x += 4) {
    px(x, BODY_TOP + 2, 1, 1, P.paperLight);
  }
  for (const seam of [38, 56, 74]) {
    px(seam, BODY_TOP + 1, 1, BODY_HEIGHT - 2, P.paperShade);
  }
  px(30, BODY_TOP + 3, 1, 1, P.creamShade);
  px(47, BODY_TOP + 5, 2, 1, P.paperShade);
  px(66, BODY_TOP + 3, 1, 1, P.creamShade);
  px(80, BODY_TOP + 5, 2, 1, P.paperShade);

  // Orange filter with bands and a slightly ragged mouth end.
  px(0, BODY_TOP, FILTER_END, BODY_HEIGHT, P.filter);
  px(0, BODY_TOP, FILTER_END, 1, P.filterLight);
  px(0, BODY_TOP + BODY_HEIGHT - 1, FILTER_END, 1, P.filterDark);
  px(2, BODY_TOP + 1, FILTER_END - 4, 1, P.filterLight);
  for (const band of [6, 12, 18]) {
    px(band, BODY_TOP + 1, 1, BODY_HEIGHT - 2, P.filterDark);
  }
  for (const band of [8, 14]) {
    px(band, BODY_TOP + 2, 1, 3, P.filterLight);
  }
  px(0, BODY_TOP + 3, 1, 3, P.filterDark);
  ctx.clearRect(1, BODY_TOP, 1, 1);
  ctx.clearRect(0, BODY_TOP + BODY_HEIGHT - 1, 1, 1);
  ctx.clearRect(1, BODY_TOP + BODY_HEIGHT - 2, 1, 1);

  // Flat paper end; no tobacco cross-section in the unlit, front-view state.
  px(END_X, BODY_TOP, 1, BODY_HEIGHT, P.paperShade);
  px(END_X, BODY_TOP, 1, 1, P.creamShade);
  px(END_X, BODY_TOP + BODY_HEIGHT - 1, 1, 1, P.creamShade);
  px(END_X - 1, BODY_TOP, 1, 1, P.paperLight);
  px(END_X - 1, BODY_TOP + BODY_HEIGHT - 1, 1, 1, P.paperShade);

  return canvas;
}

export function getCigaretteSprite() {
  if (!cachedSprite) cachedSprite = createSprite();
  return cachedSprite;
}

function visibleLength(remainingRatio) {
  const ratio = Math.min(1, Math.max(0, remainingRatio));
  return FILTER_END + (END_X - FILTER_END) * ratio;
}

export function drawCigarette(ctx, filterPoint, angle, scale, remainingRatio = 1) {
  const sprite = getCigaretteSprite();
  const sourceWidth = visibleLength(remainingRatio);

  ctx.save();
  ctx.translate(filterPoint.x, filterPoint.y);
  ctx.rotate(angle);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    sprite,
    0,
    0,
    sourceWidth,
    SPRITE_HEIGHT,
    0,
    0,
    sourceWidth * scale,
    SPRITE_HEIGHT * scale
  );
  ctx.restore();
}

export function getTipPoint(filterPoint, angle, scale, remainingRatio = 1) {
  const tipX = visibleLength(remainingRatio) * scale;
  const tipY = (BODY_TOP + BODY_HEIGHT / 2) * scale;
  return {
    x: filterPoint.x + Math.cos(angle) * tipX - Math.sin(angle) * tipY,
    y: filterPoint.y + Math.sin(angle) * tipX + Math.cos(angle) * tipY
  };
}

