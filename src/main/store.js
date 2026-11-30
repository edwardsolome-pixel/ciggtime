import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createDefaultState, normalizeState } from './state-schema.js';

const GAME_FILE = 'game-state.json';
const GAME_BACKUP = 'game-state.bak.json';

function corruptName(file) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${file}.corrupt-${stamp}.json`;
}

export function createStore(baseDir) {
  const gamePath = path.join(baseDir, GAME_FILE);
  const backupPath = path.join(baseDir, GAME_BACKUP);

  let writeChain = Promise.resolve();

  async function readJson(file) {
    const text = await fs.readFile(file, 'utf8');
    return JSON.parse(text);
  }

  async function quarantine(file) {
    try {
      await fs.rename(file, corruptName(file));
    } catch {
      // Best effort only: never block startup on a failed quarantine rename.
    }
  }

  async function replaceFile(tmp, target) {
    try {
      await fs.rename(tmp, target);
    } catch (error) {
      if (error.code === 'EPERM' || error.code === 'EEXIST') {
        await fs.rm(target, { force: true });
        await fs.rename(tmp, target);
        return;
      }
      throw error;
    }
  }

  function enqueue(task) {
    const run = writeChain.then(task, task);
    writeChain = run.catch(() => {});
    return run;
  }

  async function loadGameState() {
    let primaryError = null;

    try {
      const raw = await readJson(gamePath);
      return { state: normalizeState(raw), warning: null };
    } catch (error) {
      primaryError = error;
    }

    try {
      const raw = await readJson(backupPath);
      const state = normalizeState(raw);
      const primaryExists = primaryError?.code !== 'ENOENT';
      if (primaryExists) await quarantine(gamePath);
      return {
        state,
        warning: primaryExists
          ? '主存档损坏，已从备份恢复。'
          : '主存档缺失，已从备份恢复。'
      };
    } catch {
      const primaryExists = primaryError?.code !== 'ENOENT';
      if (primaryExists) await quarantine(gamePath);
      return {
        state: createDefaultState(),
        warning: primaryExists ? '存档无法读取，已使用默认状态（原文件已保留）。' : null
      };
    }
  }

  function saveGameState(snapshot) {
    return enqueue(async () => {
      const state = normalizeState(snapshot);
      state.savedAt = new Date().toISOString();
      const json = JSON.stringify(state, null, 2);

      await fs.mkdir(baseDir, { recursive: true });
      const tmp = `${gamePath}.tmp-${process.pid}-${Date.now()}`;
      try {
        await fs.writeFile(tmp, json, 'utf8');
        try {
          await fs.copyFile(gamePath, backupPath);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        await replaceFile(tmp, gamePath);
      } catch (error) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw error;
      }

      return state.savedAt;
    });
  }

  return {
    loadGameState,
    saveGameState
  };
}
