// Toolbar + tab strip. Talks to main.js through window.brozer (see preload.js).
const api = window.brozer;
const $ = (id) => document.getElementById(id);

const tabsEl = $('tabs');
const address = $('address');
const reloadBtn = $('reload');
const secure = $('secure');
const zoomBtn = $('zoom');
const findbar = $('findbar');
const findInput = $('find-input');
const findCount = $('find-count');

let state = { tabs: [], nav: {} };
let editing = false; // true while the user is typing in the address bar

const LOCK = '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';

// ---------- state from main ----------
api.on('state', (s) => {
  const prevActive = state.tabs.find((t) => t.active)?.id;
  state = s;
  renderTabs();
  const nav = s.nav;
  $('back').disabled = !nav.canGoBack;
  $('forward').disabled = !nav.canGoForward;
  reloadBtn.classList.toggle('loading', !!nav.loading);
  reloadBtn.title = nav.loading ? 'Stop' : 'Reload (Ctrl+R)';

  const activeId = s.tabs.find((t) => t.active)?.id;
  if (activeId !== prevActive) { editing = false; closeFind(false); }
  if (!editing) address.value = nav.url || '';
  renderSecurity(nav.url || '');

  zoomBtn.hidden = !nav.zoom || nav.zoom === 100;
  zoomBtn.textContent = `${nav.zoom}%`;
});

function renderSecurity(url) {
  secure.className = '';
  secure.innerHTML = '';
  if (url.startsWith('https://')) { secure.innerHTML = LOCK; secure.title = 'Connection is secure'; }
  else if (url.startsWith('http://')) {
    secure.textContent = 'Not secure';
    secure.className = 'insecure';
    secure.title = 'Your connection to this site is not secure';
  }
}

function renderTabs() {
  const room = $('tabstrip').clientWidth - 60; // minus the + button and padding
  tabsEl.textContent = '';
  const narrow = room / Math.max(1, state.tabs.length) < 80;
  for (const t of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (t.active ? ' active' : '') + (narrow ? ' narrow' : '');
    el.title = t.title;
    el.draggable = true;
    el.dataset.id = t.id;

    const fav = document.createElement('span');
    fav.className = 'favicon';
    if (t.loading) fav.innerHTML = '<span class="spinner"></span>';
    else if (t.favicon) {
      const img = document.createElement('img');
      img.src = t.favicon;
      img.onerror = () => { fav.innerHTML = '<span class="globe"></span>'; };
      fav.appendChild(img);
    } else fav.innerHTML = '<span class="globe"></span>';

    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = t.title;

    const close = document.createElement('button');
    close.className = 'close';
    close.title = 'Close tab (Ctrl+W)';
    close.innerHTML = '<svg viewBox="0 0 10 10"><path d="M1 1l8 8M9 1l-8 8"/></svg>';
    close.addEventListener('click', (e) => { e.stopPropagation(); api.send('close-tab', t.id); });

    el.append(fav, title, close);
    el.addEventListener('mousedown', (e) => { if (e.button === 0) api.send('switch-tab', t.id); });
    el.addEventListener('auxclick', (e) => { if (e.button === 1) api.send('close-tab', t.id); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); api.send('tab-menu', t.id); });

    // drag to reorder
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/tab', String(t.id)); el.classList.add('dragging'); });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));
    el.addEventListener('dragover', (e) => e.preventDefault());
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      const id = Number(e.dataTransfer.getData('text/tab'));
      if (id && id !== t.id) api.send('move-tab', id, state.tabs.findIndex((x) => x.id === t.id));
    });

    tabsEl.appendChild(el);
  }
}
window.addEventListener('resize', renderTabs);
$('tabstrip').addEventListener('dblclick', (e) => { if (e.target.id === 'tabstrip' || e.target.id === 'tabs') api.send('new-tab'); });

// ---------- toolbar buttons ----------
$('newtab').addEventListener('click', () => api.send('new-tab'));
$('back').addEventListener('click', () => api.send('back'));
$('forward').addEventListener('click', () => api.send('forward'));
reloadBtn.addEventListener('click', () => api.send(state.nav.loading ? 'stop' : 'reload'));
$('home').addEventListener('click', () => api.send('home'));
$('menu').addEventListener('click', () => api.send('app-menu'));
zoomBtn.addEventListener('click', () => api.send('zoom-reset'));

// ---------- address bar ----------
$('omnibox').addEventListener('submit', (e) => {
  e.preventDefault();
  editing = false;
  api.send('navigate', address.value);
  address.blur();
});
address.addEventListener('focus', () => setTimeout(() => address.select(), 0));
address.addEventListener('input', () => { editing = true; });
address.addEventListener('blur', () => {
  if (editing) { editing = false; address.value = state.nav.url || ''; }
});
address.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { editing = false; address.value = state.nav.url || ''; address.select(); }
});
api.on('focus-address', () => { address.focus(); address.select(); });

// ---------- find in page ----------
function openFind() {
  findbar.hidden = false;
  findInput.focus();
  findInput.select();
  if (findInput.value) api.send('find', findInput.value, true, false);
}
function closeFind(notify = true) {
  if (findbar.hidden) return;
  findbar.hidden = true;
  findCount.textContent = '';
  if (notify) api.send('stop-find');
}
api.on('open-find', openFind);
api.on('find-result', (r) => {
  if (r.finalUpdate !== false) findCount.textContent = findInput.value ? `${r.activeMatchOrdinal}/${r.matches}` : '';
});
findInput.addEventListener('input', () => {
  if (!findInput.value) findCount.textContent = '';
  api.send('find', findInput.value, true, false);
});
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); api.send('find', findInput.value, !e.shiftKey, true); }
  else if (e.key === 'Escape') closeFind();
});
$('find-next').addEventListener('click', () => api.send('find', findInput.value, true, true));
$('find-prev').addEventListener('click', () => api.send('find', findInput.value, false, true));
$('find-close').addEventListener('click', () => closeFind());

// ---------- updates ----------
const updateBtn = $('update');
api.on('update-state', (u) => {
  updateBtn.hidden = u.status !== 'ready';
  updateBtn.title = `Brozer ${u.version} is ready. Click to restart and update.`;
});
updateBtn.addEventListener('click', () => api.send('install-update'));
