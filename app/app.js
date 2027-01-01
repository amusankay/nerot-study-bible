/* Nerot Study Bible - renderer */
'use strict';
const C = window.Canon;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const key = (b, c, v) => `${b}.${c}.${v}`;
const HL_COLORS = { yellow: '#ffdd57', green: '#7ccd7c', blue: '#78b4ff', pink: '#ff8cbe', orange: '#ffaa50', purple: '#b48cff' };

const DEFAULT_SETTINGS = {
  theme: 'light', fontSize: 18, font: 'Georgia', lineHeight: 1.7, layout: 'verse', verseNumbers: true, redLetter: true,
  showStrongs: false, bible: 'KJV', parallel: ['KJV', 'BSB', 'ASV'], parallelMode: false, commentary: 'scofield',
  hiddenBibles: [], tabs: ['KJV', 'BSB', 'NHEB', 'WEB', 'ASV', 'YOR1900', 'YCB', 'HCB', 'ICB', 'YLT'], knownBibles: [], sidebarW: 285, rightW: 420, bottomH: 300,
  devoOnStart: true,
  sideTab: 'books', topTab: 'commentary', bottomTab: 'strongs', copyFormat: 'text-ref',
};

const MOBILE = !!(window.lamp && window.lamp.mobile); // phone / tablet / web version
const S = {
  settings: { ...DEFAULT_SETTINGS },
  user: { highlights: {}, bookmarks: [], notes: {}, plan: null, customPlans: [], lastLoc: null },
  modules: { bibles: [], commentaries: [] },
  bibles: {}, // id -> loaded module
  commentaries: {},
  strongs: null, crossrefs: null, dictionary: null, dictNames: null, devo: null, devoDate: null,
  loc: { book: 43, chapter: 3, verse: 16 },
  selEnd: null,
  hist: [], histIdx: -1,
  searchHighlight: null,
  plainCache: {},
  lastSearch: null,
};

// ---------------------------------------------------------------- persistence
let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  try {
    await lamp.saveUser(JSON.stringify({ version: 1, settings: S.settings, user: S.user }));
    status('Saved');
  } catch (e) { status('Could not save: ' + e.message, true); }
}
window.addEventListener('beforeunload', () => {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; lamp.saveUserSync(JSON.stringify({ version: 1, settings: S.settings, user: S.user })); }
});

let statusTimer;
function status(msg, isErr) {
  const el = $('#statusMsg');
  el.textContent = msg; el.className = isErr ? 'err' : '';
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.textContent = ''; }, isErr ? 8000 : 2500);
}

