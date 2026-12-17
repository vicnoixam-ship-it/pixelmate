// Automatic updates. Every installed Brozer checks GitHub Releases for a newer version,
// downloads it in the background, and installs it on the next restart (or right away
// if the user clicks the "Update" button). Publishing a new release updates everyone.
const { app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000; // every 4 hours while Brozer is open

const state = { status: 'idle', version: null, percent: 0 };
// status: dev | off | idle | checking | downloading | ready | latest | error
const listeners = new Set();
let autoUpdater = null;
let manualWindow = null; // the window to answer when the user asked for a check

function emit() { for (const fn of listeners) fn({ ...state }); }
function set(patch) { Object.assign(state, patch); emit(); }

function init() {
  if (!app.isPackaged) { state.status = 'dev'; return; } // `npm start` never updates itself
  // No update source was set when this copy was built (see "Automatic updates" in README.md).
  const config = path.join(process.resourcesPath, 'app-update.yml');
  if (!fs.existsSync(config) || !/^provider:/m.test(fs.readFileSync(config, 'utf8'))) { state.status = 'off'; return; }
  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // closing Brozer also installs a downloaded update
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => set({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    set({ status: 'downloading', version: info.version, percent: 0 });
    reply(`Brozer ${info.version} is available`, 'It is downloading now. You will see an Update button when it is ready.');
  });
  autoUpdater.on('download-progress', (p) => set({ percent: Math.round(p.percent) }));
  autoUpdater.on('update-not-available', () => {
    set({ status: 'latest' });
    reply('Brozer is up to date', `You have the newest version (${app.getVersion()}).`);
  });
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version, percent: 100 }));
  autoUpdater.on('error', (err) => {
    // Being offline is normal for a browser; just try again at the next check.
    set({ status: state.status === 'ready' ? 'ready' : 'error' });
    reply('Couldn’t check for updates', 'Check your internet connection and try again.\n\n' + (err?.message || ''), 'warning');
  });

  setTimeout(() => check(), 10 * 1000); // shortly after start-up
  setInterval(() => check(), CHECK_EVERY_MS);
}

function reply(message, detail, type = 'info') {
  const win = manualWindow;
  manualWindow = null;
  if (win && !win.isDestroyed()) dialog.showMessageBox(win, { type, message, detail, buttons: ['OK'] });
}

/** Look for an update. Pass a window to show the answer to the user. */
function check(win) {
  if (!autoUpdater) {
    if (win && state.status === 'off') dialog.showMessageBox(win, { message: 'Automatic updates are not set up', detail: 'This copy of Brozer has no update source yet, so it can’t update itself.' });
    else if (win) dialog.showMessageBox(win, { message: 'Updates work in the installed app', detail: 'Brozer is running from source code, so it does not update itself.' });
    return;
  }
  if (state.status === 'ready') {
    if (win) install();
    return;
  }
  if (state.status === 'downloading' || state.status === 'checking') {
    if (win) dialog.showMessageBox(win, { message: 'An update is already on its way', detail: state.version ? `Downloading Brozer ${state.version}… ${state.percent}%` : 'Checking…' });
    return;
  }
  manualWindow = win || null;
  autoUpdater.checkForUpdates().catch(() => {});
}

/** Restart Brozer into the downloaded version. */
function install() {
  if (state.status === 'ready') autoUpdater.quitAndInstall(true, true); // silent install, then reopen
}

module.exports = { init, check, install, onChange: (fn) => listeners.add(fn), getState: () => ({ ...state }) };
