import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGameState,
  hydrateGameState,
  reduce
} from '../src/renderer/core/game.js';
import { PARAMS } from '../src/renderer/core/params.js';

const T0 = 1_700_000_000_000;

function apply(state, event) {
  return reduce(state, { nowMs: T0, ...event });
}

function tick(state, dtMs, nowMs = T0) {
  return reduce(state, { type: 'TICK', dtMs, nowMs });
}

function drawnCigarette() {
  let outcome = apply(createGameState(), { type: 'CLICK_PACK' });
  assert.equal(outcome.state.cigarette.phase, 'open');
  outcome = apply(outcome.state, { type: 'CLICK_STICK' });
  assert.equal(outcome.state.cigarette.phase, 'drawn');
  return outcome.state;
}

function litCigarette() {
  let state = drawnCigarette();
  let outcome = apply(state, { type: 'FLICK_LIGHTER', roll: 0 });
  assert.equal(outcome.state.lighter.flame, true);
  outcome = apply(outcome.state, { type: 'LIGHT_CIGARETTE' });
  assert.equal(outcome.state.cigarette.phase, 'lighting');

  state = outcome.state;
  for (let i = 0; i < 2; i += 1) state = tick(state, 250).state;
  assert.equal(state.cigarette.phase, 'lit');
  return state;
}

test('mode: a fresh vape session starts with full resources', () => {
  const state = createGameState('vape');
  assert.equal(state.mode, 'vape');
  assert.equal(state.cigarette.phase, 'closed');
  assert.equal(state.vape.phase, 'idle');
  assert.equal(state.vape.podPct, 100);
  assert.equal(state.vape.batteryPct, 100);
});

test('cigarette: open, draw, light, and record the lit statistic', () => {
  let state = drawnCigarette();

  let outcome = apply(state, { type: 'FLICK_LIGHTER', roll: 0 });
  assert.equal(outcome.state.lighter.flame, true);
  assert.ok(
    outcome.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'lighter'
    )
  );

  outcome = apply(outcome.state, { type: 'LIGHT_CIGARETTE' });
  assert.equal(outcome.state.cigarette.phase, 'lighting');

  state = outcome.state;
  let ignited = null;
  for (let i = 0; i < 2; i += 1) {
    ignited = tick(state, 250, T0 + (i + 1) * 250);
    state = ignited.state;
  }

  assert.equal(state.cigarette.phase, 'lit');
  assert.ok(ignited.effects.some((effect) => effect.type === 'stat' && effect.name === 'cigarette-lit'));
  assert.ok(ignited.effects.some((effect) => effect.type === 'audio' && effect.name === 'ignite'));
});

test('lighter: failures are guaranteed to succeed by the third flick', () => {
  let state = drawnCigarette();

  let outcome = apply(state, { type: 'FLICK_LIGHTER', roll: 0.9 });
  assert.equal(outcome.state.lighter.attempts, 1);
  assert.equal(outcome.state.lighter.flame, false);
  assert.ok(
    outcome.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'lighterFlick'
    )
  );

  outcome = apply(outcome.state, { type: 'FLICK_LIGHTER', roll: 0.9 });
  assert.equal(outcome.state.lighter.attempts, 2);
  assert.equal(outcome.state.lighter.flame, false);

  outcome = apply(outcome.state, { type: 'FLICK_LIGHTER', roll: 1 });
  assert.equal(outcome.state.lighter.attempts, 3);
  assert.equal(outcome.state.lighter.flame, true);
});

test('lighter: first flick can succeed and lighting needs a flame', () => {
  let state = drawnCigarette();

  const noFlame = apply(state, { type: 'LIGHT_CIGARETTE' });
  assert.equal(noFlame.state.cigarette.phase, 'drawn');

  const outcome = apply(state, { type: 'FLICK_LIGHTER', roll: 0.1 });
  assert.equal(outcome.state.lighter.flame, true);

  const lit = apply(outcome.state, { type: 'LIGHT_CIGARETTE' });
  assert.equal(lit.state.cigarette.phase, 'lighting');

  const again = apply(outcome.state, { type: 'FLICK_LIGHTER', roll: 0 });
  assert.equal(again.state.lighter.attempts, 1);
});

