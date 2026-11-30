import { PARAMS } from './core/params.js';
import {
  createGameState,
  getPersistedVape,
  hydrateGameState,
  reduce
} from './core/game.js';
import { createStats } from './core/stats.js';
import { createWheelGate, wheelDeltaPx } from './core/wheel.js';
import { createAudioEngine } from './systems/audio.js';
import { createPersistence } from './systems/persistence.js';
import { createDesktopScene } from './desktop/scene.js';
import { createVapeScene } from './desktop/vapeScene.js';
import { createSmokeSystem } from './desktop/smoke.js';
import { createAshDebris } from './desktop/ashDebris.js';

const api = window.cigarAPI ?? null;
const canvas = document.querySelector('#scene');
const ctx = canvas.getContext('2d', { alpha: true });

let settings = {
  muted: false,
  volume: PARAMS.audio.defaultVolume,
  showIntro: true,
  autoHideSec: 60
};
let gameState = createGameState();
let stats = createStats();
let audio = null;
let scene = null;
let vapeScene = null;
let persistence = null;
let devMode = false;
let smoke = null;
let ashDebris = null;
let wheelGate = null;

let lastFrame = performance.now();
let draggingLighter = false;
let dragPointerId = null;
let wheelCooldownUntil = 0;
let smokeAccumulator = 0;
let ashTapTimer = null;
let lastPointer = {
  x: window.innerWidth / 2,
  y: window.innerHeight / 2
};
let lastBatteryTickAt = Date.now();
let lastBatteryMarkAt = 0;
let batteryTimer = null;

let pressingCigarette = false;
let cigarettePressTimer = null;
let cigarettePressPoint = null;
let cigarettePressPointerId = null;
let draggingCigarette = false;
let extinguishing = false;

let pressingAshtray = false;
let ashtrayPressTimer = null;
let ashtrayPressPoint = null;
let ashtrayPressPointerId = null;
let draggingAshtray = false;

let pressingVape = false;
let vapePressTimer = null;
let vapePressPoint = null;
let vapePressPointerId = null;
let draggingVape = false;

let autoHidden = false;
let autoHideTimer = null;
let autoReturning = false;
let autoReturnTimer = null;
let lastSuspendable = null;

const LONG_PRESS_MS = 420;
const LONG_PRESS_MOVE_PX = 8;

async function init() {
  if (api) {
    try {
      const result = await api.loadState();
      if (result?.state) {
        settings = {
          muted: Boolean(result.state.settings?.muted),
          volume: Number.isFinite(result.state.settings?.volume)
            ? result.state.settings.volume
            : PARAMS.audio.defaultVolume,
          showIntro: result.state.settings?.showIntro !== false,
          autoHideSec: Number.isFinite(result.state.settings?.autoHideSec)
            ? result.state.settings.autoHideSec
            : 60
        };
        stats = createStats({ state: result.state.stats });
        gameState = hydrateGameState(result.state, Date.now());
      }
      if (result?.warning) console.warn('[app]', result.warning);
    } catch (error) {
      console.error('[app] loadState failed:', error);
      stats = createStats();
    }

    try {
      const meta = await api.getMeta();
      devMode = Boolean(meta?.devMode);
    } catch {
      devMode = false;
    }
  }

  audio = createAudioEngine({ muted: settings.muted, volume: settings.volume });
  scene = createDesktopScene();
  vapeScene = createVapeScene();
  if (api?.getEphemeralState) {
    try {
      const ephemeral = await api.getEphemeralState();
      if (ephemeral?.vapeRect) vapeScene.setVapePosition(ephemeral.vapeRect);
    } catch {
      // A missing ephemeral snapshot simply keeps the default position.
    }
  }
  smoke = createSmokeSystem();
  ashDebris = createAshDebris();
  wheelGate = createWheelGate();

  persistence = createPersistence({
    api,
    buildSnapshot,
    shouldFlush: () => stats.session(Date.now()).active,
    onError: (message) => console.warn('[app] save failed:', message)
  });

  if (api) {
    api.onFlushRequest(async () => {
      try {
        tickBattery();
        stats.tick(Date.now(), false);
        await persistence.flush(true);
      } finally {
        api.flushComplete();
      }
    });

    api.onSwitchMode?.((mode) => {
      if (mode !== 'cigarette' && mode !== 'vape') return;
      if (mode === gameState.mode) return;
      dispatch({ type: 'SWITCH_MODE', mode, nowMs: Date.now() });
    });
    api.onSettingsUpdate?.((patch) => {
      applySettingsPatch(patch);
    });
    api.onInput?.((payload) => {
      handleForwardedInput(payload);
    });
    api.onReveal?.(() => {
      revealIdleObjects();
    });
    api.reportMode?.(gameState.mode);
  }

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('pointerdown', () => audio?.unlock(), { once: true });
  window.addEventListener('wheel', () => audio?.unlock(), {
    once: true,
    passive: true
  });
  document.addEventListener('contextmenu', (event) => event.preventDefault());
  document.addEventListener('dragstart', (event) => event.preventDefault());
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => event.preventDefault());
  document.addEventListener('selectstart', (event) => event.preventDefault());
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', () => {
    tickBattery();
    void persistence?.flush(true);
  });

  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('wheel', handleWheel, { passive: false });
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerCancel);
  window.addEventListener('blur', () => {
    if (draggingLighter) finishLighterDrag();
    cancelCigaretteInteraction();
    cancelAshtrayInteraction();
    cancelVapeInteraction();
    refreshAutoHide();
  });

  resizeCanvas();

  if (devMode) {
    window.__cigarDebug = {
      dispatch: (type, nowMs = Date.now()) => dispatch({ type, nowMs }),
      send: (event) => dispatch(event),
      getState: () => JSON.parse(JSON.stringify(gameState)),
      getLayout: () => {
        const layout = scene.getLayout();
        return {
          pack: { ...layout.pack },
          exposedRow: { ...layout.exposedRow },
          cigarette: {
            start: { ...layout.cigarette.start },
            final: { ...layout.cigarette.final },
            angle: layout.cigarette.angle,
            scale: layout.cigarette.scale
          },
          lighter: { ...layout.lighter },
          ashtray: { ...layout.ashtray },
          vape: { ...vapeScene.getLayout().vape }
        };
      },
      getLighter: () => scene.getLighterRect(),
      getCigaretteTip: () => scene.currentTip(),
      getCigaretteHitbox: () => scene.getCigaretteHitbox(),
      getAshtray: () => ({ ...scene.getLayout().ashtray }),
      getMouthPoint: () => scene.getMouthPoint(),
      getVape: () => ({ ...vapeScene.getLayout().vape }),
      getVapePort: () => vapeScene.getChargePortRect(),
      getVapeMouth: () => vapeScene.getMouthPoint(),
      setAsh: (value) => {
        const amount = Math.min(1, Math.max(0, Number(value) || 0));
        gameState = {
          ...gameState,
          cigarette: { ...gameState.cigarette, ash: amount }
        };
      },
      setBackdrop: (enabled) => {
        document.body.classList.toggle('dev-backdrop', Boolean(enabled));
      },
      audioStatus: () => audio?.status(),
      setSettings: (patch) => applySettingsPatch(patch),
      isAutoHidden: () => autoHidden,
      reveal: () => revealIdleObjects(),
      setVape: (patch) => {
        gameState = {
          ...gameState,
          vape: { ...gameState.vape, ...patch }
        };
        persistence?.markDirty();
      }
    };
  }

  lastFrame = performance.now();
  lastBatteryTickAt = Date.now();
  publishAutoHidden();
  refreshAutoHide();
  batteryTimer = setInterval(tickBattery, 1000);
  requestAnimationFrame(frame);
}

