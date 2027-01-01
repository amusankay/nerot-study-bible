/* Nerot — website script. Loads nothing from other sites. */
(function () {
  // mobile menu
  const head = document.querySelector('.site-head');
  const btn = document.querySelector('.menu-btn');
  if (btn) {
    btn.addEventListener('click', () => { const open = head.classList.toggle('open'); btn.setAttribute('aria-expanded', open); });
    head.querySelectorAll('.nav a').forEach((a) => a.addEventListener('click', () => { head.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); }));
  }

  // fade sections in as they scroll into view
  const els = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((el) => io.observe(el));
  } else els.forEach((el) => el.classList.add('in'));

  const yr = document.getElementById('yr');
  if (yr) yr.textContent = Math.max(2026, new Date().getFullYear());

  // ------------------------------------------------------------ share button
  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', async () => {
    const text = shareBtn.dataset.text;
    const label = shareBtn.querySelector('span');
    if (navigator.share) { try { await navigator.share({ text }); } catch (e) { /* cancelled */ } return; }
    try { await navigator.clipboard.writeText(text); label.textContent = 'Copied'; } catch (e) { label.textContent = 'Could not copy'; }
    setTimeout(() => { label.textContent = 'Share'; }, 2200);
  });

  // ------------------------------------------------------------ devotional (home page and /devotionals)
  const card = document.getElementById('devoCard') || document.getElementById('devoFull');
  if (!card || !('DecompressionStream' in window)) return;
  const full = !!document.getElementById('devoFull');
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = iso(new Date());
  const long = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const dash = (s) => s.replace(/(\d)-(\d)/g, '$1–$2');
  const $ = (id) => document.getElementById(id);
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const site = location.origin;
  let devo = null;
  let shown = null;

  function shift(date, n) { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); }
  function show(date) {
    const day = devo.days[date];
    if (!day) return false;
    shown = date;
    const m = devo.months[date.slice(0, 7)];
    set('devoDate', long(date));
    $('devoBadge').hidden = date !== today;
    set('devoTheme', m ? `${m.name} · ${m.theme}` : '');
    set('devoTitle', day.t);
    const read = $('devoRead');
    read.textContent = dash(day.read);
    read.href = '/app/#ref=' + encodeURIComponent(day.read);
    set('devoKey', '“' + day.key + '”');
    set('devoKeyRef', dash(day.keyRef) + ' (KJV)');
    set('devoAct', day.act);
    set('devoPrayer', day.prayer);
    if (full) {
      const body = $('devoBody');
      body.textContent = '';
      for (const p of day.body) { const el = document.createElement('p'); el.textContent = p; body.appendChild(el); }
      $('dayPick').value = date;
      $('dayPrev').disabled = !devo.days[shift(date, -1)];
      $('dayNext').disabled = !devo.days[shift(date, 1)];
    } else {
      const p = day.body[0] || '';
      set('devoFirst', p.length > 360 ? p.slice(0, p.lastIndexOf(' ', 340)) + '…' : p);
      $('devoMore').href = '/devotionals#' + date;
    }
    const text = `“${day.key}” (${dash(day.keyRef)}, KJV)\n\n${day.t}: ${date === today ? "today's word" : long(date)} from the Nerot Daily Devotional\n${site}/devotionals#${date}`;
    if (shareBtn) shareBtn.dataset.text = text;
    const wa = $('shareWa');
    if (wa) wa.href = 'https://wa.me/?text=' + encodeURIComponent(text);
    return true;
  }
  function go(date) {
    if (show(date)) history.replaceState(null, '', '#' + date);
  }

  fetch('/app/data/devotional.json.gz')
    .then((r) => (r.ok ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json() : null))
    .then((d) => {
      if (!d || !d.days) return;
      devo = d;
      const dates = Object.keys(devo.days).sort();
      const fromHash = full && /^#\d{4}-\d\d-\d\d$/.test(location.hash) && devo.days[location.hash.slice(1)] ? location.hash.slice(1) : null;
      const start = fromHash || (devo.days[today] ? today : today < dates[0] ? dates[0] : dates[dates.length - 1]);
      show(start);
      if (!fromHash && !devo.days[today] && today < dates[0]) set('devoDate', 'Begins ' + long(dates[0]));
      if (!full) return;
      $('dayPrev').addEventListener('click', () => go(shift(shown, -1)));
      $('dayNext').addEventListener('click', () => go(shift(shown, 1)));
      $('dayPick').addEventListener('change', (e) => go(e.target.value));
      window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (devo.days[h] && h !== shown) { show(h); $('devoFull').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
      if (fromHash) setTimeout(() => $('devoFull').scrollIntoView({ block: 'start' }), 50);
    })
    .catch(() => {});
})();

// Links to a collapsed FAQ answer (e.g. #faq-apk) open it and bring it into view
(function () {
  function openTarget() {
    const id = location.hash.slice(1);
    const el = id && /^[\w-]+$/.test(id) ? document.getElementById(id) : null;
    if (!el || el.tagName !== 'DETAILS') return;
    el.open = true;
    el.classList.add('in'); // in case the reveal animation has not shown it yet
    requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
  window.addEventListener('hashchange', openTarget);
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a && a.getAttribute('href') === location.hash) setTimeout(openTarget, 0); // same link clicked twice
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openTarget); else openTarget();
})();
