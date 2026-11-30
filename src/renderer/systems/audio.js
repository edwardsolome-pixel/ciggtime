import { PARAMS } from '../core/params.js';

const SAMPLE_URLS = {
  ember: 'assets/sfx/fs_537504_burning-cigarette-02-wav.mp3',
  extinguish:
    'assets/sfx/fs_708522_Sfx_Cigarette_Int_Putting-out-Cigarette.mp3',
  cough: 'assets/sfx/cough-11-8bit.wav'
};

function clamp(value, min, max, fallback = min) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function setEnvelope(param, t, peak, attack, release, total) {
  const safeAttack = Math.max(0.003, Math.min(attack, total * 0.5));
  const safeRelease = Math.max(0.01, Math.min(release, total - safeAttack - 0.005));
  const holdUntil = Math.max(t + safeAttack, t + total - safeRelease);

  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(Math.max(0.0002, peak), t + safeAttack);
  param.setValueAtTime(Math.max(0.0002, peak), holdUntil);
  param.exponentialRampToValueAtTime(0.0001, t + total);
}

export function createAudioEngine({ muted = false, volume = 0.6 } = {}) {
  let context = null;
  let master = null;
  let compressor = null;
  let noiseBuffer = null;

  let currentMuted = Boolean(muted);
  let currentVolume = clamp(volume, 0, 1, 0.6);

  const voices = new Set();
  const lastPlayedAt = new Map();
  const sampleBuffers = new Map();
  const sampleLoads = new Map();
  let lastSamplePlayed = null;
  let emberLoop = null;
  let emberRequestId = 0;

  function ensureContext() {
    if (context) return context;

    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;

    context = new AudioCtor();
    master = context.createGain();
    compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    master.gain.value = currentMuted ? 0 : currentVolume;
    master.connect(compressor);
    compressor.connect(context.destination);

    const seconds = 2;
    noiseBuffer = context.createBuffer(
      1,
      Math.floor(context.sampleRate * seconds),
      context.sampleRate
    );
    const data = noiseBuffer.getChannelData(0);
    for (let index = 0; index < data.length; index += 1) {
      data[index] = Math.random() * 2 - 1;
    }

    return context;
  }

  async function loadSample(name) {
    if (sampleBuffers.has(name)) return sampleBuffers.get(name);
    if (sampleLoads.has(name)) return sampleLoads.get(name);

    const request = (async () => {
      const ctx = ensureContext();
      if (!ctx) return null;

      try {
        const response = await fetch(SAMPLE_URLS[name]);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(data);
        sampleBuffers.set(name, buffer);
        return buffer;
      } catch (error) {
        console.warn('[audio] sample failed:', name, error);
        return null;
      }
    })();

    sampleLoads.set(name, request);
    try {
      return await request;
    } finally {
      sampleLoads.delete(name);
    }
  }

  async function playSample(
    name,
    { volume = 1, loop = false, respectMute = true } = {}
  ) {
    if (respectMute && currentMuted) return null;

    const ctx = ensureContext();
    if (!ctx) return null;

    const buffer = await loadSample(name);
    if (!buffer) return null;
    if (respectMute && currentMuted) return null;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;

    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, volume);
    source.connect(gain);
    gain.connect(master);

    source.onended = () => {
      try {
        gain.disconnect();
      } catch {
        // Already disconnected.
      }
    };

    lastSamplePlayed = name;
    source.start();
    return { source, gain };
  }

  async function startEmber() {
    if (emberLoop) return;

    const requestId = ++emberRequestId;
    const handle = await playSample('ember', {
      loop: true,
      volume: 0.14,
      respectMute: false
    });

    if (!handle) return;
    if (requestId !== emberRequestId || emberLoop) {
      try {
        handle.source.stop();
      } catch {
        // Already stopped.
      }
      return;
    }

    emberLoop = handle;
    handle.source.onended = () => {
      if (emberLoop === handle) emberLoop = null;
      try {
        handle.gain.disconnect();
      } catch {
        // Already disconnected.
      }
    };
  }

  function stopEmber(fadeSeconds = 0.45) {
    emberRequestId += 1;
    if (!emberLoop) return;

    const handle = emberLoop;
    emberLoop = null;

    if (!context) {
      try {
        handle.source.stop();
      } catch {
        // Already stopped.
      }
      return;
    }

    const now = context.currentTime;
    try {
      handle.gain.gain.cancelScheduledValues(now);
      handle.gain.gain.setTargetAtTime(0, now, Math.max(0.02, fadeSeconds / 3));
    } catch {
      // Fall back to an immediate stop.
    }

    setTimeout(() => {
      try {
        handle.source.stop();
      } catch {
        // Already stopped.
      }
    }, fadeSeconds * 1000 + 80);
  }

  function createVoice(maxDurationSec) {
    if (!context || voices.size >= PARAMS.audio.maxVoices) return null;

    const gain = context.createGain();
    gain.gain.value = 1;
    gain.connect(master);

    let alive = true;
    const voice = {
      gain,
      kill() {
        if (!alive) return;
        alive = false;
        voices.delete(voice);
        try {
          gain.disconnect();
        } catch {
          // Already disconnected.
        }
      }
    };

    voices.add(voice);
    setTimeout(() => voice.kill(), Math.ceil((maxDurationSec + 0.4) * 1000));
    return voice;
  }

  function addNoise(destination, t, options) {
    const {
      duration,
      peak,
      attack = 0.01,
      release = duration * 0.4,
      type = 'bandpass',
      frequency,
      frequencyEnd,
      q = 1,
      pan = 0,
      highpass = 0
    } = options;

    const source = context.createBufferSource();
    source.buffer = noiseBuffer;

    let node = source;
    if (highpass > 0) {
      const high = context.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.value = highpass;
      node.connect(high);
      node = high;
    }

    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(Math.max(40, frequency), t);
    if (frequencyEnd) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, frequencyEnd),
        t + duration
      );
    }
    filter.Q.value = q;
    node.connect(filter);
    node = filter;

    const envelope = context.createGain();
    setEnvelope(envelope.gain, t, peak, attack, release, duration);
    node.connect(envelope);
    node = envelope;

    if (pan !== 0 && typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      node.connect(panner);
      node = panner;
    }

    node.connect(destination);
    source.start(t, Math.random() * 0.8, duration);
    source.stop(t + duration);
  }

  function addTone(destination, t, options) {
    const {
      frequency,
      frequencyEnd,
      duration,
      peak,
      attack = 0.008,
      release = duration * 0.5,
      type = 'sine',
      pan = 0
    } = options;

    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(Math.max(20, frequency), t);
    if (frequencyEnd) {
      oscillator.frequency.exponentialRampToValueAtTime(
        Math.max(20, frequencyEnd),
        t + duration
      );
    }

    const envelope = context.createGain();
    setEnvelope(envelope.gain, t, peak, attack, release, duration);
    oscillator.connect(envelope);

    let node = envelope;
    if (pan !== 0 && typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      node.connect(panner);
      node = panner;
    }

    node.connect(destination);
    oscillator.start(t);
    oscillator.stop(t + duration + 0.01);
  }

  function playPackOpen(t) {
    const voice = createVoice(0.4);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.035,
      peak: 0.18,
      frequency: 1900,
      q: 1.2
    });
    addNoise(voice.gain, t + 0.07, {
      duration: 0.05,
      peak: 0.13,
      frequency: 1200
    });
    addTone(voice.gain, t, {
      frequency: 220,
      frequencyEnd: 120,
      duration: 0.12,
      peak: 0.07,
      type: 'sine'
    });
  }

  function playPackClose(t) {
    const voice = createVoice(0.3);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.045,
      peak: 0.13,
      frequency: 900
    });
    addTone(voice.gain, t, {
      frequency: 180,
      frequencyEnd: 100,
      duration: 0.1,
      peak: 0.05
    });
  }

  function playAshTap(t) {
    const voice = createVoice(0.25);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.022,
      peak: 0.075,
      attack: 0.002,
      release: 0.012,
      type: 'highpass',
      frequency: 2200,
      highpass: 1600
    });
    addTone(voice.gain, t, {
      frequency: 1450,
      frequencyEnd: 920,
      duration: 0.09,
      peak: 0.032,
      type: 'triangle'
    });
    addNoise(voice.gain, t + 0.012, {
      duration: 0.045,
      peak: 0.018,
      attack: 0.004,
      release: 0.03,
      frequency: 2800,
      q: 1.8
    });
  }

  function playStickDraw(t) {
    const voice = createVoice(0.15);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.09,
      peak: 0.05,
      attack: 0.01,
      release: 0.06,
      type: 'highpass',
      frequency: 1600,
      highpass: 1200
    });
  }

  function playLighterFlick(t) {
    const voice = createVoice(0.2);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.014,
      peak: 0.16,
      attack: 0.002,
      release: 0.008,
      type: 'highpass',
      frequency: 3400,
      highpass: 2600
    });
    addNoise(voice.gain, t + 0.008, {
      duration: 0.055,
      peak: 0.08,
      attack: 0.004,
      release: 0.04,
      frequency: 4600,
      frequencyEnd: 2300,
      q: 1.6
    });
    addTone(voice.gain, t, {
      frequency: 1180,
      frequencyEnd: 820,
      duration: 0.05,
      peak: 0.018,
      type: 'triangle'
    });
  }

  function playLighter(t) {
    const voice = createVoice(0.6);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.018,
      peak: 0.18,
      attack: 0.002,
      release: 0.01,
      type: 'highpass',
      frequency: 3200,
      highpass: 2500
    });

    addNoise(voice.gain, t + 0.01, {
      duration: 0.07,
      peak: 0.11,
      attack: 0.005,
      release: 0.05,
      frequency: 5000,
      frequencyEnd: 1800,
      q: 1.1
    });

    addNoise(voice.gain, t + 0.03, {
      duration: 0.3,
      peak: 0.075,
      attack: 0.03,
      release: 0.2,
      type: 'lowpass',
      frequency: 2000,
      frequencyEnd: 500
    });

    for (let index = 0; index < 3; index += 1) {
      addNoise(voice.gain, t + 0.08 + Math.random() * 0.16, {
        duration: 0.02,
        peak: 0.035,
        attack: 0.002,
        release: 0.012,
        frequency: 3800 + Math.random() * 1200,
        q: 2
      });
    }
  }

  function playLighterOut(t) {
    const voice = createVoice(0.3);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.18,
      peak: 0.055,
      attack: 0.01,
      release: 0.15,
      type: 'lowpass',
      frequency: 1600,
      frequencyEnd: 320
    });
    addTone(voice.gain, t, {
      frequency: 460,
      frequencyEnd: 220,
      duration: 0.12,
      peak: 0.012,
      type: 'sine'
    });
  }

  function playIgnite(t) {
    const voice = createVoice(0.35);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.22,
      peak: 0.05,
      attack: 0.02,
      release: 0.14,
      type: 'lowpass',
      frequency: 1300,
      frequencyEnd: 500
    });
    addNoise(voice.gain, t + 0.04, {
      duration: 0.06,
      peak: 0.03,
      attack: 0.004,
      release: 0.04,
      frequency: 3500,
      q: 1.6
    });
  }

  function playCigaretteInhale(t) {
    const voice = createVoice(0.95);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.85,
      peak: 0.085,
      attack: 0.16,
      release: 0.32,
      frequency: 350,
      frequencyEnd: 1300,
      q: 0.9,
      highpass: 120,
      pan: 0.12
    });
    addNoise(voice.gain, t + 0.1, {
      duration: 0.6,
      peak: 0.018,
      attack: 0.12,
      release: 0.25,
      type: 'highpass',
      frequency: 1200,
      highpass: 900
    });
  }

  function playCigaretteExhale(t) {
    const voice = createVoice(0.95);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.9,
      peak: 0.08,
      attack: 0.06,
      release: 0.5,
      type: 'lowpass',
      frequency: 1800,
      frequencyEnd: 350,
      highpass: 120,
      pan: 0.2
    });
  }

  function playVapePickup(t) {
    const voice = createVoice(0.3);
    if (!voice) return;

    addTone(voice.gain, t, {
      frequency: 740,
      duration: 0.07,
      peak: 0.038,
      type: 'triangle'
    });
    addTone(voice.gain, t + 0.08, {
      frequency: 988,
      duration: 0.09,
      peak: 0.034,
      type: 'triangle'
    });
  }

  function playVapePutDown(t) {
    const voice = createVoice(0.2);
    if (!voice) return;

    addTone(voice.gain, t, {
      frequency: 520,
      frequencyEnd: 420,
      duration: 0.1,
      peak: 0.028,
      type: 'triangle'
    });
  }

  function playVapeInhale(t) {
    const voice = createVoice(0.5);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.35,
      peak: 0.045,
      attack: 0.02,
      release: 0.14,
      type: 'highpass',
      frequency: 1200,
      highpass: 1000,
      pan: 0.1
    });
    addNoise(voice.gain, t, {
      duration: 0.35,
      peak: 0.03,
      attack: 0.03,
      release: 0.12,
      frequency: 2800,
      q: 2.2
    });
  }

  function playVapeExhale(t) {
    const voice = createVoice(0.6);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.5,
      peak: 0.05,
      attack: 0.04,
      release: 0.26,
      type: 'lowpass',
      frequency: 2500,
      frequencyEnd: 700,
      pan: 0.16
    });
  }

  function playVapeError(t) {
    const voice = createVoice(0.4);
    if (!voice) return;

    addTone(voice.gain, t, {
      frequency: 220,
      duration: 0.07,
      peak: 0.035,
      type: 'square'
    });
    addTone(voice.gain, t + 0.12, {
      frequency: 220,
      duration: 0.07,
      peak: 0.035,
      type: 'square'
    });
  }

  function playPodSwap(t) {
    const voice = createVoice(0.3);
    if (!voice) return;

    addNoise(voice.gain, t, {
      duration: 0.025,
      peak: 0.06,
      frequency: 1500
    });
    addTone(voice.gain, t + 0.02, {
      frequency: 500,
      frequencyEnd: 760,
      duration: 0.12,
      peak: 0.035,
      type: 'triangle'
    });
  }

  function playChargeStart(t) {
    const voice = createVoice(0.4);
    if (!voice) return;

    addTone(voice.gain, t, {
      frequency: 440,
      frequencyEnd: 660,
      duration: 0.16,
      peak: 0.03,
      type: 'triangle'
    });
    addTone(voice.gain, t + 0.12, {
      frequency: 660,
      frequencyEnd: 880,
      duration: 0.14,
      peak: 0.026,
      type: 'triangle'
    });
  }

  function playChargeComplete(t) {
    const voice = createVoice(0.4);
    if (!voice) return;

    addTone(voice.gain, t, {
      frequency: 660,
      duration: 0.1,
      peak: 0.035,
      type: 'sine'
    });
    addTone(voice.gain, t + 0.1, {
      frequency: 990,
      duration: 0.14,
      peak: 0.032,
      type: 'sine'
    });
  }

  const sounds = new Map([
    ['packOpen', playPackOpen],
    ['packClose', playPackClose],
    ['stickDraw', playStickDraw],
    ['ashTap', playAshTap],
    ['lighterFlick', playLighterFlick],
    ['lighter', playLighter],
    ['lighterOut', playLighterOut],
    ['ignite', playIgnite],
    ['cigaretteInhale', playCigaretteInhale],
    ['cigaretteExhale', playCigaretteExhale],
    ['vapePickup', playVapePickup],
    ['vapePutDown', playVapePutDown],
    ['vapeInhale', playVapeInhale],
    ['vapeExhale', playVapeExhale],
    ['vapeError', playVapeError],
    ['podSwap', playPodSwap],
    ['chargeStart', playChargeStart],
    ['chargeComplete', playChargeComplete]
  ]);

  function unlock() {
    const ctx = ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    for (const name of Object.keys(SAMPLE_URLS)) {
      void loadSample(name);
    }
  }

  function play(name) {
    if (!name || currentMuted) return;

    if (name === 'extinguish') {
      void playSample('extinguish', { volume: 0.75 });
      return;
    }

    if (name === 'cough') {
      void playSample('cough', { volume: 0.22 });
      return;
    }

    const now = performance.now();
    const last = lastPlayedAt.get(name) ?? Number.NEGATIVE_INFINITY;
    if (now - last < PARAMS.audio.perSoundCooldownMs) return;
    lastPlayedAt.set(name, now);

    const ctx = ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const sound = sounds.get(name);
    if (!sound) return;
    sound(ctx.currentTime);
  }

  function setMuted(value) {
    currentMuted = Boolean(value);
    if (!context || !master) return;

    const t = context.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setTargetAtTime(currentMuted ? 0 : currentVolume, t, 0.02);
  }

  function setVolume(value) {
    if (!Number.isFinite(value)) return;
    currentVolume = clamp(value, 0, 1, currentVolume);
    if (!context || !master || currentMuted) return;

    const t = context.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setTargetAtTime(currentVolume, t, 0.02);
  }

  function suspend() {
    stopEmber(0.1);
    for (const voice of [...voices]) voice.kill();
    if (context && context.state === 'running') {
      context.suspend().catch(() => {});
    }
  }

  function resume() {
    if (context && context.state === 'suspended') {
      context.resume().catch(() => {});
    }
  }

  function status() {
    return {
      state: context?.state ?? 'none',
      voices: voices.size,
      muted: currentMuted,
      volume: currentVolume,
      samples: [...sampleBuffers.keys()],
      lastSample: lastSamplePlayed,
      ember: Boolean(emberLoop)
    };
  }

  return {
    unlock,
    play,
    playSample,
    startEmber,
    stopEmber,
    setMuted,
    isMuted: () => currentMuted,
    setVolume,
    getVolume: () => currentVolume,
    suspend,
    resume,
    status
  };
}
