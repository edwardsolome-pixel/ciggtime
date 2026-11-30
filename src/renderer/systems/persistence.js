const DEBOUNCE_MS = 1500;
const PERIODIC_MS = 10_000;

export function createPersistence({
  api,
  buildSnapshot,
  shouldFlush = () => false,
  onError = () => {}
} = {}) {
  let dirty = false;
  let timer = null;
  let inFlight = null;
  let disposed = false;

  function markDirty() {
    if (disposed) return;
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void flush(false);
    }, DEBOUNCE_MS);
  }

  async function flush(force = false) {
    if (disposed || !api) return { ok: true };
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!dirty && !force) return { ok: true };

    if (inFlight) {
      try {
        await inFlight;
      } catch {
        // A failed in-flight save already marked the state dirty.
      }
    }

    if (!dirty && !force) return { ok: true };

    let snapshot;
    try {
      snapshot = buildSnapshot();
    } catch (error) {
      dirty = true;
      onError(error instanceof Error ? error.message : String(error));
      return { ok: false };
    }

    dirty = false;

    const request = (async () => {
      try {
        const result = await api.saveState(snapshot);
        if (!result || !result.ok) {
          dirty = true;
          onError(result?.error || '未知错误');
        }
        return result ?? { ok: false };
      } catch (error) {
        dirty = true;
        onError(error instanceof Error ? error.message : String(error));
        return { ok: false };
      }
    })();

    inFlight = request;
    request.finally(() => {
      if (inFlight === request) inFlight = null;
    });

    return request;
  }

  const interval = setInterval(() => {
    if (disposed) return;
    if (dirty) {
      void flush(false);
    } else if (shouldFlush()) {
      // Persist live active-session time every ten seconds.
      void flush(true);
    }
  }, PERIODIC_MS);

  return {
    markDirty,
    flush,
    hasPending() {
      return dirty;
    },
    dispose() {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      clearInterval(interval);
    }
  };
}
