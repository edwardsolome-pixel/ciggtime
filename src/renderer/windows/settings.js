const api = window.cigarWindows ?? null;
const volume = document.querySelector('#volume');
const volumeValue = document.querySelector('#volume-value');
const muted = document.querySelector('#muted');
const showIntro = document.querySelector('#show-intro');
const autoHide = document.querySelector('#auto-hide');
const autoHideValue = document.querySelector('#auto-hide-value');
const appVersion = document.querySelector('#app-version');
const updateStatusText = document.querySelector('#update-status');
const updateProgress = document.querySelector('#update-progress');
const updateProgressFill = document.querySelector('#update-progress-fill');
const checkUpdate = document.querySelector('#check-update');
const installUpdate = document.querySelector('#install-update');

let saveTimer = null;
let loaded = false;
let latestUpdateStatus = null;

function currentSettings() {
  return {
    muted: Boolean(muted?.checked),
    volume: Math.max(0, Math.min(100, Number(volume?.value) || 0)) / 100,
    showIntro: Boolean(showIntro?.checked),
    autoHideSec: Math.max(0, Math.min(600, Number(autoHide?.value) || 0))
  };
}

function updateVolumeLabel() {
  if (volumeValue) volumeValue.textContent = `${volume?.value ?? 0}%`;
  if (autoHideValue) {
    const seconds = Number(autoHide?.value) || 0;
    autoHideValue.textContent = seconds === 0 ? '从不' : `${seconds} 秒`;
  }
}

async function save() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!loaded) return;
  try {
    await api?.saveSettings?.(currentSettings());
  } catch {
    // Keep the window usable if the main window is shutting down.
  }
}

function queueSave() {
  updateVolumeLabel();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void save();
  }, 180);
}

async function close() {
  await save();
  if (api?.closeWindow) {
    api.closeWindow();
  } else {
    window.close();
  }
}

function setUpdateStatus(status) {
  if (!status || typeof status !== 'object') return;
  latestUpdateStatus = status;

  if (appVersion && status.currentVersion) {
    appVersion.textContent = String(status.currentVersion);
  }

  const phase = status.phase ?? 'idle';
  const label = status.latestVersion ? `v${status.latestVersion}` : '新版本';
  const progress = Number.isFinite(status.progress)
    ? Math.max(0, Math.min(100, Math.round(status.progress)))
    : 0;

  let text = '启动时会自动检查更新。';
  if (phase === 'checking') {
    text = '正在检查 GitHub 上的最新版本…';
  } else if (phase === 'available') {
    text = `发现 ${label}，准备下载…`;
  } else if (phase === 'downloading') {
    text = `正在下载 ${label}… ${progress}%`;
  } else if (phase === 'ready') {
    text = `${label} 已下载，点击「安装并重启」完成更新。`;
  } else if (phase === 'up-to-date') {
    text = status.latestVersion
      ? `已是最新版本 v${status.latestVersion}。`
      : '已是最新版本。';
  } else if (phase === 'none') {
    text = 'GitHub 上还没有发布版本。';
  } else if (phase === 'no-asset') {
    text = '最新版本没有提供 Windows 安装包。';
  } else if (phase === 'error') {
    text = `检查更新失败：${status.error || '未知错误'}`;
  }

  if (updateStatusText) {
    updateStatusText.textContent = text;
    updateStatusText.classList.toggle('ready', phase === 'ready');
    updateStatusText.classList.toggle(
      'error',
      phase === 'error' || phase === 'no-asset'
    );
  }

  const downloading = phase === 'downloading';
  if (updateProgress) updateProgress.hidden = !downloading;
  if (updateProgressFill) updateProgressFill.style.width = `${progress}%`;

  const busy =
    phase === 'checking' || phase === 'available' || phase === 'downloading';
  if (checkUpdate) {
    checkUpdate.disabled = busy || phase === 'ready';
    checkUpdate.textContent =
      phase === 'checking'
        ? '检查中…'
        : phase === 'available' || phase === 'downloading'
          ? '下载中…'
          : '检查更新';
  }
  if (installUpdate) {
    installUpdate.hidden = phase !== 'ready';
    installUpdate.disabled = phase !== 'ready';
    installUpdate.textContent = '安装并重启';
  }
}

async function requestUpdateCheck() {
  if (!api?.checkForUpdates) return;

  if (checkUpdate) {
    checkUpdate.disabled = true;
    checkUpdate.textContent = '检查中…';
  }
  if (updateStatusText) {
    updateStatusText.textContent = '正在检查 GitHub 上的最新版本…';
    updateStatusText.classList.remove('error', 'ready');
  }

  try {
    const result = await api.checkForUpdates();
    if (result && typeof result === 'object' && result.phase) {
      setUpdateStatus(result);
    } else if (result && result.ok === false) {
      setUpdateStatus({
        ...(latestUpdateStatus ?? {}),
        phase: 'error',
        error: result.error || '更新检查不可用。'
      });
    }
  } catch {
    setUpdateStatus({
      ...(latestUpdateStatus ?? {}),
      phase: 'error',
      error: '无法启动更新检查。'
    });
  }
}

async function requestInstallUpdate() {
  if (!api?.installUpdate) return;

  if (installUpdate) {
    installUpdate.disabled = true;
    installUpdate.textContent = '正在启动安装…';
  }

  try {
    const result = await api.installUpdate();
    if (result && result.ok === false) {
      setUpdateStatus({
        ...(latestUpdateStatus ?? {}),
        phase: 'error',
        error: result.error || '无法启动安装程序。'
      });
    }
  } catch {
    setUpdateStatus({
      ...(latestUpdateStatus ?? {}),
      phase: 'error',
      error: '无法启动安装程序。'
    });
  }
}

async function loadUpdateStatus() {
  try {
    const status = await api?.getUpdateStatus?.();
    if (status) setUpdateStatus(status);
  } catch {
    // The settings panel remains usable without update information.
  }
}

async function load() {
  try {
    const settings = await api?.getSettings?.();
    if (settings) {
      volume.value = String(Math.round((settings.volume ?? 0.6) * 100));
      muted.checked = Boolean(settings.muted);
      showIntro.checked = settings.showIntro !== false;
      autoHide.value = String(
        Math.max(0, Math.min(600, Number(settings.autoHideSec ?? 60)))
      );
    }
  } catch {
    // Defaults remain usable.
  }
  loaded = true;
  updateVolumeLabel();
}

volume?.addEventListener('input', queueSave);
muted?.addEventListener('change', queueSave);
showIntro?.addEventListener('change', queueSave);
autoHide?.addEventListener('input', queueSave);
checkUpdate?.addEventListener('click', () => void requestUpdateCheck());
installUpdate?.addEventListener('click', () => void requestInstallUpdate());
document.querySelector('#close')?.addEventListener('click', () => void close());
document.querySelector('#done')?.addEventListener('click', () => void close());
window.addEventListener('beforeunload', () => {
  if (saveTimer) void save();
});

api?.onUpdateStatus?.(setUpdateStatus);

void load();
void loadUpdateStatus();
