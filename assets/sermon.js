// Sermon preparation worksheet (/sermon-prep). Everything runs in the browser, using the same public-domain
// data files as the web app under /app/data: Bibles, Strong's lexicon, Treasury of Scripture Knowledge and commentaries.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const DATA = '/app/data/';
  const MAX_VERSES = 60;
  const BIBLE_ORDER = ['KJV', 'WEB', 'BSB', 'NHEB', 'ASV', 'YLT', 'YOR1900', 'YCB', 'HCB', 'ICB', 'UKJV', 'DBY', 'RHM', 'ACV', 'BBE', 'GNV', 'WBT', 'DRC', 'JPS'];
  const COMM_ORDER = ['mhc', 'jfb', 'barnes', 'clarke', 'gill', 'kd', 'calvin', 'maclaren', 'fbmeyer', 'scofield', 'geneva', 'kretzmann', 'gaebelein'];
  const FORM_KEY = 'nerot.sermonprep.form';
  const STOP = new Set(('a an and are art as at be been being but by came come did do doth even for from had hast hath have he her him his how i if in into is it its let may me might my no nor not now of on one or our out own said saith say shall she should so that the thee their them then there these they thine this those thou thy to unto up upon us was we were what when which who whom whose why will with would ye yea you your also am all any can could every hither let’s o oh verily behold ' +
    'lord’s one’s s t shalt wilt wast dost didst thereof therefore wherefore because before after over under through again more than such same very').split(/\s+/));

  // very common Strong's numbers (pronouns, 'say', 'be', particles) that tell a preacher little
  const COMMON = new Set(('G846 G2036 G3004 G2046 G5346 G2532 G1161 G3588 G2076 G1510 G2258 G1096 G3756 G3361 G3364 G1063 G3754 G1722 G1519 G1537 G575 G4314 G1909 G2443 G5613 G3779 G3767 G235 G1487 G1437 G3739 G3778 G5124 G5023 G1565 G5101 G5100 G4771 G4675 G4571 G4671 G1473 G3165 G3427 G3450 G1700 G2249 G2257 G2248 G2254 G5210 G5216 G5209 G5213 G846 G1438 G2192 G4160 G3956 G3761 G3762 G1223 G2596 G3326 G3844 G4012 G5228 G5259 G302 G1065 G3303 G5037 G1492 G3708 ' +
    'H559 H853 H3588 H834 H3605 H413 H5921 H1961 H3808 H854 H1931 H2088 H3651 H4480 H5973 H3644 H8033 H6258 H1571 H518 H3426 H369 H408 H589 H595 H859 H1992 H1958 H5414 H6213 H935 H1697').split(/\s+/));
  const cache = new Map();
  let INDEX = null;
  let current = null; // { key, segs, opts }

  function fetchGz(url) {
    if (cache.has(url)) return cache.get(url);
    const p = fetch(url).then((r) => {
      if (!r.ok) { const e = new Error(`${url}: ${r.status}`); e.status = r.status; throw e; }
      return r.arrayBuffer();
    }).then((buf) => {
      const b = new Uint8Array(buf);
      const text = new TextDecoder().decode(b[0] === 0x1f && b[1] === 0x8b ? window.fflate.gunzipSync(b) : b);
      return JSON.parse(text);
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
    return p;
  }
  const loadIndex = () => (INDEX ? Promise.resolve(INDEX) : fetch(DATA + 'index.json').then((r) => r.json()).then((j) => (INDEX = j)));
  const bibleMeta = (id) => INDEX.bibles.find((b) => b.id === id);
  const commMeta = (id) => INDEX.commentaries.find((c) => c.id === id);
  const bookLabel = (id, b) => { const m = bibleMeta(id); return (m && m.bookNames && m.bookNames[b]) || Canon.bookName(b); };
  const verseCount = (b, c) => { const m = bibleMeta('KJV'); return (m && m.vc && m.vc[b] && m.vc[b][c - 1]) || 0; };

  // ------------------------------------------------------------ text helpers
  function verseHtml(raw) {
    return String(raw || '')
      .replace(/\[\[(.+?)\]\]/g, '<span class="sp-ptitle">$1</span> ')
      .replace(/\[[HG]\d+\]/g, '')
      .replace(/\s+([,.;:!?])/g, '$1');
  }
  const plain = (raw) => verseHtml(raw).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const verse = (mod, b, c, v) => (mod && mod.books[b] && mod.books[b][c - 1] && mod.books[b][c - 1][v - 1]) || '';
  function rich(text) {
    return String(text).split(/\n{2,}/).map((p) => {
      p = p.trim(); if (!p) return '';
      if (p.startsWith('## ')) return `<h5>${esc(p.slice(3))}</h5>`;
      return `<p>${esc(p).replace(/\n/g, '<br>').replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/\*([^*<>\n]{1,400}?)\*/g, '<em>$1</em>')}</p>`;
    }).join('');
  }
  const refText = (s) => `${Canon.bookName(s.book)} ${s.chapter}${s.v1 === 1 && s.v2 === verseCount(s.book, s.chapter) && s.whole ? '' : `:${s.v1}${s.v2 > s.v1 ? '–' + s.v2 : ''}`}`;
  const appLink = (label) => `/app/#ref=${encodeURIComponent(label)}`;

  // ------------------------------------------------------------ reference parsing
  function localBook(name) {
    const fold = (t) => String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const want = fold(name);
    if (want.length < 2) return null;
    for (const m of INDEX.bibles) {
      if (!m.bookNames) continue;
      for (const [b, n] of Object.entries(m.bookNames)) { const f = fold(n); if (f === want || (want.length >= 3 && f.startsWith(want))) return +b; }
    }
    return null;
  }
  function parsePassage(text) {
    const segs = [];
    for (const part of String(text).split(';').map((x) => x.trim()).filter(Boolean)) {
      let refs = Canon.parseRefs(part).filter((r) => r.book >= 1 && r.book <= 66);
      if (!refs.length) {
        const m = part.match(/^(.+?)\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–]\s*(\d+))?)?$/);
        const b = m && localBook(m[1]);
        if (b) refs = [{ book: b, chapter: +m[2], verse: m[3] ? +m[3] : null, verseEnd: m[4] ? +m[4] : null }];
      }
      if (!refs.length) throw new Error(`We could not read “${part}”. Try a form like “John 3:1-16” or “Psalm 23”.`);
      if (/\d+\s*:\s*\d+\s*[-–]\s*\d+\s*:\s*\d+/.test(part)) throw new Error('Please keep each passage within one chapter, or split it with a semicolon, e.g. “John 3:16-36; John 4:1-10”.');
      for (const r of refs) {
        const n = verseCount(r.book, r.chapter);
        if (!n) throw new Error(`${Canon.bookName(r.book)} does not have a chapter ${r.chapter}.`);
        const v1 = r.verse || 1; const v2 = Math.min(r.verse ? (r.verseEnd || r.verse) : n, n);
        if (v1 > n) throw new Error(`${Canon.bookName(r.book)} ${r.chapter} has only ${n} verses.`);
        segs.push({ book: r.book, chapter: r.chapter, v1, v2: Math.max(v1, v2), whole: !r.verse });
      }
    }
    if (!segs.length) throw new Error('Please enter a Bible passage.');
    if (segs.length > 3) throw new Error('Please choose at most three passages.');
    const total = segs.reduce((a, s) => a + s.v2 - s.v1 + 1, 0);
    if (total > MAX_VERSES) throw new Error(`That is ${total} verses. Please choose up to ${MAX_VERSES} verses, so the worksheet stays focused.`);
    return segs;
  }
  const eachVerse = (segs, fn) => segs.forEach((s) => { for (let v = s.v1; v <= s.v2; v++) fn(s.book, s.chapter, v, s); });

  // ------------------------------------------------------------ form setup
  // drop-down boxes: "Translation 1..4", "Commentary 1..3"; the first is required, the rest may be "None"
  function drops(el, items, picked, label, count, groupBy) {
    const opts = (sel) => {
      let h = ''; let grp = null;
      for (const m of items) {
        const g = groupBy ? groupBy(m) : null;
        if (g !== grp) { if (grp !== null) h += '</optgroup>'; if (g) h += `<optgroup label="${esc(g)}">`; grp = g; }
        h += `<option value="${esc(m.id)}"${m.id === sel ? ' selected' : ''}>${esc(m.text)}</option>`;
      }
      return h + (grp ? '</optgroup>' : '');
    };
    el.innerHTML = Array.from({ length: count }, (x, i) => `<div class="sp-drop"><label for="${el.id}-${i}">${esc(label)} ${i + 1}${i ? ' <span class="opt">(optional)</span>' : ''}</label><select id="${el.id}-${i}">${i ? '<option value="">None</option>' : ''}${opts(picked[i] || '')}</select></div>`).join('');
  }
  const chosen = (el) => [...new Set([...el.querySelectorAll('select')].map((x) => x.value).filter(Boolean))];
  function msg(t, err) { const m = $('spMsg'); m.textContent = t; m.className = 'nform-msg' + (err ? ' err' : ''); }
  const LANG = { en: 'English', yo: 'Yorùbá', ha: 'Hausa', ig: 'Igbo' };

  async function setup() {
    await loadIndex();
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(FORM_KEY) || '{}'); } catch (e) { /* ignore */ }
    const LORDER = ['en', 'yo', 'ha', 'ig'];
    const bibles = BIBLE_ORDER.map(bibleMeta).filter(Boolean).sort((a, b) => LORDER.indexOf(a.lang) - LORDER.indexOf(b.lang))
      .map((m) => ({ id: m.id, lang: m.lang, text: `${m.abbr} · ${m.name.replace(/\s*\(.*\)$/, '')}` }));
    const comms = COMM_ORDER.map(commMeta).filter(Boolean).map((m) => ({ id: m.id, text: `${m.name.replace(/ \(Complete\)$/, '')} (${(m.author || '').replace(/\s*\(.*\)$/, '')})` }));
    drops($('spBibles'), bibles, saved.bibles || ['KJV', 'WEB', 'YOR1900'], 'Translation', 4, (m) => LANG[m.lang] || m.lang);
    drops($('spComms'), comms, saved.comms || ['mhc', 'jfb'], 'Commentary', 3);
    for (const [id, k] of [['spTitle', 'title'], ['spRef', 'ref'], ['spOccasion', 'occasion'], ['spDate', 'date']]) if (saved[k]) $(id).value = saved[k];
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('ref')) { $('spRef').value = h.get('ref'); $('spTitle').value = h.get('title') || ''; build(); }
  }

  // ------------------------------------------------------------ build
  async function build() {
    const opts = {
      title: $('spTitle').value.trim(), ref: $('spRef').value.trim(), occasion: $('spOccasion').value.trim(), date: $('spDate').value.trim(),
      bibles: chosen($('spBibles')), comms: chosen($('spComms')),
    };
    if (!opts.ref) { msg('Please enter a Bible passage.', true); $('spRef').closest('.fld').classList.add('bad'); $('spRef').focus(); return; }
    if (!opts.bibles.length) opts.bibles = ['KJV'];
    let segs;
    try { segs = parsePassage(opts.ref); } catch (e) { msg(e.message, true); $('spRef').closest('.fld').classList.add('bad'); return; }
    try { localStorage.setItem(FORM_KEY, JSON.stringify(opts)); } catch (e) { /* storage full or off */ }
    $('spGo').disabled = true;
    msg('Gathering the text, word studies and commentaries…');
    try {
      const ids = [...new Set([...opts.bibles, 'KJV'])];
      const [mods, lex, xrefs] = await Promise.all([
        Promise.all(ids.map((id) => fetchGz(`${DATA}bibles/${id}.json.gz`))).then((a) => Object.fromEntries(ids.map((id, i) => [id, a[i]]))),
        fetchGz(DATA + 'strongs.json.gz'),
        fetchGz(DATA + 'crossrefs.json.gz'),
      ]);
      const books = [...new Set(segs.map((s) => s.book))];
      const comms = await Promise.all(opts.comms.map(async (id) => {
        const m = commMeta(id);
        const data = {};
        for (const b of books) {
          if (m.bookList && !m.bookList.includes(b)) continue;
          try { data[b] = await fetchGz(`${DATA}commentaries/${id}/${b}.json.gz`); } catch (e) { if (e.status !== 404) throw e; }
        }
        return { meta: m, data };
      }));
      current = { key: 'nerot.sermon.' + segs.map(refText).join(';') + '|' + opts.title.toLowerCase(), segs, opts };
      render(segs, opts, mods, lex, xrefs, comms);
      msg('');
      const label = segs.map(refText).join('; ');
      history.replaceState(null, '', `#ref=${encodeURIComponent(label)}${opts.title ? '&title=' + encodeURIComponent(opts.title) : ''}`);
      $('spOpenApp').href = appLink(refText(segs[0]));
      $('spOut').hidden = false;
      $('spOut').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.error(e);
      msg('We could not load the Bible data. Please check your connection and try again.', true);
    } finally { $('spGo').disabled = false; }
  }

  // ------------------------------------------------------------ sections
  function render(segs, opts, mods, lex, xrefs, comms) {
    const label = segs.map(refText).join('; ');
    const primary = opts.bibles.find((id) => bibleMeta(id).lang === 'en') || 'KJV';
    const P = (b, c, v) => verse(mods[primary], b, c, v) || verse(mods.KJV, b, c, v);
    let n = 0; const sec = (title, cls, body, note, hint) => { n++; return `<details class="sp-sec ${cls}"${n === 1 ? ' open' : ''}><summary><h2><span class="sp-num">${n}</span><span class="sp-t">${title}${hint ? `<small>${hint}</small>` : ''}</span></h2></summary><div class="sp-body">${note ? `<p class="sp-note">${note}</p>` : ''}${body}</div></details>`; };
    const box = (id, lbl, rows, ph) => `<div class="sp-field"><label for="sp-${id}">${esc(lbl)}</label><textarea id="sp-${id}" data-k="${id}" rows="${rows || 3}" placeholder="${esc(ph || '')}"></textarea></div>`;
    const line = (id, lbl, ph) => `<div class="sp-field"><label for="sp-${id}">${esc(lbl)}</label><input type="text" id="sp-${id}" data-k="${id}" placeholder="${esc(ph || '')}"></div>`;

    // 1. passage
    const cols = opts.bibles;
    const passage = segs.map((s) => `<div class="sp-seg"><h3>${esc(refText(s))}</h3><div class="sp-par" style="--cols:${cols.length}">${cols.map((id) => `<div class="sp-colhead"><b>${esc(bibleMeta(id).abbr)}</b> ${esc(bookLabel(id, s.book))} ${s.chapter}</div>`).join('')}${
      (() => { let h = ''; for (let v = s.v1; v <= s.v2; v++) h += cols.map((id) => { const t = verse(mods[id], s.book, s.chapter, v); return `<p class="sp-v" data-abbr="${esc(bibleMeta(id).abbr)}"><sup>${v}</sup>${t ? verseHtml(t) : '<span class="sp-none">—</span>'}</p>`; }).join(''); return h; })()
    }</div></div>`).join('');

    // 2. observe: repeated words in the primary English translation
    const counts = new Map();
    eachVerse(segs, (b, c, v) => { for (const w of plain(P(b, c, v)).toLowerCase().replace(/[’']s\b/g, '').match(/[a-z’'-]+/g) || []) { const k = w.replace(/^['’-]+|['’-]+$/g, ''); if (k.length > 2 && !STOP.has(k)) counts.set(k, (counts.get(k) || 0) + 1); } });
    const rep = [...counts].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 16);
    const ctx = segs.slice(0, 1).map((s) => {
      const bits = [];
      if (s.chapter > 1) bits.push(`<a href="${appLink(`${Canon.bookName(s.book)} ${s.chapter - 1}`)}" target="_blank" rel="noopener">${esc(Canon.bookName(s.book))} ${s.chapter - 1}</a>`);
      bits.push(`<a href="${appLink(`${Canon.bookName(s.book)} ${s.chapter}`)}" target="_blank" rel="noopener">the whole of chapter ${s.chapter}</a>`);
      if (verseCount(s.book, s.chapter + 1)) bits.push(`<a href="${appLink(`${Canon.bookName(s.book)} ${s.chapter + 1}`)}" target="_blank" rel="noopener">${esc(Canon.bookName(s.book))} ${s.chapter + 1}</a>`);
      return `<p class="sp-ctx"><b>Read it in context:</b> ${bits.join(' · ')}</p>`;
    }).join('');
    const observe = `${ctx}${rep.length ? `<div class="sp-rep"><b>Words that repeat</b> <span class="sp-muted">(${esc(bibleMeta(primary).abbr)})</span><div>${rep.map(([w, c]) => `<span class="sp-tag">${esc(w)} <i>${c}×</i></span>`).join('')}</div></div>` : ''}
      <div class="sp-grid2">${box('who', 'Who is speaking, and to whom? Where and when?', 3)}${box('what', 'What is happening? What comes just before and after?', 3)}${box('god', 'What does this passage show about God: Father, Son and Holy Spirit?', 3)}${box('people', 'What does it show about people and our need?', 3)}</div>
      ${box('response', 'Is there a command to obey, a promise to trust, a warning to heed, or an example to follow?', 3)}`;

    // 3. key words from the KJV's Strong's numbers
    const words = new Map(); let order = 0;
    eachVerse(segs, (b, c, v) => {
      const raw = verse(mods.KJV, b, c, v).replace(/<[^>]+>/g, '');
      raw.replace(/([A-Za-zÀ-ɏ'’-]+)([^\sA-Za-z[\]<>]*)((?:\[[HG]\d+\])+)/g, (m, w, p, tags) => {
        for (const num of tags.match(/[HG]\d+/g)) {
          const e = words.get(num) || { num, en: new Set(), refs: new Set(), count: 0, first: order++ };
          e.en.add(w.toLowerCase()); e.refs.add(v); e.count++; words.set(num, e);
        }
        return m;
      });
    });
    const key = [...words.values()].filter((e) => lex[e.num] && !COMMON.has(e.num) && [...e.en].some((w) => !STOP.has(w.replace(/[’']s$/, '')) && w.length > 2))
      .sort((a, b) => b.count - a.count || a.first - b.first).slice(0, 20).sort((a, b) => a.first - b.first);
    const trim = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t; };
    const keyHtml = key.length ? `<div class="sp-words">${key.map((e) => { const L = lex[e.num]; return `<div class="sp-word"><div class="sp-wh"><span class="sp-wn">${e.num}</span><b class="sp-lemma" lang="${e.num[0] === 'H' ? 'he' : 'el'}">${esc(L.l)}</b> <i>${esc(L.x)}</i>${L.p ? ` <span class="sp-muted">(${esc(L.p)})</span>` : ''}</div><p>${esc(trim(L.s, 240))}</p><p class="sp-muted">In this passage: <b>${esc([...e.en].join(', '))}</b> (verse${e.refs.size > 1 ? 's' : ''} ${[...e.refs].join(', ')})${L.k ? `. The KJV also translates it: ${esc(trim(L.k, 140))}` : ''}</p></div>`; }).join('')}</div>`
      : '<p class="sp-muted">No Strong’s numbers were found for this passage.</p>';

    // 4. cross-references (Treasury of Scripture Knowledge)
    const xr = []; eachVerse(segs, (b, c, v) => {
      const list = (xrefs[`${b}.${c}.${v}`] || []).flatMap(([kw, refs]) => refs.split(';').map((r) => [kw, r])).filter(([, r]) => r);
      if (!list.length) return;
      const top = list.slice(0, 6).map(([kw, r]) => {
        const [rb, rc, rv] = r.split('.'); const [a, z] = (rv || '').split('-').map(Number);
        const lbl = `${Canon.bookName(+rb)} ${rc}${a ? ':' + a + (z ? '–' + z : '') : ''}`;
        const t = a ? plain(P(+rb, +rc, a)) : '';
        return `<li><a href="${appLink(lbl)}" target="_blank" rel="noopener">${esc(lbl)}</a>${kw ? ` <span class="sp-kw">${esc(kw)}</span>` : ''}${t ? ` ${esc(trim(t, 170))}${z ? ' …' : ''}` : ''}</li>`;
      }).join('');
      xr.push(`<details class="sp-x"${xr.length < 2 ? ' open' : ''}><summary><b>${esc(Canon.bookShort(b))} ${c}:${v}</b> ${esc(trim(plain(P(b, c, v)), 90))} <span class="sp-muted">${list.length} reference${list.length > 1 ? 's' : ''}</span></summary><ul>${top}</ul>${list.length > 6 ? `<p class="sp-muted sp-more">${list.length - 6} more in the <a href="${appLink(`${Canon.bookName(b)} ${c}:${v}`)}" target="_blank" rel="noopener">Nerot app</a>.</p>` : ''}</details>`);
    });

    // 5. commentaries
    const commHtml = comms.length ? comms.map(({ meta, data }) => {
      const parts = [];
      for (const s of segs) {
        const ch = data[s.book] && data[s.book][s.chapter];
        if (!ch) continue;
        ch.forEach(([sv, ev, text], i) => {
          if (sv === 0) { if (s.whole) parts.push(`<div class="sp-ce"><h4>Introduction to ${esc(Canon.bookName(s.book))} ${s.chapter}</h4>${rich(text)}</div>`); return; }
          const next = ch.slice(i + 1).find((e) => e[0] > sv);
          const end = ev || (next ? next[0] - 1 : verseCount(s.book, s.chapter));
          if (sv <= s.v2 && end >= s.v1) parts.push(`<div class="sp-ce"><h4>${esc(Canon.bookName(s.book))} ${s.chapter}:${sv}${end > sv ? '–' + end : ''}</h4>${rich(text)}</div>`);
        });
      }
      return `<details class="sp-c"><summary><b>${esc(meta.name)}</b> <span class="sp-muted">${esc(meta.author || '')} · ${parts.length ? 'open to read' : 'no notes here'}</span></summary>${parts.length ? parts.join('') : '<p class="sp-muted">This commentary has no notes on this passage.</p>'}</details>`;
    }).join('') : '<p class="sp-muted">No commentaries chosen.</p>';

    // 6. outline
    const point = (i) => `<div class="sp-point" data-point="${i}"><h3>Point ${i}</h3>${line(`p${i}h`, 'Heading', i === 1 ? 'e.g. We must be born again (v. 3–7)' : '')}${line(`p${i}v`, 'Verses from the passage', 'e.g. v. 5–8')}${box(`p${i}e`, 'Explain: what does the text say and mean?', 3)}${box(`p${i}i`, 'Illustrate: a story, picture or example', 2)}${box(`p${i}a`, 'Apply: what should hearers believe or do?', 2)}</div>`;
    const outline = `${line('big', 'The big idea, in one sentence', 'What is this passage saying, and why does it matter today?')}${box('intro', 'Introduction: how will you draw your hearers into the text?', 3)}<div id="spPoints">${[1, 2, 3].map(point).join('')}</div><button type="button" class="btn btn-line no-print" id="spAddPoint">Add another point</button>${box('gospel', 'Where is the good news of Jesus Christ in this passage?', 2)}${box('concl', 'Conclusion and call to response', 3)}${box('prayer', 'Closing prayer', 2)}`;

    // 7. checklist
    const checks = ['I have prayed over this passage and asked the Holy Spirit for understanding.', 'I have read the passage in its context, and in more than one translation.', 'My big idea comes from the text, not from my own opinion.', 'Every point is supported by the passage.', 'I have checked difficult points with a commentary.', 'The good news of Jesus Christ is clear.', 'My hearers will know what God is asking of them.'];
    const checklist = `<ul class="sp-checks">${checks.map((c, i) => `<li><label><input type="checkbox" data-k="chk${i}"> ${esc(c)}</label></li>`).join('')}</ul><p class="sp-verse">“Study to shew thyself approved unto God, a workman that needeth not to be ashamed, rightly dividing the word of truth.” <span>2 Timothy 2:15</span></p>`;

    const srcB = opts.bibles.map((id) => `${bibleMeta(id).abbr}: ${bibleMeta(id).copyright}`).join(' · ');
    const srcC = comms.map(({ meta }) => `${meta.name} (${meta.author || 'public domain'})`).join(' · ');
    $('spSheet').innerHTML = `<header class="sp-head"><p class="kicker">Sermon preparation worksheet</p><h1>${esc(opts.title || label)}</h1>${(() => { const bits = [opts.title ? `<b>${esc(label)}</b>` : '', esc(opts.occasion), esc(opts.date)].filter(Boolean); return bits.length ? `<p class="sp-meta">${bits.join(' · ')}</p>` : ''; })()}</header>
      ${sec('Read the passage', 'sp-read', passage, 'Read it slowly, aloud if you can, and more than once. Note where the translations differ.', `${esc(label)} in ${cols.map((id) => esc(bibleMeta(id).abbr)).join(', ')}`)}
      ${sec('Observe', 'sp-observe', observe, 'Before looking at commentaries, write down what you see in the text itself.', 'Context, repeated words and questions to answer')}
      ${sec('Key words in Hebrew and Greek', 'sp-keywords', keyHtml, 'The important words in the passage, from the KJV’s Strong’s numbers. Click a word in the Nerot app for every place it is used.', `${key.length} word${key.length === 1 ? '' : 's'}`)}
      ${sec('Let Scripture explain Scripture', 'sp-xrefs', xr.length ? xr.join('') : '<p class="sp-muted">No cross-references found.</p>', 'Cross-references from the Treasury of Scripture Knowledge, verse by verse.', `${xr.length} verse${xr.length === 1 ? '' : 's'} with references`)}
      ${sec('What the commentators say', 'sp-comms', commHtml, 'Read these after your own study, and weigh them against Scripture. Open a commentary to read it. Only the ones you open are printed or saved to Word.', comms.length ? comms.map(({ meta }) => esc(meta.name.replace(/ \(Complete\)$/, '').replace(/ Commentary( on the Old Testament)?$/, ''))).join(', ') : 'None chosen')}
      ${sec('Your sermon outline', 'sp-outline', outline, 'Saved on this device as you type.', 'Big idea, points, illustrations and application')}
      ${sec('Before you preach', 'sp-before', checklist, '', 'A short checklist')}
      <footer class="sp-foot"><p>Prepared with Nerot Study Bible · nerot.com.ng</p><p>${esc(srcB)}${srcC ? ` · Commentaries: ${esc(srcC)}` : ''} · Cross-references: Treasury of Scripture Knowledge (public domain) · Hebrew and Greek: Strong’s Concordance (public domain).</p></footer>`;
    restoreOutline();
  }

  // ------------------------------------------------------------ outline storage
  function fields() { return [...$('spSheet').querySelectorAll('[data-k]')]; }
  function saveOutline() {
    if (!current) return;
    const d = { points: $('spSheet').querySelectorAll('.sp-point').length };
    for (const el of fields()) d[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value;
    try { localStorage.setItem(current.key, JSON.stringify(d)); } catch (e) { /* ignore */ }
  }
  function grow(el) { if (el.tagName === 'TEXTAREA' && el.offsetParent) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; } }
  function addPoint() {
    const wrap = $('spPoints'); const i = wrap.children.length + 1;
    if (i > 6) return;
    const first = wrap.firstElementChild.cloneNode(true);
    first.dataset.point = i; first.querySelector('h3').textContent = `Point ${i}`;
    first.querySelectorAll('[data-k]').forEach((el) => { const k = el.dataset.k.replace(/^p1/, `p${i}`); el.dataset.k = k; el.id = 'sp-' + k; el.value = ''; el.placeholder = el.tagName === 'INPUT' && /v$/.test(k) ? 'e.g. v. 5–8' : ''; el.style.height = ''; });
    first.querySelectorAll('label[for]').forEach((l) => { l.htmlFor = l.htmlFor.replace(/^sp-p1/, `sp-p${i}`); });
    wrap.appendChild(first);
    if (i === 6) $('spAddPoint').hidden = true;
  }
  function restoreOutline() {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(current.key) || '{}'); } catch (e) { /* ignore */ }
    for (let i = 4; i <= (d.points || 3); i++) addPoint();
    for (const el of fields()) { if (!(el.dataset.k in d)) continue; if (el.type === 'checkbox') el.checked = !!d[el.dataset.k]; else el.value = d[el.dataset.k]; }
    if (Object.entries(d).some(([k, v]) => k !== 'points' && v)) { const o = $('spSheet').querySelector('.sp-outline'); if (o) o.open = true; }
    fields().forEach(grow);
  }

  // ------------------------------------------------------------ export
  function outlineText() {
    const v = (k) => { const el = $('spSheet').querySelector(`[data-k="${k}"]`); return el ? el.value.trim() : ''; };
    const o = current.opts; const label = current.segs.map(refText).join('; ');
    const out = [o.title || label, label + (o.occasion ? ' · ' + o.occasion : '') + (o.date ? ' · ' + o.date : ''), ''];
    const add = (h, t) => { if (t) out.push(h.toUpperCase(), t, ''); };
    add('Big idea', v('big')); add('Introduction', v('intro'));
    $('spSheet').querySelectorAll('.sp-point').forEach((p, i) => {
      const n = i + 1; const h = v(`p${n}h`); const body = [v(`p${n}v`) && `Verses: ${v(`p${n}v`)}`, v(`p${n}e`), v(`p${n}i`) && `Illustration: ${v(`p${n}i`)}`, v(`p${n}a`) && `Application: ${v(`p${n}a`)}`].filter(Boolean).join('\n');
      if (h || body) add(`${n}. ${h || 'Point ' + n}`, body || ' ');
    });
    add('The good news', v('gospel')); add('Conclusion', v('concl')); add('Prayer', v('prayer'));
    return out.join('\n').trim();
  }
  function wordDoc() {
    const clone = $('spSheet').cloneNode(true);
    clone.querySelectorAll('.no-print, button, details.sp-c:not([open])').forEach((e) => e.remove());
    clone.querySelectorAll('details.sp-sec').forEach((d) => { const s = d.querySelector(':scope > summary'); const div = document.createElement('section'); if (s) { div.append(...s.childNodes); s.remove(); } div.append(...d.childNodes); d.replaceWith(div); });
    clone.querySelectorAll('.sp-t small').forEach((e) => e.remove());
    clone.querySelectorAll('details').forEach((d) => { const s = d.querySelector('summary'); const div = document.createElement('div'); if (s) { const h = document.createElement('h3'); h.innerHTML = s.innerHTML; s.remove(); div.appendChild(h); } div.append(...d.childNodes); d.replaceWith(div); });
    clone.querySelectorAll('textarea, input[type="text"]').forEach((el) => { const p = document.createElement('p'); const val = $('spSheet').querySelector(`[data-k="${el.dataset.k}"]`).value; p.className = 'ans'; p.innerHTML = val ? esc(val).replace(/\n/g, '<br>') : '&nbsp;<br>&nbsp;'; el.replaceWith(p); });
    clone.querySelectorAll('input[type="checkbox"]').forEach((el) => { el.replaceWith(document.createTextNode($('spSheet').querySelector(`[data-k="${el.dataset.k}"]`).checked ? '☑ ' : '☐ ')); });
    clone.querySelectorAll('.sp-par').forEach((par) => {
      const n = +par.style.getPropertyValue('--cols') || 1; const cells = [...par.children];
      let t = '<table class="par">'; for (let i = 0; i < cells.length; i += n) t += '<tr>' + cells.slice(i, i + n).map((c) => `<${i ? 'td' : 'th'}>${c.innerHTML}</${i ? 'td' : 'th'}>`).join('') + '</tr>'; t += '</table>';
      par.outerHTML = t;
    });
    clone.querySelectorAll('a').forEach((a) => a.replaceWith(...a.childNodes));
    const css = 'body{font-family:Georgia,serif;font-size:11.5pt;color:#18213a;line-height:1.45}h1{font-size:22pt;margin:0}h2{font-size:15pt;color:#0d1a30;border-bottom:1.5pt solid #b8862b;padding-bottom:3pt;margin-top:20pt}h3{font-size:12.5pt;margin:12pt 0 4pt}h4{font-size:11.5pt;margin:10pt 0 3pt}h5{font-size:11pt}label{display:block;font-weight:bold;margin-top:8pt;font-family:Calibri,Arial,sans-serif;font-size:10.5pt}.ans{border:1pt solid #d3cab6;padding:4pt 6pt;min-height:30pt}table.par{border-collapse:collapse;width:100%}table.par td,table.par th{vertical-align:top;border:0.5pt solid #e4dccb;padding:3pt 5pt;font-size:10.5pt}table.par th{text-align:left;background:#faf7f0}sup{color:#8a6214;font-weight:bold}.sp-num{display:none}.sp-note,.sp-muted,.sp-foot{color:#5b6275;font-size:9.5pt}.sp-tag{border:0.5pt solid #e4dccb;padding:1pt 4pt;margin-right:3pt}.sp-wn{color:#8a6214;font-weight:bold;margin-right:4pt}.wj{color:#9b1c1c}';
    const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(current.opts.title || 'Sermon worksheet')}</title><style>${css}</style></head><body>${clone.innerHTML}</body></html>`;
    const name = `Sermon worksheet - ${(current.opts.title || current.segs.map(refText).join('; ')).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80)}.doc`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff', html], { type: 'application/msword' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ------------------------------------------------------------ events
  document.addEventListener('DOMContentLoaded', () => {
    if (!$('spForm')) return;
    if (!window.Canon || !window.fflate) { msg('The worksheet could not start. Please reload the page.', true); return; }
    setup().catch(() => msg('We could not load the list of Bibles. Please check your connection and reload.', true));
    $('spForm').addEventListener('submit', (e) => { e.preventDefault(); build(); });
    $('spRef').addEventListener('input', () => $('spRef').closest('.fld').classList.remove('bad'));
    $('spSheet').addEventListener('input', (e) => { if (e.target.dataset.k) { grow(e.target); saveOutline(); } });
    $('spSheet').addEventListener('change', (e) => { if (e.target.dataset.k) saveOutline(); });
    $('spSheet').addEventListener('toggle', (e) => { if (e.target.open) e.target.querySelectorAll('textarea').forEach(grow); }, true);
    $('spSheet').addEventListener('click', (e) => { if (e.target.id === 'spAddPoint') { addPoint(); saveOutline(); } });
    document.querySelector('.sp-actions').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-sp]'); if (!b || !current) return;
      const act = b.dataset.sp;
      if (act === 'print') { $('spSheet').querySelectorAll('details.sp-sec, details.sp-x').forEach((d) => { d.open = true; }); fields().forEach(grow); window.print(); }
      else if (act === 'word') wordDoc();
      else if (act === 'all') { const secs = [...$('spSheet').querySelectorAll('details.sp-sec')]; const open = !secs.every((d) => d.open); secs.forEach((d) => { d.open = open; }); b.textContent = open ? 'Close all sections' : 'Open all sections'; fields().forEach(grow); }
      else if (act === 'copy') {
        const t = outlineText();
        try { await navigator.clipboard.writeText(t); b.textContent = 'Copied'; } catch (err) { b.textContent = 'Copy failed'; }
        setTimeout(() => { b.textContent = 'Copy my outline'; }, 2000);
      } else if (act === 'new') { $('spOut').hidden = true; history.replaceState(null, '', location.pathname); $('worksheet-form').scrollIntoView({ behavior: 'smooth' }); $('spRef').focus(); }
    });
  });
})();