function handleForwardedInput(payload) {
  if (!payload || typeof payload !== 'object') return;

  const clientX = Number(payload.clientX);
  const clientY = Number(payload.clientY);
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;

  const event = {
    clientX,
    clientY,
    button: Number.isFinite(payload.button) ? payload.button : 0,
    buttons: Number.isFinite(payload.buttons) ? payload.buttons : 0,
    pointerId: Number.isFinite(payload.pointerId) ? payload.pointerId : 1,
    deltaY: Number.isFinite(payload.deltaY) ? payload.deltaY : 0,
    deltaMode: Number.isFinite(payload.deltaMode) ? payload.deltaMode : 0,
    preventDefault() {},
    stopPropagation() {}
  };

  switch (payload.kind) {
    case 'pointerdown':
      handlePointerDown(event);
      break;
    case 'pointermove':
      handlePointerMove(event);
      break;
    case 'pointerup':
      handlePointerUp(event);
      break;
    case 'pointercancel':
      handlePointerCancel();
      break;
    case 'pointerleave':
      handlePointerLeave();
      break;
    case 'wheel':
      handleWheel(event);
      break;
    default:
      break;
  }
}

function hideableCigarettePhase() {
  return (
    gameState.mode === 'cigarette' &&
    ['closed', 'open', 'drawn'].includes(gameState.cigarette.phase)
  );
}

function hideableVapePhase() {
  return (
    gameState.mode === 'vape' &&
    ['idle', 'podEmpty', 'dead'].includes(gameState.vape.phase)
  );
}

function autoHideEligible() {
  if (!Number.isFinite(settings.autoHideSec) || settings.autoHideSec <= 0) {
    return false;
  }
  if (autoHidden || autoReturning) return false;
  if (
    pressingCigarette ||
    draggingCigarette ||
    pressingAshtray ||
    draggingAshtray ||
    draggingLighter ||
    pressingVape ||
    draggingVape ||
    extinguishing
  ) {
    return false;
  }
  if (
    gameState.mode === 'cigarette' &&
    scene?.lighterAtCigaretteTip?.(gameState)
  ) {
    return false;
  }
  return hideableCigarettePhase() || hideableVapePhase();
}

function clearAutoHideTimer() {
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
}

function clearAutoReturnTimer() {
  if (autoReturnTimer) {
    clearTimeout(autoReturnTimer);
    autoReturnTimer = null;
  }
}

function publishAutoHidden() {
  api?.reportAutoHidden?.(autoHidden);
}

function suspendableNow() {
  if (autoHidden) return true;
  if (autoReturning) return false;
  if (
    pressingCigarette ||
    draggingCigarette ||
    pressingAshtray ||
    draggingAshtray ||
    draggingLighter ||
    pressingVape ||
    draggingVape ||
    extinguishing
  ) {
    return false;
  }
  if (gameState.mode === 'cigarette') {
    return gameState.cigarette.phase === 'closed';
  }
  if (gameState.mode === 'vape') {
    return ['idle', 'podEmpty', 'dead'].includes(gameState.vape.phase);
  }
  return false;
}

