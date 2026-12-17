# Brozer

A simple, real web browser. It runs on Chromium (through Electron), the same engine as Google Chrome, so websites work normally: video, logins, downloads and so on.

## Download for Windows

**[Download the latest Brozer installer](https://github.com/vicnoixam-ship-it/pixelmate/releases/latest)**: on that page, click **Brozer-Setup-….exe** under **Assets**.

1. Open the downloaded file (it's in your **Downloads** folder).
2. If Windows says "Windows protected your PC", click **More info**, then **Run anyway**.
3. Click **Next**, then **Install**, then **Finish**.

Brozer then keeps itself up to date (see [Automatic updates](#automatic-updates)).

## Run it from the code

You need [Node.js](https://nodejs.org) (version 18 or newer). In this folder, run:

```bash
npm install
```

```bash
npm start
```

To open a site straight away: `npm start -- example.com`

## Windows installer

Run the installer (`Brozer-Setup-<version>.exe`) and follow the steps. It installs for your user account only (no admin needed), lets you pick the folder, and adds Start menu and desktop shortcuts. You can uninstall it from Settings → Apps.

The installer isn't code-signed, so Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.

To build the installer yourself on a Windows PC, run `npm install`, then `npm run dist:win`. The installer appears in the `dist` folder.

## Automatic updates

From version 1.1.0, every installed Brozer updates itself. You never need to reinstall.

- Brozer looks for a new version when it starts and every 4 hours after that.
- When it finds one, it downloads it quietly in the background.
- A green **Update** button then appears next to the ⋮ menu. Click it to restart into the new version straight away, or just keep browsing: the update installs the next time you close Brozer.
- **⋮ → Check for Updates…** checks right now. The ⋮ menu also shows which version you have.

Version 1.0.0 had no updater, so anyone on 1.0.0 needs to install 1.1.0 once. After that, updates are automatic.

### Sending out an update to everyone

New versions are published on this project's [Releases page](https://github.com/vicnoixam-ship-it/pixelmate/releases). Every installed Brozer checks there.

1. Make your changes.
2. Raise the version and mark it, then push:

   ```bash
   npm version patch
   ```

   ```bash
   git push --follow-tags
   ```

3. GitHub builds the Windows installer and publishes it as a new Release (it takes about 5 minutes; watch it on the **Actions** tab). Every Brozer then finds it within a few hours, or straight away with **Check for Updates…**.

Use `npm version minor` for bigger changes (1.1.0 → 1.2.0) and `npm version patch` for small fixes (1.1.0 → 1.1.1). The GitHub project must be **public**, or Brozer can't see the updates.

## What it does

- Tabs: open, close, drag to reorder, middle-click to close, right-click for more
- Address bar: type a web address, or anything else to search Google
- Back, forward, reload/stop, home, and a padlock or "Not secure" label for the connection
- Find in page, zoom, print, save page, full screen (including fullscreen video)
- Right-click menu: open link in new tab, copy link, save or copy image, search for selected text, inspect
- Asks before a site uses your camera, microphone, location or notifications
- Remembers logins and cookies between runs; **⋮ → Clear Browsing Data** removes them
- Light and dark mode follow your system

## Keyboard shortcuts

On a Mac, use Cmd instead of Ctrl.

| Keys | Action |
| --- | --- |
| Ctrl+T / Ctrl+W | New tab / close tab |
| Ctrl+Shift+T | Reopen closed tab |
| Ctrl+N | New window |
| Ctrl+L, Alt+D or F6 | Go to the address bar |
| Ctrl+R or F5 | Reload (add Shift to skip the cache) |
| Alt+Left / Alt+Right | Back / forward |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Ctrl+1 … Ctrl+9 | Go to a tab (9 = last tab) |
| Ctrl+F | Find in page (Enter = next, Shift+Enter = previous, Esc = close) |
| Ctrl+Plus / Ctrl+Minus / Ctrl+0 | Zoom in / out / reset |
| Ctrl+S / Ctrl+P | Save page / print |
| F11 | Full screen |
| F12 | Developer tools |

## Files

- `main.js`: the browser itself (windows, tabs, navigation, shortcuts, menus)
- `preload.js`: the safe link between the toolbar and `main.js`
- `ui/`: the toolbar and tab strip, the new-tab page and the error page

Websites run in a sandbox and cannot reach your computer's files or the browser's internals.