// ---------------------------------------------------------------- modules
function bibleMeta(id) { return S.modules.bibles.find((m) => m.id === id); }
function visibleBibles() {
  return S.modules.bibles.filter((m) => !S.settings.hiddenBibles.includes(m.id)).sort(bibleSort);
}
function bibleSort(a, b) {
  const order = ['KJV', 'BSB', 'NHEB', 'WEB', 'ASV', 'YOR1900', 'YCB', 'HCB', 'ICB', 'WBT', 'YLT', 'DBY', 'BBE', 'ACV', 'UKJV', 'RHM', 'GNV', 'DRC', 'JPS'];
  const ia = a.builtin ? order.indexOf(a.id) : -1; const ib = b.builtin ? order.indexOf(b.id) : -1;
  if (a.builtin !== b.builtin) return a.builtin ? 1 : -1; // imported (licensed) translations first
  return (ia - ib) || a.abbr.localeCompare(b.abbr);
}
async function ensureBible(id) {
  if (S.bibles[id]) return S.bibles[id];
  const meta = bibleMeta(id);
  if (!meta) throw new Error('Translation not installed: ' + id);
  status(`Loading ${meta.abbr}…`);
  const mod = JSON.parse(await lamp.loadModule('bibles', id));
  S.bibles[id] = mod;
  return mod;
}
async function ensureCommentary(id, book) {
  const k = id + ':' + book;
  if (k in S.commentaries) return S.commentaries[k];
  const json = await lamp.loadCommentaryBook(id, book);
  const keys = Object.keys(S.commentaries);
  if (keys.length > 12) S.commentaries = Object.fromEntries(keys.slice(-8).map((x) => [x, S.commentaries[x]])); // keep memory small
  S.commentaries[k] = json ? JSON.parse(json) : null;
  return S.commentaries[k];
}
async function ensureStrongs() { if (!S.strongs) S.strongs = JSON.parse(await lamp.loadResource('strongs')); return S.strongs; }
async function ensureXrefs() { if (!S.crossrefs) S.crossrefs = JSON.parse(await lamp.loadResource('crossrefs')); return S.crossrefs; }
async function ensureDictionary() {
  if (!S.dictionary) {
    S.dictionary = JSON.parse(await lamp.loadResource('dictionary'));
    S.dictNames = Object.keys(S.dictionary.entries).sort((a, b) => a.localeCompare(b));
    S.dictLower = new Map(S.dictNames.map((n) => [n.toLowerCase(), n]));
  }
  return S.dictionary;
}
function verseText(mod, b, c, v) {
  const ch = mod && mod.books[b] && mod.books[b][c - 1];
  return ch ? ch[v - 1] || '' : '';
}
function chapterCount(mod, b) {
  if (mod && mod.books[b]) return mod.books[b].length;
  const m = bibleMeta('KJV');
  return (m && m.vc && m.vc[b] ? m.vc[b].length : 0) || (window.Plans.CHAPTERS[b - 1] || 1);
}
function verseCount(b, c) {
  const mod = S.bibles[S.settings.bible];
  if (mod && mod.books[b] && mod.books[b][c - 1]) return mod.books[b][c - 1].length;
  const m = bibleMeta('KJV');
  return m && m.vc && m.vc[b] ? m.vc[b][c - 1] || 0 : 0;
}
// Book name in the current translation's language (e.g. Yoruba), falling back to English
function bookLabel(b, id) {
  const m = bibleMeta(id || S.settings.bible);
  return (m && m.bookNames && m.bookNames[b]) || C.bookName(b);
}
function foldAccents(t) { return String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); }
// Resolve a book typed in another language ("Johannu 3:16", "Orin Dafidi 23")
function localRef(text) {
  const m = String(text).trim().match(/^(.+?)\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–]\s*(\d+))?)?$/);
  if (!m) return null;
  const want = foldAccents(m[1]).replace(/\s+/g, ' ').trim();
  if (want.length < 2) return null;
  for (const meta of S.modules.bibles) {
    if (!meta.bookNames) continue;
    for (const [b, n] of Object.entries(meta.bookNames)) {
      const f = foldAccents(n);
      if (f === want || (want.length >= 3 && f.startsWith(want))) return { book: +b, chapter: +m[2], verse: m[3] ? +m[3] : null, verseEnd: m[4] ? +m[4] : null };
    }
  }
  return null;
}
function plain(t) { return String(t).replace(/\[[HG]\d+\]/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }

// ---------------------------------------------------------------- verse formatting
function formatVerse(raw, opts = {}) {
  let t = raw || '';
  const strongs = opts.strongs !== undefined ? opts.strongs : S.settings.showStrongs;
  if (/\[[HG]\d+\]/.test(t)) {
    if (strongs) {
      t = t.replace(/([A-Za-zÀ-ɏ'’-]+)([^\sA-Za-z\[\]<>]*)((?:\[[HG]\d+\])+)/g, (m, w, p, tags) => {
        const nums = tags.match(/[HG]\d+/g);
        return `<span class="sw" data-s="${nums.join(' ')}">${w}</span>${p}${nums.map((n) => `<sup class="sn" data-s="${n}">${n}</sup>`).join('')}`;
      });
      t = t.replace(/\[([HG]\d+)\]/g, '<sup class="sn lead" data-s="$1">$1</sup>');
    } else {
      t = t.replace(/([A-Za-zÀ-ɏ'’-]+)([^\sA-Za-z\[\]<>]*)((?:\[[HG]\d+\])+)/g, (m, w, p, tags) => `<span class="sw" data-s="${tags.match(/[HG]\d+/g).join(' ')}">${w}</span>${p}`);
      t = t.replace(/\[[HG]\d+\]/g, '');
    }
  }
  return t;
}

// highlight search terms inside an element's text nodes
function markTerms(el, re) {
  if (!re) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    if (n.parentElement.closest('.vn, .sn, .marks')) continue;
    re.lastIndex = 0;
    if (!re.test(n.nodeValue)) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0; let m;
    while ((m = re.exec(n.nodeValue))) {
      if (!m[0]) { re.lastIndex++; continue; }
      frag.append(n.nodeValue.slice(last, m.index));
      const mk = document.createElement('mark'); mk.className = 'hit'; mk.textContent = m[0];
      frag.append(mk); last = m.index + m[0].length;
    }
    frag.append(n.nodeValue.slice(last));
    n.replaceWith(frag);
  }
}

// make scripture references in plain text clickable
function linkify(text) {
  const refs = C.findRefs(text);
  if (!refs.length) return esc(text);
  let out = ''; let last = 0;
  for (const r of refs) {
    out += esc(text.slice(last, r.index));
    out += `<a class="ref" data-ref="${r.book}.${r.chapter}.${r.verse || ''}${r.verseEnd ? '-' + r.verseEnd : ''}">${esc(r.text)}</a>`;
    last = r.index + r.length;
  }
  return out + esc(text.slice(last));
}
function paragraphs(text) {
  return String(text).split(/\n{2,}/).map((p) => `<p>${linkify(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
}
function parseDataRef(s) {
  const [b, c, rest] = String(s).split('.');
  const [v, ve] = (rest || '').split('-');
  return { book: +b, chapter: +c, verse: v ? +v : null, verseEnd: ve ? +ve : null };
}
function refLabel(r, short) { return C.formatRef(r, short); }

// ---------------------------------------------------------------- navigation
async function navigate(ref, opts = {}) {
  const r = { book: ref.book, chapter: ref.chapter || 1, verse: ref.verse || null };
  const maxC = chapterCount(S.bibles[S.settings.bible], r.book);
  if (r.chapter > maxC) r.chapter = maxC;
  if (r.chapter < 1) r.chapter = 1;
  const sameChapter = S.loc.book === r.book && S.loc.chapter === r.chapter;
  S.loc = { book: r.book, chapter: r.chapter, verse: r.verse || (sameChapter && !opts.top ? S.loc.verse : 1) || 1 };
  S.selEnd = ref.verseEnd && ref.verseEnd > (r.verse || 0) ? ref.verseEnd : null;
  if (opts.highlight !== undefined) S.searchHighlight = opts.highlight; else if (!sameChapter) S.searchHighlight = null;
  if (opts.push !== false) pushHistory();
  S.user.lastLoc = { ...S.loc };
  saveSoon();
  await renderChapter({ scrollTo: r.verse || null, keepScroll: sameChapter && !r.verse });
  updatePanels();
  renderBooks();
}
function pushHistory() {
  const k = key(S.loc.book, S.loc.chapter, S.loc.verse);
  if (S.hist[S.histIdx] === k) return;
  S.hist = S.hist.slice(0, S.histIdx + 1);
  S.hist.push(k);
  if (S.hist.length > 200) S.hist.shift();
  S.histIdx = S.hist.length - 1;
  updateHistButtons();
}
function updateHistButtons() {
  $('#btnBack').disabled = S.histIdx <= 0;
  $('#btnForward').disabled = S.histIdx >= S.hist.length - 1;
}
function goHistory(d) {
  const i = S.histIdx + d;
  if (i < 0 || i >= S.hist.length) return;
  S.histIdx = i;
  const [b, c, v] = S.hist[i].split('.').map(Number);
  navigate({ book: b, chapter: c, verse: v }, { push: false });
  updateHistButtons();
}
function stepChapter(d) {
  const mod = S.bibles[S.settings.bible];
  let { book, chapter } = S.loc;
  chapter += d;
  const books = availableBooks();
  if (chapter < 1) {
    const i = books.indexOf(book);
    if (i <= 0) return;
    book = books[i - 1]; chapter = chapterCount(mod, book);
  } else if (chapter > chapterCount(mod, book)) {
    const i = books.indexOf(book);
    if (i < 0 || i >= books.length - 1) return;
    book = books[i + 1]; chapter = 1;
  }
  navigate({ book, chapter }, { top: true });
}
function availableBooks() {
  const m = bibleMeta(S.settings.bible);
  const list = m && m.bookList ? m.bookList.slice() : Array.from({ length: 66 }, (_, i) => i + 1);
  return list.sort((a, b) => a - b);
}
function gotoText(text) {
  const refs = C.parseRefs(text, S.loc.book);
  const r = refs.length ? refs[0] : localRef(text);
  if (!r) return false;
  navigate(r);
  return true;
}

// ---------------------------------------------------------------- bible pane
function renderBibleTabs() {
  const nav = $('#bibleTabs');
  const vis = visibleBibles().map((m) => m.id);
  let tabs = S.settings.tabs.filter((id) => vis.includes(id));
  if (!tabs.includes(S.settings.bible) && vis.includes(S.settings.bible)) tabs.unshift(S.settings.bible);
  // imported translations always get a tab
  for (const m of visibleBibles()) if (!m.builtin && !tabs.includes(m.id)) tabs.unshift(m.id);
  S.settings.tabs = Array.from(new Set([...tabs, ...S.settings.tabs]));
  nav.innerHTML = '<div class="tabs-scroll">' + tabs.map((id) => {
    const m = bibleMeta(id);
    return `<button data-bible="${esc(id)}" class="${!S.settings.parallelMode && id === S.settings.bible ? 'active' : ''}" title="${esc(m.name)}">${esc(m.abbr)}</button>`;
  }).join('') + '</div>' + `<button data-bible="__par" class="par ${S.settings.parallelMode ? 'active' : ''}" title="Parallel view (F6)">&#x2261; Parallel</button>` +
    `<button class="tab-add" data-bible="__more" title="All translations">More &#x25BE;</button>`;
}

async function renderChapter(opts = {}) {
  const { book, chapter } = S.loc;
  const scroller = $('#bibleScroll');
  const prevScroll = scroller.scrollTop;
  const el = $('#bibleText');
  const s = S.settings;
  document.body.classList.toggle('show-strongs', s.showStrongs);
  $('#btnBook').textContent = `${s.parallelMode ? C.bookName(book) : bookLabel(book)} ${chapter}`;
  $('#statusRef').textContent = refLabel(S.loc);
  el.className = (s.layout === 'para' && !s.parallelMode ? 'para ' : '') + (s.verseNumbers ? '' : 'no-vn ') + (s.redLetter ? 'red ' : '') + (s.parallelMode ? 'parallel' : '');

  if (s.parallelMode) {
    const ids = s.parallel.filter((id) => bibleMeta(id) && !s.hiddenBibles.includes(id));
    if (!ids.length) ids.push(s.bible);
    const mods = await Promise.all(ids.map(ensureBible));
    const nv = Math.max(...mods.map((m) => (m.books[book] && m.books[book][chapter - 1] ? m.books[book][chapter - 1].length : 0)));
    $('#chapterHead').innerHTML = `<h1>${esc(C.bookName(book))} ${chapter}</h1><span class="tname">Parallel: ${ids.map((id) => esc(bibleMeta(id).abbr)).join(' · ')} — <a class="link" data-act="par-choose">choose translations</a></span>`;
    let html = `<table class="par-table"><thead><tr><th class="vcol"></th>${ids.map((id) => `<th title="${esc(bibleMeta(id).name)}">${esc(bibleMeta(id).abbr)}</th>`).join('')}</tr></thead><tbody>`;
    for (let v = 1; v <= nv; v++) {
      const k = key(book, chapter, v);
      const hl = S.user.highlights[k];
      html += `<tr class="v-row ${hl ? 'hl-' + hl : ''}" data-v="${v}"><td class="vcol">${v}${verseMarks(k)}</td>${mods.map((m) => {
        const t = verseText(m, book, chapter, v);
        return `<td class="vt">${t ? formatVerse(t) : '<span class="empty-verse">—</span>'}</td>`;
      }).join('')}</tr>`;
    }
    el.innerHTML = html + '</tbody></table>';
  } else {
    const mod = await ensureBible(s.bible);
    const meta = bibleMeta(s.bible);
    const verses = (mod.books[book] && mod.books[book][chapter - 1]) || [];
    $('#chapterHead').innerHTML = `<h1>${esc(bookLabel(book))} ${chapter}</h1><span class="tname">${bookLabel(book) !== C.bookName(book) ? esc(C.bookName(book)) + ' · ' : ''}${esc(meta.name)}${meta.year ? ' (' + esc(meta.year) + ')' : ''}</span>`;
    if (!verses.length) {
      el.innerHTML = `<div class="placeholder">${esc(meta.abbr)} does not contain ${esc(C.bookName(book))} ${chapter}.<br>Choose another translation from the tabs above.</div>`;
    } else {
      el.innerHTML = verses.map((t, i) => {
        const v = i + 1; const k = key(book, chapter, v);
        const hl = S.user.highlights[k];
        return `<div class="v ${hl ? 'hl-' + hl : ''}" data-v="${v}"><span class="vn" title="Verse options">${v}</span><span class="vt">${t ? formatVerse(t) : '<span class="empty-verse">(not in this translation)</span>'}</span>${verseMarks(k)}</div>${s.layout === 'para' ? ' ' : ''}`;
      }).join('');
    }
  }
  if (S.searchHighlight && S.searchHighlight.strong) {
    const n = S.searchHighlight.strong;
    el.querySelectorAll('[data-s]').forEach((w) => { if (w.dataset.s.split(' ').includes(n)) w.classList.add('hit'); });
  } else if (S.searchHighlight) markTerms(el, S.searchHighlight);
  markSelection();
  const books = availableBooks(); const bi = books.indexOf(book);
  const prevLabel = chapter > 1 ? `${C.bookName(book)} ${chapter - 1}` : bi > 0 ? `${C.bookName(books[bi - 1])} ${chapterCount(S.bibles[s.bible], books[bi - 1])}` : '';
  const nextLabel = chapter < chapterCount(S.bibles[s.bible], book) ? `${C.bookName(book)} ${chapter + 1}` : bi < books.length - 1 ? `${C.bookName(books[bi + 1])} 1` : '';
  $('#chapterFoot').innerHTML = `<span>${prevLabel ? `<button data-act="prev">&#x2039; ${esc(prevLabel)}</button>` : ''}</span><span>${nextLabel ? `<button data-act="next">${esc(nextLabel)} &#x203A;</button>` : ''}</span>`;
  renderBibleTabs();
  $('#btnParallel').classList.toggle('on', s.parallelMode);
  $('#btnStrongs').classList.toggle('on', s.showStrongs);
  $('#statusInfo').textContent = s.parallelMode ? 'Parallel view' : `${bibleMeta(s.bible).abbr} — ${bibleMeta(s.bible).copyright || ''}`;
  if (opts.keepScroll) scroller.scrollTop = prevScroll;
  else if (opts.scrollTo) {
    const row = el.querySelector(`[data-v="${opts.scrollTo}"]`);
    if (row) row.scrollIntoView({ block: 'center' });
  } else scroller.scrollTop = 0;
}
function verseMarks(k) {
  const marks = [];
  if (S.user.notes[k] && S.user.notes[k].html) marks.push(`<span class="mark" data-mark="note" title="You have a note on this verse">&#x270E;</span>`);
  if (S.user.bookmarks.some((b) => b.ref === k)) marks.push(`<span class="mark" data-mark="bm" title="Bookmarked">&#x1F516;</span>`);
  return marks.length ? `<span class="marks">${marks.join('')}</span>` : '';
}
function markSelection() {
  const v1 = S.loc.verse; const v2 = S.selEnd || v1;
  $$('#bibleText [data-v]').forEach((el) => {
    const v = +el.dataset.v;
    el.classList.toggle('sel', v >= v1 && v <= v2);
  });
}
function selectVerse(v, extend) {
  if (extend && v !== S.loc.verse) {
    const a = Math.min(S.loc.verse, v); const b = Math.max(S.loc.verse, v);
    S.loc.verse = a; S.selEnd = b;
  } else { S.loc.verse = v; S.selEnd = null; }
  S.user.lastLoc = { ...S.loc };
  $('#statusRef').textContent = refLabel({ ...S.loc, verseEnd: S.selEnd });
  markSelection();
  updatePanels();
  saveSoon();
}

// ---------------------------------------------------------------- books sidebar
function bookListHtml(cur, onlyAvail) {
  const avail = new Set(availableBooks());
  const groups = [['Old Testament', 1, 39], ['New Testament', 40, 66], ['Apocrypha / Deuterocanon', 67, 78]];
  let html = '';
  for (const [title, a, z] of groups) {
    const items = [];
    for (let b = a; b <= z; b++) {
      if (b > 66 && !avail.has(b)) continue;
      if (onlyAvail && !avail.has(b)) continue;
      items.push(`<button data-book="${b}" class="${b === cur ? 'cur' : ''} ${avail.has(b) ? '' : 'missing'}" title="${esc(C.bookName(b))}">${esc(S.settings.parallelMode ? C.bookName(b) : bookLabel(b))}</button>`);
    }
    if (items.length) html += `<div class="sec-title">${title}</div><div class="book-list">${items.join('')}</div>`;
  }
  return html;
}
function chapterGridHtml(b, cur) {
  const n = chapterCount(S.bibles[S.settings.bible], b);
  let h = `<div class="chap-grid">`;
  for (let c = 1; c <= n; c++) h += `<button data-chap="${c}" data-book="${b}" class="${c === cur ? 'cur' : ''}">${c}</button>`;
  return h + '</div>';
}
let sideBook = null;
function renderBooks() {
  const el = $('#side-books');
  const b = sideBook || S.loc.book;
  el.innerHTML = `<div class="sec-title">${esc(bookLabel(b))} — chapters</div>${chapterGridHtml(b, b === S.loc.book ? S.loc.chapter : 0)}${bookListHtml(b)}`;
}

function showBookPopover() {
  const pop = $('#popover');
  let book = S.loc.book;
  const draw = () => {
    pop.innerHTML = `<div class="panel-tools"><strong>${esc(bookLabel(book))}</strong><span class="spacer"></span><span class="muted small">Pick a chapter, or another book below</span></div>${chapterGridHtml(book, book === S.loc.book ? S.loc.chapter : 0)}${bookListHtml(book, true)}`;
  };
  draw();
  const r = $('#btnBook').getBoundingClientRect();
  pop.style.left = Math.max(8, r.left - 150) + 'px'; pop.style.top = r.bottom + 6 + 'px';
  pop.classList.remove('hidden');
  pop.onclick = (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.chap) { pop.classList.add('hidden'); navigate({ book: +t.dataset.book, chapter: +t.dataset.chap }, { top: true }); return; }
    if (t.dataset.book) {
      book = +t.dataset.book;
      if (chapterCount(S.bibles[S.settings.bible], book) === 1) { pop.classList.add('hidden'); navigate({ book, chapter: 1 }, { top: true }); return; }
      draw();
    }
  };
}

// ---------------------------------------------------------------- search
function buildPlain(id) {
  if (S.plainCache[id]) return S.plainCache[id];
  const mod = S.bibles[id];
  const arr = [];
  const books = Object.keys(mod.books).map(Number).sort((a, b) => a - b);
  for (const b of books) {
    mod.books[b].forEach((vs, ci) => vs.forEach((t, vi) => { if (t) arr.push([b, ci + 1, vi + 1, plain(t), t]); }));
  }
  S.plainCache[id] = arr;
  return arr;
}
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// Map each base letter to every accented form, so "Olorun" matches "Ọlọ́run" (NFC or NFD text)
const ACCENT_CLASS = (() => {
  const map = {};
  const add = (ch) => {
    const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
    if (base.length !== 1 || base === ch || !/[a-z]/i.test(base)) return;
    for (const k of [base.toLowerCase(), base.toUpperCase()]) (map[k] = map[k] || new Set([k])).add(ch);
  };
  for (let c = 0xc0; c <= 0x24f; c++) add(String.fromCharCode(c));
  for (let c = 0x1e00; c <= 0x1eff; c++) add(String.fromCharCode(c));
  return map;
})();
function termRe(term, whole, cs, accents) {
  const parts = [];
  for (const ch of foldAccentsKeepCase(term)) {
    if (ch === '*') { parts.push("[\\p{L}\\p{N}\\p{M}'’]*"); continue; }
    if (ch === '?') { parts.push('[\\p{L}\\p{N}]\\p{M}*'); continue; }
    if (!accents && /[a-z]/i.test(ch)) {
      const set = new Set([...(ACCENT_CLASS[ch] || [ch])]);
      if (!cs) for (const x of ACCENT_CLASS[ch.toLowerCase() === ch ? ch.toUpperCase() : ch.toLowerCase()] || []) set.add(x);
      parts.push(`[${[...set].join('')}]\\p{M}*`);
    } else parts.push(escRe(ch));
  }
  let body = parts.join('');
  if (whole) body = `(?<![\\p{L}\\p{N}\\p{M}])${body}(?![\\p{L}\\p{N}\\p{M}])`;
  return new RegExp(body, 'gu' + (cs ? '' : 'i'));
}
function foldAccentsKeepCase(t) { return String(t).normalize('NFD').replace(/\p{M}/gu, ''); }
const SCOPES = {
  all: ['Whole Bible', 1, 78], ot: ['Old Testament', 1, 39], nt: ['New Testament', 40, 66], law: ['Law (Gen–Deut)', 1, 5],
  hist: ['History (Josh–Esth)', 6, 17], wis: ['Poetry & Wisdom (Job–Song)', 18, 22], proph: ['Prophets (Isa–Mal)', 23, 39],
  gospels: ['Gospels (Matt–John)', 40, 43], epist: ['Epistles (Rom–Jude)', 45, 65], book: ['Current book', 0, 0],
};
async function runSearch(q, opts) {
  q = q.trim();
  if (!q) return;
  const id = opts.bible || S.settings.bible;
  await ensureBible(id);
  const t0 = performance.now();
  const strongM = q.match(/^([HG])0*(\d+)$/i);
  let tests; let hlRe = null;
  if (strongM) {
    const tag = `[${strongM[1].toUpperCase()}${strongM[2]}]`;
    tests = (row) => row[4].includes(tag);
  } else if (opts.mode === 'phrase') {
    const phrase = q.replace(/^"|"$/g, '');
    const re = termRe(phrase, opts.whole, opts.cs, opts.accents);
    tests = (row) => { re.lastIndex = 0; return re.test(row[3]); };
    hlRe = re;
  } else {
    const terms = (q.match(/"[^"]+"|\S+/g) || []).map((t) => t.replace(/^"|"$/g, '')).filter(Boolean);
    const res = terms.map((t) => termRe(t, opts.whole, opts.cs, opts.accents));
    tests = opts.mode === 'any'
      ? (row) => res.some((re) => { re.lastIndex = 0; return re.test(row[3]); })
      : (row) => res.every((re) => { re.lastIndex = 0; return re.test(row[3]); });
    hlRe = new RegExp(res.map((r) => `(?:${r.source})`).join('|'), 'gu' + (opts.cs ? '' : 'i'));
  }
  let [, a, z] = SCOPES[opts.scope] || SCOPES.all;
  if (opts.scope === 'book') { a = z = S.loc.book; }
  const results = [];
  for (const row of buildPlain(id)) {
    if (row[0] < a || row[0] > z) continue;
    if (tests(row)) results.push(row);
  }
  S.lastSearch = { q, opts, id, results, hlRe, strong: strongM ? strongM[0].toUpperCase() : null, ms: Math.round(performance.now() - t0), shown: 200 };
  renderSearchResults();
}
function renderSearchPanel() {
  const el = $('#side-search');
  const o = (S.lastSearch && S.lastSearch.opts) || { mode: 'all', scope: 'all', whole: true, cs: false };
  el.innerHTML = `
    <form id="searchForm" autocomplete="off">
      <div class="form-row"><input class="inp grow" id="sq" placeholder="Words, &quot;a phrase&quot;, love*, or G26" value="${esc(S.lastSearch ? S.lastSearch.q : '')}"><button class="btn primary">Search</button></div>
      <div class="form-row">
        <select class="inp" id="smode"><option value="all">All words</option><option value="any">Any word</option><option value="phrase">Exact phrase</option></select>
        <select class="inp grow" id="sscope">${Object.entries(SCOPES).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select>
      </div>
      <div class="form-row">
        <select class="inp grow" id="sbible">${visibleBibles().map((m) => `<option value="${esc(m.id)}">${esc(m.abbr)} — ${esc(m.name)}</option>`).join('')}</select>
      </div>
      <div class="form-row"><label><input type="checkbox" id="swhole" ${o.whole ? 'checked' : ''}> Whole words</label><label><input type="checkbox" id="scs" ${o.cs ? 'checked' : ''}> Match case</label><label title="When off, “Olorun” also finds “Ọlọ́run”"><input type="checkbox" id="sacc" ${o.accents ? 'checked' : ''}> Match accents</label></div>
    </form>
    <div id="searchResults"></div>`;
  $('#smode').value = o.mode; $('#sscope').value = o.scope;
  $('#sbible').value = (S.lastSearch && S.lastSearch.id) || S.settings.bible;
  $('#searchForm').onsubmit = (e) => {
    e.preventDefault();
    runSearch($('#sq').value, { mode: $('#smode').value, scope: $('#sscope').value, bible: $('#sbible').value, whole: $('#swhole').checked, cs: $('#scs').checked, accents: $('#sacc').checked });
  };
  if (S.lastSearch) renderSearchResults();
}
function renderSearchResults() {
  const box = $('#searchResults'); if (!box) return;
  const L = S.lastSearch;
  if (!L.results.length) { box.innerHTML = `<div class="placeholder">No verses found for “${esc(L.q)}”.</div>`; return; }
  const counts = {};
  for (const r of L.results) counts[r[0]] = (counts[r[0]] || 0) + 1;
  const bookChips = Object.entries(counts).slice(0, 80).map(([b, n]) => `<span class="chip" data-jump-book="${b}">${esc(C.bookShort(+b))} ${n}</span>`).join('');
  const shown = L.results.slice(0, L.shown);
  box.innerHTML = `<div class="sec-title">${L.results.length.toLocaleString()} verse${L.results.length === 1 ? '' : 's'} in ${esc(bibleMeta(L.id).abbr)} <span class="muted">(${L.ms} ms)</span></div>
    <div class="chips">${bookChips}</div>
    <div class="list">${shown.map((r) => `<div class="item" data-go="${r[0]}.${r[1]}.${r[2]}"><div class="ref">${esc(refLabel({ book: r[0], chapter: r[1], verse: r[2] }, true))}</div><div class="txt">${hlText(r[3], L.hlRe, L.strong, r[4])}</div></div>`).join('')}</div>
    ${L.results.length > L.shown ? `<div class="form-row" style="justify-content:center;margin-top:8px"><button class="btn" data-act="more-results">Show more (${(L.results.length - L.shown).toLocaleString()} left)</button></div>` : ''}`;
}
function hlText(p, re, strong, raw) {
  if (strong) {
    // highlight the word carrying the Strong's tag
    const t = raw.replace(new RegExp(`([A-Za-z'’-]+)([^\\sA-Za-z\\[\\]<>]*)((?:\\[[HG]\\d+\\])*\\[${strong}\\](?:\\[[HG]\\d+\\])*)`, 'g'), '\u0001$1\u0002$2');
    return esc(plain(t)).replace(/\u0001/g, '<mark class="hit">').replace(/\u0002/g, '</mark>');
  }
  if (!re) return esc(p);
  re.lastIndex = 0;
  let out = ''; let last = 0; let m;
  while ((m = re.exec(p))) {
    if (!m[0]) { re.lastIndex++; continue; }
    out += esc(p.slice(last, m.index)) + `<mark class="hit">${esc(m[0])}</mark>`; last = m.index + m[0].length;
  }
  return out + esc(p.slice(last));
}

// ---------------------------------------------------------------- bookmarks / highlights / notes lists
function renderBookmarks() {
  const el = $('#side-bookmarks');
  const mod = S.bibles[S.settings.bible];
  const bms = S.user.bookmarks.slice().sort((a, b) => sortKey(a.ref) - sortKey(b.ref));
  const hls = Object.entries(S.user.highlights).sort((a, b) => sortKey(a[0]) - sortKey(b[0]));
  const filter = el.dataset.hl || '';
  el.innerHTML = `
    <div class="panel-tools"><button class="btn" data-act="bookmark-add">&#x1F516; Bookmark ${esc(refLabel(S.loc, true))}</button></div>
    <div class="sec-title">Bookmarks (${bms.length})</div>
    ${bms.length ? `<div class="list">${bms.map((bm) => itemHtml(bm.ref, mod, `<button class="x" data-del-bm="${esc(bm.ref)}" title="Remove bookmark">&#x2715;</button>`, bm.added)).join('')}</div>` : '<div class="muted small">Right-click any verse and choose “Bookmark”.</div>'}
    <div class="sec-title">Highlights (${hls.length})</div>
    <div class="chips"><span class="chip" data-hl-filter="">All</span>${Object.keys(HL_COLORS).map((c) => `<span class="chip" data-hl-filter="${c}"><span class="swatch" style="background:${HL_COLORS[c]}"></span> ${hls.filter((h) => h[1] === c).length}</span>`).join('')}</div>
    ${hls.length ? `<div class="list">${hls.filter((h) => !filter || h[1] === filter).slice(0, 500).map(([k, c]) => itemHtml(k, mod, `<span class="swatch" style="background:${HL_COLORS[c]}"></span><button class="x" data-del-hl="${k}" title="Remove highlight">&#x2715;</button>`)).join('')}</div>` : '<div class="muted small">Right-click a verse to highlight it in a colour.</div>'}`;
}
function sortKey(k) { const [b, c, v] = k.split('.').map(Number); return b * 1e6 + c * 1e3 + (v || 0); }
function itemHtml(k, mod, extra, date) {
  const [b, c, v] = k.split('.').map(Number);
  const t = v ? plain(verseText(mod, b, c, v)) : '';
  return `<div class="item" data-go="${k}"><div class="meta"><span class="ref">${esc(refLabel({ book: b, chapter: c, verse: v || null }))}</span>${date ? `<span>${new Date(date).toLocaleDateString()}</span>` : ''}${extra || ''}</div>${t ? `<div class="txt">${esc(t.length > 160 ? t.slice(0, 160) + '…' : t)}</div>` : ''}</div>`;
}
function renderNotesList() {
  const el = $('#side-notes');
  const q = (el.dataset.q || '').toLowerCase();
  const notes = Object.entries(S.user.notes).filter(([, n]) => n.html && n.html.trim()).sort((a, b) => sortKey(a[0]) - sortKey(b[0]));
  const filtered = notes.filter(([k, n]) => !q || htmlToText(n.html).toLowerCase().includes(q) || refLabel(parseKey(k)).toLowerCase().includes(q));
  el.innerHTML = `<div class="form-row"><input class="inp grow" id="notesFilter" placeholder="Filter notes…" value="${esc(el.dataset.q || '')}"></div>
    <div class="form-row"><button class="btn" data-act="export-notes">Export all notes…</button></div>
    <div class="sec-title">${filtered.length} note${filtered.length === 1 ? '' : 's'}</div>
    ${filtered.length ? `<div class="list">${filtered.map(([k, n]) => {
    const r = parseKey(k); const txt = htmlToText(n.html);
    return `<div class="item" data-go="${k}" data-open-note="1"><div class="meta"><span class="ref">${esc(r.verse ? refLabel(r) : refLabel(r) + ' (chapter note)')}</span><span>${n.updated ? new Date(n.updated).toLocaleDateString() : ''}</span></div><div class="txt">${esc(txt.length > 180 ? txt.slice(0, 180) + '…' : txt)}</div></div>`;
  }).join('')}</div>` : '<div class="muted small">Select a verse and open the “My Notes” tab on the right to write a note.</div>'}`;
  const f = $('#notesFilter');
  f.oninput = () => { el.dataset.q = f.value; const pos = f.selectionStart; renderNotesList(); const nf = $('#notesFilter'); nf.focus(); nf.setSelectionRange(pos, pos); };
}
function parseKey(k) { const [b, c, v] = k.split('.').map(Number); return { book: b, chapter: c, verse: v || null }; }
function htmlToText(h) { const d = document.createElement('div'); d.innerHTML = h; return d.textContent || ''; }

// ---------------------------------------------------------------- reading plans
function todayStr() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function dayIndex(start) { const a = new Date(start + 'T00:00:00'); const b = new Date(todayStr() + 'T00:00:00'); return Math.round((b - a) / 86400000); }
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function kjvVerses(b, c) { const m = bibleMeta('KJV'); return m && m.vc && m.vc[b] ? m.vc[b][c - 1] || 0 : 0; }
function customPlans() { return (S.user.customPlans = S.user.customPlans || []); }
/** Name and day list of the active plan (a ready-made one, or a user-made one saved with the plan). */
function activePlanInfo(plan) {
  const P = window.Plans;
  if (plan.custom) return { name: plan.custom.name, days: P.buildCustom(plan.custom, plan.start, kjvVerses) };
  if (P.PLANS[plan.id]) return { name: P.PLANS[plan.id].name, days: P.getPlan(plan.id) };
  return null;
}
function describeBooks(books) {
  const set = [...new Set(books)].sort((a, b) => a - b);
  const g = window.Plans.GROUPS.find(([, bs]) => bs.length === set.length && bs.every((b, i) => b === set[i]));
  if (g) return g[0];
  if (set.length <= 3) return set.map((b) => C.bookName(b)).join(', ');
  const runs = [];
  for (const b of set) { const r = runs[runs.length - 1]; if (r && r[1] === b - 1) r[1] = b; else runs.push([b, b]); }
  if (runs.length <= 2) return runs.map(([x, y]) => (x === y ? C.bookName(x) : `${C.bookName(x)}–${C.bookName(y)}`)).join(', ');
  return `${set.length} books`;
}
function describeLength(def) {
  const n = def.amount; const u = def.unit.replace(/s$/, '');
  return n === 1 ? `1 ${u}` : `${n} ${u}s`;
}
function renderPlans() {
  const el = $('#side-plans');
  const P = window.Plans;
  const plan = S.user.plan;
  const info = plan && activePlanInfo(plan);
  if (!info) {
    const mine = customPlans();
    el.innerHTML = `<div class="form-row"><button class="btn primary grow" data-act="plan-new">&#x271A; Create your own plan</button></div>
      ${mine.length ? `<div class="sec-title">My plans</div><div class="list">${mine.map((d) => {
        const days = P.buildCustom(d, planStartDate(d), kjvVerses);
        const reading = days.filter((x) => !x.rest).length;
        return `<div class="item" data-plan-custom="${d.id}"><div class="ref">${esc(d.name)}</div><div class="meta">${esc(describeSelection(d))} · ${esc(describeWhen(d))} · ${reading} reading days</div>
          <div class="plan-acts"><a class="link" data-plan-edit="${d.id}">Edit</a><a class="link" data-plan-del="${d.id}">Delete</a></div></div>`;
      }).join('')}</div>` : ''}
      <div class="sec-title">Ready-made plans</div><div class="list">${Object.entries(P.PLANS).map(([id, p]) => `<div class="item" data-plan-start="${id}"><div class="ref">${esc(p.name)}</div><div class="meta">${esc(p.desc)} · ${P.getPlan(id).length} days</div></div>`).join('')}</div>`;
    return;
  }
  const days = info.days;
  const di = dayIndex(plan.start);
  const today = di < 0 ? -1 : Math.min(di, days.length - 1);
  const readIdx = days.map((d, i) => (d.rest ? -1 : i)).filter((i) => i >= 0);
  const done = readIdx.filter((i) => plan.done && plan.done[i]).length;
  const pct = readIdx.length ? Math.round((done / readIdx.length) * 100) : 0;
  const behind = readIdx.filter((i) => i < dayIndex(plan.start) && !(plan.done && plan.done[i])).length;
  const showAll = el.dataset.all === '1';
  const from = showAll ? 0 : Math.max(0, today - 3); const to = showAll ? days.length : Math.min(days.length, Math.max(today, 0) + 8);
  const dateOf = (i) => { const d = new Date(plan.start + 'T12:00:00'); d.setDate(d.getDate() + i); return d; };
  const dayRow = (i) => {
    const dt = dateOf(i).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const head = `<div class="dn">Day ${i + 1}<br><span class="dd">${esc(dt)}</span>${i === today ? '<br><b>Today</b>' : ''}</div>`;
    if (days[i].rest) return `<div class="day rest ${i === today ? 'today' : ''}"><input type="checkbox" disabled>${head}<div class="rd muted">Rest day</div></div>`;
    const rd = days[i].length ? groupReadings(days[i]).map((g) => `<a class="link" data-go="${g.book}.${g.from}.1">${esc(g.label)}</a>`).join('') : '<span class="muted">Catch-up day</span>';
    return `<div class="day ${i === today ? 'today' : ''}"><input type="checkbox" data-plan-day="${i}" ${plan.done && plan.done[i] ? 'checked' : ''}>${head}<div class="rd">${rd}</div></div>`;
  };
  const status = di < 0 ? `<div class="plan-note">This plan begins on ${esc(new Date(plan.start + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))} — ${-di === 1 ? 'tomorrow' : `in ${-di} days`}.</div>`
    : done === readIdx.length ? '<div class="plan-note good">&#x2714; Plan complete — well done!</div>'
    : behind > 0 ? `<div class="plan-note">${behind} earlier day${behind > 1 ? 's' : ''} not ticked yet.</div>` : '';
  el.innerHTML = `<div class="sec-title">${esc(info.name)}</div>
    <div class="small muted" style="margin-bottom:6px">${di < 0 ? 'Starts' : 'Started'} ${new Date(plan.start + 'T00:00:00').toLocaleDateString()} · ${done} of ${readIdx.length} reading days done (${pct}%)</div>
    <div class="progress"><div style="width:${pct}%"></div></div>${status}
    <div class="form-row" style="margin-top:8px"><button class="btn" data-act="plan-all">${showAll ? 'Show around today' : 'Show all days'}</button><button class="btn danger" data-act="plan-stop">Stop plan</button></div>
    <div>${Array.from({ length: to - from }, (_, j) => dayRow(from + j)).join('')}</div>`;
}
function startPlan(plan) {
  if (S.user.plan && !confirm('You already have a reading plan in progress. Replace it? Its progress will be cleared.')) return false;
  S.user.plan = plan; $('#side-plans').dataset.all = ''; saveSoon(); renderPlans(); return true;
}

/** The "create your own plan" dialog. Pass an existing definition to edit it. */
function showPlanBuilder(existing) {
  const P = window.Plans;
  const def = Object.assign({ ranges: [], schedule: 'length', start: '', end: '' }, existing ? JSON.parse(JSON.stringify(existing))
    : { id: 'c' + Date.now(), name: '', books: P.GROUPS[2][1].slice(), amount: 2, unit: 'weeks', readDays: [0, 1, 2, 3, 4, 5, 6], balance: 'verses', together: true });
  let nameTouched = !!existing;
  let monthAnchor = null; // first month clicked when choosing a span of months
  const PRESETS = [[1, 'weeks', '1 week'], [2, 'weeks', '2 weeks'], [3, 'weeks', '3 weeks'], [1, 'months', '1 month'], [2, 'months', '2 months'], [3, 'months', '3 months'], [6, 'months', '6 months'], [1, 'years', '1 year']];
  const now = new Date();
  const MONTHS = Array.from({ length: 15 }, (_, i) => new Date(now.getFullYear(), now.getMonth() + i, 1));
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const monthEnd = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const bookBox = (b) => `<label class="pb-book" title="${esc(C.bookName(b))}"><input type="checkbox" value="${b}">${esc(C.bookShort(b))}</label>`;
  const bookOpts = Array.from({ length: 66 }, (_, i) => `<option value="${i + 1}">${esc(C.bookName(i + 1))}</option>`).join('');
  const body = `<div class="pb">
    <label class="pb-lbl">Plan name</label><input class="inp" id="pbName" style="width:100%">
    <label class="pb-lbl">1. What do you want to read?</label>
    <div class="small muted">Pick a group, tick whole books, and/or add chosen chapters from any book.</div>
    <div class="chips" id="pbGroups">${P.GROUPS.map(([n], i) => `<span class="chip" data-g="${i}">${esc(n)}</span>`).join('')}<span class="chip" data-g="none">Clear all</span></div>
    <div class="pb-books"><div class="pb-test">Old Testament</div><div class="pb-grid">${Array.from({ length: 39 }, (_, i) => bookBox(i + 1)).join('')}</div>
      <div class="pb-test">New Testament</div><div class="pb-grid">${Array.from({ length: 27 }, (_, i) => bookBox(i + 40)).join('')}</div></div>
    <div class="form-row pb-range">Add chapters: <select class="inp" id="pbRBook">${bookOpts}</select>
      chapter <input class="inp" type="number" id="pbRFrom" min="1" value="1" style="width:64px"> to <input class="inp" type="number" id="pbRTo" min="1" value="1" style="width:64px">
      <button class="btn" data-range-add>Add</button></div>
    <div class="chips" id="pbRanges"></div>
    <label class="pb-lbl">2. When do you want to read it?</label>
    <div class="form-row"><label><input type="radio" name="pbSched" value="length"> Within a length of time</label>
      <label><input type="radio" name="pbSched" value="dates"> In particular months or between two dates</label></div>
    <div id="pbLenBox">
      <div class="chips" id="pbLen">${PRESETS.map(([n, u, l]) => `<span class="chip" data-n="${n}" data-u="${u}">${l}</span>`).join('')}</div>
      <div class="form-row">Or: <input class="inp" type="number" id="pbAmount" min="1" max="3650" style="width:80px">
        <select class="inp" id="pbUnit"><option value="days">days</option><option value="weeks">weeks</option><option value="months">months</option><option value="years">years</option></select>
        &nbsp; starting <input class="inp" type="date" id="pbStart"> <a class="link small" data-start-clear>the day I start it</a></div>
    </div>
    <div id="pbDateBox">
      <div class="small muted">Click a month, or click two months to cover everything from the first to the second.</div>
      <div class="chips" id="pbMonths">${MONTHS.map((d, i) => `<span class="chip" data-m="${i}">${d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span>`).join('')}</div>
      <div class="form-row">From <input class="inp" type="date" id="pbFrom"> to <input class="inp" type="date" id="pbTo"></div>
    </div>
    <label class="pb-lbl">3. Read on these days</label>
    <div class="form-row" id="pbDays">${WEEKDAYS.map((d, i) => `<label><input type="checkbox" value="${i}"> ${d}</label>`).join('')}</div>
    <label class="pb-lbl">4. Daily portions</label>
    <div class="form-row"><label><input type="radio" name="pbBal" value="verses"> About the same amount of reading each day</label>
      <label><input type="radio" name="pbBal" value="chapters"> The same number of chapters each day</label></div>
    <div class="form-row" id="pbTogetherRow"><label><input type="checkbox" id="pbTogether"> Read the Old and New Testaments side by side each day</label></div>
    <div class="pb-summary" id="pbSummary"></div>
  </div>`;
  const foot = `<button class="btn" data-close>Cancel</button><button class="btn" data-save>Save</button><button class="btn primary" data-save-start>Save &amp; start</button>`;
  const m = openModal(existing ? 'Edit reading plan' : 'Create your own reading plan', body, foot, { width: 'min(860px, 94vw)' });
  const q = (sel) => m.querySelector(sel);
  const autoName = () => `${describeSelection(def)} ${def.schedule === 'dates' ? '·' : 'in'} ${describeWhen(def)}`;
  const hasReading = () => def.books.length || def.ranges.length;
  const startFor = () => planStartDate(def);
  const problem = () => {
    if (!hasReading()) return 'Choose at least one book, or add some chapters.';
    if (def.schedule === 'dates') {
      if (!def.start || !def.end) return 'Choose a month, or enter a start date and an end date.';
      if (def.end < def.start) return 'The end date is before the start date.';
      if (def.end < todayStr()) return 'Those dates have already passed — choose dates from today onwards.';
    }
    if (!def.readDays.length) return 'Choose at least one day of the week to read on.';
    return '';
  };
  const sync = () => {
    m.querySelectorAll('.pb-book input').forEach((cb) => { cb.checked = def.books.includes(+cb.value); });
    q('#pbRanges').innerHTML = def.ranges.map((r, i) => `<span class="chip on">${esc(rangeLabel(r))} <b data-range-del="${i}" title="Remove">&#x2715;</b></span>`).join('');
    m.querySelectorAll('#pbDays input').forEach((cb) => { cb.checked = def.readDays.includes(+cb.value); });
    m.querySelector(`input[name=pbSched][value=${def.schedule}]`).checked = true;
    q('#pbLenBox').style.display = def.schedule === 'length' ? '' : 'none';
    q('#pbDateBox').style.display = def.schedule === 'dates' ? '' : 'none';
    q('#pbAmount').value = def.amount; q('#pbUnit').value = def.unit;
    q('#pbStart').value = def.schedule === 'length' ? def.start : ''; q('#pbStart').min = todayStr();
    q('#pbFrom').value = def.schedule === 'dates' ? def.start : ''; q('#pbTo').value = def.end || '';
    m.querySelectorAll('#pbLen .chip').forEach((c) => c.classList.toggle('on', +c.dataset.n === def.amount && c.dataset.u === def.unit));
    m.querySelectorAll('#pbMonths .chip').forEach((c) => {
      const a = MONTHS[c.dataset.m];
      c.classList.toggle('on', def.schedule === 'dates' && !!def.start && !!def.end && ymd(monthEnd(a)) >= def.start && ymd(a) <= def.end);
    });
    m.querySelectorAll('#pbGroups .chip[data-g]').forEach((c) => { const g = P.GROUPS[c.dataset.g]; c.classList.toggle('on', !!g && !def.ranges.length && g[1].length === def.books.length && g[1].every((b) => def.books.includes(b))); });
    m.querySelector(`input[name=pbBal][value=${def.balance}]`).checked = true;
    q('#pbTogether').checked = !!def.together;
    const chs = P.planChapters(def);
    q('#pbTogetherRow').style.display = chs.some((r) => r.book < 40) && chs.some((r) => r.book >= 40) ? '' : 'none';
    if (!nameTouched) q('#pbName').value = hasReading() ? autoName() : '';
    summary();
  };
  const summary = () => {
    const el = q('#pbSummary');
    const err = problem();
    if (err) { el.innerHTML = `<span class="warn">${esc(err)}</span>`; return; }
    const start = startFor();
    const days = P.buildCustom(def, start, kjvVerses);
    const reading = days.filter((d) => !d.rest);
    const chs = reading.reduce((a, d) => a + d.length, 0);
    const verses = reading.reduce((a, d) => a + d.reduce((x, r) => x + kjvVerses(r.book, r.chapter), 0), 0);
    const perDay = chs / reading.length; const vPerDay = verses / reading.length;
    const mins = Math.round(vPerDay * 0.13); // ~25 words a verse, ~200 words a minute
    const time = mins >= 90 ? `about ${(mins / 60).toFixed(1)} hours` : `about ${Math.max(1, mins)} minutes`;
    const empty = reading.filter((d) => !d.length).length;
    const fmt = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const s = new Date(start + 'T12:00:00'); const e = new Date(s); e.setDate(e.getDate() + days.length - 1);
    const first = reading.filter((d) => d.length).slice(0, 3).map((d, i) => `<li>Reading day ${i + 1}: ${groupReadings(d).map((g) => esc(g.label)).join(', ')}</li>`).join('');
    el.innerHTML = `<b>${fmt(s)}</b> to <b>${fmt(e)}</b>${def.schedule === 'length' && !def.start ? ' (if you start today)' : ''}<br>
      <b>${chs.toLocaleString()} chapters</b> (${verses.toLocaleString()} verses) over <b>${days.length} days</b>${reading.length !== days.length ? ` — ${reading.length} reading days, ${days.length - reading.length} rest days` : ''}.<br>
      That is about <b>${perDay < 10 ? perDay.toFixed(1) : Math.round(perDay)} chapters a day</b> — ${time} of reading.
      ${empty ? `<br><span class="warn">There are fewer chapters than reading days, so ${empty} day${empty > 1 ? 's are' : ' is'} left free for catching up.</span>` : ''}
      ${mins > 180 ? '<br><span class="warn">That is a lot of reading each day — you may want a longer time.</span>' : ''}
      <ul class="pb-first">${first}</ul>`;
  };
  const setRangeMax = () => { const max = P.CHAPTERS[q('#pbRBook').value - 1]; q('#pbRFrom').max = max; q('#pbRTo').max = max; q('#pbRFrom').value = 1; q('#pbRTo').value = max; };
  setRangeMax();
  q('#pbRBook').onchange = setRangeMax;
  q('#pbName').oninput = () => { nameTouched = q('#pbName').value.trim() !== ''; };
  q('#pbAmount').oninput = () => { const n = parseInt(q('#pbAmount').value, 10); if (n > 0) { def.amount = Math.min(n, 3650); sync(); } };
  q('#pbUnit').onchange = () => { def.unit = q('#pbUnit').value; sync(); };
  m.onchange = (e) => {
    const t = e.target;
    if (t.closest('.pb-book')) { const b = +t.value; def.books = t.checked ? [...def.books, b] : def.books.filter((x) => x !== b); def.books.sort((x, y) => x - y); sync(); }
    else if (t.closest('#pbDays')) { const d = +t.value; def.readDays = t.checked ? [...def.readDays, d].sort() : def.readDays.filter((x) => x !== d); sync(); }
    else if (t.name === 'pbSched') {
      def.schedule = t.value; def.start = ''; def.end = ''; monthAnchor = null;
      if (def.schedule === 'dates') { const a = MONTHS[1]; def.start = ymd(a); def.end = ymd(monthEnd(a)); }
      sync();
    }
    else if (t.id === 'pbStart') { def.start = t.value && t.value >= todayStr() ? t.value : ''; sync(); }
    else if (t.id === 'pbFrom' || t.id === 'pbTo') { def.start = q('#pbFrom').value; def.end = q('#pbTo').value; monthAnchor = null; sync(); }
    else if (t.name === 'pbBal') { def.balance = t.value; sync(); }
    else if (t.id === 'pbTogether') { def.together = t.checked; sync(); }
  };
  m.onclick = (e) => {
    const g = e.target.closest('#pbGroups .chip');
    if (g) { def.books = g.dataset.g === 'none' ? [] : P.GROUPS[g.dataset.g][1].slice(); def.ranges = []; sync(); return; }
    const l = e.target.closest('#pbLen .chip');
    if (l) { def.amount = +l.dataset.n; def.unit = l.dataset.u; sync(); return; }
    const mo = e.target.closest('#pbMonths .chip');
    if (mo) {
      const i = +mo.dataset.m;
      if (monthAnchor !== null && i !== monthAnchor) {
        const a = Math.min(i, monthAnchor); const b = Math.max(i, monthAnchor);
        def.start = ymd(MONTHS[a]); def.end = ymd(monthEnd(MONTHS[b])); monthAnchor = null;
      } else { def.start = ymd(MONTHS[i]); def.end = ymd(monthEnd(MONTHS[i])); monthAnchor = i; }
      if (def.start < todayStr()) def.start = todayStr(); // the current month: start from today
      sync(); return;
    }
    if (e.target.closest('[data-start-clear]')) { def.start = ''; sync(); return; }
    if (e.target.closest('[data-range-add]')) {
      const b = +q('#pbRBook').value; const max = P.CHAPTERS[b - 1];
      let from = Math.min(Math.max(parseInt(q('#pbRFrom').value, 10) || 1, 1), max); let to = Math.min(Math.max(parseInt(q('#pbRTo').value, 10) || from, 1), max);
      if (to < from) [from, to] = [to, from];
      def.ranges.push({ book: b, from, to }); sync(); return;
    }
    const rd = e.target.closest('[data-range-del]');
    if (rd) { def.ranges.splice(+rd.dataset.rangeDel, 1); sync(); return; }
    if (e.target.closest('[data-close]')) { closeModal(); return; }
    const save = e.target.closest('[data-save]'); const saveStart = e.target.closest('[data-save-start]');
    if (save || saveStart) {
      if (problem()) { summary(); return; }
      def.name = q('#pbName').value.trim() || autoName();
      const list = customPlans(); const i = list.findIndex((x) => x.id === def.id);
      if (i >= 0) list[i] = def; else list.push(def);
      saveSoon(); closeModal();
      if (saveStart) startPlan({ id: def.id, custom: JSON.parse(JSON.stringify(def)), start: planStartDate(def), done: {} });
      else renderPlans();
    }
  };
  sync();
}
/** The date a custom plan begins when the reader starts it now. */
function planStartDate(def) {
  if (def.schedule === 'dates' && def.start) return def.start;
  return def.start && def.start >= todayStr() ? def.start : todayStr();
}
function rangeLabel(r) {
  const n = window.Plans.CHAPTERS[r.book - 1];
  if (r.from === 1 && r.to === n) return C.bookName(r.book);
  return `${C.bookName(r.book)} ${r.from}${r.to !== r.from ? '–' + r.to : ''}`;
}
/** Short description of what a custom plan reads. */
function describeSelection(def) {
  const ranges = def.ranges || [];
  if (!ranges.length) return describeBooks(def.books);
  const parts = [...(def.books.length ? [describeBooks(def.books)] : []), ...ranges.map(rangeLabel)];
  if (parts.length <= 3) return parts.join(', ');
  return `${window.Plans.planChapters(def).length} chapters`;
}
/** Short description of when a custom plan runs. */
function describeWhen(def) {
  if (def.schedule === 'dates' && def.start && def.end) {
    const s = new Date(def.start + 'T12:00:00'); const e = new Date(def.end + 'T12:00:00');
    const wholeMonths = s.getDate() === 1 || def.start === todayStr();
    const endsMonth = new Date(e.getFullYear(), e.getMonth() + 1, 0).getDate() === e.getDate();
    if (wholeMonths && endsMonth) {
      const mo = (d, y) => d.toLocaleDateString(undefined, y ? { month: 'long', year: 'numeric' } : { month: 'long' });
      if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) return mo(s, true);
      return `${mo(s, s.getFullYear() !== e.getFullYear())}–${mo(e, true)}`;
    }
    const f = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${f(s)} – ${f(e)}`;
  }
  return describeLength(def);
}
function groupReadings(list) {
  const groups = [];
  for (const r of list) {
    const g = groups[groups.length - 1];
    if (g && g.book === r.book && g.to === r.chapter - 1) g.to = r.chapter;
    else groups.push({ book: r.book, from: r.chapter, to: r.chapter });
  }
  return groups.map((g) => ({ ...g, label: `${C.bookName(g.book)} ${g.from}${g.to !== g.from ? '–' + g.to : ''}` }));
}

// ---------------------------------------------------------------- right panels
// ---------------------------------------------------------------- daily devotional
async function ensureDevotional() {
  if (!S.devo) {
    try { S.devo = JSON.parse(await lamp.loadResource('devotional')); } catch (e) { S.devo = { days: {}, months: {} }; }
    S.devo.dates = Object.keys(S.devo.days).sort();
  }
  return S.devo;
}
function devoRead() { return (S.user.devoRead = S.user.devoRead || {}); }
function longDate(d) { return new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
function addDays(d, n) { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; }
/** The date to show: the chosen one, else today, else the nearest day the devotional covers. */
function devoShownDate() {
  const dates = S.devo.dates; const today = todayStr();
  if (S.devoDate && S.devo.days[S.devoDate]) return S.devoDate;
  if (S.devo.days[today]) return today;
  return today < dates[0] ? dates[0] : dates[dates.length - 1];
}
/** {book, chapter, verse, verseEnd} for a passage such as "Luke 17:11-19" or "Isaiah 52:13-53:3". */
function devoRef(text) {
  const r = C.parseRefs(text)[0];
  if (r) return r;
  const m = String(text).match(/^(.+?)\s+(\d+):(\d+)/);
  const b = m && C.bookNumber(m[1]);
  return b ? { book: b, chapter: +m[2], verse: +m[3], verseEnd: null } : null;
}
function devoRefLink(text, label) {
  const r = devoRef(text);
  if (!r) return esc(label || text);
  return `<a class="ref" data-ref="${r.book}.${r.chapter}.${r.verse || ''}${r.verseEnd ? '-' + r.verseEnd : ''}">${esc(label || text)}</a>`;
}
function devoHtml(date, big) {
  const d = S.devo.days[date]; const mon = S.devo.months[date.slice(0, 7)] || {};
  return `<div class="devo-text${big ? ' big' : ''}">
    <div class="devo-month">${esc(mon.name || '')}${mon.theme ? ' · ' + esc(mon.theme) : ''}</div>
    <h2 class="devo-title">${esc(d.t)}</h2>
    <div class="devo-read"><b>Read:</b> ${devoRefLink(d.read)}</div>
    <blockquote class="devo-key">“${esc(d.key)}” <span class="devo-keyref">(${devoRefLink(d.keyRef)})</span></blockquote>
    ${d.body.map((p) => `<p>${linkify(p)}</p>`).join('')}
    <div class="devo-sec"><div class="devo-lbl">Prayer</div><p>${linkify(d.prayer)}</p></div>
    <div class="devo-sec act"><div class="devo-lbl">For today</div><p>${linkify(d.act)}</p></div>
  </div>`;
}
async function renderToday() {
  const el = $('#side-today');
  await ensureDevotional();
  const dates = S.devo.dates;
  if (!dates.length) { el.innerHTML = '<div class="placeholder">The daily devotional is not installed.</div>'; return; }
  const date = devoShownDate(); const today = todayStr();
  const i = dates.indexOf(date);
  const first = dates[0]; const last = dates[dates.length - 1];
  const read = devoRead();
  const nRead = dates.filter((x) => read[x]).length;
  const year = first.slice(0, 4) === last.slice(0, 4) ? first.slice(0, 4) : `${first.slice(0, 4)}–${last.slice(0, 4)}`;
  let note = '';
  if (date !== today && !S.devo.days[today]) {
    note = today < first ? `<div class="plan-note">The ${year} devotional begins on ${esc(longDate(first))}. Here is a preview — you can read ahead.</div>`
      : `<div class="plan-note">The ${year} devotional finished on ${esc(longDate(last))}. You can still read any day.</div>`;
  }
  el.innerHTML = `<div class="devo">
    <div class="devo-nav">
      <button class="btn icon" data-devo-step="-1" ${i <= 0 ? 'disabled' : ''} title="Previous day">&#x2039;</button>
      <div class="devo-date"><div>${esc(longDate(date))}</div>${date === today ? '<span class="devo-badge">Today</span>' : ''}</div>
      <button class="btn icon" data-devo-step="1" ${i >= dates.length - 1 ? 'disabled' : ''} title="Next day">&#x203A;</button>
    </div>
    <div class="form-row devo-tools">
      <input type="date" class="inp" id="devoPick" min="${first}" max="${last}" value="${date}" title="Choose a day">
      ${date !== today && S.devo.days[today] ? '<button class="btn" data-devo-today>Today</button>' : ''}
    </div>
    ${note}
    ${devoHtml(date)}
    <div class="devo-foot">
      <label class="devo-done"><input type="checkbox" data-devo-done ${read[date] ? 'checked' : ''}> ${date === today ? "I have read today's devotional" : 'I have read this devotional'}</label>
      <div class="form-row"><button class="btn" data-devo-copy>Copy</button>${MOBILE && matchMedia('(max-width: 820px)').matches ? '' : '<button class="btn" data-devo-big>Large view</button>'}</div>
      <div class="small muted">${nRead} of ${dates.length} days read in ${year}</div>
    </div>
  </div>`;
  $('#devoPick').onchange = (e) => { if (S.devo.days[e.target.value]) { S.devoDate = e.target.value; renderToday(); el.scrollTop = 0; } };
}
function devoPlain(date) {
  const d = S.devo.days[date]; const mon = S.devo.months[date.slice(0, 7)] || {};
  return [`${longDate(date)} — ${mon.theme || ''}`, d.t, '', `Read: ${d.read}`, `Key verse: “${d.key}” (${d.keyRef})`, '', ...d.body.flatMap((p) => [p, '']),
    `Prayer: ${d.prayer}`, '', `For today: ${d.act}`, '', '— Nerot Daily Devotional'].join('\n');
}
function showDevoBig(date) {
  const m = openModal(longDate(date), `<div class="devo-modal">${devoHtml(date, true)}</div>`,
    '<button class="btn" data-devo-copy>Copy</button><span class="spacer"></span><button class="btn primary" data-x>Close</button>', { width: 'min(760px, 94vw)' });
  m.onclick = (e) => {
    if (e.target.closest('[data-x]')) closeModal();
    if (e.target.closest('a.ref')) closeModal();
    if (e.target.closest('[data-devo-copy]')) copyDevo(date);
  };
}
async function copyDevo(date) {
  try { await navigator.clipboard.writeText(devoPlain(date)); status('Devotional copied'); } catch (e) { status('Could not copy', true); }
}
function devoClick(e) {
  const step = e.target.closest('[data-devo-step]');
  if (step) { const ds = S.devo.dates; const i = ds.indexOf(devoShownDate()) + +step.dataset.devoStep; if (ds[i]) { S.devoDate = ds[i]; renderToday(); $('#side-today').scrollTop = 0; } return true; }
  if (e.target.closest('[data-devo-today]')) { S.devoDate = null; renderToday(); $('#side-today').scrollTop = 0; return true; }
  const done = e.target.closest('[data-devo-done]');
  if (done) { const d = devoShownDate(); if (done.checked) devoRead()[d] = Date.now(); else delete devoRead()[d]; saveSoon(); renderToday(); return true; }
  if (e.target.closest('[data-devo-copy]')) { copyDevo(devoShownDate()); return true; }
  if (e.target.closest('[data-devo-big]')) { showDevoBig(devoShownDate()); return true; }
  return false;
}
/** Whether to open on today's devotional: the setting is on, there is one for today and it is not yet marked read. */
/** When the date changes while Nerot is open or in the background, move the devotional on to the new day.
 *  On returning to the app (resume or focus) it also opens today's devotional if it has not been read yet. */
async function devoCheckNewDay(resumed) {
  const t = todayStr();
  if (!S.devoDay || t === S.devoDay) return;
  S.devoDay = t; S.devoDate = null;
  if (resumed && await devoForToday()) { setTab('side', 'today'); document.dispatchEvent(new Event('nerot-devo-today')); }
  else if (S.settings.sideTab === 'today') renderToday();
}
async function devoForToday() {
  if (!S.settings.devoOnStart) return false;
  await ensureDevotional();
  const t = todayStr();
  return !!(S.devo.days[t] && !devoRead()[t]);
}

function updatePanels() {
  const tab = S.settings.topTab;
  if (tab === 'commentary') renderCommentary();
  else if (tab === 'xref') renderXrefs();
  else if (tab === 'mynotes') renderMyNotes();
}
const CMT_ORDER = ['mhc', 'gill', 'clarke', 'barnes', 'jfb', 'kd', 'calvin', 'geneva', 'maclaren', 'kretzmann', 'scofield', 'gaebelein', 'fbmeyer'];
const CMT_SHORT = { mhc: 'Matthew Henry', gill: 'John Gill', clarke: 'Adam Clarke', jfb: 'Jamieson-Fausset-Brown', kd: 'Keil & Delitzsch', calvin: 'John Calvin', scofield: 'Scofield', gaebelein: 'Gaebelein', fbmeyer: 'F. B. Meyer', barnes: 'Albert Barnes', geneva: 'Geneva Notes', maclaren: 'Alexander MacLaren', kretzmann: 'Paul Kretzmann' };
const TSK_ID = 'tsk';
/** The row(s) of commentary tabs, e-Sword style: every commentary visible at once, plus the TSK cross-references. */
function commentaryTabs(list, id, book) {
  const tab = (cid, label, title, has) => `<button class="cmt-tab${cid === id ? ' on' : ''}${has ? '' : ' none'}" data-cmt="${esc(cid)}" title="${esc(title)}">${esc(label)}</button>`;
  return `<div class="cmt-tabs">${list.map((c) => tab(c.id, CMT_SHORT[c.id] || c.abbr || c.name, `${c.name}${c.author ? ' — ' + c.author : ''}${c.bookList && !c.bookList.includes(book) ? ` (nothing on ${C.bookName(book)})` : ''}`, !c.bookList || c.bookList.includes(book))).join('')}${tab(TSK_ID, 'TSK Cross References', 'Treasury of Scripture Knowledge — cross-references for each word or phrase of the verse', true)}</div>`;
}
function commentaryList() {
  return S.modules.commentaries.slice().sort((x, y) => {
    const i = CMT_ORDER.indexOf(x.id); const j = CMT_ORDER.indexOf(y.id);
    return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || x.name.localeCompare(y.name);
  });
}
let cmtRendered = '';
async function renderCommentary(force) {
  const el = $('#top-commentary');
  const list = commentaryList();
  if (!list.length) { el.innerHTML = '<div class="placeholder">No commentaries installed.</div>'; return; }
  if (S.settings.commentary !== TSK_ID && !list.find((c) => c.id === S.settings.commentary)) S.settings.commentary = list[0].id;
  const id = S.settings.commentary;
  const meta = list.find((c) => c.id === id);
  const { book, chapter, verse } = S.loc;
  if (id === TSK_ID) { await renderTskCommentary(el, list); return; }
  const sig = `${id}|${book}|${chapter}`;
  if (!force && cmtRendered === sig && el.querySelector('.cmt')) { markCommentaryVerse(el, verse); return; }
  const chs = await ensureCommentary(id, book);
  if (S.settings.commentary !== id || S.loc.book !== book || S.loc.chapter !== chapter) return; // moved on meanwhile
  const entries = (chs && chs[chapter]) || null;
  const tools = commentaryTabs(list, id, book);
  cmtRendered = sig;
  if (!entries || !entries.length) {
    const has = list.filter((c) => c.id !== id && c.bookList && c.bookList.includes(book));
    el.innerHTML = tools + `<div class="placeholder">${esc(meta.name)} has no comments on ${esc(C.bookName(book))} ${chapter}.${has.length ? `<br>Try: ${has.map((c) => `<a class="link" data-cmt="${esc(c.id)}">${esc(c.name)}</a>`).join(', ')}` : ''}</div>`;
  } else {
    el.innerHTML = tools + `<div class="cmt"><div class="cmt-title">${esc(meta.name)} <span class="muted small">${esc(meta.author || '')}</span></div>${entries.map(([sv, ev, text]) => {
      const head = sv === 0 ? 'Introduction' : `<a class="link" data-go="${book}.${chapter}.${sv}">${esc(C.bookName(book))} ${chapter}:${sv}${ev ? '–' + ev : ''}</a>`;
      return `<div data-sv="${sv}" data-ev="${ev || ''}"><h3>${head}</h3>${richParagraphs(text)}</div>`;
    }).join('')}</div>`;
    markCommentaryVerse(el, verse, true);
  }
}
/** TSK shown inside the commentary panel, like e-Sword: "keyword: ref, ref, ref" for the selected verse. */
async function renderTskCommentary(el, list) {
  const x = await ensureXrefs();
  const { book, chapter, verse } = S.loc;
  if (S.settings.commentary !== TSK_ID) return;
  cmtRendered = `${TSK_ID}|${book}|${chapter}|${verse}`;
  const entries = x[key(book, chapter, verse)] || [];
  const link = (r) => {
    const [b, c, vs] = r.split('.'); const [v1, v2] = (vs || '').split('-').map(Number);
    return `<a class="ref" data-ref="${b}.${c}.${v1 || ''}${v2 ? '-' + v2 : ''}">${esc(refLabel({ book: +b, chapter: +c, verse: v1 || null, verseEnd: v2 || null }, true))}</a>`;
  };
  el.innerHTML = commentaryTabs(list, TSK_ID, book) + `<div class="cmt tsk"><div class="tsk-head">${esc(C.bookName(book))} ${chapter}:${verse}</div>${entries.length
    ? entries.map(([kw, refs]) => `<p>${kw ? `<b>${esc(kw)}:</b> ` : ''}${refs.split(';').map(link).join('; ')}</p>`).join('')
    : '<div class="placeholder">No cross-references for this verse.</div>'}<div class="muted small" style="margin-top:10px">Treasury of Scripture Knowledge (public domain). Point at a reference to read it; click to go there.</div></div>`;
  el.scrollTop = 0;
}
function markCommentaryVerse(el, verse, initial) {
  const secs = $$('.cmt [data-sv]', el);
  if (!secs.length) return;
  let cur = null;
  for (const d of secs) {
    const sv = +d.dataset.sv; const ev = +d.dataset.ev || sv;
    if (sv > 0 && sv <= verse && verse <= ev) { cur = d; break; }
  }
  if (!cur) for (const d of secs) if (+d.dataset.sv <= verse && +d.dataset.sv > 0) cur = d;
  secs.forEach((d) => d.classList.toggle('cur-sec', d === cur));
  if (cur && (+cur.dataset.sv > 1 || !initial)) el.scrollTop = cur.offsetTop - el.offsetTop - 8;
  else if (initial) el.scrollTop = 0;
}
// commentary text: blank-line paragraphs, "## " headings, *italic*
function richParagraphs(text) {
  return String(text).split(/\n{2,}/).map((p) => {
    p = p.trim();
    if (p.startsWith('## ')) return `<h4>${esc(p.slice(3))}</h4>`;
    return `<p>${linkify(p).replace(/\n/g, '<br>').replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/\*([^*<>\n]{1,400}?)\*/g, '<em>$1</em>')}</p>`;
  }).join('');
}
async function renderXrefs() {
  const el = $('#top-xref');
  const x = await ensureXrefs();
  const { book, chapter, verse } = S.loc;
  const mod = S.bibles[S.settings.bible];
  const entries = x[key(book, chapter, verse)] || [];
  const head = `<div class="verse-quote"><b>${esc(refLabel(S.loc))}</b> ${esc(plain(verseText(mod, book, chapter, verse)))}</div>`;
  if (!entries.length) { el.innerHTML = head + '<div class="placeholder">No cross-references for this verse.<br><span class="small">Source: Treasury of Scripture Knowledge</span></div>'; return; }
  el.innerHTML = head + entries.map(([kw, refs]) => `<div class="xref-group">${kw ? `<div class="kw">${esc(kw)}</div>` : ''}${refs.split(';').map((r) => {
    const [b, c, vs] = r.split('.');
    const [v1, v2] = (vs || '').split('-').map(Number);
    let txt = '';
    if (v1) { const parts = []; for (let v = v1; v <= (v2 || v1) && v < v1 + 3; v++) parts.push(plain(verseText(mod, +b, +c, v))); txt = parts.join(' '); if (v2 && v2 > v1 + 2) txt += ' …'; }
    return `<div class="xref"><a class="ref" data-ref="${b}.${c}.${v1 || ''}${v2 ? '-' + v2 : ''}">${esc(refLabel({ book: +b, chapter: +c, verse: v1 || null, verseEnd: v2 || null }, true))}</a> <span class="t">${esc(txt)}</span></div>`;
  }).join('')}</div>`).join('') + '<div class="muted small" style="margin-top:10px">Source: Treasury of Scripture Knowledge (public domain)</div>';
}
let noteKey = null;
function renderMyNotes() {
  const el = $('#top-mynotes');
  const { book, chapter, verse } = S.loc;
  const mode = el.dataset.mode || 'verse';
  noteKey = mode === 'chapter' ? `${book}.${chapter}.0` : key(book, chapter, verse);
  const n = S.user.notes[noteKey];
  const mod = S.bibles[S.settings.bible];
  el.innerHTML = `<div class="panel-tools">
      <select class="inp" id="noteMode"><option value="verse">Verse note — ${esc(refLabel(S.loc, true))}</option><option value="chapter">Chapter note — ${esc(C.bookName(book))} ${chapter}</option></select>
      <span class="spacer"></span><span class="muted small" id="noteSaved">${n && n.updated ? 'Saved ' + new Date(n.updated).toLocaleString() : ''}</span></div>
    ${mode === 'verse' ? `<div class="verse-quote">${esc(plain(verseText(mod, book, chapter, verse)))}</div>` : ''}
    <div class="note-tools">
      <button data-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button><button data-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button><button data-cmd="underline" title="Underline (Ctrl+U)"><u>U</u></button>
      <button data-cmd="insertUnorderedList" title="Bullet list">&#x2022; List</button><button data-cmd="insertOrderedList" title="Numbered list">1. List</button>
      <button data-cmd="hiliteColor" data-val="#ffe58a" title="Highlight">&#x1F58D;</button><button data-cmd="removeFormat" title="Clear formatting">&#x2715;</button>
      <button data-cmd="insertref" title="Insert the current reference">+ Ref</button>
    </div>
    <div class="note-editor" id="noteEditor" contenteditable="true" spellcheck="true" data-placeholder="Write your thoughts, sermon notes or prayers here… (saved automatically)">${n ? sanitizeNote(n.html) : ''}</div>
    <div class="muted small" style="margin-top:6px">Tip: references you type like “Rom 8:28” become links when the note is shown in the Notes list.</div>`;
  $('#noteMode').value = mode;
  $('#noteMode').onchange = (e) => { el.dataset.mode = e.target.value; renderMyNotes(); };
  const ed = $('#noteEditor');
  const k = noteKey;
  ed.oninput = () => {
    const html = ed.innerHTML.trim();
    if (!htmlToText(html).trim() && !/<img/.test(html)) delete S.user.notes[k];
    else S.user.notes[k] = { html, updated: Date.now() };
    $('#noteSaved').textContent = 'Saving…';
    saveSoon();
    clearTimeout(ed._t);
    ed._t = setTimeout(() => { $('#noteSaved').textContent = 'Saved'; refreshMarks(); if (!$('#side-notes').classList.contains('hidden')) renderNotesList(); }, 700);
  };
  el.querySelector('.note-tools').onmousedown = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    e.preventDefault();
    ed.focus();
    if (b.dataset.cmd === 'insertref') document.execCommand('insertText', false, ` ${refLabel({ ...S.loc, verseEnd: S.selEnd })} `);
    else document.execCommand(b.dataset.cmd, false, b.dataset.val || null);
    ed.oninput();
  };
}
function sanitizeNote(html) {
  const d = document.createElement('div'); d.innerHTML = html;
  d.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach((n) => n.remove());
  d.querySelectorAll('*').forEach((n) => { for (const a of Array.from(n.attributes)) if (/^on/i.test(a.name) || (a.name === 'href' && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name); });
  return d.innerHTML;
}
function refreshMarks() {
  $$('#bibleText [data-v]').forEach((row) => {
    const k = key(S.loc.book, S.loc.chapter, +row.dataset.v);
    const old = row.querySelector('.marks'); if (old) old.remove();
    const html = verseMarks(k);
    if (html) (row.querySelector('td.vcol') || row).insertAdjacentHTML('beforeend', html);
  });
}

// ---------------------------------------------------------------- Strong's & dictionary
async function showStrongs(num) {
  setTab('bottom', 'strongs');
  const el = $('#bottom-strongs');
  const d = await ensureStrongs();
  const e = d[num];
  if (!e) { el.innerHTML = `<div class="placeholder">No lexicon entry for ${esc(num)}.</div>`; return; }
  const lang = num[0] === 'H' ? 'Hebrew' : 'Greek';
  const dir = num[0] === 'H' ? 'rtl' : 'ltr';
  const link = (s) => esc(s).replace(/\b([HG]\d{1,5})\b/g, '<a class="link" data-strong="$1">$1</a>');
  el.innerHTML = `<div class="lex"><div class="panel-tools"><span class="num">${esc(num)}</span><span class="muted small">${lang}</span><span class="spacer"></span><button class="btn" data-strong-search="${esc(num)}">Find all occurrences</button></div>
    <h2 dir="${dir}">${esc(e.l)}</h2><div class="muted">${esc(e.x)}${e.p ? ' · ' + esc(e.p) : ''}</div>
    <dl>${e.s ? `<dt>Definition</dt><dd>${link(e.s)}</dd>` : ''}${e.k ? `<dt>KJV usage</dt><dd>${link(e.k)}</dd>` : ''}${e.d ? `<dt>Derivation</dt><dd>${link(e.d)}</dd>` : ''}</dl>
    <div class="muted small">Strong's Exhaustive Concordance (public domain). Strong's numbers are tagged in the KJV.</div></div>`;
}
async function renderDictionary(term) {
  const el = $('#bottom-dictionary');
  await ensureDictionary();
  if (!el.dataset.ready) {
    el.innerHTML = `<div class="form-row"><input class="inp grow" id="dictQ" placeholder="Look up a word, person or place…"></div><div class="dict-layout"><div class="dict-list" id="dictList"></div><div class="dict-body" id="dictBody"><div class="placeholder">Search for a topic, or double-click any word in the Bible text.<br><span class="small">Easton's (1897) and Smith's (1863) Bible Dictionaries</span></div></div></div>`;
    el.dataset.ready = '1';
    $('#dictQ').oninput = () => drawDictList($('#dictQ').value);
    $('#dictList').onclick = (e) => { const d = e.target.closest('[data-entry]'); if (d) showDictEntry(d.dataset.entry); };
    drawDictList('');
  }
  if (term) {
    const name = findDictEntry(term);
    $('#dictQ').value = name || term;
    drawDictList(name || term);
    if (name) showDictEntry(name);
  }
}
function findDictEntry(term) {
  const t = term.toLowerCase().trim();
  return S.dictLower.get(t) || S.dictLower.get(t.replace(/'s$/, '')) || S.dictLower.get(t.replace(/(es|s)$/, '')) || S.dictLower.get(t.replace(/eth$/, '')) || null;
}
function drawDictList(q) {
  q = q.toLowerCase().trim();
  const names = q ? S.dictNames.filter((n) => n.toLowerCase().startsWith(q)).concat(S.dictNames.filter((n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q))) : S.dictNames;
  const cur = $('#dictBody').dataset.cur;
  $('#dictList').innerHTML = names.slice(0, 400).map((n) => `<div data-entry="${esc(n)}" class="${n === cur ? 'cur' : ''}">${esc(n)}</div>`).join('') || '<div class="muted">No matches</div>';
}
function showDictEntry(name) {
  const defs = S.dictionary.entries[name]; if (!defs) return;
  const body = $('#dictBody');
  body.dataset.cur = name;
  body.innerHTML = `<h2>${esc(name)}</h2>` + defs.map(([src, t]) => `<div class="src">${esc(S.dictionary.sources[src] || src)}</div>${paragraphs(t).replace(/See (?:also )?([A-Z][A-Za-z\- ]{1,40})(?=[.;,)]|$)/g, (m, n) => S.dictionary.entries[n.trim()] ? `See <a class="link" data-entry-link="${esc(n.trim())}">${esc(n)}</a>` : m)}`).join('');
  body.scrollTop = 0;
  $$('#dictList [data-entry]').forEach((d) => d.classList.toggle('cur', d.dataset.entry === name));
}

// ---------------------------------------------------------------- tabs & layout
function setTab(area, tab) {
  const navId = { side: '#sideTabs', top: '#topTabs', bottom: '#bottomTabs' }[area];
  $$(navId + ' button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const prefix = area === 'side' ? 'side' : area;
  $$(navId + ' button').forEach((b) => $('#' + prefix + '-' + b.dataset.tab).classList.toggle('hidden', b.dataset.tab !== tab));
  S.settings[area + 'Tab'] = tab;
  saveSoon();
  if (area === 'side') {
    if (tab === 'books') renderBooks();
    if (tab === 'search') { renderSearchPanel(); setTimeout(() => $('#sq') && $('#sq').focus(), 0); }
    if (tab === 'bookmarks') renderBookmarks();
    if (tab === 'notes') renderNotesList();
    if (tab === 'plans') renderPlans();
    if (tab === 'today') renderToday();
  } else if (area === 'top') updatePanels();
  else if (area === 'bottom' && tab === 'dictionary') renderDictionary();
  else if (area === 'bottom' && tab === 'strongs' && !$('#bottom-strongs').innerHTML) {
    $('#bottom-strongs').innerHTML = `<div class="placeholder">Turn on <b>Strong's</b> ${MOBILE ? '(More menu)' : 'in the toolbar'} and ${MOBILE ? 'tap' : 'click'} a number, or ${MOBILE ? 'tap' : 'click'} any word in the KJV, to see the Hebrew or Greek word behind it.</div>`;
  }
}
function applySettings() {
  const s = S.settings;
  document.body.className = 'theme-' + s.theme;
  lamp.setTheme(s.theme);
  const r = document.documentElement.style;
  r.setProperty('--text-size', s.fontSize + 'px');
  r.setProperty('--line', s.lineHeight);
  r.setProperty('--font-text', `${s.font.includes(' ') ? `"${s.font}"` : s.font}, Georgia, serif`);
  $('#sidebar').style.width = s.sidebarW + 'px';
  $('#rightPane').style.width = s.rightW + 'px';
  $('#bottomPanel').style.height = s.bottomH + 'px';
  $('#btnTheme').innerHTML = s.theme === 'dark' ? '&#x2600;' : '&#x263E;';
}
function initSplitters() {
  $$('.splitter').forEach((sp) => {
    sp.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const kind = sp.dataset.split;
      const start = { x: e.clientX, y: e.clientY, side: S.settings.sidebarW, right: S.settings.rightW, bottom: S.settings.bottomH };
      const move = (ev) => {
        if (kind === 'sidebar') S.settings.sidebarW = Math.max(180, Math.min(520, start.side + ev.clientX - start.x));
        if (kind === 'right') S.settings.rightW = Math.max(260, Math.min(900, start.right - (ev.clientX - start.x)));
        if (kind === 'top') S.settings.bottomH = Math.max(100, Math.min(window.innerHeight - 260, start.bottom - (ev.clientY - start.y)));
        applySettings();
      };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); saveSoon(); };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  });
}

// ---------------------------------------------------------------- tooltip
let ttTimer;
function showTooltip(target, html) {
  const tt = $('#tooltip');
  tt.innerHTML = html;
  tt.classList.remove('hidden');
  const r = target.getBoundingClientRect();
  const w = tt.offsetWidth; const h = tt.offsetHeight;
  let x = Math.min(window.innerWidth - w - 10, Math.max(10, r.left));
  let y = r.bottom + 6;
  if (y + h > window.innerHeight - 10) y = r.top - h - 6;
  tt.style.left = x + 'px'; tt.style.top = Math.max(6, y) + 'px';
}
function hideTooltip() { clearTimeout(ttTimer); $('#tooltip').classList.add('hidden'); }
function refTooltipHtml(r) {
  const mod = S.bibles[S.settings.bible];
  const vs = [];
  if (r.verse) for (let v = r.verse; v <= (r.verseEnd || r.verse) && v < r.verse + 6; v++) vs.push(`<sup>${v}</sup> ${esc(plain(verseText(mod, r.book, r.chapter, v)))}`);
  else for (let v = 1; v <= 3; v++) vs.push(`<sup>${v}</sup> ${esc(plain(verseText(mod, r.book, r.chapter, v)))}`);
  return `<div class="tt-ref">${esc(refLabel(r))} <span class="muted small">${esc(bibleMeta(S.settings.bible).abbr)}</span></div><div class="tt-text">${vs.join(' ')}${(r.verseEnd && r.verseEnd >= r.verse + 6) || !r.verse ? ' …' : ''}</div>`;
}

// ---------------------------------------------------------------- context menu
function showContextMenu(x, y, v) {
  if (!(v >= S.loc.verse && v <= (S.selEnd || S.loc.verse))) selectVerse(v);
  const k = key(S.loc.book, S.loc.chapter, S.loc.verse);
  const bm = S.user.bookmarks.some((b) => b.ref === k);
  const label = refLabel({ ...S.loc, verseEnd: S.selEnd }, true);
  const m = $('#ctxmenu');
  m.innerHTML = `<div class="hdr">${esc(label)}</div>
    <div class="colors">Highlight ${Object.entries(HL_COLORS).map(([n, c]) => `<span class="swatch" data-hl="${n}" title="${n}" style="background:${c}"></span>`).join('')}<span class="mi" data-hl="" style="padding:2px 6px" title="Remove highlight">&#x2715;</span></div>
    <div class="sep"></div>
    <div class="mi" data-cm="copy">&#x2398; Copy with reference</div>
    <div class="mi" data-cm="copy-plain">Copy text only</div>
    <div class="mi" data-cm="copy-all">Copy in all parallel translations</div>
    <div class="sep"></div>
    <div class="mi" data-cm="bookmark">${bm ? '&#x2715; Remove bookmark' : '&#x1F516; Bookmark'}</div>
    <div class="mi" data-cm="note">&#x270E; ${S.user.notes[k] ? 'Edit' : 'Add'} note</div>
    <div class="mi" data-cm="compare">&#x2261; Compare translations</div>
    <div class="mi" data-cm="xref">&#x21C4; Cross-references</div>
    <div class="mi" data-cm="commentary">&#x1F4D6; Commentary</div>`;
  m.classList.remove('hidden');
  m.style.left = Math.min(x, window.innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(y, window.innerHeight - m.offsetHeight - 8) + 'px';
}
function hideMenus() { $('#ctxmenu').classList.add('hidden'); $('#popover').classList.add('hidden'); }
function selectedVerses() {
  const out = []; const end = S.selEnd || S.loc.verse;
  for (let v = S.loc.verse; v <= end; v++) out.push(v);
  return out;
}
async function copyVerses(mode) {
  const { book, chapter } = S.loc;
  const vs = selectedVerses();
  const label = refLabel({ book, chapter, verse: vs[0], verseEnd: vs.length > 1 ? vs[vs.length - 1] : null });
  let text;
  if (mode === 'all') {
    const ids = S.settings.parallel.filter((id) => bibleMeta(id));
    const mods = await Promise.all(ids.map(ensureBible));
    text = label + '\n\n' + ids.map((id, i) => `${bibleMeta(id).abbr}: ${vs.map((v) => (vs.length > 1 ? v + ' ' : '') + plain(verseText(mods[i], book, chapter, v))).join(' ')}`).join('\n\n');
  } else {
    const mod = await ensureBible(S.settings.bible);
    const body = vs.map((v) => (vs.length > 1 ? v + ' ' : '') + plain(verseText(mod, book, chapter, v))).join(' ');
    text = mode === 'plain' ? body : `“${body}” — ${label} (${bibleMeta(S.settings.bible).abbr})`;
  }
  await navigator.clipboard.writeText(text);
  status(`Copied ${label}`);
}
function toggleBookmark() {
  const k = key(S.loc.book, S.loc.chapter, S.loc.verse);
  const i = S.user.bookmarks.findIndex((b) => b.ref === k);
  if (i >= 0) { S.user.bookmarks.splice(i, 1); status('Bookmark removed'); } else { S.user.bookmarks.push({ ref: k, added: Date.now() }); status('Bookmarked ' + refLabel(S.loc)); }
  saveSoon(); refreshMarks();
  if (!$('#side-bookmarks').classList.contains('hidden')) renderBookmarks();
}
function setHighlight(color) {
  for (const v of selectedVerses()) {
    const k = key(S.loc.book, S.loc.chapter, v);
    if (color) S.user.highlights[k] = color; else delete S.user.highlights[k];
    const row = $(`#bibleText [data-v="${v}"]`);
    if (row) { row.className = row.className.replace(/\bhl-\w+/g, '').trim(); if (color) row.classList.add('hl-' + color); }
  }
  saveSoon();
  if (!$('#side-bookmarks').classList.contains('hidden')) renderBookmarks();
}

// ---------------------------------------------------------------- modals
function openModal(title, body, foot, opts = {}) {
  const m = $('#modal');
  m.style.width = opts.width || '';
  m.onchange = null;
  m.innerHTML = `<div class="m-head"><h2>${title}</h2><button class="m-close" title="Close">&#x2715;</button></div><div class="m-body">${body}</div>${foot ? `<div class="m-foot">${foot}</div>` : ''}`;
  $('#modalBack').classList.remove('hidden');
  m.querySelector('.m-close').onclick = closeModal;
  return m;
}
function closeModal() { $('#modalBack').classList.add('hidden'); $('#modal').innerHTML = ''; }

async function showCompare() {
  const { book, chapter, verse } = S.loc;
  const vs = selectedVerses();
  const list = visibleBibles();
  const mods = await Promise.all(list.map((m) => ensureBible(m.id)));
  const label = refLabel({ book, chapter, verse, verseEnd: S.selEnd });
  const rows = list.map((m, i) => {
    const t = vs.map((v) => (vs.length > 1 ? `<sup>${v}</sup> ` : '') + formatVerse(verseText(mods[i], book, chapter, v), { strongs: false })).join(' ');
    return `<div class="compare-row"><div class="ab" title="${esc(m.name)}">${esc(m.abbr)}</div><div class="t">${plain(t).trim() ? t : '<span class="muted">—</span>'}</div><button class="cp" data-copy-mod="${esc(m.id)}" title="Copy">&#x2398;</button></div>`;
  }).join('');
  const modal = openModal(`Compare — ${esc(label)}`, rows, '<button class="btn" data-close>Close</button>', { width: 'min(860px, 94vw)' });
  modal.onclick = async (e) => {
    if (e.target.closest('[data-close]')) closeModal();
    const cp = e.target.closest('[data-copy-mod]');
    if (cp) {
      const mod = S.bibles[cp.dataset.copyMod];
      await navigator.clipboard.writeText(`“${vs.map((v) => plain(verseText(mod, book, chapter, v))).join(' ')}” — ${label} (${bibleMeta(cp.dataset.copyMod).abbr})`);
      status('Copied');
    }
  };
}

function showParallelChooser() {
  const list = visibleBibles();
  const sel = S.settings.parallel;
  const body = `<p class="muted">Choose up to 6 translations to show side by side. They appear in the order you tick them.</p>
    <div class="check-list">${list.map((m) => `<label title="${esc(m.name)}"><input type="checkbox" value="${esc(m.id)}" ${sel.includes(m.id) ? 'checked' : ''}> <b>${esc(m.abbr)}</b> <span class="muted small">${esc(m.name)}</span></label>`).join('')}</div>`;
  const modal = openModal('Parallel translations', body, '<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Show in parallel</button>');
  const order = sel.slice();
  modal.querySelectorAll('input[type=checkbox]').forEach((cb) => cb.onchange = () => {
    const i = order.indexOf(cb.value);
    if (cb.checked && i < 0) order.push(cb.value);
    if (!cb.checked && i >= 0) order.splice(i, 1);
    if (order.length > 6) { cb.checked = false; order.pop(); status('Up to 6 translations at once', true); }
  });
  modal.onclick = (e) => {
    if (e.target.closest('[data-close]')) closeModal();
    if (e.target.closest('[data-ok]')) {
      if (order.length) S.settings.parallel = order;
      S.settings.parallelMode = true; saveSoon(); closeModal(); renderChapter({ keepScroll: true });
    }
  };
}

function showMoreBibles() {
  const list = visibleBibles();
  const body = `<div class="list">${list.map((m) => `<div class="item" data-pick-bible="${esc(m.id)}"><div class="meta"><span class="ref">${esc(m.abbr)}</span><span>${esc(m.name)}${m.year ? ' (' + esc(m.year) + ')' : ''}</span>${m.builtin ? '' : '<span class="badge imp">Imported</span>'}</div></div>`).join('')}</div>`;
  const modal = openModal('Open a translation', body, '<button class="btn" data-act-modules>Module manager…</button><button class="btn" data-close>Close</button>');
  modal.onclick = (e) => {
    const it = e.target.closest('[data-pick-bible]');
    if (it) { closeModal(); openBible(it.dataset.pickBible); }
    if (e.target.closest('[data-close]')) closeModal();
    if (e.target.closest('[data-act-modules]')) showModules();
  };
}
async function openBible(id) {
  S.settings.bible = id; S.settings.parallelMode = false;
  if (!S.settings.tabs.includes(id)) S.settings.tabs.push(id);
  await ensureBible(id);
  saveSoon();
  await renderChapter({ keepScroll: true });
  updatePanels();
  renderBooks();
}

function showSettings() {
  const s = S.settings;
  const fonts = ['Georgia', 'Cambria', 'Times New Roman', 'Palatino Linotype', 'Book Antiqua', 'Constantia', 'Segoe UI', 'Calibri', 'Verdana', 'Arial'];
  const body = `<div class="grid2">
    <label>Theme</label><select class="inp" id="setTheme"><option value="light">Light</option><option value="sepia">Sepia</option><option value="dark">Dark</option></select>
    <label>Bible font</label><select class="inp" id="setFont">${fonts.map((f) => `<option ${f === s.font ? 'selected' : ''}>${f}</option>`).join('')}</select>
    <label>Text size</label><div class="form-row" style="margin:0"><input type="range" id="setSize" min="12" max="34" value="${s.fontSize}"><span id="setSizeV">${s.fontSize}px</span></div>
    <label>Line spacing</label><div class="form-row" style="margin:0"><input type="range" id="setLine" min="1.2" max="2.4" step="0.1" value="${s.lineHeight}"><span id="setLineV">${s.lineHeight}</span></div>
    <label>Layout</label><select class="inp" id="setLayout"><option value="verse">Each verse on its own line</option><option value="para">Paragraph (flowing text)</option></select>
    <label>Options</label><div>
      <label><input type="checkbox" id="setVN" ${s.verseNumbers ? 'checked' : ''}> Show verse numbers</label><br>
      <label><input type="checkbox" id="setRed" ${s.redLetter ? 'checked' : ''}> Words of Christ in red (where the translation marks them)</label><br>
      <label><input type="checkbox" id="setStrongs" ${s.showStrongs ? 'checked' : ''}> Show Strong's numbers</label><br>
      <label><input type="checkbox" id="setDevo" ${s.devoOnStart ? 'checked' : ''}> Open today's devotional when Nerot starts</label></div>
    <label>Translation tabs</label><div class="check-list" id="setTabs">${visibleBibles().map((m) => `<label><input type="checkbox" value="${esc(m.id)}" ${s.tabs.includes(m.id) ? 'checked' : ''}> ${esc(m.abbr)}</label>`).join('')}</div>
  </div>
  <p class="muted small">Your notes, bookmarks, highlights and settings are stored in your Windows profile and are kept when you update or reinstall Nerot Study Bible.</p>`;
  const modal = openModal('Preferences', body, '<button class="btn" data-act-modules>Module manager…</button><span class="spacer"></span><button class="btn primary" data-close>Done</button>');
  $('#setTheme').value = s.theme; $('#setLayout').value = s.layout;
  const upd = () => {
    s.theme = $('#setTheme').value; s.font = $('#setFont').value; s.fontSize = +$('#setSize').value; s.lineHeight = +$('#setLine').value;
    s.layout = $('#setLayout').value; s.verseNumbers = $('#setVN').checked; s.redLetter = $('#setRed').checked; s.showStrongs = $('#setStrongs').checked; s.devoOnStart = $('#setDevo').checked;
    s.tabs = $$('#setTabs input:checked').map((i) => i.value);
    $('#setSizeV').textContent = s.fontSize + 'px'; $('#setLineV').textContent = s.lineHeight;
    applySettings(); renderChapter({ keepScroll: true }); saveSoon();
  };
  modal.querySelectorAll('input, select').forEach((i) => { i.oninput = upd; i.onchange = upd; });
  modal.onclick = (e) => { if (e.target.closest('[data-close]')) closeModal(); if (e.target.closest('[data-act-modules]')) showModules(); };
}

async function refreshModules() {
  S.modules = await lamp.listModules();
  const ids = new Set(S.modules.bibles.map((m) => m.id));
  if (!ids.has(S.settings.bible)) S.settings.bible = ids.has('KJV') ? 'KJV' : S.modules.bibles[0].id;
  S.settings.parallel = S.settings.parallel.filter((id) => ids.has(id));
}

function showModules() {
  const bibles = S.modules.bibles.slice().sort(bibleSort);
  const body = `<div class="panel-tools"><button class="btn primary" data-import>&#xFF0B; Import a translation…</button><span class="muted small">Add NIV, ESV, NKJV, NLT, TLB, AMP and others once you have a licensed file.</span></div>
    <table class="mod-table"><thead><tr><th>Show</th><th>Abbr.</th><th>Translation</th><th>Licence / copyright</th><th></th></tr></thead><tbody>
    ${bibles.map((m) => `<tr><td><input type="checkbox" data-vis="${esc(m.id)}" ${S.settings.hiddenBibles.includes(m.id) ? '' : 'checked'}></td><td><b>${esc(m.abbr)}</b></td><td>${esc(m.name)}${m.year ? ` <span class="muted">(${esc(m.year)})</span>` : ''} ${m.builtin ? '<span class="badge">Built-in</span>' : '<span class="badge imp">Imported</span>'}${m.strongs ? ' <span class="badge">Strong\'s</span>' : ''}</td><td class="small">${esc(m.copyright || '')}</td><td>${m.builtin ? '' : `<button class="btn danger" data-del="${esc(m.id)}">Remove</button>`}</td></tr>`).join('')}
    </tbody></table>
    <div class="sec-title" style="margin-top:16px">Commentaries</div>
    <table class="mod-table"><tbody>${S.modules.commentaries.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.author || '')}</td><td class="small">${(c.bookList || []).length} books · ${esc(c.copyright || '')}</td></tr>`).join('')}</tbody></table>
    <div class="sec-title" style="margin-top:16px">Reference works</div>
    <div class="small">Strong's Hebrew & Greek Lexicon · Treasury of Scripture Knowledge (cross-references) · Easton's Bible Dictionary · Smith's Bible Dictionary</div>`;
  const modal = openModal('Module manager', body, '<button class="btn primary" data-close>Done</button>', { width: 'min(900px, 94vw)' });
  modal.onclick = async (e) => {
    if (e.target.closest('[data-close]')) { closeModal(); return; }
    if (e.target.closest('[data-import]')) { showImport(); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const m = bibleMeta(del.dataset.del);
      if (!confirm(`Remove ${m.abbr} (${m.name}) from Nerot Study Bible?\n\nYour notes and highlights are not affected.`)) return;
      await lamp.deleteModule('bibles', m.id);
      delete S.bibles[m.id]; delete S.plainCache[m.id];
      S.settings.tabs = S.settings.tabs.filter((t) => t !== m.id);
      await refreshModules(); saveSoon();
      await renderChapter({ keepScroll: true });
      showModules();
    }
  };
  modal.onchange = (e) => {
    const cb = e.target.closest('[data-vis]'); if (!cb) return;
    const id = cb.dataset.vis;
    S.settings.hiddenBibles = S.settings.hiddenBibles.filter((x) => x !== id);
    if (!cb.checked) {
      if (visibleBibles().length <= 1) { cb.checked = true; S.settings.hiddenBibles = S.settings.hiddenBibles.filter((x) => x !== id); return; }
      S.settings.hiddenBibles.push(id);
      if (S.settings.bible === id) S.settings.bible = visibleBibles()[0].id;
    }
    saveSoon(); renderChapter({ keepScroll: true });
  };
}