function publishSuspendable() {
  const suspendable = suspendableNow();
  if (suspendable === lastSuspendable) return;
  lastSuspendable = suspendable;
  api?.reportSuspendable?.(suspendable);
}

function beginAutoHide() {
  if (autoHidden || autoReturning) return;

  if (
    gameState.mode === 'cigarette' &&
    (gameState.cigarette.phase === 'open' ||
      gameState.cigarette.phase === 'drawn')
  ) {
    autoReturning = true;
    clearAutoHideTimer();
    clearAutoReturnTimer();
    scene?.setPackReturning(true);
    dispatch({ type: 'PUT_BACK_CIGARETTE', nowMs: Date.now() });
    syncHitboxes();

    autoReturnTimer = setTimeout(() => {
      autoReturnTimer = null;
      if (!autoReturning) return;
      autoReturning = false;
      scene?.setPackReturning(false);
      autoHidden = true;
      scene?.setPackHidden(true);
      syncHitboxes();
      publishAutoHidden();
    }, 700);
    return;
  }

  autoHidden = true;
  if (gameState.mode === 'cigarette') {
    scene?.setPackHidden(true);
  } else {
    vapeScene?.setHidden(true);
  }
  syncHitboxes();
  publishAutoHidden();
}

function armAutoHide() {
  clearAutoHideTimer();
  if (document.hidden || !autoHideEligible()) return;
  const delayMs = Math.max(1000, settings.autoHideSec * 1000);
  autoHideTimer = setTimeout(() => {
    autoHideTimer = null;
    if (!autoHideEligible()) {
      armAutoHide();
      return;
    }
    beginAutoHide();
  }, delayMs);
}

function revealIdleObjects() {
  if (!autoHidden && !autoReturning) {
    publishAutoHidden();
    return;
  }
  clearAutoReturnTimer();
  autoReturning = false;
  autoHidden = false;
  scene?.setPackReturning(false);
  scene?.setPackHidden(false);
  vapeScene?.setHidden(false);
  syncHitboxes();
  publishAutoHidden();
  armAutoHide();
}

function refreshAutoHide() {
  if (document.hidden) {
    clearAutoHideTimer();
    return;
  }
  if (autoReturning) {
    if (settings.autoHideSec <= 0) revealIdleObjects();
    return;
  }
  if (autoHidden) {
    const stillHideable = hideableCigarettePhase() || hideableVapePhase();
    if (settings.autoHideSec <= 0 || !stillHideable) {
      revealIdleObjects();
    }
    return;
  }
  armAutoHide();
}

function noteUserActivity() {
  if (autoHidden || autoReturning) return;
  if (autoHideEligible()) armAutoHide();
}

function applySettingsPatch(patch) {
  if (!patch || typeof patch !== 'object') return;

  if (typeof patch.muted === 'boolean') {
    settings.muted = patch.muted;
    audio?.setMuted(patch.muted);
  }

  if (Number.isFinite(patch.volume)) {
    settings.volume = Math.min(1, Math.max(0, patch.volume));
    audio?.setVolume(settings.volume);
  }

  if (typeof patch.showIntro === 'boolean') {
    settings.showIntro = patch.showIntro;
  }

  if (Number.isFinite(patch.autoHideSec)) {
    settings.autoHideSec = Math.max(0, Math.min(600, patch.autoHideSec));
    refreshAutoHide();
  }

  persistence?.markDirty();
}

function tickBattery(nowMs = Date.now()) {
  const elapsedMs = Math.max(0, nowMs - lastBatteryTickAt);
  lastBatteryTickAt = nowMs;
  if (elapsedMs < 1) return;
  dispatch({ type: 'BATTERY_TICK', dtMs: elapsedMs, nowMs });
}

function dispatch(event) {
  const previousPhase = gameState.cigarette.phase;
  const previousMode = gameState.mode;
  const previousVapePhase = gameState.vape.phase;
  const previousBatteryPct = gameState.vape.batteryPct;
  const isUserEvent = ![
    'TICK',
    'BATTERY_TICK',
    'RESUME',
    'SUSPEND'
  ].includes(event?.type);

  const outcome = reduce(gameState, event);
  gameState = outcome.state;

  if (outcome.effects.length > 0) {
    processEffects(outcome.effects, event);
    persistence?.markDirty();
  }

  if (gameState.vape.batteryPct !== previousBatteryPct) {
    const now = Date.now();
    if (now - lastBatteryMarkAt >= 30_000) {
      lastBatteryMarkAt = now;
      persistence?.markDirty();
    }
  }

  if (
    gameState.mode === 'cigarette' &&
    gameState.cigarette.phase === 'lit' &&
    previousPhase !== 'lit'
  ) {
    audio?.startEmber();
    wheelGate?.reset();
  }
  if (previousPhase === 'lit' && gameState.cigarette.phase !== 'lit') {
    audio?.stopEmber();
    ashDebris?.clear();
  }

  if (
    gameState.mode === 'vape' &&
    gameState.vape.phase === 'ready' &&
    previousVapePhase !== 'ready'
  ) {
    wheelGate?.reset();
  }

  if (gameState.mode !== previousMode) {
    audio?.stopEmber();
    if (draggingLighter) finishLighterDrag();
    extinguishing = false;
    autoHidden = false;
    autoReturning = false;
    clearAutoHideTimer();
    clearAutoReturnTimer();
    cancelCigaretteInteraction();
    cancelAshtrayInteraction();
    cancelVapeInteraction();
    scene?.cancelExtinguishAnimation();
    scene?.setPackReturning(false);
    scene?.setPackHidden(false);
    vapeScene?.reset();
    vapeScene?.setHidden(false);
    smoke?.clear();
    ashDebris?.clear();
    wheelGate?.reset();
    publishAutoHidden();
    api?.reportMode?.(gameState.mode);
  }

  if (
    gameState.cigarette.phase !== previousPhase ||
    gameState.mode !== previousMode
  ) {
    syncHitboxes();
  }

  if (gameState.cigarette.phase !== 'lit' && ashTapTimer) {
    clearTimeout(ashTapTimer);
    ashTapTimer = null;
  }

  if (
    isUserEvent ||
    gameState.cigarette.phase !== previousPhase ||
    gameState.mode !== previousMode ||
    gameState.vape.phase !== previousVapePhase
  ) {
    refreshAutoHide();
  }

  return outcome;
}

