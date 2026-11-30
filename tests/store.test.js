import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/main/store.js';
import { createDefaultState } from '../src/main/state-schema.js';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-time-store-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function stateWithVape(podPct, batteryPct) {
  const state = createDefaultState();
  state.lastMode = 'vape';
  state.vape.podPct = podPct;
  state.vape.batteryPct = batteryPct;
  state.stats.days['2026-01-15'] = {
    cigarette: { lit: 2, puffs: 5, activeMs: 1000 },
    vape: { puffs: 3, podPct: 1.5, activeMs: 500 }
  };
  state.stats.lifetime.cigaretteLit = 2;
  state.stats.lifetime.vapePuffs = 3;
  return state;
}

test('store: empty directory loads defaults without a warning', async () => {
  await withTempDir(async (dir) => {
    const store = createStore(dir);
    const result = await store.loadGameState();
    assert.equal(result.warning, null);
    assert.equal(result.state.schemaVersion, 1);
    assert.equal(result.state.vape.podPct, 100);
  });
});

test('store: saves and reloads a validated snapshot, keeping a backup', async () => {
  await withTempDir(async (dir) => {
    const store = createStore(dir);

    await store.saveGameState(stateWithVape(70, 40));
    await store.saveGameState(stateWithVape(20, 10));

    const main = JSON.parse(await fs.readFile(path.join(dir, 'game-state.json'), 'utf8'));
    assert.equal(main.vape.podPct, 20);
    assert.equal(main.vape.batteryPct, 10);

    const backup = JSON.parse(
      await fs.readFile(path.join(dir, 'game-state.bak.json'), 'utf8')
    );
    assert.equal(backup.vape.podPct, 70);

    const loaded = await store.loadGameState();
    assert.equal(loaded.warning, null);
    assert.equal(loaded.state.vape.podPct, 20);
    assert.equal(loaded.state.stats.days['2026-01-15'].cigarette.lit, 2);
  });
});

test('store: corrupt primary recovers from backup and quarantines the bad file', async () => {
  await withTempDir(async (dir) => {
    const store = createStore(dir);

    await store.saveGameState(stateWithVape(80, 60));
    await store.saveGameState(stateWithVape(30, 20));

    await fs.writeFile(path.join(dir, 'game-state.json'), '{not json', 'utf8');

    const loaded = await store.loadGameState();
    assert.match(loaded.warning, /备份恢复/);
    assert.equal(loaded.state.vape.podPct, 80);

    const files = await fs.readdir(dir);
    assert.ok(files.some((file) => file.startsWith('game-state.json.corrupt-')));
  });
});

test('store: corrupt primary without backup falls back to defaults', async () => {
  await withTempDir(async (dir) => {
    const store = createStore(dir);
    await fs.writeFile(path.join(dir, 'game-state.json'), 'broken', 'utf8');

    const loaded = await store.loadGameState();
    assert.match(loaded.warning, /默认状态/);
    assert.equal(loaded.state.vape.podPct, 100);
  });
});

test('store: rejects invalid snapshots without destroying the current file', async () => {
  await withTempDir(async (dir) => {
    const store = createStore(dir);
    await store.saveGameState(stateWithVape(50, 50));

    await assert.rejects(() => store.saveGameState({ schemaVersion: 99 }));

    const main = JSON.parse(await fs.readFile(path.join(dir, 'game-state.json'), 'utf8'));
    assert.equal(main.vape.podPct, 50);
  });
});