test('lighter: scrolling up extinguishes the flame and requires a new flick', () => {
  let state = drawnCigarette();
  let outcome = apply(state, { type: 'FLICK_LIGHTER', roll: 0 });
  assert.equal(outcome.state.lighter.flame, true);
  assert.equal(outcome.state.lighter.attempts, 1);

  outcome = apply(outcome.state, { type: 'EXTINGUISH_LIGHTER' });
  assert.equal(outcome.state.lighter.flame, false);
  assert.equal(outcome.state.lighter.attempts, 1);
  assert.ok(
    outcome.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'lighterOut'
    )
  );

  const relit = apply(outcome.state, { type: 'FLICK_LIGHTER', roll: 0 });
  assert.equal(relit.state.lighter.flame, true);
  assert.equal(relit.state.lighter.attempts, 2);
});

test('cigarette: putting the drawn cigarette back closes the pack and resets the lighter', () => {
  let state = drawnCigarette();
  state = apply(state, { type: 'FLICK_LIGHTER', roll: 0 }).state;
  assert.equal(state.lighter.flame, true);

  const outcome = apply(state, { type: 'PUT_BACK_CIGARETTE' });
  assert.equal(outcome.state.cigarette.phase, 'closed');
  assert.equal(outcome.state.lighter.flame, false);
  assert.equal(outcome.state.lighter.attempts, 0);
  assert.ok(
    outcome.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'packClose'
    )
  );
});

test('cigarette: clicking an open pack closes it again', () => {
  let state = createGameState();
  state = apply(state, { type: 'CLICK_PACK' }).state;
  assert.equal(state.cigarette.phase, 'open');

  const outcome = apply(state, { type: 'CLICK_PACK' });
  assert.equal(outcome.state.cigarette.phase, 'closed');
  assert.ok(
    outcome.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'packClose'
    )
  );
});

test('cigarette: inhaling adds lung smoke and burns faster', () => {
  const state = litCigarette();
  const before = state.cigarette.burnRemainingMs;
  const outcome = apply(state, { type: 'INHALE' });

  assert.equal(outcome.state.cigarette.lungSmoke, PARAMS.cigarette.inhaleAmount);
  assert.equal(
    outcome.state.cigarette.burnRemainingMs,
    before - PARAMS.cigarette.extraBurnPerPuffMs
  );
  assert.ok(outcome.effects.some((effect) => effect.type === 'stat' && effect.name === 'cigarette-puff'));
});

test('cigarette: only the first exhale can roll the cough easter egg', () => {
  const state = litCigarette();
  const dry = apply(state, { type: 'EXHALE', coughRoll: 0 });
  assert.equal(dry.effects.length, 0);

  let first = apply(state, { type: 'INHALE' });
  assert.equal(first.state.cigarette.puffs, 1);
  assert.ok(
    !first.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'cough'
    )
  );

  const firstExhale = apply(first.state, { type: 'EXHALE', coughRoll: 0 });
  assert.equal(firstExhale.state.cigarette.lungSmoke, 0);
  assert.ok(
    firstExhale.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'cough'
    )
  );

  const secondInhale = apply(firstExhale.state, { type: 'INHALE' });
  const secondExhale = apply(secondInhale.state, {
    type: 'EXHALE',
    coughRoll: 0
  });
  assert.ok(
    !secondExhale.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'cough'
    )
  );

  let quiet = apply(state, { type: 'INHALE' });
  quiet = apply(quiet.state, { type: 'EXHALE', coughRoll: 1 });
  assert.ok(
    !quiet.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'cough'
    )
  );

  let finished = apply(firstExhale.state, { type: 'EXTINGUISH' }).state;
  for (let i = 0; i < 11; i += 1) finished = tick(finished, 250).state;
  assert.equal(finished.cigarette.phase, 'closed');
  assert.equal(finished.cigarette.coughChecked, false);
});