let sqlPromise = null;
function getSql() {
  if (!sqlPromise) sqlPromise = lamp.sqlWasm().then((wasm) => window.initSqlJs({ wasmBinary: wasm }));
  return sqlPromise;
}

const KNOWN = {
  NIV: 'New International Version', ESV: 'English Standard Version', NKJV: 'New King James Version', NLT: 'New Living Translation',
  TLB: 'The Living Bible', NASB: 'New American Standard Bible', AMP: 'Amplified Bible', CSB: 'Christian Standard Bible', HCSB: 'Holman Christian Standard Bible',
  MSG: 'The Message', RSV: 'Revised Standard Version', NRSV: 'New Revised Standard Version', NET: 'NET Bible', GNT: 'Good News Translation',
  CEV: 'Contemporary English Version', NCV: 'New Century Version', ERV: 'Easy-to-Read Version', LSB: 'Legacy Standard Bible', TPT: 'The Passion Translation',
  NIRV: "New International Reader's Version", GW: "God's Word Translation", ISV: 'International Standard Version', WEB: 'World English Bible', NABRE: 'New American Bible (Revised Edition)', MEV: 'Modern English Version', CJB: 'Complete Jewish Bible', AMPC: 'Amplified Bible, Classic Edition', NLV: 'New Life Version', TLV: 'Tree of Life Version', EHV: 'Evangelical Heritage Version',
};

