import { Menu, Tray, nativeImage } from 'electron';

const ICON_SIZE = 32;

function makeTrayIcon() {
  const buffer = Buffer.alloc(ICON_SIZE * ICON_SIZE * 4);

  const pixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= ICON_SIZE || y >= ICON_SIZE) return;
    const offset = (y * ICON_SIZE + x) * 4;
    buffer[offset] = b;
    buffer[offset + 1] = g;
    buffer[offset + 2] = r;
    buffer[offset + 3] = a;
  };

  const fill = (x0, y0, x1, y1, color) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) pixel(x, y, ...color);
    }
  };

  // Soft smoke pixels.
  const smoke = [213, 219, 224, 190];
  pixel(22, 15, ...smoke);
  pixel(23, 13, ...smoke);
  pixel(21, 11, ...smoke);
  pixel(22, 9, ...smoke);

  // Cigarette outline.
  fill(5, 18, 26, 18, [10, 14, 18]);
  fill(5, 24, 26, 24, [10, 14, 18]);
  fill(5, 19, 5, 23, [10, 14, 18]);
  fill(26, 19, 26, 23, [10, 14, 18]);

  // Filter, paper, ember and hot tip.
  fill(6, 19, 11, 23, [185, 122, 74]);
  fill(12, 19, 23, 23, [232, 214, 174]);
  fill(24, 19, 25, 23, [255, 123, 57]);
  fill(25, 20, 25, 22, [255, 209, 102]);

  return nativeImage.createFromBitmap(buffer, {
    width: ICON_SIZE,
    height: ICON_SIZE,
    scaleFactor: 2
  });
}

export function createTray({
  getWindow,
  toggleWindow,
  requestQuit,
  switchMode,
  getMode,
  openStats,
  openSettings,
  revealObjects
}) {
  const icon = makeTrayIcon();
  const tray = new Tray(icon);
  tray.setToolTip('Cig Time');

  const refresh = () => {
    if (tray.isDestroyed()) return;
    const win = getWindow();
    const visible = Boolean(win && !win.isDestroyed() && win.isVisible());
    const mode = typeof getMode === 'function' ? getMode() : 'cigarette';

    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: visible ? '隐藏 Cig Time' : '显示 Cig Time',
          click: toggleWindow
        },
        {
          label: '唤回桌面物件',
          click: revealObjects
        },
        {
          label: '统计',
          click: openStats
        },
        {
          label: '设置',
          click: openSettings
        },
        {
          label:
            mode === 'vape' ? '切换到香烟模式' : '切换到电子烟模式',
          click: () =>
            switchMode(mode === 'vape' ? 'cigarette' : 'vape')
        },
        { type: 'separator' },
        {
          label: '退出 Cig Time',
          click: requestQuit
        }
      ])
    );
  };

  tray.on('click', toggleWindow);
  tray.on('right-click', () => {
    refresh();
    tray.popUpContextMenu();
  });

  refresh();
  return { tray, refresh };
}
