/* Nerot Study Bible - phone layout: one pane at a time with a bottom navigation bar. */
(function () {
  if (!window.lamp || !window.lamp.mobile) return;
  const $ = (s) => document.querySelector(s);
  const phone = matchMedia('(max-width: 820px)');
  document.body.classList.add('is-mobile-app');
  document.body.dataset.mview = 'read';

  const ICON = {
    read: 'M4 5.5C6.5 4 9.5 4 12 5.5 14.5 4 17.5 4 20 5.5V19c-2.5-1.5-5.5-1.5-8 0-2.5-1.5-5.5-1.5-8 0V5.5Zm8 0V19',
    today: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
    books: 'M5 4h4v16H5zM10 4h4v16h-4zM15.5 4.5l3.6-1 3.4 15.6-3.6.9z',
    search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm4.8 11.3L20 20',
    study: 'M12 3 2 8l10 5 10-5-10-5Zm-6 7.3V15c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.7M21 8v6',
    plans: 'M5 5h14v15H5zM5 9h14M9 3v4M15 3v4M8 13h3M8 16h6',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
  };
  const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const ITEMS = [['read', 'Read'], ['today', 'Today'], ['books', 'Books'], ['search', 'Search'], ['study', 'Study'], ['plans', 'Plans'], ['more', 'More']];
  const nav = document.createElement('nav');
  nav.id = 'mnav';
  nav.innerHTML = ITEMS.map(([k, l]) => `<button data-mv="${k}">${svg(ICON[k])}<span>${l}</span></button>`).join('');
  $('#app').appendChild(nav);

  function mark(k) { nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mv === k)); }
  function setView(k) {
    if (k === 'more') { showMore(); return; }
    const side = { today: 'today', books: 'books', search: 'search', plans: 'plans', bookmarks: 'bookmarks', notes: 'notes' }[k];
    document.body.dataset.mview = side ? 'side' : k;
    if (side) window.setTab('side', side);
    if (k === 'study') window.updatePanels && window.updatePanels();
    mark(side && !['today', 'books', 'search', 'plans'].includes(k) ? 'more' : k);
    if (typeof window.hideMenus === 'function') window.hideMenus();
  }
  window.mobileView = setView;
  nav.onclick = (e) => { const b = e.target.closest('[data-mv]'); if (b) setView(b.dataset.mv); };
  mark('read');
  // Open on today's devotional when the app starts (if the reader has that preference on and has not read it yet).
  document.addEventListener('nerot-ready', () => { if (typeof S !== 'undefined' && S.openedOnDevo && phone.matches) setView('today'); });
  document.addEventListener('nerot-devo-today', () => { if (phone.matches) setView('today'); });

  // Going to a passage from any list (search results, plans, bookmarks, cross-references...) shows the text.
  const origNavigate = window.navigate;
  window.navigate = async function (...args) {
    const r = await origNavigate.apply(this, args);
    if (phone.matches && document.body.dataset.mview !== 'read') setView('read');
    return r;
  };
  // Tapping a Strong's number on the text shows the lexicon.
  const origStrongs = window.showStrongs;
  if (origStrongs) {
    window.showStrongs = async function (...args) {
      const r = await origStrongs.apply(this, args);
      if (phone.matches && document.body.dataset.mview === 'read') setView('study');
      return r;
    };
  }

  // Verse menu items that open the study panels
  $('#ctxmenu').addEventListener('click', (e) => {
    const it = e.target.closest('[data-cm]');
    if (it && ['xref', 'commentary', 'note'].includes(it.dataset.cm) && phone.matches) setTimeout(() => setView('study'), 0);
  });

  // Swipe left / right on the text for the next / previous chapter.
  let t0 = null;
  const scroller = $('#bibleScroll');
  scroller.addEventListener('touchstart', (e) => { if (e.touches.length === 1) t0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; }, { passive: true });
  scroller.addEventListener('touchend', (e) => {
    if (!t0 || !phone.matches) return;
    const dx = e.changedTouches[0].clientX - t0.x; const dy = e.changedTouches[0].clientY - t0.y;
    if (Math.abs(dx) > 80 && Math.abs(dy) < 50 && Date.now() - t0.t < 600 && !window.getSelection().toString()) window.stepChapter(dx < 0 ? 1 : -1);
    t0 = null;
  }, { passive: true });

  // ---------- "More" sheet ----------
  function row(cmd, label, extra = '') { return `<button class="mrow" data-cmd="${cmd}">${label}${extra ? `<span class="muted">${extra}</span>` : ''}</button>`; }
  function showMore() {
    const on = (v) => (v ? 'On' : 'Off');
    const body = `<div class="msheet">
      <div class="mgroup">${row('bookmarks', 'Bookmarks')}${row('notes', 'My notes')}</div>
      <div class="mgroup">${row('parallel', 'Parallel Bibles', on(S.settings.parallelMode))}${row('strongs', "Strong's numbers", on(S.settings.showStrongs))}${row('compare', 'Compare this verse in all translations')}</div>
      <div class="mgroup"><div class="mrow fs">Text size <span><button class="btn" data-cmd="font-">A&#x2212;</button> <button class="btn" data-cmd="font+">A+</button></span></div>
        ${row('theme', 'Light / sepia / dark', S.settings.theme)}${row('settings', 'Preferences')}</div>
      <div class="mgroup">${row('import', 'Import a Bible translation')}${row('modules', 'Manage translations')}</div>
      <div class="mgroup">${row('backup', 'Back up my notes &amp; highlights')}${row('restore', 'Restore from a backup')}${row('export-notes', 'Export my notes')}</div>
      ${window.lamp.native ? '' : `<div class="mgroup">${row('offline', 'Download everything for offline use')}</div>`}
      <div class="mgroup">${row('help', 'Help')}${row('about', 'About Nerot Study Bible')}</div>
    </div>`;
    const m = window.openModal('More', body, '', { width: 'min(520px, 100vw)' });
    m.onclick = (e) => {
      if (e.target.closest('.m-close')) return;
      const b = e.target.closest('[data-cmd]'); if (!b) return;
      const c = b.dataset.cmd;
      if (c === 'font+' || c === 'font-') { window.lamp.menu(c); return; }
      window.closeModal();
      if (c === 'bookmarks' || c === 'notes') { setView(c); return; }
      if (c === 'offline') { downloadAll(); return; }
      if (c === 'parallel' || c === 'strongs' || c === 'compare') setView('read');
      window.lamp.menu(c);
    };
  }

  // ---------- offline download (web version) ----------
  async function downloadAll() {
    if (!('caches' in window)) { alert('This browser cannot keep files for offline use.'); return; }
    const m = window.openModal('Download for offline use', `<p>Nerot will save the whole library (Bibles, commentaries, lexicon and dictionary) on this device so it works without the internet.</p>
      <div class="progress"><div id="offBar" style="width:0%"></div></div><p class="small muted" id="offMsg">Starting…</p>`, '<button class="btn" data-close>Close</button>');
    m.onclick = (e) => { if (e.target.closest('[data-close]')) window.closeModal(); };
    try {
      const files = await (await fetch('data/files.json', { cache: 'no-cache' })).json();
      const cache = await caches.open('nerot-data');
      const total = files.reduce((a, f) => a + f[1], 0); let done = 0; let i = 0;
      const queue = files.slice();
      const worker = async () => {
        while (queue.length) {
          const [p, size] = queue.shift();
          const url = new URL(p, location.href).href;
          if (!(await cache.match(url))) { const r = await fetch(url); if (r.ok) await cache.put(url, r); }
          done += size; i++;
          const bar = $('#offBar'); if (bar) bar.style.width = Math.round((done / total) * 100) + '%';
          const msg = $('#offMsg'); if (msg) msg.textContent = `${i} of ${files.length} files · ${(done / 1048576).toFixed(0)} of ${(total / 1048576).toFixed(0)} MB`;
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      const msg = $('#offMsg'); if (msg) msg.innerHTML = '<b>Done — Nerot now works offline on this device.</b>';
    } catch (e) {
      const msg = $('#offMsg'); if (msg) msg.textContent = 'Stopped: ' + e.message + '. Check your connection and try again; files already saved are kept.';
    }
  }

  // Android back button: close dialogs, then return to the text.
  const App = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (App && App.addListener) {
    App.addListener('backButton', () => {
      if (!$('#modalBack').classList.contains('hidden')) { window.closeModal(); return; }
      if (!$('#ctxmenu').classList.contains('hidden') || !$('#popover').classList.contains('hidden')) { window.hideMenus(); return; }
      if (document.body.dataset.mview !== 'read') { setView('read'); return; }
      App.exitApp();
    });
  }
})();