function showImport() {
  const body = `<p>Import a Bible translation file you are licensed to use — for example <b>NIV, ESV, NKJV, NLT, TLB, NASB, AMP or CSB</b>. Once imported it works like every other translation: tabs, parallel view, search, compare, copy and notes.</p>
    <div class="notice"><b>Supported file formats</b><br>
      OSIS XML · Zefania XML · USX (file or .zip) · USFM (.usfm/.sfm, or a .zip of books) · e-Sword <i>.bblx</i> (unencrypted) · MySword <i>.bbl.mybible</i> · MyBible <i>.SQLite3</i> · JSON · CSV / TSV (<i>book, chapter, verse, text</i>) · plain text lines like <i>“Genesis 1:1 In the beginning…”</i></div>
    <p class="small muted">Modern translations are copyrighted. Get a licensed copy from the publisher or an authorised distributor (for example, the publisher's licensing department or the Digital Bible Library). Encrypted modules sold for other Bible programs can only be opened in those programs.</p>
    <div id="impResult"></div>`;
  const modal = openModal('Import a Bible translation', body, '<button class="btn" data-close>Cancel</button><button class="btn primary" data-pick>Choose file…</button>');
  let parsed = null;
  modal.onclick = async (e) => {
    if (e.target.closest('[data-close]')) { closeModal(); return; }
    if (e.target.closest('[data-pick]')) {
      let file;
      try { file = await lamp.pickImport(); } catch (err) { $('#impResult').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; return; }
      if (!file) return;
      $('#impResult').innerHTML = `<div class="notice">Reading <b>${esc(file.name)}</b>…</div>`;
      try {
        parsed = await window.Importer.parse(file.name, file.bytes, getSql);
        if (!parsed.verses) throw new Error('No verses were found in this file. Check that it is a Bible text in one of the supported formats.');
        parsed.fileName = file.name;
        drawImportForm(parsed);
      } catch (err) {
        parsed = null;
        $('#impResult').innerHTML = `<div class="notice err"><b>Could not import ${esc(file.name)}</b><br>${esc(err.message)}</div>`;
      }
    }
    if (e.target.closest('[data-save]')) await saveImport(parsed);
  };
}
function guessAbbr(p) {
  const src = `${p.abbr || ''} ${p.name || ''} ${p.fileName || ''}`.toUpperCase();
  for (const k of Object.keys(KNOWN).sort((a, b) => b.length - a.length)) if (new RegExp(`(^|[^A-Z])${k}([^A-Z]|$)`).test(src)) return k;
  return (p.abbr || p.fileName.replace(/\..*$/, '')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
function drawImportForm(p) {
  const nBooks = Object.keys(p.books).length;
  const sample = [[1, 1, 1], [19, 23, 1], [43, 3, 16], [45, 8, 28]].map(([b, c, v]) => {
    const t = p.books[b] && p.books[b][c - 1] && p.books[b][c - 1][v - 1];
    return t ? `<div><b>${esc(refLabel({ book: b, chapter: c, verse: v }))}</b> ${formatVerse(t, { strongs: false })}</div>` : '';
  }).join('');
  const abbr = guessAbbr(p);
  const nt = Object.keys(p.books).filter((b) => b >= 40 && b <= 66).length; const ot = Object.keys(p.books).filter((b) => b <= 39).length;
  $('#impResult').innerHTML = `
    <div class="notice">Found <b>${p.verses.toLocaleString()}</b> verses in <b>${nBooks}</b> books (${ot} OT, ${nt} NT) — format: ${esc(p.format)}${p.strongs ? ", with Strong's numbers" : ''}.
      ${p.skippedBooks && p.skippedBooks.length ? `<br><span class="err">Unrecognised book names skipped: ${esc(p.skippedBooks.join(', '))}</span>` : ''}</div>
    ${sample ? `<div class="sec-title">Preview</div><div class="preview">${sample}</div>` : ''}
    <div class="sec-title">Details</div>
    <div class="grid2">
      <label for="impAbbr">Abbreviation *</label><input class="inp" id="impAbbr" maxlength="12" value="${esc(abbr)}" placeholder="e.g. NIV">
      <label for="impName">Full name *</label><input class="inp" id="impName" value="${esc(KNOWN[abbr] || p.name || '')}" placeholder="e.g. New International Version">
      <label for="impYear">Edition / year</label><input class="inp" id="impYear" placeholder="e.g. 2011">
      <label for="impCopy">Copyright notice</label><input class="inp" id="impCopy" value="${esc(p.description ? htmlToText(p.description).slice(0, 300) : '')}" placeholder="e.g. © Biblica, Inc. Used by permission.">
      <label></label><label><input type="checkbox" id="impLicence"> I have a licence or permission to use this translation.</label>
    </div><div id="impErr" class="err" style="margin-top:8px"></div>`;
  $('#impAbbr').oninput = () => { const k = $('#impAbbr').value.toUpperCase(); if (KNOWN[k] && !$('#impName').dataset.touched) $('#impName').value = KNOWN[k]; };
  $('#impName').oninput = () => { $('#impName').dataset.touched = '1'; };
  const foot = $('#modal .m-foot');
  foot.innerHTML = '<button class="btn" data-close>Cancel</button><button class="btn" data-pick>Choose a different file…</button><button class="btn primary" data-save>Import translation</button>';
}
async function saveImport(p) {
  if (!p) return;
  const abbr = $('#impAbbr').value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const name = $('#impName').value.trim();
  const err = $('#impErr');
  if (!abbr) { err.textContent = 'Please enter an abbreviation, e.g. NIV.'; return; }
  if (!name) { err.textContent = 'Please enter the full name of the translation.'; return; }
  if (!$('#impLicence').checked) { err.textContent = 'Please confirm you have a licence or permission to use this translation.'; return; }
  const existing = bibleMeta(abbr);
  if (existing && existing.builtin) { err.textContent = `${abbr} is a built-in translation. Choose a different abbreviation (e.g. ${abbr}2).`; return; }
  if (existing && !confirm(`${abbr} is already installed. Replace it with this file?`)) return;
  const mod = { id: abbr, abbr, name, year: $('#impYear').value.trim(), lang: 'en', copyright: $('#impCopy').value.trim() || 'Imported — copyrighted text, used under licence', strongs: !!p.strongs, builtin: false, imported: new Date().toISOString(), source: p.fileName, books: p.books };
  err.textContent = '';
  status('Saving ' + abbr + '…');
  await lamp.saveModule('bibles', JSON.stringify(mod));
  delete S.bibles[abbr]; delete S.plainCache[abbr];
  await refreshModules();
  S.settings.hiddenBibles = S.settings.hiddenBibles.filter((x) => x !== abbr);
  if (!S.settings.tabs.includes(abbr)) S.settings.tabs.unshift(abbr);
  closeModal();
  status(`${abbr} imported`);
  await openBible(abbr);
  openModal('Translation imported', `<p><b>${esc(abbr)} — ${esc(name)}</b> is ready. It has its own tab above the Bible text and can be used in Parallel view, Compare, and Search.</p>`, '<button class="btn primary" onclick="">OK</button>').querySelector('.m-foot .btn').onclick = closeModal;
}

function showImportHelp() {
  openModal('Adding licensed translations (NIV, ESV, NKJV, NLT, TLB…)', `
    <p>Nerot Study Bible includes 15 public-domain English Bibles, two Yoruba Bibles and Bibles in Hausa and Igbo. Modern translations such as the <b>NIV, ESV, NKJV, NLT, TLB, NASB, AMP and CSB</b> are copyrighted, so they can't be shipped with the program — but you can add them yourself once you have a licensed copy.</p>
    <ol>
      <li>Obtain the text from the publisher or an authorised distributor in a standard format: <b>USFM, USX, OSIS or Zefania XML</b> are best. CSV/TSV with <i>book, chapter, verse, text</i> columns also works.</li>
      <li>Choose <b>${MOBILE ? 'More → Import a Bible translation' : 'File → Import Bible Translation… (Ctrl+I)'}</b> and pick the file (a .zip of USFM/USX book files is fine).</li>
      <li>Check the preview, confirm the abbreviation and name (e.g. NIV — New International Version) and click <b>Import translation</b>.</li>
    </ol>
    <p>The translation gets its own tab and works with parallel view, compare, search, copy, highlights and notes. Remove it at any time from <b>${MOBILE ? 'More → Manage translations' : 'File → Module Manager'}</b>.</p>
    <div class="notice">Unencrypted e-Sword (.bblx), MySword (.bbl.mybible) and MyBible (.SQLite3) modules can also be imported. Purchased modules for those programs are usually encrypted and can only be opened in the program they were sold for.</div>
    <p class="small muted">Imported texts are stored only on this ${MOBILE ? 'device' : 'computer (in your Windows user profile)'}.</p>`, '<button class="btn" data-x>Close</button><button class="btn primary" data-i>Import now…</button>').onclick = (e) => {
    if (e.target.closest('[data-x]')) closeModal();
    if (e.target.closest('[data-i]')) showImport();
  };
}
function showHelp() {
  const k = (a, b) => `<tr><td><kbd>${a}</kbd></td><td>${b}</td></tr>`;
  if (MOBILE && window.matchMedia('(max-width: 820px)').matches) {
    openModal('Tips', `<table class="mod-table"><tbody>
      ${k('Tap a verse number', 'Highlight, bookmark, add a note, copy, compare')}${k('Tap a verse', 'Select it — the Study tab shows its commentary and cross-references')}
      ${k('Today', 'The daily devotional — tap the passage to read it in the Bible')}${k('Swipe left / right', 'Next / previous chapter')}${k('Book name at the top', 'Choose a book and chapter')}
      ${k('Go to… box', 'Type a reference, e.g. “jn 3:16”, “1 cor 13”, “ps 23”')}${k('Tabs above the text', 'Switch translation')}
      ${k('More → Parallel Bibles', 'Read translations side by side')}${k("More → Strong's numbers", 'Tap a number to see the Hebrew or Greek word')}
      </tbody></table>
      <p class="small muted">Search tips: use quotes for a phrase (“born again”), * as a wildcard (bless*), or a Strong's number (G26, H2617) to find every place an original-language word is used.</p>`, '<button class="btn primary" data-x>Close</button>').onclick = (e) => { if (e.target.closest('[data-x]')) closeModal(); };
    return;
  }
  openModal('Keyboard shortcuts & tips', `<table class="mod-table"><tbody>
    ${k('Ctrl+L', 'Go to a reference (e.g. “jn 3:16”, “1 cor 13”, “ps 23”)')}${k('Ctrl+F', 'Search the Bible')}
    ${k('Ctrl+← / Ctrl+→', 'Previous / next chapter')}${k('↑ / ↓', 'Previous / next verse')}${k('Alt+← / Alt+→', 'Back / forward in history')}
    ${k('Shift+click', 'Select a range of verses')}${k('Ctrl+C', 'Copy the selected verse(s) with reference')}${k('Right-click', 'Highlight, bookmark, note, compare')}
    ${k('Double-click a word', 'Look it up in the Bible dictionary')}${k('F6', 'Parallel view')}${k('F7', "Strong's numbers")}${k('F8', 'Compare translations')}
    ${k('Ctrl+= / Ctrl+-', 'Larger / smaller text')}${k('Ctrl+D', 'Switch theme')}${k('Ctrl+I', 'Import a translation')}${k('Ctrl+P', 'Print the chapter')}
    </tbody></table>
    <p class="small muted">Search tips: use quotes for a phrase (“born again”), * as a wildcard (bless*), or a Strong's number (G26, H2617) to find every place an original-language word is used.</p>
    <p class="small muted">The <b>Today</b> tab has a devotional for every day of the year. Click the passage or key verse to open it in the Bible; use ‹ › or the date box to read other days.</p>`, '<button class="btn primary" data-x>Close</button>').onclick = (e) => { if (e.target.closest('[data-x]')) closeModal(); };
}
function showAbout() {
  openModal('About Nerot Study Bible', `<p><b>Nerot Study Bible ${esc(S.modules.version || '')}</b> — free, offline Bible study software. <i>Nerot</i> (נֵרוֹת) is Hebrew for “lamps”.</p>
    <p class="small">“Thy word is a lamp unto my feet, and a light unto my path.” — Psalm 119:105</p>
    <div class="sec-title">Included resources (public domain)</div>
    <div class="small">${S.modules.bibles.filter((m) => m.builtin).map((m) => `${esc(m.abbr)} — ${esc(m.name)}`).join('<br>')}</div>
    <div class="small" style="margin-top:8px">Strong's Hebrew & Greek Dictionaries (data: Open Scriptures, CC BY-SA) · Treasury of Scripture Knowledge · Easton's & Smith's Bible Dictionaries (data: NEUU, CC BY 4.0) · Matthew Henry, John Gill, Adam Clarke, Jamieson-Fausset-Brown, Keil &amp; Delitzsch, Calvin, Scofield, Gaebelein and F. B. Meyer commentaries (public domain; data: HelloAO / SOTW Historical Commentaries, The Pillar Commentary Data, Matthew Henry markdown edition) · World English Bible (public domain; eBible.org) · Bibeli Mimọ 1900 (public domain) · Biblica® Open Yorùbá Contemporary Bible (CC BY-SA 4.0)</div>
    <div class="small" style="margin-top:8px">Nerot Daily Devotional 2027: a devotional for every day of the year (KJV key verses).</div>
    <div class="small muted" style="margin-top:8px">Study data folder: ${esc(S.modules.userDir || '')}</div>`, '<button class="btn primary" data-x>Close</button>').onclick = (e) => { if (e.target.closest('[data-x]')) closeModal(); };
}

// ---------------------------------------------------------------- export / backup / print
async function exportNotes() {
  const mod = await ensureBible(S.settings.bible);
  const notes = Object.entries(S.user.notes).filter(([, n]) => n.html && htmlToText(n.html).trim()).sort((a, b) => sortKey(a[0]) - sortKey(b[0]));
  if (!notes.length) { status('You have no notes yet', true); return; }
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>My Bible Notes</title><style>body{font-family:Georgia,serif;max-width:800px;margin:40px auto;line-height:1.6;color:#222}h1{color:#8a5a19}h2{font-size:17px;color:#8a5a19;margin:28px 0 4px}blockquote{color:#666;border-left:3px solid #e8d8b8;margin:0 0 8px;padding-left:10px}.d{color:#999;font-size:12px}</style></head><body><h1>My Bible Notes</h1><p class="d">Exported from Nerot Study Bible on ${new Date().toLocaleString()}</p>
  ${notes.map(([k, n]) => { const r = parseKey(k); return `<h2>${esc(r.verse ? refLabel(r) : refLabel(r) + ' (chapter note)')}</h2>${r.verse ? `<blockquote>${esc(plain(verseText(mod, r.book, r.chapter, r.verse)))} (${esc(bibleMeta(S.settings.bible).abbr)})</blockquote>` : ''}<div>${sanitizeNote(n.html)}</div><p class="d">${n.updated ? new Date(n.updated).toLocaleString() : ''}</p>`; }).join('')}</body></html>`;
  const p = await lamp.saveFile('My Bible Notes.html', html, [{ name: 'Web page', extensions: ['html'] }]);
  if (p) status('Notes exported to ' + p);
}
async function backup() {
  const p = await lamp.saveFile(`Nerot Study Bible backup ${todayStr()}.json`, JSON.stringify({ app: 'Nerot Study Bible', version: 1, exported: new Date().toISOString(), settings: S.settings, user: S.user }, null, 1), [{ name: 'Backup', extensions: ['json'] }]);
  if (p) status('Backup saved');
}
async function restore() {
  const txt = await lamp.openTextFile([{ name: 'Backup', extensions: ['json'] }]);
  if (!txt) return;
  try {
    const d = JSON.parse(txt);
    if (!d.user) throw new Error('Not a Nerot Study Bible backup file');
    if (!confirm('Replace your current notes, bookmarks, highlights and settings with this backup?')) return;
    S.user = { ...S.user, ...d.user }; S.settings = { ...DEFAULT_SETTINGS, ...d.settings };
    await refreshModules(); applySettings(); await saveNow();
    await navigate(S.user.lastLoc || S.loc, { push: false });
    status('Backup restored');
  } catch (e) { status('Could not restore: ' + e.message, true); }
}
async function printChapter() {
  const { book, chapter } = S.loc;
  const pa = $('#printArea');
  if (S.settings.parallelMode) {
    pa.innerHTML = `<h1>${esc(C.bookName(book))} ${chapter}</h1><div class="pt">Parallel</div>` + $('#bibleText').innerHTML;
  } else {
    const mod = await ensureBible(S.settings.bible);
    const vs = (mod.books[book] && mod.books[book][chapter - 1]) || [];
    pa.innerHTML = `<h1>${esc(C.bookName(book))} ${chapter}</h1><div class="pt">${esc(bibleMeta(S.settings.bible).name)}</div>` + vs.map((t, i) => `<p><b class="vn">${i + 1}</b> ${formatVerse(t)}</p>`).join('');
  }
  pa.querySelectorAll('.marks').forEach((n) => n.remove());
  await lamp.print();
}

// ---------------------------------------------------------------- events
function bindEvents() {
  $('#btnBack').onclick = () => goHistory(-1);
  $('#btnForward').onclick = () => goHistory(1);
  $('#btnPrev').onclick = () => stepChapter(-1);
  $('#btnNext').onclick = () => stepChapter(1);
  $('#btnBook').onclick = (e) => { e.stopPropagation(); if ($('#popover').classList.contains('hidden')) showBookPopover(); else hideMenus(); };
  $('#gotoForm').onsubmit = (e) => {
    e.preventDefault();
    if (gotoText($('#refInput').value)) { $('#refInput').value = ''; $('#refInput').blur(); $('#bibleScroll').focus(); } else status(`“${$('#refInput').value}” is not a reference I recognise`, true);
  };
  $('#quickSearchForm').onsubmit = (e) => {
    e.preventDefault();
    const q = $('#quickSearch').value.trim(); if (!q) return;
    if (/\d/.test(q) && !/^[HG]\d+$/i.test(q) && (C.parseRefs(q).length || localRef(q)) && /^(\d\s*)?\p{L}/u.test(q)) { gotoText(q); return; }
    setTab('side', 'search');
    $('#sq').value = q;
    runSearch(q, { mode: 'all', scope: $('#sscope').value, bible: $('#sbible').value, whole: $('#swhole').checked, cs: $('#scs').checked, accents: $('#sacc').checked });
  };
  $('#btnParallel').onclick = () => togglePar();
  $('#btnStrongs').onclick = () => { S.settings.showStrongs = !S.settings.showStrongs; saveSoon(); renderChapter({ keepScroll: true }); };
  $('#btnCompare').onclick = showCompare;
  $('#btnFontUp').onclick = () => fontStep(1);
  $('#btnFontDown').onclick = () => fontStep(-1);
  $('#btnTheme').onclick = cycleTheme;
  $('#btnSettings').onclick = showSettings;

  for (const [area, nav] of [['side', '#sideTabs'], ['top', '#topTabs'], ['bottom', '#bottomTabs']]) {
    $(nav).onclick = (e) => { const b = e.target.closest('button[data-tab]'); if (b) setTab(area, b.dataset.tab); };
  }
  $('#bibleTabs').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const id = b.dataset.bible;
    if (id === '__par') togglePar(true);
    else if (id === '__more') showMoreBibles();
    else openBible(id);
  };

  // Bible text interactions
  const text = $('#bibleText');
  text.addEventListener('click', (e) => {
    const sn = e.target.closest('[data-s]');
    if (sn && (S.settings.showStrongs || e.target.closest('.sn') || e.target.closest('.sw'))) {
      const nums = sn.dataset.s.split(' ');
      showStrongs(nums.find((n) => n !== 'H853') || nums[0]);
    }
    const mark = e.target.closest('[data-mark]');
    const row = e.target.closest('[data-v]');
    if (!row) return;
    if (window.getSelection().toString() && !e.shiftKey) return;
    selectVerse(+row.dataset.v, e.shiftKey);
    if (mark) setTab('top', mark.dataset.mark === 'note' ? 'mynotes' : S.settings.topTab);
    if (e.target.closest('.vn')) { const r = e.target.getBoundingClientRect(); showContextMenu(r.left, r.bottom + 2, +row.dataset.v); }
  });
  text.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('[data-v]'); if (!row) return;
    if (window.getSelection().toString().trim()) return; // allow native copy menu for selected text
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, +row.dataset.v);
  });
  text.addEventListener('dblclick', () => {
    const w = window.getSelection().toString().trim().replace(/[^A-Za-z'’ -]/g, '');
    if (w && w.length > 1) { setTab('bottom', 'dictionary'); renderDictionary(w); }
  });
  $('#chapterHead').onclick = (e) => { if (e.target.closest('[data-act="par-choose"]')) showParallelChooser(); };
  $('#chapterFoot').onclick = (e) => { const b = e.target.closest('[data-act]'); if (b) stepChapter(b.dataset.act === 'next' ? 1 : -1); };

  $('#ctxmenu').onclick = async (e) => {
    const hl = e.target.closest('[data-hl]');
    if (hl) { setHighlight(hl.dataset.hl); hideMenus(); return; }
    const it = e.target.closest('[data-cm]'); if (!it) return;
    hideMenus();
    const a = it.dataset.cm;
    if (a === 'copy') copyVerses('ref');
    if (a === 'copy-plain') copyVerses('plain');
    if (a === 'copy-all') copyVerses('all');
    if (a === 'bookmark') toggleBookmark();
    if (a === 'note') { $('#top-mynotes').dataset.mode = 'verse'; setTab('top', 'mynotes'); setTimeout(() => $('#noteEditor') && $('#noteEditor').focus(), 0); }
    if (a === 'compare') showCompare();
    if (a === 'xref') setTab('top', 'xref');
    if (a === 'commentary') setTab('top', 'commentary');
  };

  // Generic delegated clicks: references, go-to items, strongs links, sidebar actions
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('#ctxmenu') && !e.target.closest('#popover') && !e.target.closest('#btnBook') && !e.target.closest('#bibleText .vn')) hideMenus();
    const ref = e.target.closest('a.ref[data-ref]');
    if (ref) { e.preventDefault(); hideTooltip(); const r = parseDataRef(ref.dataset.ref); navigate({ ...r, verse: r.verse || 1 }); return; }
    const st = e.target.closest('[data-strong]');
    if (st) { showStrongs(st.dataset.strong); return; }
    const ss = e.target.closest('[data-strong-search]');
    if (ss) {
      setTab('side', 'search');
      $('#sq').value = ss.dataset.strongSearch;
      const kjv = S.modules.bibles.find((m) => m.strongs) || bibleMeta('KJV');
      $('#sbible').value = kjv.id;
      runSearch(ss.dataset.strongSearch, { mode: 'all', scope: 'all', bible: kjv.id, whole: true, cs: false });
      return;
    }
    const cmtLink = e.target.closest('[data-cmt]');
    if (cmtLink) { S.settings.commentary = cmtLink.dataset.cmt; saveSoon(); renderCommentary(true); return; }
    const entry = e.target.closest('[data-entry-link]');
    if (entry) { showDictEntry(entry.dataset.entryLink); return; }
    const go = e.target.closest('[data-go]');
    if (go && !e.target.closest('.x') && !e.target.closest('input')) {
      const r = parseKey(go.dataset.go);
      const L = S.lastSearch;
      const fromSearch = !!go.closest('#searchResults');
      if (fromSearch && L && L.id !== S.settings.bible && !S.settings.parallelMode) await openBible(L.id);
      await navigate({ book: r.book, chapter: r.chapter, verse: r.verse || 1 }, { highlight: fromSearch && L ? (L.strong ? { strong: L.strong } : L.hlRe) : undefined });
      if (go.dataset.openNote) { $('#top-mynotes').dataset.mode = r.verse ? 'verse' : 'chapter'; setTab('top', 'mynotes'); }
      return;
    }
    if (e.target.closest('#side-today') && devoClick(e)) return;
    const act = e.target.closest('[data-act]');
    if (act && act.closest('#sidebar')) {
      const a = act.dataset.act;
      if (a === 'more-results') { S.lastSearch.shown += 300; renderSearchResults(); }
      if (a === 'bookmark-add') toggleBookmark();
      if (a === 'export-notes') exportNotes();
      if (a === 'plan-all') { const el = $('#side-plans'); el.dataset.all = el.dataset.all === '1' ? '' : '1'; renderPlans(); }
      if (a === 'plan-stop') { if (confirm('Stop this reading plan? Your progress will be cleared.')) { S.user.plan = null; saveSoon(); renderPlans(); } }
      if (a === 'plan-new') showPlanBuilder();
      return;
    }
    const delBm = e.target.closest('[data-del-bm]');
    if (delBm) { S.user.bookmarks = S.user.bookmarks.filter((b) => b.ref !== delBm.dataset.delBm); saveSoon(); renderBookmarks(); refreshMarks(); return; }
    const delHl = e.target.closest('[data-del-hl]');
    if (delHl) { delete S.user.highlights[delHl.dataset.delHl]; saveSoon(); renderBookmarks(); renderChapter({ keepScroll: true }); return; }
    const hf = e.target.closest('[data-hl-filter]');
    if (hf) { $('#side-bookmarks').dataset.hl = hf.dataset.hlFilter; renderBookmarks(); return; }
    const jb = e.target.closest('[data-jump-book]');
    if (jb) { const first = $(`#searchResults [data-go^="${jb.dataset.jumpBook}."]`); if (first) first.scrollIntoView({ block: 'start' }); return; }
    const pe = e.target.closest('[data-plan-edit]');
    if (pe) { const d = customPlans().find((x) => x.id === pe.dataset.planEdit); if (d) showPlanBuilder(d); return; }
    const pdel = e.target.closest('[data-plan-del]');
    if (pdel) {
      const d = customPlans().find((x) => x.id === pdel.dataset.planDel);
      if (d && confirm(`Delete the plan “${d.name}”?`)) { S.user.customPlans = customPlans().filter((x) => x !== d); saveSoon(); renderPlans(); }
      return;
    }
    const pc = e.target.closest('[data-plan-custom]');
    if (pc) {
      const d = customPlans().find((x) => x.id === pc.dataset.planCustom);
      if (d && d.schedule === 'dates' && d.end < todayStr()) { if (confirm(`The dates for “${d.name}” have passed. Choose new dates now?`)) showPlanBuilder(d); return; }
      if (d) startPlan({ id: d.id, custom: JSON.parse(JSON.stringify(d)), start: planStartDate(d), done: {} });
      return;
    }
    const ps = e.target.closest('[data-plan-start]');
    if (ps) { startPlan({ id: ps.dataset.planStart, start: todayStr(), done: {} }); return; }
  });
  document.addEventListener('change', (e) => {
    const pd = e.target.closest('[data-plan-day]');
    if (pd) { const plan = S.user.plan; plan.done = plan.done || {}; if (pd.checked) plan.done[pd.dataset.planDay] = Date.now(); else delete plan.done[pd.dataset.planDay]; saveSoon(); renderPlans(); }
  });
  $('#side-books').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.chap) { sideBook = null; navigate({ book: +b.dataset.book, chapter: +b.dataset.chap }, { top: true }); return; }
    if (b.dataset.book) {
      const bk = +b.dataset.book;
      if (chapterCount(S.bibles[S.settings.bible], bk) === 1) { sideBook = null; navigate({ book: bk, chapter: 1 }, { top: true }); return; }
      sideBook = bk; renderBooks(); $('#side-books').scrollTop = 0;
    }
  };

  // tooltips for references and Strong's words
  document.addEventListener('mouseover', (e) => {
    const ref = e.target.closest('a.ref[data-ref]');
    const sw = S.settings.showStrongs && e.target.closest('#bibleText [data-s]');
    if (!ref && !sw) return;
    clearTimeout(ttTimer);
    ttTimer = setTimeout(async () => {
      if (ref) { showTooltip(ref, refTooltipHtml(parseDataRef(ref.dataset.ref))); return; }
      const d = await ensureStrongs();
      const html = sw.dataset.s.split(' ').map((n) => d[n] ? `<div><span class="tt-ref">${n}</span> <b>${esc(d[n].l)}</b> <span class="muted">${esc(d[n].x)}</span><div>${esc((d[n].s || d[n].k || '').slice(0, 220))}</div></div>` : '').join('');
      if (html) showTooltip(sw, html);
    }, 350);
  });
  document.addEventListener('mouseout', (e) => { if (e.target.closest('a.ref, [data-s]')) hideTooltip(); });
  $('#bibleScroll').addEventListener('scroll', hideTooltip);

  $('#modalBack').addEventListener('mousedown', (e) => { if (e.target.id === 'modalBack') closeModal(); });

  document.addEventListener('keydown', (e) => {
    const inField = e.target.closest('input, textarea, select, [contenteditable="true"]');
    if (e.key === 'Escape') { hideMenus(); hideTooltip(); if (!$('#modalBack').classList.contains('hidden')) closeModal(); return; }
    if (inField || !$('#modalBack').classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const max = verseCount(S.loc.book, S.loc.chapter);
      const v = Math.max(1, Math.min(max, (e.key === 'ArrowDown' ? (S.selEnd || S.loc.verse) + 1 : S.loc.verse - 1)));
      if (e.shiftKey) selectVerse(v, true); else selectVerse(v);
      const row = $(`#bibleText [data-v="${v}"]`); if (row) row.scrollIntoView({ block: 'nearest' });
      e.preventDefault();
    }
    if (e.key === 'PageDown' && e.target === document.body) $('#bibleScroll').scrollBy(0, $('#bibleScroll').clientHeight * 0.9);
    if (e.key === 'PageUp' && e.target === document.body) $('#bibleScroll').scrollBy(0, -$('#bibleScroll').clientHeight * 0.9);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !window.getSelection().toString()) { e.preventDefault(); copyVerses('ref'); }
  });

  lamp.onMenu((cmd) => {
    const map = {
      import: showImport, modules: showModules, 'export-notes': exportNotes, backup, restore, print: printChapter,
      search: () => setTab('side', 'search'), goto: () => { $('#refInput').focus(); $('#refInput').select(); }, settings: showSettings,
      parallel: () => togglePar(), strongs: () => $('#btnStrongs').click(), compare: showCompare, prev: () => stepChapter(-1), next: () => stepChapter(1),
      back: () => goHistory(-1), forward: () => goHistory(1), 'font+': () => fontStep(1), 'font-': () => fontStep(-1), theme: cycleTheme,
      help: showHelp, 'import-help': showImportHelp, about: showAbout,
    };
    if (map[cmd]) map[cmd]();
  });
}
function togglePar(on) {
  S.settings.parallelMode = on === undefined ? !S.settings.parallelMode : on;
  saveSoon();
  renderChapter({ scrollTo: S.loc.verse > 1 ? S.loc.verse : null });
}
function fontStep(d) { S.settings.fontSize = Math.max(12, Math.min(34, S.settings.fontSize + d)); applySettings(); saveSoon(); }
function cycleTheme() { const t = ['light', 'sepia', 'dark']; S.settings.theme = t[(t.indexOf(S.settings.theme) + 1) % 3]; applySettings(); saveSoon(); }

