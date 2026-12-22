const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, nativeImage, screen, powerMonitor } = require('electron');
const fs = require('fs');
const path = require('path');
const { compute } = require('./usage');

const DEFAULTS = { sessionLimit: 0, weeklyLimit: 0, weekAnchor: { dow: 1, hour: 0 }, alwaysOnTop: true, notify: true, theme: '', bounds: null, pomo: { focus: 25, short: 5, long: 15 }, move: { on: true, every: 45 }, pomoDone: { date: '', n: 0 } };
let cfgPath, cfg, win, tray, last, baseTitle = ' …', snoozeUntil = 0;
const mv = { nextAt: 0, due: false, tip: '' };
const TIPS = ['Stand up and stretch your back.', 'Walk to a window and look far away for 20 seconds.', 'Roll your shoulders and shake out your wrists.', 'Refill your water and take a lap.', 'Do ten slow squats.', 'Step outside for a minute of fresh air.', 'Reach for the ceiling, then touch your toes.'];
const nudge = (title, body) => { if (cfg.notify && Date.now() >= snoozeUntil) new Notification({ title, body }).show(); };
const pomo = { mode: 'focus', running: false, endsAt: 0, remaining: 0, timer: null };
const today = () => new Date().toDateString();
const pomoDur = (m = pomo.mode) => Math.max(1, cfg.pomo[m]) * 60000;
const doneToday = () => (cfg.pomoDone.date === today() ? cfg.pomoDone.n : 0);
const pomoLeft = () => (pomo.running ? Math.max(0, pomo.endsAt - Date.now()) : pomo.remaining);
const clock = (ms) => { const t = Math.ceil(ms / 1000); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const notified = new Set();

const loadCfg = () => {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(cfgPath, 'utf8')) }; } catch { return { ...DEFAULTS }; }
};
const saveCfg = () => fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

function refresh() {
  last = compute(cfg);
  if (win && !win.isDestroyed()) win.webContents.send('usage', { data: last, cfg });
  const s = last.session, w = last.week;
  baseTitle = (s.end ? ` ${Math.round((s.tokens / s.limit) * 100)}% · ${Math.round((w.tokens / w.limit) * 100)}%` : ` – · ${Math.round((w.tokens / w.limit) * 100)}%`);
  updateTray();
  if (s.start) {
    const k = `nudge:${s.start}`, now = Date.now();
    if (s.ratio >= 3 && !notified.has(k + ':pace')) { notified.add(k + ':pace'); nudge(`Burning ${s.ratio.toFixed(1)}x your usual pace`, 'A long agent loop may be running. Worth a glance.'); }
    if (s.projected && s.projected - now < 30 * 60e3 && s.tokens / s.limit >= 0.5 && !notified.has(k + ':eta')) { notified.add(k + ':eta'); nudge(`Session limit in about ${Math.max(1, Math.round((s.projected - now) / 60000))} min`, 'At the current pace. Slow down or switch to a lighter model.'); }
  }
  if (cfg.notify) {
    for (const [label, used, limit, reset] of [['5-hour session', s.tokens, s.limit, s.start], ['Weekly', w.tokens, w.limit, w.start]]) {
      for (const th of [0.8, 0.95]) {
        const k = `${label}:${reset}:${th}`;
        if (used / limit >= th && reset && !notified.has(k)) {
          notified.add(k);
          new Notification({ title: `Claude ${label.toLowerCase()} at ${Math.round(th * 100)}%`, body: 'Consider pacing yourself until the window resets.' }).show();
        }
      }
    }
  }
}

function updateTray() {
  if (!tray) return;
  const mvTag = mv.due && !pomo.running ? ' move now │' : '';
  tray.setTitle(mvTag ? ` ${mvTag}${baseTitle}` : pomo.running ? ` ${pomo.mode === 'focus' ? '●' : '○'} ${clock(pomoLeft())} │${baseTitle}` : baseTitle);
}

function pomoSend() {
  updateTray();
  if (win && !win.isDestroyed()) win.webContents.send('pomo', { mode: pomo.mode, running: pomo.running, remaining: pomoLeft(), dur: pomoDur(), done: doneToday() });
}

function pomoSet(mode) {
  clearInterval(pomo.timer); pomo.running = false;
  pomo.mode = mode; pomo.remaining = pomoDur();
  pomoSend();
}

function pomoComplete() {
  clearInterval(pomo.timer);
  let next = 'focus', title, body;
  if (pomo.mode === 'focus') {
    cfg.pomoDone = { date: today(), n: doneToday() + 1 }; saveCfg();
    next = cfg.pomoDone.n % 4 === 0 ? 'long' : 'short';
    title = 'Focus session done'; body = `Nice work. Take a ${next === 'long' ? 'long' : 'short'} break (${cfg.pomo[next]} min).`;
  } else { title = 'Break over'; body = 'Ready for the next focus session?'; }
  new Notification({ title, body }).show();
  pomoSet(next);
}

