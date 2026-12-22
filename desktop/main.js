// MediaRadar — віджети для робочого столу Windows.
// Головний процес: вікна-віджети, значок біля годинника, налаштування,
// завантаження даних із сайту MediaRadar і сповіщення.

const {
  app, BrowserWindow, Tray, Menu, ipcMain, shell, Notification,
  screen, nativeImage, nativeTheme,
} = require("electron");
const path = require("path");
const fs = require("fs");

const POLL_MS = 60_000;
const FEED_SIZES = { s: 480, m: 640, l: 820 };
const WIDGETS = {
  feed: { title: "Стрічка", w: 380 },
  oil:  { title: "Нафта", w: 300, h: 318 },
  gas:  { title: "Газ TTF", w: 300, h: 190 },
  fuel: { title: "Пальне на АЗС", w: 300, h: 262 },
  nbu:  { title: "Курс НБУ", w: 300, h: 226 },
};
const ORDER = ["feed", "oil", "gas", "fuel", "nbu"];
const GAP = 12, EDGE = 16;

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.setAppUserModelId("ua.mediaradar.widgets");

// ---------- збережені налаштування ----------
const userDir = () => app.getPath("userData");
const file = (n) => path.join(userDir(), n);
function readJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } }
function writeJSON(p, v) { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); } catch {} }

function bundledBaseUrl() {
  const c = readJSON(path.join(__dirname, "config.json"), {});
  return c.baseUrl || "";
}
const DEFAULTS = {
  baseUrl: "",
  theme: "dark",            // dark | beige | system
  opacity: 0.88,
  autostart: true,
  feedSize: "m",
  feedTopics: [],           // порожньо = усі теми
  notify: "important",      // important | all | none
  notifyTopics: [],
  priceAlerts: { enabled: true, pct: 3 },
  widgets: Object.fromEntries(ORDER.map((id) => [id, { show: true, onTop: true }])),
};
let settings = loadSettings();
function loadSettings() {
  const s = readJSON(file("settings.json"), {});
  const merged = { ...DEFAULTS, ...s, priceAlerts: { ...DEFAULTS.priceAlerts, ...(s.priceAlerts || {}) } };
  merged.widgets = Object.fromEntries(ORDER.map((id) => [id, { ...DEFAULTS.widgets[id], ...((s.widgets || {})[id] || {}) }]));
  if (!merged.baseUrl) merged.baseUrl = bundledBaseUrl();
  return merged;
}
const saveSettings = () => writeJSON(file("settings.json"), settings);

// ---------- стан даних ----------
let news = null, markets = null, lastOk = null, lastError = null;
const seen = readJSON(file("seen.json"), {});        // id → коли вперше побачено
const read = readJSON(file("read.json"), {});        // id → коли відкрито
const alerted = readJSON(file("alerts.json"), {});   // символ → «дата:напрям»
const newIds = new Set();
let firstRun = Object.keys(seen).length === 0;

function prune(m, days) { const lim = Date.now() - days * 864e5; for (const k in m) if (m[k] < lim) delete m[k]; }

function resolvedTheme() {
  if (settings.theme === "system") return nativeTheme.shouldUseDarkColors ? "dark" : "beige";
  return settings.theme;
}
function publicState() {
  return {
    news, markets, lastOk, lastError,
    newIds: [...newIds], read,
    theme: resolvedTheme(), opacity: settings.opacity,
    feedTopics: settings.feedTopics, baseUrl: settings.baseUrl,
  };
}
function broadcast() {
  const st = publicState();
  for (const w of Object.values(windows)) if (w && !w.isDestroyed()) w.webContents.send("state", st);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send("state", st);
}

// ---------- завантаження ----------
function url(name) {
  let b = (settings.baseUrl || "").trim();
  if (!b) return null;
  if (!b.endsWith("/")) b += "/";
  return `${b}data/${name}?t=${Date.now()}`;
}
async function getJSON(name) {
  const u = url(name);
  if (!u) throw new Error("Не вказано адресу сайту MediaRadar — відкрийте налаштування");
  const r = await fetch(u, { cache: "no-store" });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.json();
}

