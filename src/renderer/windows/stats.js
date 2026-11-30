const api = window.cigarWindows ?? null;

function duration(ms) {
  const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

function setText(id, value) {
  const node = document.querySelector(`#${id}`);
  if (node) node.textContent = value;
}

function render(summary) {
  const today = summary?.today ?? {};
  const lifetime = summary?.lifetime ?? {};

  setText('date', summary?.date ? `本地日期 ${summary.date}` : '今天');
  setText('today-lit', `${today.cigaretteLit ?? 0} 支`);
  setText('today-cig-puffs', `${today.cigarettePuffs ?? 0} 口`);
  setText('today-vape-puffs', `${today.vapePuffs ?? 0} 口`);
  setText('today-oil', `${(today.podUsedPct ?? 0).toFixed(2)}%`);
  setText('today-active', duration(today.activeMs));

  setText('life-lit', `${lifetime.cigaretteLit ?? 0} 支`);
  setText('life-cig-puffs', `${lifetime.cigarettePuffs ?? 0} 口`);
  setText('life-vape-puffs', `${lifetime.vapePuffs ?? 0} 口`);
  setText('life-oil', `${(lifetime.podUsedPct ?? 0).toFixed(2)}%`);
  setText('life-active', duration(lifetime.activeMs));
}

async function load() {
  try {
    const summary = await api?.getStats?.();
    render(summary);
  } catch {
    render(null);
  }
}

function close() {
  if (api?.closeWindow) {
    api.closeWindow();
  } else {
    window.close();
  }
}

document.querySelector('#refresh')?.addEventListener('click', () => {
  void load();
});
document.querySelector('#close')?.addEventListener('click', close);
document.querySelector('#done')?.addEventListener('click', close);

void load();