function processEffects(effects, event) {
  const nowMs = Number.isFinite(event?.nowMs) ? event.nowMs : Date.now();

  for (const effect of effects) {
    switch (effect.type) {
      case 'audio':
        audio?.play(effect.name);
        break;
      case 'stat':
        stats.record(effect.name, effect, nowMs, gameState.mode);
        break;
      case 'activity':
        stats.touch(nowMs, gameState.mode);
        break;
      case 'session':
        if (effect.action === 'end') stats.endSession(nowMs);
        break;
      case 'particles':
        handleParticleEffect(effect, nowMs);
        break;
      default:
        break;
    }
  }
}

function handleParticleEffect(effect, nowMs) {
  switch (effect.name) {
    case 'clear':
    case 'clearCigarette':
      smoke?.clear();
      ashDebris?.clear();
      break;
    case 'exhale-cigarette':
      smoke?.exhale(scene.getMouthPoint(), effect.amount, effect.power);
      break;
    case 'exhale-vape':
      smoke?.vapor(lastPointer, effect.amount, effect.power);
      break;
    case 'ashDrop':
      if (gameState.mode === 'cigarette') {
        ashDebris?.spawnFrom(scene.currentTip(), window.innerHeight, 6);
      }
      break;
    case 'ashFlick':
      if (gameState.mode === 'cigarette') {
        scene.tapAshtray(nowMs, true);
      }
      break;
    default:
      break;
  }
}

function handlePointerDown(event) {
  if (event.button !== 0) return;

  if (gameState.mode === 'vape') {
    handleVapePointerDown(event);
    return;
  }

  if (gameState.mode !== 'cigarette') return;
  noteUserActivity();
  if (extinguishing) {
    event.preventDefault();
    return;
  }

  const point = localPoint(event);
  const phase = gameState.cigarette.phase;

  if (phase === 'lit' && scene.hitAshtray(point.x, point.y, gameState)) {
    event.preventDefault();
    audio?.unlock();
    beginAshtrayPress(point, event.pointerId);
    return;
  }

  if (phase === 'lit' && scene.hitCigarette(point.x, point.y, gameState)) {
    event.preventDefault();
    audio?.unlock();
    beginCigarettePress(point, event.pointerId);
    return;
  }

  if (phase === 'drawn' && scene.hitLighter(point.x, point.y, gameState)) {
    event.preventDefault();
    audio?.unlock();
    if (scene.beginLighterDrag(point.x, point.y, gameState)) {
      draggingLighter = true;
      dragPointerId = event.pointerId;
      try {
        canvas.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic events in the dev harness have no active pointer.
      }
      canvas.style.cursor = 'grabbing';
      syncHitboxes();
      refreshAutoHide();
    }
    return;
  }

  if (phase === 'open' && scene.hitStick(point.x, point.y, gameState)) {
    event.preventDefault();
    audio?.unlock();
    dispatch({ type: 'CLICK_STICK', nowMs: Date.now() });
    return;
  }

  if (
    (phase === 'closed' || phase === 'open') &&
    scene.hitPack(point.x, point.y, gameState)
  ) {
    event.preventDefault();
    audio?.unlock();
    dispatch({ type: 'CLICK_PACK', nowMs: Date.now() });
  }
}

function handleVapePointerDown(event) {
  // Charge port sits in the bottom-right corner; body clicks are handled below.

  if (autoHidden) return;

  const point = localPoint(event);
  lastPointer = { x: point.x, y: point.y };

  if (vapeScene.hitChargePort(point.x, point.y, gameState)) {
    event.preventDefault();
    audio?.unlock();
    clearAutoHideTimer();
    vapeScene.tap(Date.now());

    if (gameState.vape.phase === 'charging') {
      dispatch({ type: 'STOP_CHARGE', nowMs: Date.now() });
    } else if (gameState.vape.batteryPct < 100) {
      dispatch({ type: 'START_CHARGE', nowMs: Date.now() });
    }
    refreshAutoHide();
    return;
  }

  if (!vapeScene.hitDevice(point.x, point.y, gameState)) return;

  event.preventDefault();
  audio?.unlock();
  clearAutoHideTimer();
  vapeScene.tap(Date.now());
  beginVapePress(point, event.pointerId);
}