// ---------------------------------------------------------------- start
async function init() {
  try {
    const saved = await lamp.loadUser();
    if (saved) {
      S.settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) };
      S.user = { ...S.user, ...(saved.user || {}) };
    }
    await refreshModules();
    // show tabs for built-in translations added in an update (e.g. the Yoruba, Hausa and Igbo Bibles)
    const featured = ['YOR1900', 'YCB', 'WEB', 'HCB', 'ICB'];
    for (const m of S.modules.bibles) {
      if (!S.settings.knownBibles.includes(m.id)) {
        if (featured.includes(m.id) && !S.settings.tabs.includes(m.id)) {
          const after = Math.max(-1, ...({ WEB: ['NHEB'], HCB: ['YCB'], ICB: ['HCB', 'YCB'] }[m.id] || []).map((x) => S.settings.tabs.indexOf(x)));
          if (after >= 0) S.settings.tabs.splice(after + 1, 0, m.id); else S.settings.tabs.push(m.id);
        }
        S.settings.knownBibles.push(m.id);
      }
    }
    applySettings();
    bindEvents();
    initSplitters();
    await ensureBible(S.settings.bible);
    if (S.settings.bible !== 'KJV' && bibleMeta('KJV')) ensureBible('KJV');
    // web links: /app/#ref=John 3:16 opens a passage, /app/#today opens today's devotional
    const link = new URLSearchParams(location.hash.slice(1));
    const linkRef = link.get('ref') ? C.parseRefs(link.get('ref')).find((r) => C.byNum[r.book]) : null;
    if (link.has('ref') || link.has('today')) history.replaceState(null, '', location.pathname + location.search);
    const start = linkRef || (S.user.lastLoc && C.byNum[S.user.lastLoc.book] ? S.user.lastLoc : { book: 43, chapter: 1, verse: 1 });
    const devoFirst = linkRef ? false : link.has('today') ? true : await devoForToday();
    setTab('side', devoFirst ? 'today' : (S.settings.sideTab || 'books'));
    S.openedOnDevo = devoFirst;
    setTab('bottom', S.settings.bottomTab || 'strongs');
    $$('#topTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.settings.topTab));
    $$('#topTabs button').forEach((b) => $('#top-' + b.dataset.tab).classList.toggle('hidden', b.dataset.tab !== S.settings.topTab));
    await navigate(start);
    status('Ready');
    document.dispatchEvent(new Event('nerot-ready'));
    S.devoDay = todayStr();
    setInterval(() => devoCheckNewDay(false), 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) devoCheckNewDay(true); });
    window.addEventListener('focus', () => devoCheckNewDay(true));
  } catch (e) {
    console.error(e);
    document.body.insertAdjacentHTML('afterbegin', `<div style="padding:20px;color:#b00">Nerot Study Bible could not start: ${esc(e.message)}</div>`);
  }
}
init();
