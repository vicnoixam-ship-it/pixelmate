// Brozer — a small, real web browser built on Electron (Chromium).
const {
  app, BaseWindow, WebContentsView, ipcMain, Menu, clipboard, dialog, session, shell,
} = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const updater = require('./updater');

const isMac = process.platform === 'darwin';
const UI_HEIGHT = 84; // tab strip (40) + toolbar (44)
const SEARCH_URL = 'https://www.google.com/search?q=';
const NEWTAB_URL = pathToFileURL(path.join(__dirname, 'ui', 'newtab.html')).href;
const ERROR_URL = pathToFileURL(path.join(__dirname, 'ui', 'error.html')).href;

app.setName('Brozer');

// Websites sometimes treat "Electron" user agents as unsupported, so present a plain Chrome UA.
app.userAgentFallback = app.userAgentFallback
  .replace(/\s?Electron\/\S+/, '')
  .replace(/\s?(Brozer|brozer)\/\S+/, '');

/** Turn whatever the user typed into a URL: a real address, or a search. */
function toUrl(input) {
  const text = input.trim();
  if (!text) return null;
  if (/^(https?|file|about|data|chrome|view-source):/i.test(text)) return text;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(text) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(text)) {
    return 'http://' + text;
  }
  if (!/\s/.test(text) && /^[^/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(text)) return 'https://' + text;
  return SEARCH_URL + encodeURIComponent(text);
}

/** What to show in the address bar for a tab. */
function displayUrl(url) {
  if (!url || url === 'about:blank' || url.startsWith(NEWTAB_URL)) return '';
  if (url.startsWith(ERROR_URL)) {
    try { return new URL(url).searchParams.get('url') || ''; } catch { return ''; }
  }
  return url;
}

const windows = new Set();
let nextTabId = 1;

class BrowserWindowCtl {
  constructor(startUrl) {
    this.tabs = [];
    this.activeId = null;
    this.closed = [];
    this.fullscreen = false;

    this.win = new BaseWindow({
      width: 1280, height: 820, minWidth: 480, minHeight: 300,
      title: 'Brozer', backgroundColor: '#ffffff', show: false,
    });
    if (!isMac) this.win.setMenuBarVisibility(false);

    this.ui = new WebContentsView({
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    });
    this.ui.webContents.loadFile(path.join(__dirname, 'ui', 'index.html'));
    this.win.contentView.addChildView(this.ui);
    this.ui.webContents.on('before-input-event', (e, input) => this.handleShortcut(e, input));
    this.ui.webContents.once('did-finish-load', () => {
      this.win.show();
      this.newTab(startUrl);
      this.ui.webContents.send('update-state', updater.getState());
    });

    this.win.on('resize', () => this.layout());
    this.win.on('focus', () => this.activeTab()?.view.webContents.focus());
    this.win.on('closed', () => {
      for (const t of this.tabs) t.view.webContents.close();
      this.ui.webContents.close();
      windows.delete(this);
    });
    windows.add(this);
    this.layout();
  }

  // ---------- tabs ----------
  activeTab() { return this.tabs.find((t) => t.id === this.activeId); }
  getTab(id) { return this.tabs.find((t) => t.id === id); }

  newTab(url, { background = false, index } = {}) {
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    const tab = { id: nextTabId++, view, title: 'New Tab', favicon: null, loading: false, url: '' };
    if (index == null) this.tabs.push(tab); else this.tabs.splice(index, 0, tab);
    view.setVisible(false);
    this.win.contentView.addChildView(view, 0); // below the UI
    this.wireTab(tab);
    view.webContents.loadURL(url || NEWTAB_URL);
    if (!background || !this.activeId) this.activateTab(tab.id);
    else { this.layout(); this.sendState(); }
    if (!url && !background) this.focusAddressBar();
    return tab;
  }

