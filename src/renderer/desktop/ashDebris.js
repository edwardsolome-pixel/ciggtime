import { PALETTE as P } from './palette.js';

const MAX_DEBRIS = 80;
const ASH_COLORS = [P.ash, P.ashDark, P.ashLight];

function rand(min, max) {
  return min + Math.random() * (max - min);
}

export function createAshDebris({ max = MAX_DEBRIS } = {}) {
  const pool = Array.from({ length: max }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    size: 2,
    landY: 0,
    resting: false,
    color: P.ash,
    gravity: 180
  }));

  let cursor = 0;

  function spawnFrom(origin, viewportHeight, count = 4) {
    for (let index = 0; index < count; index += 1) {
      const particle = pool[cursor];
      cursor = (cursor + 1) % pool.length;

      particle.active = true;
      particle.x = origin.x + rand(-18, 18);
      particle.y = origin.y + rand(-4, 6);
      particle.vx = rand(-18, 18);
      particle.vy = rand(4, 26);
      particle.size = Math.random() > 0.55 ? 5 : 3;
      particle.gravity = rand(120, 220);
      particle.landY = Math.min(
        viewportHeight - 10,
        origin.y + rand(70, 320)
      );
      particle.resting = false;
      particle.color = ASH_COLORS[Math.floor(Math.random() * ASH_COLORS.length)];
    }
  }

  function update(dtMs) {
    const dt = Math.max(0, Math.min(250, dtMs)) / 1000;

    for (const particle of pool) {
      if (!particle.active || particle.resting) continue;

      particle.vy += particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;

      if (particle.y >= particle.landY && particle.vy > 0) {
        particle.y = particle.landY;
        particle.vy = 0;
        particle.vx = 0;
        particle.resting = true;
      }

      if (particle.y > 20000) particle.active = false;
    }
  }

  function draw(ctx) {
    for (const particle of pool) {
      if (!particle.active) continue;

      ctx.globalAlpha = 0.9;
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

  function clear() {
    for (const particle of pool) particle.active = false;
  }

  function count() {
    let total = 0;
    for (const particle of pool) if (particle.active) total += 1;
    return total;
  }

  return { spawnFrom, update, draw, clear, count };
}
