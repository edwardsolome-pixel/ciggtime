const MAX_PARTICLES = 520;

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

const SMOKE_COLORS = ['#e7e2d6', '#d8d2c5', '#c9c2b4', '#f2eee4'];
const VAPOR_COLORS = ['#e8f3ef', '#d5e8e2', '#c3ddd6'];

export function createSmokeSystem({
  max = MAX_PARTICLES,
  width = window.innerWidth,
  height = window.innerHeight
} = {}) {
  let viewportWidth = width;
  let viewportHeight = height;

  const pool = Array.from({ length: max }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 0,
    life: 0,
    maxLife: 1,
    size: 4,
    grow: 4,
    alpha: 0.1,
    color: '#d8d2c5',
    gravity: -3,
    swirl: 0,
    phase: 0,
    spreadDelay: Number.POSITIVE_INFINITY,
    spreadAx: 0
  }));

  let cursor = 0;

  function spawn(props) {
    const particle = pool[cursor];
    cursor = (cursor + 1) % pool.length;

    particle.active = true;
    particle.x = props.x;
    particle.y = props.y;
    particle.vx = props.vx ?? 0;
    particle.vy = props.vy ?? 0;
    particle.age = 0;
    particle.life = props.life ?? 4;
    particle.maxLife = particle.life;
    particle.size = props.size ?? 4;
    particle.grow = props.grow ?? 4;
    particle.alpha = props.alpha ?? 0.1;
    particle.color = props.color ?? '#d8d2c5';
    particle.gravity = props.gravity ?? -3;
    particle.swirl = props.swirl ?? 0;
    particle.phase = Math.random() * Math.PI * 2;
    particle.spreadDelay = props.spreadDelay ?? Number.POSITIVE_INFINITY;
    particle.spreadAx = props.spreadAx ?? 0;
    return particle;
  }

  function natural(origin) {
    spawn({
      x: origin.x + rand(-2, 2),
      y: origin.y + rand(-2, 2),
      vx: rand(-4, 6),
      vy: rand(-20, -8),
      life: rand(3, 5.5),
      size: rand(2, 4),
      grow: rand(3, 7),
      alpha: rand(0.05, 0.11),
      color: pick(SMOKE_COLORS),
      gravity: -4,
      swirl: rand(1, 4)
    });
  }

  function exhale(origin, amount = 30, power = 1) {
    const density = Math.max(0.05, Math.min(1, amount / 100));
    const count = Math.max(6, Math.min(200, Math.round(amount * 1.8)));
    const strength = 0.35 + density * 0.95;
    const sizeScale = 0.55 + density * 0.6;
    const alphaScale = 0.5 + density * 0.7;

    for (let index = 0; index < count; index += 1) {
      const large = Math.random() > 0.8;

      spawn({
        x: origin.x + rand(-12, 12),
        y: origin.y + rand(-8, 8),
        // The first beat of the exhale shoots upward, then fans sideways.
        vx: rand(-14, 14) * strength,
        vy: rand(-300, -160) * strength,
        life: rand(6, 10),
        size: (large ? rand(14, 26) : rand(5, 12)) * sizeScale,
        grow: rand(10, 26),
        alpha: (large ? rand(0.02, 0.05) : rand(0.04, 0.12)) * alphaScale,
        color: pick(SMOKE_COLORS),
        gravity: rand(-5, -1),
        swirl: rand(2, 7),
        spreadDelay: rand(0.45, 1.1),
        spreadAx: rand(-150, 150) * (0.6 + density * 0.8)
      });
    }

    // Wide, soft puffs that roll along the screen borders later.
    for (let index = 0; index < 14; index += 1) {
      spawn({
        x: origin.x + rand(-22, 22),
        y: origin.y + rand(-5, 16),
        vx: rand(-10, 10),
        vy: rand(-150, -60),
        life: rand(7, 10.5),
        size: rand(14, 30) * sizeScale,
        grow: rand(14, 32),
        alpha: rand(0.025, 0.06) * alphaScale,
        color: pick(SMOKE_COLORS),
        gravity: -1,
        swirl: rand(4, 12),
        spreadDelay: rand(0.3, 0.8),
        spreadAx: rand(-170, 170) * (0.6 + density * 0.8)
      });
    }
  }

  function vapor(origin, amount = 30, power = 1) {
    const density = Math.max(0.05, Math.min(1, amount / 100));
    const count = Math.max(24, Math.min(300, Math.round(amount * 3.4)));
    const strength = 0.8 + density * 0.45;

    for (let index = 0; index < count; index += 1) {
      const large = Math.random() > 0.82;
      spawn({
        x: origin.x + rand(-10, 10),
        y: origin.y + rand(-8, 8),
        vx: rand(-16, 16) * power,
        vy: rand(-270, -115) * strength,
        life: rand(5, 8.5),
        size: (large ? rand(15, 28) : rand(7, 16)) * (0.7 + density * 0.5),
        grow: rand(9, 24),
        alpha: (large ? rand(0.04, 0.08) : rand(0.06, 0.15)) *
          (0.7 + density * 0.5),
        color: pick(VAPOR_COLORS),
        gravity: rand(-5, -1),
        swirl: rand(3, 8),
        spreadDelay: rand(0.35, 1),
        spreadAx: rand(-150, 150) * (0.7 + density * 0.7)
      });
    }

    // Wide, opaque clouds make vape exhaust denser than cigarette smoke.
    for (let index = 0; index < 16; index += 1) {
      spawn({
        x: origin.x + rand(-18, 18),
        y: origin.y + rand(-6, 12),
        vx: rand(-10, 10),
        vy: rand(-160, -70) * power,
        life: rand(6, 9.5),
        size: rand(18, 34) * (0.7 + density * 0.5),
        grow: rand(14, 28),
        alpha: rand(0.035, 0.08) * (0.7 + density * 0.5),
        color: pick(VAPOR_COLORS),
        gravity: -2,
        swirl: rand(4, 12),
        spreadDelay: rand(0.3, 0.8),
        spreadAx: rand(-170, 170)
      });
    }
  }

  function update(dtMs) {
    const dt = Math.max(0, Math.min(250, dtMs)) / 1000;

    for (const particle of pool) {
      if (!particle.active) continue;

      particle.age += dt;
      particle.life -= dt;
      if (particle.life <= 0) {
        particle.active = false;
        continue;
      }

      if (particle.age >= particle.spreadDelay) {
        particle.vx += particle.spreadAx * dt;
      }

      particle.vy += particle.gravity * dt;
      particle.vx *= 1 - Math.min(0.5, 0.12 * dt);
      particle.x +=
        particle.vx * dt +
        Math.sin(particle.phase + particle.life * 1.7) *
          particle.swirl *
          dt;
      particle.y += particle.vy * dt;
      particle.size += particle.grow * dt;

      const maxX = Math.max(0, viewportWidth - particle.size);
      const maxY = Math.max(0, viewportHeight - particle.size);

      // The display edges act like walls: smoke is contained and slides along
      // the border instead of disappearing off-screen.
      if (particle.x < 0) {
        particle.x = 0;
        particle.vx = Math.abs(particle.vx) * 0.25 + 12;
      } else if (particle.x > maxX) {
        particle.x = maxX;
        particle.vx = -Math.abs(particle.vx) * 0.25 - 12;
      }

      if (particle.y < 0) {
        particle.y = 0;
        particle.vy = Math.abs(particle.vy) * 0.12 + 8;
        if (Math.abs(particle.vx) < 18) {
          particle.vx += (Math.random() > 0.5 ? 1 : -1) * 26;
        }
      } else if (particle.y > maxY) {
        particle.y = maxY;
        particle.vy = -Math.abs(particle.vy) * 0.15;
      }
    }
  }

  function draw(ctx) {
    for (const particle of pool) {
      if (!particle.active) continue;

      const fade = Math.max(0, particle.life / particle.maxLife) ** 0.75;
      ctx.globalAlpha = particle.alpha * fade;
      ctx.fillStyle = particle.color;
      ctx.fillRect(
        Math.round(particle.x),
        Math.round(particle.y),
        Math.round(particle.size),
        Math.round(particle.size)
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

  function setViewport(nextWidth, nextHeight) {
    viewportWidth = Math.max(1, nextWidth);
    viewportHeight = Math.max(1, nextHeight);
  }

  return {
    natural,
    exhale,
    vapor,
    update,
    draw,
    clear,
    count,
    setViewport
  };
}