  wireTab(tab) {
    const wc = tab.view.webContents;
    const update = () => this.sendState();

    wc.on('page-title-updated', (_e, title) => { tab.title = title; update(); });
    wc.on('page-favicon-updated', (_e, icons) => { tab.favicon = icons[0] || null; update(); });
    wc.on('did-start-loading', () => { tab.loading = true; update(); });
    wc.on('did-stop-loading', () => {
      tab.loading = false;
      if (!tab.title || tab.title === 'New Tab') tab.title = wc.getTitle() || displayUrl(wc.getURL()) || 'New Tab';
      update();
    });
    wc.on('did-navigate', () => { tab.favicon = null; update(); });
    wc.on('did-navigate-in-page', update);
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3 = aborted (e.g. user typed a new URL)
      const err = new URL(ERROR_URL);
      err.searchParams.set('url', url);
      err.searchParams.set('desc', desc);
      err.searchParams.set('code', String(code));
      wc.loadURL(err.href);
    });

    wc.on('before-input-event', (e, input) => this.handleShortcut(e, input));
    wc.on('found-in-page', (_e, r) => this.ui.webContents.send('find-result', r));
    wc.on('context-menu', (_e, params) => this.contextMenu(tab, params));
    wc.on('enter-html-full-screen', () => { this.fullscreen = true; this.win.setFullScreen(true); this.layout(); });
    wc.on('leave-html-full-screen', () => { this.fullscreen = false; this.win.setFullScreen(false); this.layout(); });

    // Links with target=_blank, middle-click, ctrl-click → tabs. Real popups (e.g. sign-in) stay popups.
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'new-window') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true } },
        };
      }
      const idx = this.tabs.indexOf(tab) + 1;
      this.newTab(url, { background: disposition === 'background-tab', index: idx });
      return { action: 'deny' };
    });
  }

  activateTab(id) {
    const tab = this.getTab(id);
    if (!tab) return;
    this.activeId = id;
    for (const t of this.tabs) t.view.setVisible(t.id === id);
    this.layout();
    this.sendState();
    tab.view.webContents.focus();
  }

  closeTab(id) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [tab] = this.tabs.splice(i, 1);
    const url = tab.view.webContents.getURL();
    if (url && !url.startsWith(NEWTAB_URL)) this.closed.push({ url: displayUrl(url) || url, index: i });
    this.win.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    if (this.tabs.length === 0) { this.win.close(); return; }
    if (this.activeId === id) this.activateTab(this.tabs[Math.min(i, this.tabs.length - 1)].id);
    else this.sendState();
  }

  reopenClosedTab() {
    const last = this.closed.pop();
    if (last) this.newTab(last.url, { index: Math.min(last.index, this.tabs.length) });
  }

  cycleTab(step) {
    const i = this.tabs.findIndex((t) => t.id === this.activeId);
    const n = this.tabs.length;
    this.activateTab(this.tabs[(i + step + n) % n].id);
  }

  moveTab(id, toIndex) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [tab] = this.tabs.splice(i, 1);
    this.tabs.splice(Math.max(0, Math.min(toIndex, this.tabs.length)), 0, tab);
    this.sendState();
  }

  // ---------- navigation ----------
  navigate(input) {
    const url = toUrl(input);
    const tab = this.activeTab();
    if (!url || !tab) return;
    tab.view.webContents.loadURL(url);
    tab.view.webContents.focus();
  }

  reload(hard = false) {
    const tab = this.activeTab();
    if (!tab) return;
    const wc = tab.view.webContents;
    const url = wc.getURL();
    if (url.startsWith(ERROR_URL)) { wc.loadURL(displayUrl(url)); return; } // retry the page that failed
    hard ? wc.reloadIgnoringCache() : wc.reload();
  }

  goBack() { this.activeTab()?.view.webContents.navigationHistory.goBack(); }
  goForward() { this.activeTab()?.view.webContents.navigationHistory.goForward(); }
  stop() { this.activeTab()?.view.webContents.stop(); }
  goHome() { this.activeTab()?.view.webContents.loadURL(NEWTAB_URL); this.focusAddressBar(); }

  zoom(delta) {
    const wc = this.activeTab()?.view.webContents;
    if (!wc) return;
    wc.setZoomLevel(delta === 0 ? 0 : Math.max(-5, Math.min(5, wc.getZoomLevel() + delta)));
    this.sendState();
  }

  find(text, forward = true, findNext = false) {
    const wc = this.activeTab()?.view.webContents;
    if (!wc) return;
    if (!text) { wc.stopFindInPage('clearSelection'); return; }
    wc.findInPage(text, { forward, findNext });
  }

  stopFind() {
    this.activeTab()?.view.webContents.stopFindInPage('keepSelection');
    this.activeTab()?.view.webContents.focus();
  }

  focusAddressBar() {
    this.ui.webContents.focus();
    this.ui.webContents.send('focus-address');
  }

  // ---------- layout & state ----------
  layout() {
    const [width, height] = this.win.getContentSize();
    const top = this.fullscreen ? 0 : UI_HEIGHT;
    this.ui.setVisible(!this.fullscreen);
    this.ui.setBounds({ x: 0, y: 0, width, height: UI_HEIGHT });
    for (const t of this.tabs) t.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  }

  sendState() {
    if (this.ui.webContents.isDestroyed()) return;
    const active = this.activeTab();
    const tabs = this.tabs.map((t) => {
      const wc = t.view.webContents;
      const url = wc.getURL();
      return {
        id: t.id,
        title: url.startsWith(NEWTAB_URL) ? 'New Tab' : (t.title || displayUrl(url) || 'New Tab'),
        favicon: t.favicon,
        loading: t.loading,
        active: t.id === this.activeId,
      };
    });
    let nav = {};
    if (active) {
      const wc = active.view.webContents;
      nav = {
        url: displayUrl(wc.getURL()),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
        loading: active.loading,
        zoom: Math.round(wc.getZoomFactor() * 100),
      };
      const title = tabs.find((t) => t.active)?.title;
      this.win.setTitle(title ? `${title} — Brozer` : 'Brozer');
    }
    this.ui.webContents.send('state', { tabs, nav });
  }

  // ---------- menus ----------
  contextMenu(tab, p) {
    const wc = tab.view.webContents;
    const items = [];
    const idx = this.tabs.indexOf(tab) + 1;
    if (p.linkURL) {
      items.push(
        { label: 'Open Link in New Tab', click: () => this.newTab(p.linkURL, { background: true, index: idx }) },
        { label: 'Open Link in New Window', click: () => new BrowserWindowCtl(p.linkURL) },
        { label: 'Copy Link Address', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' },
      );
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push(
        { label: 'Open Image in New Tab', click: () => this.newTab(p.srcURL, { background: true, index: idx }) },
        { label: 'Save Image As…', click: () => wc.downloadURL(p.srcURL) },
        { label: 'Copy Image', click: () => wc.copyImageAt(p.x, p.y) },
        { label: 'Copy Image Address', click: () => clipboard.writeText(p.srcURL) },
        { type: 'separator' },
      );
    }
    if (p.isEditable) {
      items.push(
        { label: 'Undo', role: 'undo', enabled: p.editFlags.canUndo },
        { label: 'Redo', role: 'redo', enabled: p.editFlags.canRedo },
        { type: 'separator' },
        { label: 'Cut', role: 'cut', enabled: p.editFlags.canCut },
        { label: 'Copy', role: 'copy', enabled: p.editFlags.canCopy },
        { label: 'Paste', role: 'paste', enabled: p.editFlags.canPaste },
        { label: 'Select All', role: 'selectAll' },
        { type: 'separator' },
      );
    } else if (p.selectionText) {
      const q = p.selectionText.trim().replace(/\s+/g, ' ');
      const short = q.length > 30 ? q.slice(0, 30) + '…' : q;
      items.push(
        { label: 'Copy', role: 'copy' },
        { label: `Search Google for “${short}”`, click: () => this.newTab(SEARCH_URL + encodeURIComponent(q), { index: idx }) },
        { type: 'separator' },
      );
    }
    if (!p.linkURL && !p.isEditable && !p.selectionText && p.mediaType === 'none') {
      items.push(
        { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: 'Reload', click: () => wc.reload() },
        { type: 'separator' },
        { label: 'Save Page As…', click: () => this.savePage(wc) },
        { label: 'Print…', click: () => wc.print() },
        { label: 'View Page Source', click: () => this.newTab('view-source:' + wc.getURL(), { index: idx }) },
        { type: 'separator' },
      );
    }
    items.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  async savePage(wc) {
    const { canceled, filePath } = await dialog.showSaveDialog(this.win, {
      defaultPath: (wc.getTitle() || 'page').replace(/[\\/:*?"<>|]/g, '_') + '.html',
    });
    if (!canceled && filePath) wc.savePage(filePath, 'HTMLComplete').catch(() => {});
  }

  appMenu() {
    const wc = this.activeTab()?.view.webContents;
    const m = isMac ? 'Cmd' : 'Ctrl';
    Menu.buildFromTemplate([
      { label: 'New Tab', accelerator: `${m}+T`, click: () => this.newTab() },
      { label: 'New Window', accelerator: `${m}+N`, click: () => new BrowserWindowCtl() },
      { label: 'Reopen Closed Tab', accelerator: `${m}+Shift+T`, enabled: this.closed.length > 0, click: () => this.reopenClosedTab() },
      { type: 'separator' },
      { label: 'Find in Page…', accelerator: `${m}+F`, click: () => this.ui.webContents.send('open-find') },
      { label: 'Zoom In', accelerator: `${m}+Plus`, click: () => this.zoom(0.5) },
      { label: 'Zoom Out', accelerator: `${m}+-`, click: () => this.zoom(-0.5) },
      { label: 'Reset Zoom', accelerator: `${m}+0`, click: () => this.zoom(0) },
      { label: 'Full Screen', accelerator: 'F11', click: () => this.win.setFullScreen(!this.win.isFullScreen()) },
      { type: 'separator' },
      { label: 'Save Page As…', accelerator: `${m}+S`, enabled: !!wc, click: () => wc && this.savePage(wc) },
      { label: 'Print…', accelerator: `${m}+P`, enabled: !!wc, click: () => wc?.print() },
      { label: 'Open in System Browser', enabled: !!displayUrl(wc?.getURL()), click: () => shell.openExternal(displayUrl(wc.getURL())) },
      { type: 'separator' },
      { label: 'Developer Tools', accelerator: 'F12', enabled: !!wc, click: () => wc?.toggleDevTools() },
      { label: 'Clear Browsing Data…', click: () => this.clearData() },
      { type: 'separator' },
      updater.getState().status === 'ready'
        ? { label: `Restart to Update to ${updater.getState().version}`, click: () => updater.install() }
        : { label: 'Check for Updates…', click: () => updater.check(this.win) },
      { label: `Brozer version ${app.getVersion()}`, enabled: false },
      { type: 'separator' },
      { label: 'Quit', accelerator: `${m}+Q`, click: () => app.quit() },
    ]).popup({ window: this.win, x: this.win.getContentSize()[0] - 8, y: UI_HEIGHT - 6 });
  }

  async clearData() {
    const { response } = await dialog.showMessageBox(this.win, {
      type: 'question', buttons: ['Clear', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'Clear browsing data?',
      detail: 'This removes cookies, cache and site storage. You will be signed out of websites.',
    });
    if (response !== 0) return;
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    this.reload();
  }

  // ---------- keyboard shortcuts (work wherever focus is) ----------
  handleShortcut(event, input) {
    if (input.type !== 'keyDown') return;
    const mod = isMac ? input.meta : input.control;
    const k = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    let handled = true;

    if (mod && !input.shift && k === 't') this.newTab();
    else if (mod && input.shift && k === 't') this.reopenClosedTab();
    else if (mod && !input.shift && k === 'n') new BrowserWindowCtl();
    else if (mod && k === 'w') this.closeTab(this.activeId);
    else if ((mod && k === 'l') || k === 'F6' || (input.alt && k === 'd')) this.focusAddressBar();
    else if ((mod && input.shift && k === 'r') || (mod && k === 'F5')) this.reload(true);
    else if ((mod && k === 'r') || k === 'F5') this.reload();
    else if ((input.alt && k === 'ArrowLeft') || (mod && k === '[')) this.goBack();
    else if ((input.alt && k === 'ArrowRight') || (mod && k === ']')) this.goForward();
    else if (input.alt && k === 'Home') this.goHome();
    else if (mod && k === 'Tab') this.cycleTab(input.shift ? -1 : 1);
    else if (mod && k === 'PageDown') this.cycleTab(1);
    else if (mod && k === 'PageUp') this.cycleTab(-1);
    else if (mod && /^[1-8]$/.test(k)) { const t = this.tabs[+k - 1]; if (t) this.activateTab(t.id); }
    else if (mod && k === '9') this.activateTab(this.tabs[this.tabs.length - 1].id);
    else if (mod && k === 'f') this.ui.webContents.send('open-find');
    else if (mod && (k === '=' || k === '+')) this.zoom(0.5);
    else if (mod && (k === '-' || k === '_')) this.zoom(-0.5);
    else if (mod && k === '0') this.zoom(0);
    else if (mod && !input.shift && k === 's') { const wc = this.activeTab()?.view.webContents; if (wc) this.savePage(wc); }
    else if (mod && !input.shift && k === 'p') this.activeTab()?.view.webContents.print();
    else if (k === 'F12' || (mod && input.shift && k === 'i')) this.activeTab()?.view.webContents.toggleDevTools();
    else if (k === 'F11' && !isMac) this.win.setFullScreen(!this.win.isFullScreen());
    else if (mod && !input.shift && k === 'q') app.quit();
    else handled = false;

    if (handled) event.preventDefault();
  }
}

// ---------- IPC from the toolbar UI ----------
function ctlFor(event) {
  for (const w of windows) if (w.ui.webContents === event.sender) return w;
  return null;
}
const on = (name, fn) => ipcMain.on(name, (e, ...args) => { const c = ctlFor(e); if (c) fn(c, ...args); });
on('new-tab', (c) => c.newTab());
on('close-tab', (c, id) => c.closeTab(id));
on('switch-tab', (c, id) => c.activateTab(id));
on('move-tab', (c, id, to) => c.moveTab(id, to));
on('navigate', (c, text) => c.navigate(text));
on('back', (c) => c.goBack());
on('forward', (c) => c.goForward());
on('reload', (c) => c.reload());
on('stop', (c) => c.stop());
on('home', (c) => c.goHome());
on('zoom-reset', (c) => c.zoom(0));
on('find', (c, text, forward, next) => c.find(text, forward, next));
on('stop-find', (c) => c.stopFind());
on('app-menu', (c) => c.appMenu());
on('install-update', () => updater.install());
on('tab-menu', (c, id) => {
  const tab = c.getTab(id);
  if (!tab) return;
  Menu.buildFromTemplate([
    { label: 'Reload', click: () => tab.view.webContents.reload() },
    { label: 'Duplicate', click: () => c.newTab(tab.view.webContents.getURL(), { index: c.tabs.indexOf(tab) + 1 }) },
    { type: 'separator' },
    { label: 'Close Tab', click: () => c.closeTab(id) },
    { label: 'Close Other Tabs', enabled: c.tabs.length > 1, click: () => c.tabs.filter((t) => t.id !== id).forEach((t) => c.closeTab(t.id)) },
    { label: 'Reopen Closed Tab', enabled: c.closed.length > 0, click: () => c.reopenClosedTab() },
  ]).popup({ window: c.win });
});

// ---------- app lifecycle ----------
app.whenReady().then(() => {
  // On macOS a menu is needed for copy/paste to work; elsewhere the toolbar ⋮ menu is used.
  Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);

  // Ask before giving websites access to camera, microphone, location or notifications.
  const askable = new Set(['media', 'geolocation', 'notifications', 'midi', 'midiSysex']);
  session.defaultSession.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (!askable.has(permission)) return callback(true);
    let host = details.requestingUrl;
    try { host = new URL(details.requestingUrl).host; } catch {}
    const what = {
      media: (details.mediaTypes || []).join(' and ') || 'camera/microphone',
      geolocation: 'your location', notifications: 'show notifications', midi: 'MIDI devices', midiSysex: 'MIDI devices',
    }[permission];
    const owner = [...windows].find((w) => w.tabs.some((t) => t.view.webContents === wc));
    const { response } = await dialog.showMessageBox(owner?.win, {
      type: 'question', buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1,
      message: `${host} wants to use ${what}`,
    });
    callback(response === 0);
  });

  // `brozer example.com` opens that address. Ignore flags and file paths Electron itself was started with.
  const argUrl = process.argv.slice(1).find((a) => /^(https?:\/\/|[^/\\\s-][^/\\\s]*\.[a-z]{2,}(\/|$))/i.test(a) && !a.endsWith('.js'));
  new BrowserWindowCtl(argUrl ? toUrl(argUrl) : undefined);

  updater.onChange((s) => { for (const w of windows) w.ui.webContents.send('update-state', s); });
  updater.init();

  app.on('activate', () => { if (windows.size === 0) new BrowserWindowCtl(); });
});

app.on('window-all-closed', () => { if (!isMac) app.quit(); });