async function poll() {
  const results = await Promise.allSettled([getJSON("news.json"), getJSON("markets.json")]);
  const errors = [];
  if (results[0].status === "fulfilled") { onNews(results[0].value); } else errors.push(results[0].reason.message);
  if (results[1].status === "fulfilled") { onMarkets(results[1].value); } else errors.push(results[1].reason.message);
  lastError = errors.length ? errors.join("; ") : null;
  if (results.some((r) => r.status === "fulfilled")) lastOk = new Date().toISOString();
  broadcast();
  updateTray();
}

function onNews(d) {
  news = d;
  const t = Date.now(), arrived = [];
  for (const i of d.items || []) {
    if (!seen[i.id]) {
      seen[i.id] = t;
      if (!firstRun) { newIds.add(i.id); arrived.push(i); }
    }
  }
  firstRun = false;
  prune(seen, 7); prune(read, 7);
  writeJSON(file("seen.json"), seen);
  notifyNews(arrived);
}

function onMarkets(d) {
  markets = d;
  if (!settings.priceAlerts.enabled) return;
  const pct = Math.abs(Number(settings.priceAlerts.pct) || 3);
  const today = new Date().toISOString().slice(0, 10);
  const quotes = [["brent", d.oil?.brent, "$"], ["wti", d.oil?.wti, "$"], ["urals", d.oil?.urals, "$"], ["ttf", d.gas?.ttf, "€"]];
  for (const [id, q, cur] of quotes) {
    if (!q || q.chg_pct == null || Math.abs(q.chg_pct) < pct) continue;
    const key = `${today}:${q.chg_pct > 0 ? "+" : "-"}`;
    if (alerted[id] === key) continue;
    alerted[id] = key;
    toast(`${q.name || id.toUpperCase()} ${q.chg_pct > 0 ? "зріс" : "впав"} на ${Math.abs(q.chg_pct).toFixed(1).replace(".", ",")}%`,
          `Зараз ${fmt(q.price)} ${cur}`, null);
  }
  writeJSON(file("alerts.json"), alerted);
}

const fmt = (n) => Number(n).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function notifyNews(arrived) {
  if (settings.notify === "none" || !arrived.length) return;
  let list = settings.notify === "important" ? arrived.filter((i) => i.important) : arrived;
  if (settings.notifyTopics.length) list = list.filter((i) => (i.topics || []).some((t) => settings.notifyTopics.includes(t)));
  const shown = list.slice(0, 3);
  for (const i of shown) toast((i.important ? "Важливо: " : "") + i.title, (i.sources || [i.source]).join(", "), i.url);
  if (list.length > shown.length) toast(`Ще ${list.length - shown.length} нових`, "Відкрийте стрічку MediaRadar", null);
}

function toast(title, body, link) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false, icon: trayIcon() });
  n.on("click", () => {
    if (link) shell.openExternal(link);
    else showWidget("feed");
  });
  n.show();
}

// ---------- вікна-віджети ----------
const windows = {};
let settingsWin = null, tray = null;

function sizeOf(id) {
  return id === "feed" ? { w: WIDGETS.feed.w, h: FEED_SIZES[settings.feedSize] || FEED_SIZES.m } : { w: WIDGETS[id].w, h: WIDGETS[id].h };
}

// Розставляє віджети, яких ще ніхто не рухав: стрічка — біля правого краю,
// ринкові — колонками ліворуч від неї.
function defaultPositions() {
  const wa = screen.getPrimaryDisplay().workArea;
  const pos = {};
  const feed = sizeOf("feed");
  pos.feed = { x: wa.x + wa.width - feed.w - EDGE, y: wa.y + EDGE };
  let colX = pos.feed.x - GAP - 300, y = wa.y + EDGE;
  for (const id of ["oil", "gas", "fuel", "nbu"]) {
    const s = sizeOf(id);
    if (y + s.h > wa.y + wa.height - EDGE) { colX -= 300 + GAP; y = wa.y + EDGE; }
    pos[id] = { x: colX, y };
    y += s.h + GAP;
  }
  return pos;
}

function visibleOnSomeDisplay(x, y, w, h) {
  return screen.getAllDisplays().some(({ workArea: a }) =>
    x + w - 40 > a.x && x + 40 < a.x + a.width && y + 20 > a.y && y + 20 < a.y + a.height);
}