function performVapeBodyClick() {
  const vape = gameState.vape;

  if (vape.podPct <= 0.001 || vape.phase === 'podEmpty') {
    dispatch({ type: 'DISCARD_DEVICE', nowMs: Date.now() });
  } else if (
    vape.phase !== 'charging' &&
    vape.phase !== 'dead' &&
    vape.batteryPct > 0
  ) {
    dispatch({ type: 'CLICK_DEVICE', nowMs: Date.now() });
  }

  refreshAutoHide();
}

function beginVapePress(point, pointerId) {
  if (pressingVape || draggingVape) return;
  pressingVape = true;
  vapePressPoint = { ...point };
  vapePressPointerId = pointerId;

  try {
    canvas.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic events in the dev harness have no active pointer.
  }

  if (vapePressTimer) clearTimeout(vapePressTimer);
  vapePressTimer = setTimeout(() => {
    vapePressTimer = null;
    if (!pressingVape || !vapePressPoint) return;
    if (!vapeScene.startVapeDrag(vapePressPoint.x, vapePressPoint.y)) {
      pressingVape = false;
      vapePressPoint = null;
      vapePressPointerId = null;
      return;
    }
    pressingVape = false;
    draggingVape = true;
    canvas.style.cursor = 'grabbing';
    syncHitboxes();
  }, LONG_PRESS_MS);

  canvas.style.cursor = 'grab';
  syncHitboxes();
}