function pomoDo(act, arg) {
  if (act === 'toggle') {
    if (pomo.running) { pomo.remaining = pomoLeft(); pomo.running = false; clearInterval(pomo.timer); }
    else {
      if (pomo.remaining <= 0) pomo.remaining = pomoDur();
      pomo.running = true; pomo.endsAt = Date.now() + pomo.remaining;
      pomo.timer = setInterval(() => { if (pomoLeft() <= 0) pomoComplete(); else pomoSend(); }, 1000);
    }
    pomoSend();
  } else if (act === 'reset') pomoSet(pomo.mode);
  else if (act === 'mode') pomoSet(arg);
}

function moveSend() {
  updateTray();
  if (win && !win.isDestroyed()) win.webContents.send('move', { due: mv.due, nextAt: mv.nextAt, on: cfg.move.on, tip: mv.tip });
}
function moveReset(ms = cfg.move.every * 60000) { mv.due = false; mv.nextAt = Date.now() + ms; moveSend(); }
function moveTick() {
  if (!cfg.move.on) { if (mv.due) { mv.due = false; moveSend(); } return; }
  const away = powerMonitor.getSystemIdleTime() >= 300 || (pomo.running && pomo.mode !== 'focus');
  if (away) { moveReset(); return; }
  if (!mv.due && Date.now() >= mv.nextAt && Date.now() >= snoozeUntil) {
    mv.due = true; mv.tip = TIPS[Math.floor(Math.random() * TIPS.length)];
    nudge('Time to move', mv.tip);
    moveSend();
  }
}

function createWindow() {
  const b = cfg.bounds || {};
  win = new BrowserWindow({
    width: 372, height: 700, x: b.x, y: b.y,
    frame: false, transparent: true, resizable: false, hasShadow: true,
    alwaysOnTop: cfg.alwaysOnTop, skipTaskbar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile('index.html');
  win.on('moved', () => { cfg.bounds = win.getBounds(); saveCfg(); });
  win.webContents.on('did-finish-load', () => { refresh(); pomoSend(); moveSend(); });
}

function buildMenu() {
  return Menu.buildFromTemplate([
    { label: pomo.running ? 'Pause timer' : 'Start timer', click: () => pomoDo('toggle') },
    { label: Date.now() < snoozeUntil ? 'Resume nudges' : 'Snooze nudges for 1 hour', click: () => { snoozeUntil = Date.now() < snoozeUntil ? 0 : Date.now() + 3600e3; } },
    { label: 'Show / hide widget', click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: 'Always on top', type: 'checkbox', checked: cfg.alwaysOnTop, click: (i) => { cfg.alwaysOnTop = i.checked; win.setAlwaysOnTop(i.checked); saveCfg(); } },
    { label: 'Notify at 80% / 95%', type: 'checkbox', checked: cfg.notify, click: (i) => { cfg.notify = i.checked; saveCfg(); } },
    { label: 'Launch at login', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked }) },
    { type: 'separator' },
    { label: 'Quit', role: 'quit' },
  ]);
}

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  cfgPath = path.join(app.getPath('userData'), 'config.json');
  cfg = loadCfg();
  pomo.remaining = pomoDur();
  mv.nextAt = Date.now() + cfg.move.every * 60000;
  tray = new Tray(nativeImage.createEmpty());
  tray.setTitle(' …');
  tray.on('click', () => (win.isVisible() ? win.hide() : win.show()));
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
  if (app.isPackaged && !cfg.loginInit) {
    app.setLoginItemSettings({ openAtLogin: true });
    cfg.loginInit = true; saveCfg();
  }
  createWindow();
  setInterval(refresh, 30000);
  setInterval(sendMetrics, 5000);
  setInterval(moveTick, 15000);
  setTimeout(sendMetrics, 2500);
});

function sendMetrics() {
  if (!win || win.isDestroyed()) return;
  const m = app.getAppMetrics();
  win.webContents.send('metrics', {
    cpu: m.reduce((a, p) => a + p.cpu.percentCPUUsage, 0),
    mem: m.reduce((a, p) => a + p.memory.workingSetSize, 0) / 1024,
    procs: m.length,
  });
}
ipcMain.on('refresh', refresh);
ipcMain.on('height', (_, h) => {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds(), wa = screen.getDisplayMatching(b).workArea;
  const H = Math.min(Math.ceil(h) + 12, wa.height);
  const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - H));
  win.setBounds({ x: b.x, y, width: 372, height: H });
});
ipcMain.on('set-config', (_, patch) => { cfg = { ...cfg, ...patch }; saveCfg(); if (patch.pomo && !pomo.running) { pomo.remaining = pomoDur(); pomoSend(); }
  if (patch.move) moveReset(); refresh(); });
ipcMain.on('move-do', (_, act) => { if (act === 'done') moveReset(); else if (act === 'snooze') moveReset(10 * 60000); });
ipcMain.on('pomo-do', (_, act, arg) => pomoDo(act, arg));
ipcMain.on('menu', () => buildMenu().popup({ window: win }));
app.on('window-all-closed', (e) => e.preventDefault());
