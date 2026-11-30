import test from 'node:test';
import assert from 'node:assert/strict';
import { createWheelGate, wheelDeltaPx } from '../src/renderer/core/wheel.js';
import { PARAMS } from '../src/renderer/core/params.js';

test('wheelDeltaPx converts line and page deltas to pixels', () => {
  assert.equal(wheelDeltaPx(120, 0), 120);
  assert.equal(wheelDeltaPx(3, 1), 3 * PARAMS.wheel.lineHeightPx);
  assert.equal(wheelDeltaPx(2, 2), 2 * PARAMS.wheel.pageHeightPx);
  assert.equal(wheelDeltaPx(Number.NaN, 0), 0);
});

test('wheel gate ignores movement inside the deadzone', () => {
  const gate = createWheelGate();
  assert.equal(gate.push(2, 0, 0), null);
  assert.equal(gate.push(-3, 0, 10), null);
});

test('wheel gate accepts one event per same-direction cooldown', () => {
  const gate = createWheelGate();
  assert.equal(gate.push(100, 0, 0), 'down');
  assert.equal(gate.push(100, 0, 50), null);
  assert.equal(gate.push(100, 0, 110), 'down');
});

test('wheel gate allows a reverse direction immediately', () => {
  const gate = createWheelGate();
  assert.equal(gate.push(100, 0, 0), 'down');
  assert.equal(gate.push(-100, 0, 10), 'up');
  assert.equal(gate.push(100, 0, 20), 'down');
});

test('wheel gate reset clears cooldown state', () => {
  const gate = createWheelGate();
  assert.equal(gate.push(100, 0, 0), 'down');
  gate.reset();
  assert.equal(gate.push(100, 0, 1), 'down');
});
