import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  createDefaultState,
  normalizeState
} from '../src/main/state-schema.js';

const NOW = new Date('2026-01-15T10:00:00+08:00');

test('schema: default state is valid and self-consistent', () => {
  const state = createDefaultState(NOW);
  const normalized = normalizeState(state, NOW);

  assert.equal(normalized.schemaVersion, SCHEMA_VERSION);
  assert.equal(normalized.lastMode, 'cigarette');
  assert.equal(normalized.settings.volume, 0.6);
  assert.equal(normalized.vape.podPct, 100);
  assert.equal(normalized.vape.batteryPct, 100);
  assert.equal(normalized.vape.phase, 'idle');
  assert.deepEqual(normalized.stats.lifetime, {
    cigaretteLit: 0,
    cigarettePuffs: 0,
    vapePuffs: 0,
    podUsedPct: 0,
    activeMs: 0
  });
});

test('schema: rejects non-object payloads and unsupported versions', () => {
  assert.throws(() => normalizeState(null));
  assert.throws(() => normalizeState([]));
  assert.throws(() => normalizeState({ schemaVersion: 999 }));
  assert.throws(() => normalizeState({}));
});

test('schema: clamps numeric ranges and collapses invalid charging', () => {
  const normalized = normalizeState(
    {
      schemaVersion: SCHEMA_VERSION,
      lastMode: 'unknown',
      settings: { muted: 'yes', volume: 5 },
      vape: {
        podPct: -10,
        batteryPct: 250,
        phase: 'charging',
        chargeStartedAt: null,
        chargeStartPct: 500
      },
      stats: {
        days: {},
        lifetime: {}
      }
    },
    NOW
  );

  assert.equal(normalized.lastMode, 'cigarette');
  assert.equal(normalized.settings.muted, false);
  assert.equal(normalized.settings.volume, 1);
  assert.equal(normalized.vape.podPct, 0);
  assert.equal(normalized.vape.batteryPct, 100);
  assert.equal(normalized.vape.phase, 'idle');
  assert.equal(normalized.vape.chargeStartedAt, null);
  assert.equal(normalized.vape.chargeStartPct, null);
});

test('schema: keeps a valid charging snapshot and clamps start percent', () => {
  const normalized = normalizeState(
    {
      schemaVersion: SCHEMA_VERSION,
      lastMode: 'vape',
      vape: {
        podPct: 40,
        batteryPct: 20,
        phase: 'charging',
        chargeStartedAt: 1_700_000_000_000,
        chargeStartPct: 120
      }
    },
    NOW
  );

  assert.equal(normalized.lastMode, 'vape');
  assert.equal(normalized.vape.phase, 'charging');
  assert.equal(normalized.vape.chargeStartPct, 100);
});

test('schema: drops malformed day keys and normalizes counters', () => {
  const normalized = normalizeState(
    {
      schemaVersion: SCHEMA_VERSION,
      stats: {
        days: {
          '2026-01-15': {
            cigarette: { lit: -1, puffs: 2.7, activeMs: 1000 },
            vape: { puffs: 'x', podPct: 3.5, activeMs: -20 }
          },
          'not-a-date': { cigarette: { lit: 7 } }
        },
        lifetime: { cigaretteLit: 2 }
      }
    },
    NOW
  );

  assert.deepEqual(Object.keys(normalized.stats.days), ['2026-01-15']);
  const day = normalized.stats.days['2026-01-15'];
  assert.equal(day.cigarette.lit, 0);
  assert.equal(day.cigarette.puffs, 3);
  assert.equal(day.cigarette.activeMs, 1000);
  assert.equal(day.vape.puffs, 0);
  assert.equal(day.vape.podPct, 3.5);
  assert.equal(day.vape.activeMs, 0);
  assert.equal(normalized.stats.lifetime.cigaretteLit, 2);
});