test('cigarette: lung smoke caps at capacity and further inhales are ignored', () => {
  let state = litCigarette();
  for (let i = 0; i < 4; i += 1) state = apply(state, { type: 'INHALE' }).state;
  assert.equal(state.cigarette.lungSmoke, PARAMS.cigarette.lungCapacity);

  const outcome = apply(state, { type: 'INHALE' });
  assert.equal(outcome.state.cigarette.lungSmoke, PARAMS.cigarette.lungCapacity);
  assert.equal(outcome.effects.length, 0);
});

test('cigarette: exhaling releases exactly the stored smoke and nothing when empty', () => {
  let state = apply(litCigarette(), { type: 'INHALE' }).state;
  let outcome = apply(state, { type: 'EXHALE' });
  assert.equal(outcome.state.cigarette.lungSmoke, 0);

  const first = outcome.effects.find((effect) => effect.type === 'particles');
  assert.equal(first.name, 'exhale-cigarette');
  assert.equal(first.amount, PARAMS.cigarette.inhaleAmount);
  assert.ok(Math.abs(first.power - 0.25) < 1e-9);

  outcome = apply(outcome.state, { type: 'EXHALE' });
  assert.equal(outcome.state.cigarette.lungSmoke, 0);
  assert.equal(outcome.effects.length, 0);

  const emptyState = litCigarette();
  const dry = apply(emptyState, { type: 'EXHALE' });
  assert.equal(dry.effects.length, 0);
});

test('cigarette: natural burn finishes after about five minutes and resets', () => {
  let state = litCigarette();
  let sawAsh = false;

  for (let i = 0; i < 1400 && state.cigarette.phase === 'lit'; i += 1) {
    const outcome = tick(state, 250);
    state = outcome.state;
    if (
      outcome.effects.some(
        (effect) => effect.type === 'particles' && effect.name === 'ashDrop'
      )
    ) {
      sawAsh = true;
    }
  }

  assert.equal(state.cigarette.phase, 'finished');
  assert.ok(sawAsh, 'expected ash drops before the cigarette burned out');

  const cleared = apply(state, { type: 'CLICK_PACK' });
  assert.equal(cleared.state.cigarette.phase, 'closed');

  const reopened = apply(cleared.state, { type: 'CLICK_PACK' });
  assert.equal(reopened.state.cigarette.phase, 'open');
});

test('cigarette: ash builds up, flicks into the ashtray, and auto-drops', () => {
  let state = litCigarette();

  for (let i = 0; i < 40; i += 1) {
    state = tick(state, 250).state;
  }
  assert.ok(state.cigarette.ash > 0.08);

  const flicked = apply(state, { type: 'FLICK_ASH' });
  assert.equal(flicked.state.cigarette.ash, 0);
  assert.ok(
    flicked.effects.some(
      (effect) => effect.type === 'particles' && effect.name === 'ashFlick'
    )
  );
  assert.ok(
    flicked.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'ashTap'
    )
  );

  state = litCigarette();
  state.cigarette.ash = 0.999;
  const dropped = tick(state, 250);
  assert.equal(dropped.state.cigarette.ash, 0);
  assert.ok(
    dropped.effects.some(
      (effect) => effect.type === 'particles' && effect.name === 'ashDrop'
    )
  );
});

test('cigarette: extinguishing ends the smoke and returns a fresh pack after the hold', () => {
  let state = litCigarette();
  state.cigarette.ash = 0.5;
  state.cigarette.lungSmoke = 50;

  let outcome = apply(state, { type: 'EXTINGUISH' });
  assert.equal(outcome.state.cigarette.phase, 'finished');
  assert.equal(outcome.state.cigarette.burnRemainingMs, 0);
  assert.equal(outcome.state.cigarette.ash, 0);
  assert.equal(outcome.state.cigarette.lungSmoke, 0);
  assert.ok(
    outcome.effects.some(
      (effect) => effect.type === 'audio' && effect.name === 'extinguish'
    )
  );

  state = outcome.state;
  for (let i = 0; i < 9; i += 1) state = tick(state, 250).state;
  assert.equal(state.cigarette.phase, 'finished');

  state = tick(state, 250).state;
  assert.equal(state.cigarette.phase, 'closed');
});

