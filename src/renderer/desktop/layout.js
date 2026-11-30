export const PACK_LOGICAL = Object.freeze({ w: 36, h: 46 });
export const VAPE_DISPLAY = Object.freeze({ w: 105, h: 270 });
export const PIXEL_SCALE = 4;

function margin(value, min, max, ratio) {
  return Math.max(min, Math.min(max, Math.round(value * ratio)));
}

export function computeLayout(width, height) {
  const scale = PIXEL_SCALE;
  const packW = PACK_LOGICAL.w * scale;
  const packH = PACK_LOGICAL.h * scale;

  const right = margin(width, 32, 88, 0.035);
  const bottom = margin(height, 30, 64, 0.05);

  const pack = {
    x: Math.round(width - right - packW),
    y: Math.round(height - bottom - packH),
    w: packW,
    h: packH,
    scale
  };

  // Vertical cigarette: filter down, tip up. User-approved size: 2x scale
  // (roughly half of the previous 4x version).
  const cigaretteScale = 2;
  const cigaretteFinal = {
    x: Math.round(width - 150 - 7.5 * cigaretteScale),
    y: Math.round(height - 130)
  };
  const cigaretteStart = {
    x: cigaretteFinal.x,
    y: cigaretteFinal.y + 80
  };
  const cigarette = {
    start: cigaretteStart,
    final: cigaretteFinal,
    startAngle: -1.3,
    angle: -Math.PI / 2,
    spriteWidth: 100,
    spriteHeight: 16,
    scale: cigaretteScale
  };

  // Clickable row of exposed filters while the pack is open.
  const exposedRow = {
    x: pack.x + 3 * scale,
    y: pack.y - 2 * scale,
    w: 30 * scale,
    h: 11 * scale
  };

  const lighterScale = 3;
  const lighter = {
    x: Math.round(width - 340),
    y: Math.round(height - 360),
    w: 26 * lighterScale,
    h: 54 * lighterScale,
    scale: lighterScale
  };

  const ashtrayScale = 4;
  const ashtray = {
    x: Math.round(width - 480),
    y: Math.round(height - 190),
    w: 50 * ashtrayScale,
    h: 26 * ashtrayScale,
    scale: ashtrayScale
  };

  const vape = {
    x: Math.round(width - 100 - VAPE_DISPLAY.w),
    y: Math.round(height - 70 - VAPE_DISPLAY.h),
    w: VAPE_DISPLAY.w,
    h: VAPE_DISPLAY.h,
    scale: 1
  };

  return {
    width,
    height,
    pack,
    exposedRow,
    cigarette,
    lighter,
    ashtray,
    vape,
    scale
  };
}

export function expandRect(rect, padding) {
  return {
    x: rect.x - padding,
    y: rect.y - padding,
    w: rect.w + padding * 2,
    h: rect.h + padding * 2
  };
}

export function pointInRect(x, y, rect) {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}
