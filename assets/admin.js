// Private page for reading form submissions (/admin/). Data comes from /api/admin/submissions,
// which only answers people signed in through Cloudflare Access whose email is in ADMIN_EMAILS.
(function () {
  const $ = (id) => document.getElementById(id);
  const LABEL = { prayer: 'Prayer request', story: 'Story', serve: 'Volunteer', contact: 'Message', updates: 'Updates list' };
  const NAMES = {
    share: { private: 'Only the person who receives it', team: 'Prayer team may see it' },
    publish: { name: 'May share, with full name', first: 'May share, first name only', anon: 'May share, without name', no: 'Do not share' },
    topic: { feedback: 'Question or feedback', leaders: 'Church or ministry resources', partner: 'Partnership', other: 'Something else' },
    roles: { prayer: 'Prayer team', language: 'Language reviewer', writer: 'Devotional writer', tester: 'App tester', ambassador: 'Church ambassador', media: 'Media and sharing' },
    languages: { english: 'English', yoruba: 'Yorùbá', hausa: 'Hausa', igbo: 'Igbo', other: 'Another language' },
    interests: { devotional: 'Daily devotional', studies: 'Bible study programmes', challenges: 'Reading challenges', classes: 'Discipleship classes', prayer: 'Prayer community', news: 'Ministry news' },
  };
  const FIELD = { request: 'Request', story: 'Story', message: 'Message', city: 'Town', church: 'Church', share: 'Who may read it', publish: 'Sharing', topic: 'Topic', roles: 'Roles', languages: 'Languages', interests: 'Interested in' };
  let form = ''; let status = 'new';
  const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const show = (k, v) => [].concat(v).map((x) => (NAMES[k] && NAMES[k][x]) || x).join(', ');
  const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  async function load() {
    const q = new URLSearchParams(); if (form) q.set('form', form); if (status) q.set('status', status);
    $('admCsv').href = '/api/admin/submissions?format=csv' + (form ? '&form=' + form : '') + (status ? '&status=' + status : '');
    $('admMsg').textContent = 'Loading…';
    let d;
    try {
      const r = await fetch('/api/admin/submissions?' + q, { credentials: 'same-origin' });
      d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || r.statusText);
    } catch (e) { $('admMsg').textContent = 'Could not load messages: ' + e.message; $('admList').innerHTML = ''; return; }
    $('admWho').textContent = 'Signed in as ' + d.who;
    document.querySelectorAll('#admTabs button').forEach((b) => { const n = b.dataset.form ? d.newCounts[b.dataset.form] : Object.values(d.newCounts).reduce((a, x) => a + x, 0); b.dataset.n = n || ''; });
    $('admMsg').textContent = d.rows.length ? `${d.rows.length} shown` : 'Nothing here.';
    $('admList').innerHTML = d.rows.map((r) => {
      const contact = [r.name && `<b>${esc(r.name)}</b>`, r.email && `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>`, r.phone && `<a href="https://wa.me/${esc(r.phone.replace(/[^\d]/g, ''))}" target="_blank" rel="noopener">${esc(r.phone)}</a>`].filter(Boolean).join(' · ') || '<i>No name given</i>';
      const rows = Object.entries(r.data).filter(([k]) => !['name', 'email', 'phone'].includes(k)).map(([k, v]) => `<div class="adm-f"><span>${esc(FIELD[k] || k)}</span><p>${esc(show(k, v)).replace(/\n/g, '<br>')}</p></div>`).join('');
      return `<article class="adm-item ${esc(r.status)}" data-id="${r.id}"><header><span class="adm-kind ${esc(r.form)}">${LABEL[r.form] || esc(r.form)}</span><span class="adm-when">${when(r.created)}</span></header><p class="adm-who">${contact}</p>${rows}<footer>${
        r.status !== 'done' ? '<button data-act="done">Mark as done</button>' : '<button data-act="new">Mark as new</button>'}${r.status !== 'archived' ? '<button data-act="archived">Archive</button>' : ''}<button data-act="delete" class="danger">Delete</button></footer></article>`;
    }).join('');
  }

  async function act(id, action) {
    if (action === 'delete' && !confirm('Delete this submission permanently?')) return;
    const body = action === 'delete' ? { action: 'delete', id } : { action: 'status', id, status: action };
    const r = await fetch('/api/admin/submissions', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) { alert('Could not update: ' + (d.error || r.statusText)); return; }
    load();
  }

  $('admTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; form = b.dataset.form; document.querySelectorAll('#admTabs button').forEach((x) => x.classList.toggle('on', x === b)); load(); });
  $('admStatus').addEventListener('change', (e) => { status = e.target.value; load(); });
  $('admList').addEventListener('click', (e) => { const b = e.target.closest('button[data-act]'); if (b) act(Number(b.closest('.adm-item').dataset.id), b.dataset.act); });
  load();
})();
