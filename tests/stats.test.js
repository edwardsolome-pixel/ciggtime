import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyStats,
  createStats,
  localDateKey
} from '../src/renderer/core/stats.js';
import { PARAMS } from '../src/renderer/core/params.js';

const DAY = 86_400_000;
const T0 = new Date(2026, 0, 15, 10, 0, 0).getTime();

test('stats: records cigarette and vape usage into today and lifetime', () => {
  const stats = createStats({ state: createEmptyStats() });

  stats.record('cigarette-lit', {}, T0, 'cigarette');
  stats.record('cigarette-puff', {}, T0 + 1000, 'cigarette');
  stats.record('vape-puff', { podUsedPct: 0.5 }, T0 + 2000, 'vape');

  const today = stats.today(T0 + 2000);
  assert.equal(today.cigarette.lit, 1);
  assert.equal(today.cigarette.puffs, 1);
  assert.equal(today.vape.puffs, 1);
  assert.equal(today.vape.podPct, 0.5);

  const lifetime = stats.lifetime(T0 + 2000);
  assert.equal(lifetime.cigaretteLit, 1);
  assert.equal(lifetime.cigarettePuffs, 1);
  assert.equal(lifetime.vapePuffs, 1);
  assert.equal(lifetime.podUsedPct, 0.5);
});

test('stats: active session accrues to the mode bucket and ends once', () => {
  const stats = createStats({ state: createEmptyStats() });

  stats.touch(T0, 'cigarette');
  assert.equal(stats.today(T0 + 5000).cigarette.activeMs, 5000);
  assert.equal(stats.lifetime(T0 + 5000).activeMs, 5000);

  const persisted = stats.toPersisted(T0 + 5000);
  assert.equal(persisted.days[localDateKey(T0)].cigarette.activeMs, 5000);

  stats.endSession(T0 + 5000);
  assert.equal(stats.today(T0 + 5000).cigarette.activeMs, 5000);
  assert.equal(stats.toPersisted(T0 + 5000).days[localDateKey(T0)].cigarette.activeMs, 5000);
});

test('stats: inactive timeout and hidden visibility end the session', () => {
  const stats = createStats({ state: createEmptyStats() });

  stats.touch(T0, 'vape');
  stats.tick(T0 + PARAMS.stats.activeTimeoutMs - 1, true);
  assert.equal(stats.session(T0 + PARAMS.stats.activeTimeoutMs - 1).active, true);

  stats.tick(T0 + PARAMS.stats.activeTimeoutMs, true);
  assert.equal(stats.session(T0 + PARAMS.stats.activeTimeoutMs).active, false);

  const second = createStats({ state: createEmptyStats() });
  second.touch(T0, 'vape');
  second.tick(T0 + 3000, false);
  assert.equal(second.session(T0 + 3000).active, false);
  assert.equal(second.today(T0 + 3000).vape.activeMs, 3000);
});

test('stats: mode change splits the active session', () => {
  const stats = createStats({ state: createEmptyStats() });

  stats.touch(T0, 'cigarette');
  stats.touch(T0 + 4000, 'vape');

  assert.equal(stats.today(T0 + 4000).cigarette.activeMs, 4000);
  assert.equal(stats.today(T0 + 4000).vape.activeMs, 0);
  assert.equal(stats.session(T0 + 4000).mode, 'vape');
});

test('stats: midnight rollover attributes the finished session to its start day', () => {
  const dayOne = new Date(2026, 0, 15, 23, 58, 0).getTime();
  const dayTwo = new Date(2026, 0, 16, 0, 2, 0).getTime();
  const stats = createStats({ state: createEmptyStats() });

  stats.touch(dayOne, 'cigarette');
  stats.touch(dayTwo, 'cigarette');

  const firstDay = stats.today(dayTwo);
  assert.equal(firstDay.cigarette.activeMs, 0);
  assert.equal(stats.toPersisted(dayTwo).days[localDateKey(dayOne)].cigarette.activeMs, 4 * 60_000);

  stats.endSession(dayTwo + 30_000);
  assert.equal(stats.today(dayTwo + 30_000).cigarette.activeMs, 30_000);
});

test('stats: pruning keeps only the retention window', () => {
  const stats = createStats({ state: createEmptyStats() });
  const oldTimestamp = T0 - (PARAMS.stats.retentionDays + 10) * DAY;
  const oldKey = localDateKey(oldTimestamp);

  stats.record('cigarette-lit', {}, oldTimestamp, 'cigarette');
  assert.ok(stats.today(oldTimestamp).cigarette.lit > 0);

  stats.record('cigarette-puff', {}, T0, 'cigarette');
  const persisted = stats.toPersisted(T0);
  assert.equal(persisted.days[oldKey], undefined);
});

test('stats: sanitizes malformed persisted data', () => {
  const stats = createStats({
    state: {
      days: {
        '2026-01-01': { cigarette: { lit: -5, puffs: 'x' }, vape: { podPct: 3 } },
        nonsense: { cigarette: { lit: 9 } }
      },
      lifetime: { cigaretteLit: -2, vapePuffs: 'x' }
    }
  });

  const day = stats.today(new Date(2026, 0, 1, 12).getTime());
  assert.equal(day.cigarette.lit, 0);
  assert.equal(day.cigarette.puffs, 0);
  assert.equal(day.vape.podPct, 3);
  assert.equal(stats.lifetime(new Date(2026, 0, 1, 12).getTime()).cigaretteLit, 0);
});
