const api = window.cigarInput ?? null;
let capturedPointer = null;

function send(kind, event) {
  api?.send({
    kind,
    clientX: event.clientX,
    clientY: event.clientY,
    button: event.button,
    buttons: event.buttons,
    pointerId: event.pointerId,
    deltaY: event.deltaY ?? 0,
    deltaMode: event.deltaMode ?? 0
  });
}

window.addEventListener(
  'pointerdown',
  (event) => {
    event.preventDefault();
    capturedPointer = event.pointerId;
    try {
      document.documentElement.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or unsupported pointers can still click.
    }
    send('pointerdown', event);
  },
  true
);

window.addEventListener(
  'pointermove',
  (event) => {
    send('pointermove', event);
  },
  true
);

window.addEventListener(
  'pointerup',
  (event) => {
    send('pointerup', event);
    if (capturedPointer !== null) {
      try {
        document.documentElement.releasePointerCapture(capturedPointer);
      } catch {
        // Already released.
      }
      capturedPointer = null;
    }
  },
  true
);

window.addEventListener(
  'pointercancel',
  (event) => {
    send('pointercancel', event);
    capturedPointer = null;
  },
  true
);

window.addEventListener(
  'pointerenter',
  (event) => {
    send('pointermove', event);
  },
  true
);

window.addEventListener(
  'pointerleave',
  (event) => {
    send('pointerleave', event);
  },
  true
);

window.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    send('wheel', event);
  },
  { passive: false, capture: true }
);

document.addEventListener('contextmenu', (event) => event.preventDefault());