test('cigarette: switching mode discards the cigarette and ends the session', () => {
  const state = litCigarette();
  const outcome = apply(state, { type: 'SWITCH_MODE', mode: 'vape' });

  assert.equal(outcome.state.mode, 'vape');
  assert.equal(outcome.state.cigarette.phase, 'closed');
  assert.ok(outcome.effects.some((effect) => effect.type === 'particles' && effect.name === 'clear'));
  assert.ok(outcome.effects.some((effect) => effect.type === 'session' && effect.action === 'end'));
});

test('vape: pick up, inhale consumes oil, exhale releases all vapor', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  let outcome = apply(state, { type: 'CLICK_DEVICE' });
  assert.equal(outcome.state.vape.phase, 'ready');

  state = outcome.state;
  outcome = apply(state, { type: 'INHALE' });
  assert.equal(outcome.state.vape.podPct, 100 - PARAMS.vape.podPerPuffPct);
  assert.equal(outcome.state.vape.batteryPct, 100);
  assert.equal(outcome.state.vape.vapor, PARAMS.vape.inhaleVapor);
  assert.ok(outcome.effects.some((effect) => effect.type === 'stat' && effect.name === 'vape-puff'));

  state = outcome.state;
  outcome = apply(state, { type: 'EXHALE' });
  assert.equal(outcome.state.vape.vapor, 0);
  assert.ok(outcome.effects.some((effect) => effect.type === 'particles' && effect.name === 'exhale-vape'));

  outcome = apply(outcome.state, { type: 'CLICK_DEVICE' });
  assert.equal(outcome.state.vape.phase, 'idle');
});

test('vape: multiple inhales exhale all accumulated vapor, empty exhale is silent', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  state = apply(state, { type: 'CLICK_DEVICE' }).state;

  for (let i = 0; i < 4; i += 1) {
    state = apply(state, { type: 'INHALE' }).state;
  }
  assert.equal(state.vape.vapor, PARAMS.vape.vaporCapacity);

  const exhale = apply(state, { type: 'EXHALE' });
  assert.equal(exhale.state.vape.vapor, 0);
  const particles = exhale.effects.find(
    (effect) => effect.type === 'particles' && effect.name === 'exhale-vape'
  );
  assert.equal(
    particles.amount,
    Math.round(PARAMS.vape.vaporCapacity * PARAMS.vape.exhaleVisualMultiplier)
  );
  assert.ok(particles.amount > PARAMS.vape.vaporCapacity);

  const empty = apply(exhale.state, { type: 'EXHALE' });
  assert.equal(empty.effects.length, 0);
});

test('vape: empty oil is discarded and replaced with a fresh device', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  state = apply(state, { type: 'CLICK_DEVICE' }).state;
  state.vape.podPct = 0.05;
  state.vape.batteryPct = 50;

  let outcome = apply(state, { type: 'INHALE' });
  assert.equal(outcome.state.vape.podPct, 0);
  assert.equal(outcome.state.vape.phase, 'podEmpty');

  const blocked = apply(outcome.state, { type: 'INHALE' });
  assert.equal(blocked.state.vape.phase, 'podEmpty');

  outcome = apply(blocked.state, { type: 'DISCARD_DEVICE' });
  assert.equal(outcome.state.vape.podPct, 100);
  assert.equal(outcome.state.vape.batteryPct, 100);
  assert.equal(outcome.state.vape.phase, 'idle');
});