function cancelVapePress() {
  if (vapePressTimer) {
    clearTimeout(vapePressTimer);
    vapePressTimer = null;
  }
  pressingVape = false;
  vapePressPoint = null;
  releaseVapePointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function finishVapeDrag() {
  if (!draggingVape) return;
  vapeScene.endVapeDrag();
  draggingVape = false;
  releaseVapePointer();
  canvas.style.cursor = 'default';
  api?.reportVapePosition?.(vapeScene.getVapeRect());
  syncHitboxes();
  refreshAutoHide();
}

function releaseVapePointer() {
  try {
    if (
      vapePressPointerId !== null &&
      canvas.hasPointerCapture?.(vapePressPointerId)
    ) {
      canvas.releasePointerCapture(vapePressPointerId);
    }
  } catch {
    // Ignore synthetic/handled pointers.
  }
  vapePressPointerId = null;
}

function cancelVapeInteraction() {
  if (vapePressTimer) {
    clearTimeout(vapePressTimer);
    vapePressTimer = null;
  }
  pressingVape = false;
  if (draggingVape) {
    vapeScene?.endVapeDrag();
    draggingVape = false;
  }
  vapePressPoint = null;
  releaseVapePointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function handlePointerMove(event) {
  const point = localPoint(event);
  lastPointer = { x: point.x, y: point.y };

  if (gameState.mode === 'vape') {
    if (draggingVape) {
      vapeScene.dragVape(point.x, point.y);
      vapeScene.setHover(false, false);
      canvas.style.cursor = 'grabbing';
      return;
    }

    if (pressingVape) {
      if (
        vapePressPoint &&
        Math.hypot(
          point.x - vapePressPoint.x,
          point.y - vapePressPoint.y
        ) > LONG_PRESS_MOVE_PX
      ) {
        cancelVapePress();
        return;
      }
      canvas.style.cursor = 'grab';
      return;
    }

    const hoverDevice = vapeScene.hitDevice(
      point.x,
      point.y,
      gameState
    );
    const hoverPort = vapeScene.hitChargePort(
      point.x,
      point.y,
      gameState
    );
    vapeScene.setHover(hoverDevice, hoverPort);
    canvas.style.cursor =
      hoverDevice || hoverPort ? 'pointer' : 'default';
    return;
  }

  if (extinguishing) {
    canvas.style.cursor = 'default';
    return;
  }

  if (draggingAshtray) {
    scene.dragAshtray(point.x, point.y);
    scene.setHover(false, false, false, false);
    canvas.style.cursor = 'grabbing';
    return;
  }

  if (pressingAshtray) {
    if (
      ashtrayPressPoint &&
      Math.hypot(
        point.x - ashtrayPressPoint.x,
        point.y - ashtrayPressPoint.y
      ) > LONG_PRESS_MOVE_PX
    ) {
      cancelAshtrayPress();
      return;
    }
    canvas.style.cursor = 'grab';
    return;
  }

  if (draggingCigarette) {
    scene.dragCigarette(point.x, point.y);
    scene.setHover(
      false,
      false,
      false,
      scene.isCigaretteOverAshtray(point.x, point.y)
    );
    canvas.style.cursor = 'grabbing';
    return;
  }

  if (pressingCigarette) {
    if (
      cigarettePressPoint &&
      Math.hypot(
        point.x - cigarettePressPoint.x,
        point.y - cigarettePressPoint.y
      ) > LONG_PRESS_MOVE_PX
    ) {
      cancelCigarettePress();
      return;
    }
    canvas.style.cursor = 'grab';
    return;
  }

  if (draggingLighter) {
    scene.dragLighter(point.x, point.y);
    canvas.style.cursor = 'grabbing';
    return;
  }

  const packHover = scene.hitPack(point.x, point.y, gameState);
  const stickHover = scene.hitStick(point.x, point.y, gameState);
  const lighterHover = scene.hitLighter(point.x, point.y, gameState);
  const ashtrayHover = scene.hitAshtray(point.x, point.y, gameState);
  const cigaretteHover = scene.hitCigarette(point.x, point.y, gameState);

  scene.setHover(
    packHover && !stickHover,
    stickHover,
    lighterHover,
    ashtrayHover
  );

  if (packHover || stickHover || lighterHover || ashtrayHover) {
    canvas.style.cursor = 'pointer';
  } else if (cigaretteHover) {
    canvas.style.cursor = 'grab';
  } else {
    canvas.style.cursor = 'default';
  }
}

function handlePointerUp(event) {
  if (gameState.mode === 'vape') {
    if (draggingVape) {
      finishVapeDrag();
      return;
    }
    if (pressingVape) {
      if (vapePressTimer) {
        clearTimeout(vapePressTimer);
        vapePressTimer = null;
      }
      pressingVape = false;
      vapePressPoint = null;
      releaseVapePointer();
      canvas.style.cursor = 'default';
      syncHitboxes();
      performVapeBodyClick();
    }
    return;
  }

  if (draggingAshtray) {
    finishAshtrayDrag();
    return;
  }

  if (pressingAshtray) {
    if (ashtrayPressTimer) {
      clearTimeout(ashtrayPressTimer);
      ashtrayPressTimer = null;
    }
    pressingAshtray = false;
    ashtrayPressPoint = null;
    releaseAshtrayPointer();
    canvas.style.cursor = 'default';
    syncHitboxes();

    if (gameState.cigarette.phase === 'lit') {
      triggerAshTap();
    }
    return;
  }

  if (draggingCigarette) {
    const point = localPoint(event);
    const overAshtray = scene.isCigaretteOverAshtray(point.x, point.y);
    let startedExtinguish = false;

    if (overAshtray) {
      startedExtinguish = scene.startExtinguishAnimation(Date.now());
    } else {
      scene.endCigaretteDrag(Date.now(), true);
    }

    draggingCigarette = false;
    releaseCigarettePointer();
    scene.setHover(false, false, false, false);
    canvas.style.cursor = 'default';
    syncHitboxes();

    if (overAshtray) {
      if (startedExtinguish) {
        extinguishing = true;
      } else {
        dispatch({ type: 'EXTINGUISH', nowMs: Date.now() });
      }
    }
    return;
  }

  if (pressingCigarette) {
    cancelCigarettePress();
    return;
  }

  if (draggingLighter) {
    finishLighterDrag();
  }
}

function handlePointerCancel() {
  if (gameState.mode === 'vape') {
    cancelVapeInteraction();
    vapeScene.setHover(false, false);
    canvas.style.cursor = 'default';
    refreshAutoHide();
    return;
  }

  if (draggingAshtray) {
    finishAshtrayDrag();
    return;
  }

  if (pressingAshtray) {
    cancelAshtrayPress();
    return;
  }

  if (draggingCigarette) {
    scene.endCigaretteDrag(Date.now(), true);
    draggingCigarette = false;
    releaseCigarettePointer();
    scene.setHover(false, false, false, false);
    canvas.style.cursor = 'default';
    syncHitboxes();
    return;
  }

  if (pressingCigarette) {
    cancelCigarettePress();
    return;
  }

  finishLighterDrag();
}

function beginCigarettePress(point, pointerId) {
  if (pressingCigarette || draggingCigarette) return;

  pressingCigarette = true;
  cigarettePressPoint = { ...point };
  cigarettePressPointerId = pointerId;

  try {
    canvas.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic events in the dev harness have no active pointer.
  }

  if (cigarettePressTimer) clearTimeout(cigarettePressTimer);
  cigarettePressTimer = setTimeout(() => {
    cigarettePressTimer = null;
    if (!pressingCigarette || !cigarettePressPoint) return;

    if (
      scene.startCigaretteDrag(
        cigarettePressPoint.x,
        cigarettePressPoint.y,
        gameState
      )
    ) {
      pressingCigarette = false;
      draggingCigarette = true;
      canvas.style.cursor = 'grabbing';
    } else {
      pressingCigarette = false;
      cigarettePressPointerId = null;
      cigarettePressPoint = null;
    }
    syncHitboxes();
  }, LONG_PRESS_MS);

  canvas.style.cursor = 'grab';
  syncHitboxes();
}

function triggerAshTap() {
  if (!scene.startAshTap(Date.now())) return;

  if (ashTapTimer) clearTimeout(ashTapTimer);
  ashTapTimer = setTimeout(() => {
    ashTapTimer = null;
    if (gameState.cigarette.phase === 'lit') {
      dispatch({ type: 'FLICK_ASH', nowMs: Date.now() });
    }
  }, 300);
}

function beginAshtrayPress(point, pointerId) {
  if (
    pressingAshtray ||
    draggingAshtray ||
    pressingCigarette ||
    draggingCigarette
  ) {
    return;
  }

  pressingAshtray = true;
  ashtrayPressPoint = { ...point };
  ashtrayPressPointerId = pointerId;

  try {
    canvas.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic events in the dev harness have no active pointer.
  }

  if (ashtrayPressTimer) clearTimeout(ashtrayPressTimer);
  ashtrayPressTimer = setTimeout(() => {
    ashtrayPressTimer = null;
    if (!pressingAshtray || !ashtrayPressPoint) return;
    if (gameState.cigarette.phase !== 'lit') {
      cancelAshtrayPress();
      return;
    }

    if (
      scene.startAshtrayDrag(
        ashtrayPressPoint.x,
        ashtrayPressPoint.y
      )
    ) {
      pressingAshtray = false;
      draggingAshtray = true;
      canvas.style.cursor = 'grabbing';
    } else {
      pressingAshtray = false;
      ashtrayPressPoint = null;
      ashtrayPressPointerId = null;
    }
    syncHitboxes();
  }, LONG_PRESS_MS);

  canvas.style.cursor = 'grab';
  syncHitboxes();
}

function cancelAshtrayPress() {
  if (ashtrayPressTimer) {
    clearTimeout(ashtrayPressTimer);
    ashtrayPressTimer = null;
  }
  pressingAshtray = false;
  ashtrayPressPoint = null;
  releaseAshtrayPointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function finishAshtrayDrag() {
  if (!draggingAshtray) return;
  scene.endAshtrayDrag();
  draggingAshtray = false;
  releaseAshtrayPointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function releaseAshtrayPointer() {
  try {
    if (
      ashtrayPressPointerId !== null &&
      canvas.hasPointerCapture?.(ashtrayPressPointerId)
    ) {
      canvas.releasePointerCapture(ashtrayPressPointerId);
    }
  } catch {
    // Ignore synthetic/handled pointers.
  }
  ashtrayPressPointerId = null;
}

function cancelAshtrayInteraction() {
  if (ashtrayPressTimer) {
    clearTimeout(ashtrayPressTimer);
    ashtrayPressTimer = null;
  }
  pressingAshtray = false;
  if (draggingAshtray) {
    scene.endAshtrayDrag();
    draggingAshtray = false;
  }
  ashtrayPressPoint = null;
  releaseAshtrayPointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function cancelCigarettePress() {
  if (cigarettePressTimer) {
    clearTimeout(cigarettePressTimer);
    cigarettePressTimer = null;
  }
  pressingCigarette = false;
  cigarettePressPoint = null;
  releaseCigarettePointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function cancelCigaretteInteraction() {
  if (cigarettePressTimer) {
    clearTimeout(cigarettePressTimer);
    cigarettePressTimer = null;
  }
  pressingCigarette = false;

  if (draggingCigarette) {
    scene.endCigaretteDrag(Date.now(), true);
    draggingCigarette = false;
  }

  cigarettePressPoint = null;
  releaseCigarettePointer();
  canvas.style.cursor = 'default';
  syncHitboxes();
}

function releaseCigarettePointer() {
  try {
    if (
      cigarettePressPointerId !== null &&
      canvas.hasPointerCapture?.(cigarettePressPointerId)
    ) {
      canvas.releasePointerCapture(cigarettePressPointerId);
    }
  } catch {
    // Ignore synthetic/handled pointers.
  }
  cigarettePressPointerId = null;
}

function finishLighterDrag() {
  if (!draggingLighter) return;

  draggingLighter = false;
  scene.endLighterDrag();

  try {
    if (dragPointerId !== null && canvas.hasPointerCapture?.(dragPointerId)) {
      canvas.releasePointerCapture(dragPointerId);
    }
  } catch {
    // Ignore synthetic/handled pointers.
  }
  dragPointerId = null;
  canvas.style.cursor = 'default';
  syncHitboxes();
  refreshAutoHide();
}

function handlePointerLeave() {
  if (gameState.mode === 'vape') {
    if (pressingVape || draggingVape) return;
    vapeScene.setHover(false, false);
    canvas.style.cursor = 'default';
    return;
  }

  if (
    draggingLighter ||
    pressingCigarette ||
    draggingCigarette ||
    pressingAshtray ||
    draggingAshtray
  ) {
    return;
  }
  scene.setHover(false, false, false, false);
  canvas.style.cursor = 'default';
}

function handleWheel(event) {
  if (gameState.mode === 'vape') {
    handleVapeWheel(event);
    return;
  }

  if (gameState.mode !== 'cigarette') {
    event.preventDefault();
    return;
  }

  noteUserActivity();

  if (extinguishing) {
    event.preventDefault();
    return;
  }

  if (
    pressingCigarette ||
    draggingCigarette ||
    draggingLighter ||
    pressingAshtray ||
    draggingAshtray
  ) {
    event.preventDefault();
    return;
  }

  const point = localPoint(event);
  const phase = gameState.cigarette.phase;

  if (phase === 'drawn' && gameState.lighter.flame) {
    const pixels = wheelDeltaPx(event.deltaY, event.deltaMode);
    if (pixels < -4) {
      event.preventDefault();
      audio?.unlock();
      dispatch({ type: 'EXTINGUISH_LIGHTER', nowMs: Date.now() });
      return;
    }
  }

  if (phase === 'lit') {
    if (scene.hitCigarette(point.x, point.y, gameState)) {
      event.preventDefault();
      audio?.unlock();
      const direction = wheelGate.push(
        event.deltaY,
        event.deltaMode,
        performance.now()
      );

      if (direction === 'down') {
        dispatch({ type: 'INHALE', nowMs: Date.now() });
      } else if (direction === 'up') {
        dispatch({
          type: 'EXHALE',
          nowMs: Date.now(),
          coughRoll: Math.random()
        });
      }
      return;
    }

    if (scene.hitAshtray(point.x, point.y, gameState)) {
      event.preventDefault();
      return;
    }
  }

  if (phase === 'drawn' && scene.hitLighter(point.x, point.y, gameState)) {
    event.preventDefault();
    if (gameState.lighter.flame) return;

    const pixels = wheelDeltaPx(event.deltaY, event.deltaMode);
    if (pixels <= 4) return;

    const now = performance.now();
    if (now < wheelCooldownUntil) return;
    wheelCooldownUntil = now + 140;

    audio?.unlock();
    dispatch({
      type: 'FLICK_LIGHTER',
      nowMs: Date.now(),
      roll: Math.random()
    });
    return;
  }

  event.preventDefault();
}

function handleVapeWheel(event) {
  const point = localPoint(event);
  lastPointer = { x: point.x, y: point.y };
  if (!vapeScene.hitDevice(point.x, point.y, gameState)) return;

  event.preventDefault();
  audio?.unlock();

  const direction = wheelGate.push(
    event.deltaY,
    event.deltaMode,
    performance.now()
  );

  if (direction === 'down') {
    dispatch({ type: 'INHALE', nowMs: Date.now() });
  } else if (direction === 'up') {
    dispatch({ type: 'EXHALE', nowMs: Date.now() });
  }
}

function localPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: event.clientX - bounds.left,
    y: event.clientY - bounds.top
  };
}

function resizeCanvas() {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  ctx.imageSmoothingEnabled = false;

  scene?.resize();
  vapeScene?.resize();
  smoke?.setViewport(width, height);
  syncHitboxes();
}

function syncHitboxes() {
  if (!api) return;

  publishSuspendable();

  if (autoHidden || autoReturning) {
    api.setHitboxes([], false);
    return;
  }

  if (gameState.mode === 'vape') {
    api.setHitboxes(vapeScene?.getHitboxes(gameState) ?? [], false);
    return;
  }

  if (!scene) return;
  api.setHitboxes(
    scene.getHitboxes(gameState),
    scene.isLighterDragging() ||
      scene.isCigaretteDragging() ||
      pressingCigarette ||
      scene.isAshtrayDragging() ||
      pressingAshtray ||
      draggingVape ||
      pressingVape
  );
}

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;

  const dtMs = Math.min(250, Math.max(0, now - lastFrame));
  lastFrame = now;
  const nowMs = Date.now();

  dispatch({ type: 'TICK', dtMs, nowMs });

  if (gameState.mode === 'cigarette') {
    if (extinguishing) {
      if (gameState.cigarette.phase !== 'lit') {
        extinguishing = false;
        scene.cancelExtinguishAnimation();
      } else if (scene.isExtinguishAnimationDone(nowMs)) {
        extinguishing = false;
        dispatch({ type: 'EXTINGUISH', nowMs });
      }
    }

    if (scene.updateContact(gameState, dtMs)) {
      dispatch({ type: 'LIGHT_CIGARETTE', nowMs });
    }

    scene.draw(ctx, gameState, nowMs);

    if (gameState.cigarette.phase === 'lit') {
      smokeAccumulator += dtMs;
      if (smokeAccumulator >= 600 + Math.random() * 280) {
        smokeAccumulator = 0;
        smoke.natural(scene.currentTip());
      }
    } else {
      smokeAccumulator = 0;
    }
  } else {
    vapeScene.draw(ctx, gameState, nowMs);
    smokeAccumulator = 0;
  }

  smoke.update(dtMs);
  ashDebris.update(dtMs);
  smoke.draw(ctx);
  ashDebris.draw(ctx);

  const sessionWasActive = stats.session(nowMs).active;
  stats.tick(nowMs, true);
  if (sessionWasActive && !stats.session(nowMs).active) {
    persistence?.markDirty();
  }
}

function handleVisibility() {
  const nowMs = Date.now();
  tickBattery(nowMs);

  if (document.hidden) {
    clearAutoHideTimer();
    clearAutoReturnTimer();
    if (autoReturning) {
      autoReturning = false;
      scene?.setPackReturning(false);
      publishAutoHidden();
    }
    if (draggingLighter) finishLighterDrag();
    cancelCigaretteInteraction();
    cancelAshtrayInteraction();
    cancelVapeInteraction();
    vapeScene?.setHover(false, false);
    stats.tick(nowMs, false);
    void persistence?.flush(true);
    audio?.suspend();
  } else {
    audio?.resume();
    if (
      gameState.mode === 'cigarette' &&
      gameState.cigarette.phase === 'lit'
    ) {
      audio?.startEmber();
    }
    refreshAutoHide();
    syncHitboxes();
  }
}

function buildSnapshot() {
  return {
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    lastMode: gameState.mode,
    settings: {
      muted: settings.muted,
      volume: settings.volume,
      showIntro: settings.showIntro,
      autoHideSec: settings.autoHideSec
    },
    vape: getPersistedVape(gameState),
    stats: stats.toPersisted(Date.now())
  };
}

init().catch((error) => {
  console.error('[app] init failed:', error);
});
