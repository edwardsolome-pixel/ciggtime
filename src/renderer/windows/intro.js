const api = window.cigarWindows ?? null;
const dontShow = document.querySelector('#dont-show');
const start = document.querySelector('#start');

async function closeIntro() {
  try {
    if (api?.setIntroDismissed) {
      await api.setIntroDismissed(Boolean(dontShow?.checked));
    }
  } catch {
    // Closing the prompt should still work if persistence is unavailable.
  }
  if (api?.closeWindow) {
    api.closeWindow();
  } else {
    window.close();
  }
}

start?.addEventListener('click', () => {
  void closeIntro();
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void closeIntro();
  }
});