test('vape: battery drains by wall clock after first puff, even outside vape mode', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  state = apply(state, { type: 'CLICK_DEVICE' }).state;

  const untouched = apply(state, { type: 'BATTERY_TICK', dtMs: 60 * 60_000 });
  assert.equal(untouched.state.vape.batteryPct, 100);

  state = apply(untouched.state, { type: 'INHALE' }).state;
  state = apply(state, { type: 'SWITCH_MODE', mode: 'cigarette' }).state;
  const afterAnHour = apply(state, {
    type: 'BATTERY_TICK',
    dtMs: 60 * 60_000
  });
  assert.ok(afterAnHour.state.vape.batteryPct <= 90.01);
  assert.ok(afterAnHour.state.vape.batteryPct >= 89.99);
});

test('vape: battery depletion triggers dead and 30-minute charging', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  state = apply(state, { type: 'CLICK_DEVICE' }).state;
  state.vape.podPct = 90;
  state.vape.batteryPct = 0.4;

  let outcome = apply(state, {
    type: 'BATTERY_TICK',
    dtMs: 0.004 * PARAMS.vape.batteryLifeMs
  });
  assert.equal(outcome.state.vape.batteryPct, 0);
  assert.equal(outcome.state.vape.phase, 'dead');

  outcome = apply(outcome.state, { type: 'START_CHARGE' });
  assert.equal(outcome.state.vape.phase, 'charging');
  assert.equal(outcome.state.vape.chargeStartPct, 0);

  const charging = outcome.state;
  const later = tick(charging, 0, T0 + 30 * 60_000);
  assert.equal(later.state.vape.phase, 'idle');
  assert.equal(later.state.vape.batteryPct, 100);
  assert.ok(later.effects.some((effect) => effect.type === 'audio' && effect.name === 'chargeComplete'));
});

test('vape: can charge at any level, but cannot vape while charging', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  state = apply(state, { type: 'CLICK_DEVICE' }).state;
  state.vape.batteryPct = 40;

  let outcome = apply(state, { type: 'START_CHARGE' });
  assert.equal(outcome.state.vape.phase, 'charging');
  assert.equal(outcome.state.vape.chargeStartPct, 40);

  const blocked = apply(outcome.state, { type: 'INHALE' });
  assert.equal(blocked.state.vape.phase, 'charging');
  assert.equal(blocked.state.vape.vapor, 0);
  assert.equal(blocked.state.vape.podPct, 100);

  const stopped = apply(blocked.state, { type: 'STOP_CHARGE' });
  assert.equal(stopped.state.vape.phase, 'idle');
});

test('vape: charging continues across mode switches', () => {
  let state = apply(createGameState(), { type: 'SWITCH_MODE', mode: 'vape' }).state;
  state.vape.phase = 'dead';
  state.vape.batteryPct = 0;
  state = apply(state, { type: 'START_CHARGE' }).state;

  let outcome = apply(state, { type: 'SWITCH_MODE', mode: 'cigarette' });
  assert.equal(outcome.state.vape.phase, 'charging');

  outcome = tick(outcome.state, 0, T0 + 10 * 60_000);
  assert.equal(outcome.state.vape.phase, 'charging');
  assert.ok(outcome.state.vape.batteryPct >= 33.2 && outcome.state.vape.batteryPct <= 33.5);
});

test('hydration restores resources and charging, and first tick settles progress', () => {
  const persisted = {
    lastMode: 'vape',
    vape: {
      podPct: 42,
      batteryPct: 10,
      phase: 'charging',
      chargeStartedAt: T0,
      chargeStartPct: 10
    }
  };

  const state = hydrateGameState(persisted, T0 + 10 * 60_000);
  assert.equal(state.mode, 'vape');
  assert.equal(state.vape.podPct, 42);
  assert.equal(state.vape.phase, 'charging');

  const outcome = tick(state, 0, T0 + 10 * 60_000);
  assert.ok(outcome.state.vape.batteryPct >= 43.2 && outcome.state.vape.batteryPct <= 43.5);
});
