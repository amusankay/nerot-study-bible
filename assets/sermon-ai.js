// AI sermon preparation helper (/sermon-helper). Sends the form to /api/sermon-ai and shows the notes as they arrive.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const KEY = 'nerot.sermonai.last';
  const FORM_KEY = 'nerot.sermonai.form';
  let text = ''; let meta = {}; let busy = false;

  // Markdown subset the helper is asked to use: ## / ### headings, - and 1. lists, **bold**, *italic*, paragraphs.
  function render(md) {
    const inline = (s) => esc(s).replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    const out = []; let list = null; let para = [];
    const flushP = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
    const flushL = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
    for (const raw of md.replace(/\r/g, '').split('\n')) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { flushP(); flushL(); continue; }
      if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { flushP(); flushL(); const lvl = Math.min(4, Math.max(2, m[1].length)); out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`); continue; }
      if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flushP(); if (!list || list.tag !== 'ul') { flushL(); list = { tag: 'ul', items: [] }; } list.items.push(m[1]); continue; }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flushP(); if (!list || list.tag !== 'ol') { flushL(); list = { tag: 'ol', items: [] }; } list.items.push(m[1]); continue; }
      if (list && /^\s{2,}\S/.test(raw)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
      flushL(); para.push(line.trim());
    }
    flushP(); flushL();
    return out.join('');
  }

  function msg(t, err) { const m = $('aiMsg'); m.textContent = t; m.className = 'nform-msg' + (err ? ' err' : ''); }
  function show(done) {
    $('aiBody').innerHTML = render(text);
    $('aiProgress').hidden = !!done || !!text;
    document.querySelectorAll('.sp-actions [data-ai]:not([data-ai="new"])').forEach((b) => { b.disabled = !done; });
  }
  function header() {
    $('aiH1').textContent = meta.title || meta.passage || 'Sermon notes';
    $('aiMeta').textContent = [meta.title ? meta.passage : '', meta.occasionText, meta.date].filter(Boolean).join(' · ');
    $('aiWorksheet').href = '/sermon-prep#ref=' + encodeURIComponent(meta.passage || '') + (meta.title ? '&title=' + encodeURIComponent(meta.title) : '');
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const f = $('aiForm');
    f.querySelectorAll('.bad').forEach((x) => x.classList.remove('bad'));
    const data = Object.fromEntries(new FormData(f).entries());
    if (!String(data.passage || '').trim()) { $('aiPassage').closest('.fld').classList.add('bad'); msg('Please enter a Bible passage.', true); $('aiPassage').focus(); return; }
    if (data.agree !== 'yes') { f.querySelector('.agree').classList.add('bad'); msg('Please tick the box to agree.', true); return; }
    try { const { code, agree, ...keep } = data; localStorage.setItem(FORM_KEY, JSON.stringify(keep)); } catch (err) { /* ignore */ }
    busy = true; $('aiGo').disabled = true; msg('Sending…');
    text = ''; meta = { title: (data.title || '').trim(), passage: data.passage.trim(), occasionText: $('aiOccasion').selectedOptions[0].textContent, date: new Date().toLocaleDateString(undefined, { dateStyle: 'long' }) };
    let res;
    try {
      res = await fetch('/api/sermon-ai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    } catch (err) { done(); msg('We could not reach the helper. Please check your connection and try again.', true); return; }
    if (!res.ok || !/ndjson/.test(res.headers.get('content-type') || '')) {
      const d = await res.json().catch(() => ({}));
      if (d.field) { const el = f.elements[d.field]; const box = el && (el.closest ? el.closest('.fld, .agree') : null); if (box) box.classList.add('bad'); }
      done(); msg(d.error || 'Something went wrong. Please try again.', true); return;
    }
    msg('');
    header(); show(false);
    $('aiOut').hidden = false; $('helper-form').hidden = true;
    $('aiOut').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let ended = false; let failed = '';
    let last = 0;
    try {
      for (;;) {
        const { value, done: fin } = await reader.read();
        if (fin) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          let o; try { o = JSON.parse(line); } catch (err) { continue; }
          if (o.meta && o.meta.passage) { meta.passage = o.meta.passage; header(); }
          if (o.t) text += o.t;
          if (o.done) ended = true;
          if (o.error) failed = o.error;
        }
        if (Date.now() - last > 120) { show(false); last = Date.now(); }
      }
    } catch (err) { failed = failed || 'The connection was interrupted.'; }
    show(true);
    if (failed) {
      $('aiProgress').hidden = false; $('aiProgressText').textContent = failed + (text ? ' What was prepared so far is shown below.' : '');
      $('aiProgress').classList.add('err');
    } else if (!ended) {
      $('aiProgress').hidden = false; $('aiProgressText').textContent = 'The notes may be incomplete: the connection ended early.'; $('aiProgress').classList.add('err');
    }
    if (text) try { localStorage.setItem(KEY, JSON.stringify({ meta, text, at: Date.now() })); } catch (err) { /* ignore */ }
    done();
  }
  function done() { busy = false; $('aiGo').disabled = false; }

  function wordDoc() {
    const css = 'body{font-family:Georgia,serif;font-size:11.5pt;color:#18213a;line-height:1.5}h1{font-size:22pt;margin:0}h2{font-size:15pt;color:#0d1a30;border-bottom:1.5pt solid #b8862b;padding-bottom:3pt;margin-top:18pt}h3{font-size:12.5pt}.meta,.warn{color:#5b6275;font-size:10pt}';
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(meta.title || meta.passage)}</title><style>${css}</style></head><body><p class="meta">AI sermon preparation notes</p><h1>${esc(meta.title || meta.passage)}</h1><p class="meta">${esc([meta.title ? meta.passage : '', meta.occasionText, meta.date].filter(Boolean).join(' · '))}</p><p class="warn">Prepared with AI (Claude, by Anthropic) from the Bible text. AI can make mistakes: check every point against Scripture.</p>${render(text)}<p class="meta">Prepared with Nerot Study Bible · nerot.com.ng</p></body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff', html], { type: 'application/msword' }));
    a.download = `Sermon notes - ${(meta.title || meta.passage || 'Nerot').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80)}.doc`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!$('aiForm')) return;
    try {
      const saved = JSON.parse(localStorage.getItem(FORM_KEY) || '{}');
      for (const [k, v] of Object.entries(saved)) { const el = $('aiForm').elements[k]; if (!el) continue; if (el instanceof RadioNodeList) { for (const r of el) r.checked = r.value === v; } else el.value = v; }
      const last = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (last && last.text) {
        const p = document.createElement('p'); p.className = 'small-note'; p.style.margin = '10px 0 0';
        p.innerHTML = `Your last notes: <a href="#" id="aiRestore">${esc(last.meta.title || last.meta.passage)}</a>`;
        $('aiLimit').after(p);
        $('aiRestore').addEventListener('click', (ev) => { ev.preventDefault(); text = last.text; meta = last.meta; header(); show(true); $('aiOut').hidden = false; $('helper-form').hidden = true; });
      }
    } catch (err) { /* ignore */ }
    $('aiForm').addEventListener('submit', submit);
    $('aiForm').addEventListener('input', (e) => { const b = e.target.closest('.bad'); if (b) b.classList.remove('bad'); });
    document.querySelector('.sp-actions').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-ai]'); if (!b) return;
      const act = b.dataset.ai;
      if (act === 'print') window.print();
      else if (act === 'word') wordDoc();
      else if (act === 'copy') {
        try { await navigator.clipboard.writeText(`${meta.title || meta.passage}\n${meta.title ? meta.passage + '\n' : ''}\n${text}\n\n(Prepared with AI from the Bible text. Check every point against Scripture.)`); b.textContent = 'Copied'; } catch (err) { b.textContent = 'Copy failed'; }
        setTimeout(() => { b.textContent = 'Copy'; }, 2000);
      } else if (act === 'new') { $('aiOut').hidden = true; $('helper-form').hidden = false; $('aiProgress').classList.remove('err'); $('aiProgressText').textContent = 'Reading the passage and preparing your notes. This usually takes one to two minutes…'; $('helper-form').scrollIntoView({ behavior: 'smooth' }); }
    });
  });
})();