function createWidget(id) {
  const cfg = settings.widgets[id];
  const { w, h } = sizeOf(id);
  let { x, y } = cfg;
  if (x == null || y == null || !visibleOnSomeDisplay(x, y, w, h)) ({ x, y } = defaultPositions()[id]);
  const win = new BrowserWindow({
    x, y, width: w, height: h,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, hasShadow: false, show: false,
    alwaysOnTop: !!cfg.onTop, title: `MediaRadar — ${WIDGETS[id].title}`,
    backgroundColor: "#00000000",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (cfg.onTop) win.setAlwaysOnTop(true, "floating");
  win.loadFile(path.join(__dirname, "widget.html"), { query: { w: id } });
  win.once("ready-to-show", () => win.showInactive());
  let t = null;
  win.on("moved", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (win.isDestroyed()) return;
      const [nx, ny] = win.getPosition();
      settings.widgets[id] = { ...settings.widgets[id], x: nx, y: ny };
      saveSettings();
    }, 400);
  });
  win.on("closed", () => { delete windows[id]; });
  lockDown(win);
  windows[id] = win;
}

// Посилання відкриваються в браузері, а не всередині віджета
function lockDown(win) {
  win.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https?:/.test(u)) shell.openExternal(u); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, u) => { if (!u.startsWith("file:")) { e.preventDefault(); if (/^https?:/.test(u)) shell.openExternal(u); } });
}

function syncWidgets() {
  for (const id of ORDER) {
    const want = settings.widgets[id].show;
    const win = windows[id];
    if (want && !win) createWidget(id);
    else if (!want && win) win.close();
    else if (want && win) {
      win.setAlwaysOnTop(!!settings.widgets[id].onTop, "floating");
      const { w, h } = sizeOf(id);
      const [cw, ch] = win.getSize();
      if (cw !== w || ch !== h) win.setBounds({ width: w, height: h });
    }
  }
}

function showWidget(id) {
  if (!settings.widgets[id].show) { settings.widgets[id].show = true; saveSettings(); syncWidgets(); }
  const w = windows[id];
  if (w) { w.showInactive(); w.moveTop(); }
}

function resetPositions() {
  const pos = defaultPositions();
  for (const id of ORDER) {
    settings.widgets[id] = { ...settings.widgets[id], x: pos[id].x, y: pos[id].y };
    const w = windows[id];
    if (w) w.setPosition(pos[id].x, pos[id].y);
  }
  saveSettings();
}

// ---------- налаштування ----------
function openSettings(section) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show(); settingsWin.focus();
    if (section) settingsWin.webContents.send("goto", section);
    return;
  }
  settingsWin = new BrowserWindow({
    width: 560, height: 720, title: "MediaRadar — налаштування", autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "tray@2x.png"), alwaysOnTop: false, resizable: true, minWidth: 460, minHeight: 480,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  settingsWin.loadFile(path.join(__dirname, "settings.html"), { hash: section || "" });
  lockDown(settingsWin);
  settingsWin.on("closed", () => { settingsWin = null; });
}

function applySettings(patch) {
  const before = JSON.stringify({ b: settings.baseUrl });
  settings = {
    ...settings, ...patch,
    priceAlerts: { ...settings.priceAlerts, ...(patch.priceAlerts || {}) },
    widgets: Object.fromEntries(ORDER.map((id) => [id, { ...settings.widgets[id], ...((patch.widgets || {})[id] || {}) }])),
  };
  saveSettings();
  if (!app.isPackaged) { /* у режимі розробки автозапуск не чіпаємо */ }
  else app.setLoginItemSettings({ openAtLogin: !!settings.autostart });
  syncWidgets();
  updateTray();
  broadcast();
  if (JSON.stringify({ b: settings.baseUrl }) !== before) poll();
}

// ---------- значок біля годинника ----------
function trayIcon() {
  const img = nativeImage.createFromPath(path.join(__dirname, "build", "tray.png"));
  const img2 = nativeImage.createFromPath(path.join(__dirname, "build", "tray@2x.png"));
  if (!img2.isEmpty()) img.addRepresentation({ scaleFactor: 2, buffer: img2.toPNG() });
  return img;
}

function updateTray() {
  if (!tray) return;
  const when = lastOk ? new Date(lastOk).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "—";
  tray.setToolTip(lastError && !lastOk ? `MediaRadar: немає даних\n${lastError}` : `MediaRadar · оновлено ${when}`);
  const allOnTop = ORDER.every((id) => settings.widgets[id].onTop);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Оновлено ${when}`, enabled: false },
    { type: "separator" },
    ...ORDER.map((id) => ({
      label: WIDGETS[id].title, type: "checkbox", checked: settings.widgets[id].show,
      click: (m) => applySettings({ widgets: { [id]: { show: m.checked } } }),
    })),
    { type: "separator" },
    { label: "Тема", submenu: [["dark", "Темна"], ["beige", "Бежева"], ["system", "Як у Windows"]].map(([v, l]) => ({
      label: l, type: "radio", checked: settings.theme === v, click: () => applySettings({ theme: v }) })) },
    { label: "Поверх усіх вікон", type: "checkbox", checked: allOnTop,
      click: (m) => applySettings({ widgets: Object.fromEntries(ORDER.map((id) => [id, { onTop: m.checked }])) }) },
    { label: "Розставити віджети заново", click: resetPositions },
    { type: "separator" },
    { label: "Оновити зараз", click: poll },
    { label: "Відкрити MediaRadar у браузері", enabled: !!settings.baseUrl, click: () => shell.openExternal(settings.baseUrl) },
    { label: "Налаштування…", click: () => openSettings() },
    { label: "Запускати разом із Windows", type: "checkbox", checked: !!settings.autostart,
      click: (m) => applySettings({ autostart: m.checked }) },
    { type: "separator" },
    { label: "Вийти з MediaRadar", click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

// ---------- зв'язок із віджетами ----------
ipcMain.handle("get-state", () => publicState());
ipcMain.handle("get-settings", () => ({ settings, widgets: WIDGETS, order: ORDER, version: app.getVersion() }));
ipcMain.handle("set-settings", (_e, patch) => { applySettings(patch || {}); return settings; });
ipcMain.handle("refresh", async () => { await poll(); return true; });
ipcMain.handle("test-url", async (_e, base) => {
  try {
    let b = String(base || "").trim(); if (!b.endsWith("/")) b += "/";
    const r = await fetch(`${b}data/news.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return { ok: false, error: `Сайт відповів кодом ${r.status}. Перевірте адресу.` };
    const d = await r.json();
    return { ok: true, items: (d.items || []).length };
  } catch (e) { return { ok: false, error: "Не вдалося з'єднатися: " + e.message }; }
});
ipcMain.on("open-external", (_e, u) => { if (/^https?:\/\//.test(String(u))) shell.openExternal(u); });
ipcMain.on("open-settings", (_e, section) => openSettings(section));
ipcMain.on("mark-read", (_e, id) => {
  read[id] = Date.now(); newIds.delete(id);
  writeJSON(file("read.json"), read); broadcast();
});
ipcMain.on("reset-positions", () => resetPositions());
ipcMain.on("hide-widget", (_e, id) => applySettings({ widgets: { [id]: { show: false } } }));

// ---------- запуск ----------
app.on("second-instance", () => { for (const id of ORDER) showWidget(id); });
app.on("window-all-closed", (e) => { /* живемо в треї */ });
nativeTheme.on("updated", () => { if (settings.theme === "system") broadcast(); });

app.whenReady().then(() => {
  tray = new Tray(trayIcon());
  tray.on("click", () => { for (const id of ORDER) if (settings.widgets[id].show) showWidget(id); });
  if (app.isPackaged && !fs.existsSync(file("settings.json"))) app.setLoginItemSettings({ openAtLogin: true });
  saveSettings();
  syncWidgets();
  updateTray();
  if (!settings.baseUrl) openSettings("site");
  poll();
  setInterval(poll, POLL_MS);
  screen.on("display-removed", () => { for (const id of ORDER) { const w = windows[id]; if (w) { const [x, y] = w.getPosition(); const [ww, hh] = w.getSize(); if (!visibleOnSomeDisplay(x, y, ww, hh)) resetPositions(); } } });
});
