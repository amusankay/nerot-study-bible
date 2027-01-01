/*
 * Bible translation importer. Converts common Bible file formats into a Nerot module:
 *   { books: { "<bookNum>": [ [verse1, verse2, ...], ...chapters ] }, strongs: bool }
 * Stored verse text may contain only: <em>..</em>, <span class="wj">..</span>, and Strong's tags like [H7225] / [G25].
 *
 * Supported: OSIS XML, Zefania XML, USX (single file or zip), USFM (single file or zip), Beblia/"bible" XML,
 * e-Sword .bblx/.bbli (unencrypted), MySword .bbl.mybible, MyBible .SQLite3, JSON (several layouts),
 * CSV/TSV (book, chapter, verse, text) and plain text lines ("Genesis 1:1 In the beginning...").
 */
(function (root) {
  const C = root.Canon;

  // ---------- helpers ----------
  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    let s = new TextDecoder('utf-8').decode(bytes);
    const bad = (s.match(/�/g) || []).length;
    if (bad > 20 && bad > s.length / 2000) s = new TextDecoder('windows-1252').decode(bytes);
    return s.replace(/^﻿/, '');
  }

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1));
      return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m;
    });
  }

  /** Reduce any HTML-ish markup to the small set Nerot stores. */
  function sanitize(text) {
    let s = String(text);
    s = s.replace(/<(i|em)(\s[^>]*)?>/gi, '\u0001').replace(/<\/(i|em)>/gi, '\u0002');
    s = s.replace(/<(span|font)[^>]*(class=["']?wj|color=["']?(red|#f00|#ff0000))[^>]*>([\s\S]*?)<\/(span|font)>/gi, '\u0003$4\u0004');
    s = s.replace(/<br\s*\/?>/gi, ' ');
    s = s.replace(/<[^>]*>/g, '');
    s = decodeEntities(s);
    s = s.replace(/[<>]/g, (c) => (c === '<' ? '‹' : '›'));
    s = s.replace(/\u0001/g, '<em>').replace(/\u0002/g, '</em>').replace(/\u0003/g, '<span class="wj">').replace(/\u0004/g, '</span>');
    s = s.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
    // balance tags
    const open = (s.match(/<em>/g) || []).length - (s.match(/<\/em>/g) || []).length;
    if (open > 0) s += '</em>'.repeat(open);
    if (open < 0) s = s.replace(/<\/em>/g, '');
    const so = (s.match(/<span class="wj">/g) || []).length - (s.match(/<\/span>/g) || []).length;
    if (so > 0) s += '</span>'.repeat(so);
    if (so < 0) s = s.replace(/<\/span>/g, '');
    return s;
  }

  function strongTag(num, book) {
    let n = String(num).trim().toUpperCase();
    let prefix = n[0] === 'H' || n[0] === 'G' ? n[0] : (book <= 39 ? 'H' : 'G');
    n = n.replace(/^[HG]/, '').replace(/^0+/, '').replace(/[^0-9].*$/, '');
    return n ? `[${prefix}${n}]` : '';
  }

  class Builder {
    constructor() { this.books = {}; this.count = 0; this.strongs = false; this.skipped = new Set(); }
    add(book, chapter, verse, text) {
      const b = typeof book === 'number' ? book : C.bookNumber(book);
      if (!b) { this.skipped.add(String(book)); return; }
      chapter = parseInt(chapter, 10); verse = parseInt(verse, 10);
      if (!(chapter > 0) || !(verse > 0) || chapter > 200 || verse > 250) return;
      const t = typeof text === 'string' ? text : '';
      if (/\[[HG]\d+\]/.test(t)) this.strongs = true;
      const chs = this.books[b] || (this.books[b] = []);
      while (chs.length < chapter) chs.push([]);
      const vs = chs[chapter - 1];
      while (vs.length < verse) vs.push('');
      vs[verse - 1] = vs[verse - 1] ? vs[verse - 1] + ' ' + t : t;
      this.count++;
    }
    result(format, extra) {
      return { format, books: this.books, verses: this.count, strongs: this.strongs, skippedBooks: [...this.skipped].slice(0, 20), ...extra };
    }
  }

  // ---------- XML formats ----------
  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const err = doc.getElementsByTagName('parsererror')[0];
    if (err) throw new Error('This XML file could not be read: ' + err.textContent.slice(0, 200));
    return doc;
  }

  function osis(doc) {
    const B = new Builder();
    const work = doc.querySelector('work');
    const title = work && work.querySelector('title') ? work.querySelector('title').textContent : '';
    let cur = null; // "Gen.1.1"
    let buf = '';
    const flush = () => {
      if (cur && buf.trim()) {
        for (const id of cur.split(/\s+/)) {
          const p = id.split('.');
          if (p.length >= 3) B.add(p[0], p[1], p[2], sanitize(buf));
          break; // multiple osisIDs (verse bridges): store on the first
        }
      }
      buf = '';
    };
    const walk = (node, state) => {
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { if (cur) buf += n.nodeValue; continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.localName;
        if (tag === 'verse') {
          if (n.getAttribute('eID')) { flush(); cur = null; continue; }
          const id = n.getAttribute('osisID') || n.getAttribute('sID') && n.getAttribute('osisID');
          if (id) {
            flush(); cur = id;
            if (!n.getAttribute('sID') && n.firstChild) { walk(n, state); flush(); cur = null; }
          }
          continue;
        }
        if (tag === 'note' || tag === 'title' && n.getAttribute('type') !== 'psalm' || tag === 'reference' && n.parentNode.localName === 'note') continue;
        if (tag === 'chapter' && n.getAttribute('eID')) { flush(); cur = null; continue; }
        if (tag === 'w' && cur) {
          const start = buf.length; walk(n, state);
          const lem = (n.getAttribute('lemma') || '').match(/strong:([HG]?\d+)/gi);
          if (lem) {
            const bk = C.bookNumber(cur.split('.')[0]) || 1;
            buf += lem.map((l) => strongTag(l.split(':')[1], bk)).join('');
          }
          void start; continue;
        }
        if (tag === 'transChange' && cur) { buf += '<em>'; walk(n, state); buf += '</em>'; continue; }
        if (tag === 'q' && n.getAttribute('who') === 'Jesus' && cur) { buf += '<span class="wj">'; walk(n, state); buf += '</span>'; continue; }
        if (tag === 'lb' || tag === 'l' && !n.firstChild) { buf += ' '; continue; }
        walk(n, state);
      }
    };
    walk(doc.documentElement, {});
    flush();
    return B.result('OSIS XML', { name: title });
  }

  function zefania(doc) {
    const B = new Builder();
    const info = doc.querySelector('INFORMATION');
    const name = doc.documentElement.getAttribute('biblename') || (info && info.querySelector('title') ? info.querySelector('title').textContent : '');
    for (const bk of doc.getElementsByTagName('BIBLEBOOK')) {
      const bn = +bk.getAttribute('bnumber') || C.bookNumber(bk.getAttribute('bname') || bk.getAttribute('bsname'));
      for (const ch of bk.getElementsByTagName('CHAPTER')) {
        const cn = ch.getAttribute('cnumber');
        for (const v of ch.getElementsByTagName('VERS')) {
          let out = '';
          const walk = (node) => {
            for (let n = node.firstChild; n; n = n.nextSibling) {
              if (n.nodeType === 3) out += n.nodeValue;
              else if (n.nodeType === 1) {
                const t = n.tagName.toUpperCase();
                if (t === 'NOTE' || t === 'XREF' || t === 'DIV') continue;
                if (t === 'GR') { walk(n); const s = n.getAttribute('str'); if (s) out += s.split(/\s+/).map((x) => strongTag(x, bn)).join(''); continue; }
                if (t === 'STYLE' && /italic/i.test(n.getAttribute('fs') || n.getAttribute('css') || '')) { out += '<em>'; walk(n); out += '</em>'; continue; }
                if (t === 'STYLE' && /jesus|red/i.test(n.getAttribute('fs') || n.getAttribute('css') || '')) { out += '<span class="wj">'; walk(n); out += '</span>'; continue; }
                walk(n);
              }
            }
          };
          walk(v);
          B.add(bn, cn, v.getAttribute('vnumber'), sanitize(out));
        }
      }
    }
    return B.result('Zefania XML', { name });
  }

  function beblia(doc) {
    const B = new Builder();
    const name = doc.documentElement.getAttribute('translation') || doc.documentElement.getAttribute('name') || '';
    for (const bk of doc.getElementsByTagName('book')) {
      const bn = +bk.getAttribute('number') || C.bookNumber(bk.getAttribute('name') || bk.getAttribute('code'));
      for (const ch of bk.getElementsByTagName('chapter')) {
        for (const v of ch.getElementsByTagName('verse')) B.add(bn, ch.getAttribute('number'), v.getAttribute('number'), sanitize(v.textContent));
      }
    }
    return B.result('XML Bible', { name });
  }

  function usx(doc, B) {
    B = B || new Builder();
    const bookEl = doc.getElementsByTagName('book')[0];
    const bn = bookEl ? C.bookNumber(bookEl.getAttribute('code')) : null;
    if (!bn) return B;
    let ch = 0; let vs = 0; let buf = '';
    const flush = () => { if (ch && vs && buf.trim()) B.add(bn, ch, vs, sanitize(buf)); buf = ''; };
    const walk = (node) => {
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { if (vs) buf += n.nodeValue; continue; }
        if (n.nodeType !== 1) continue;
        const t = n.localName;
        if (t === 'chapter') { if (n.getAttribute('eid')) continue; flush(); ch = +n.getAttribute('number'); vs = 0; continue; }
        if (t === 'verse') { if (n.getAttribute('eid')) { flush(); vs = 0; continue; } flush(); vs = parseInt(n.getAttribute('number'), 10); continue; }
        if (t === 'note' || t === 'figure') continue;
        if (t === 'para' && /^(h|toc\d|mt\d?|ms\d?|mr|s\d?|sr|r|d|cl|cp|rem|ide|imt\d?|is\d?|ip|io\d?)$/.test(n.getAttribute('style') || '')) continue;
        if (t === 'char') {
          const st = n.getAttribute('style');
          if (st === 'add' || st === 'it') { buf += '<em>'; walk(n); buf += '</em>'; continue; }
          if (st === 'wj') { buf += '<span class="wj">'; walk(n); buf += '</span>'; continue; }
          walk(n);
          const sn = n.getAttribute('strong');
          if (sn && vs) buf += sn.split(/[,\s]+/).map((x) => strongTag(x, bn)).join('');
          continue;
        }
        if (t === 'para' && vs) buf += ' ';
        walk(n);
      }
    };
    walk(doc.documentElement);
    flush();
    return B;
  }

  // ---------- USFM ----------
  function usfm(text, B) {
    B = B || new Builder();
    const idm = text.match(/\\id\s+([1-4A-Z]{3})/);
    const bn = idm ? C.bookNumber(idm[1]) : null;
    let name = '';
    if (!bn) return B;
    // remove footnotes, cross refs, figures and non-verse headings
    let s = text.replace(/\\f\s[\s\S]*?\\f\*/g, '').replace(/\\fe\s[\s\S]*?\\fe\*/g, '').replace(/\\x\s[\s\S]*?\\x\*/g, '')
      .replace(/\\fig\s[\s\S]*?\\fig\*/g, '');
    s = s.replace(/\\(?:id|ide|h|toc\d|mt\d?|ms\d?|mr|s\d?|sr|r|d|rem|cl|sts|imt\d?|is\d?|ip|iot|io\d?|ili\d?|ie)\b[^\n]*/g, (m) => {
      const h = m.match(/^\\h\s+(.*)/); if (h && !name) name = h[1];
      return /^\\d\b/.test(m) ? m.replace(/^\\d/, '') : '';
    });
    // \w word|strong="H123"\w*  /  \w word|lemma, strong="H1"\w*
    s = s.replace(/\\\+?w\s+([^|\\]*?)\|([^\\]*?)\\\+?w\*/g, (m, word, attrs) => {
      const sm = attrs.match(/strong="([^"]+)"/);
      return word + (sm ? sm[1].split(/[,\s]+/).map((x) => strongTag(x, bn)).join('') : '');
    });
    s = s.replace(/\\\+?(add|it)\s([\s\S]*?)\\\+?\1\*/g, '<em>$2</em>');
    s = s.replace(/\\wj\s([\s\S]*?)\\wj\*/g, '<span class="wj">$1</span>');
    s = s.replace(/\\\+?[a-z]+\d*\*/g, ''); // closing char markers
    const parts = s.split(/\\(c|v)\s+/);
    let ch = 0;
    for (let i = 1; i < parts.length; i += 2) {
      const kind = parts[i]; const body = parts[i + 1] || '';
      if (kind === 'c') { ch = parseInt(body, 10); continue; }
      const m = body.match(/^(\d+)[a-z]?(?:-\d+)?\s*([\s\S]*)$/);
      if (!m || !ch) continue;
      const txt = m[2].replace(/\\\+?[a-z]+\d*\s?/g, ' ');
      B.add(bn, ch, +m[1], sanitize(txt));
    }
    void name;
    return B;
  }

  // ---------- SQLite formats ----------
  function rtfToText(s, book) {
    s = String(s);
    s = s.replace(/\\super\s*([HG]?\d+)\s*\\nosupersub/gi, (m, n) => strongTag(n, book));
    s = s.replace(/<([HG]?\d+)>/g, (m, n) => strongTag(n, book));
    s = s.replace(/\\i\s?([\s\S]*?)\\i0\s?/g, '<em>$1</em>');
    s = s.replace(/\\cf15\s?([\s\S]*?)\\cf0\s?/g, '<span class="wj">$1</span>');
    s = s.replace(/\{\\\*[^{}]*\}/g, '');
    s = s.replace(/\\'([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
    s = s.replace(/\\u(-?\d+)\??/g, (m, n) => String.fromCharCode(n < 0 ? 65536 + +n : +n));
    s = s.replace(/\\[a-z]+-?\d*\s?/gi, '').replace(/[{}]/g, '');
    return sanitize(s);
  }

  function gbfToText(s, book) {
    s = String(s);
    s = s.replace(/<RF>[\s\S]*?<Rf>/g, '').replace(/<RX>[\s\S]*?<Rx>/g, '').replace(/<TS>[\s\S]*?<Ts>/g, '');
    s = s.replace(/<W([HG]\d+)[a-z]?>/g, (m, n) => strongTag(n, book));
    s = s.replace(/<WT[^>]*>/g, '');
    s = s.replace(/<FI>/g, '<em>').replace(/<Fi>/g, '</em>');
    s = s.replace(/<FR>/g, '<span class="wj">').replace(/<Fr>/g, '</span>');
    s = s.replace(/<(CM|CL|PF\d?|PI\d?|Pp?)>/g, ' ');
    s = s.replace(/<(?!\/?(em|span)\b)[^>]+>/g, '');
    return sanitize(s.replace(/<span class="wj">/g, '\u0005').replace(/\u0005([\s\S]*?)<\/span>/g, (m, t) => '<span class="wj">' + t + '</span>'));
  }

  function myBibleToText(s, book) {
    s = String(s);
    s = s.replace(/<S>\s*([HG]?\d+)\s*<\/S>/g, (m, n) => strongTag(n, book));
    s = s.replace(/<(n|f|h)>[\s\S]*?<\/\1>/g, '');
    s = s.replace(/<J>/g, '<span class="wj">').replace(/<\/J>/g, '</span>');
    s = s.replace(/<m>[\s\S]*?<\/m>/g, '');
    s = s.replace(/<pb\/>|<br\/>|<t>|<\/t>/g, ' ');
    return sanitize(s);
  }

  function looksEncrypted(rows) {
    let bad = 0; let n = 0;
    for (const r of rows.slice(0, 50)) {
      const t = r.text;
      n++;
      if (t == null || typeof t !== 'string' || /[\u0000-\u0008\u000e-\u001f]/.test(t) || (t.match(/[A-Za-z]/g) || []).length < t.length * 0.3) bad++;
    }
    return n > 0 && bad > n * 0.6;
  }

  async function sqlite(bytes, getSql) {
    const SQL = await getSql();
    const db = new SQL.Database(bytes);
    try {
      const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0];
      const names = tables ? tables.values.map((r) => r[0]) : [];
      const lower = Object.fromEntries(names.map((n) => [n.toLowerCase(), n]));
      const cols = (t) => (db.exec(`PRAGMA table_info("${t}")`)[0] || { values: [] }).values.map((r) => String(r[1]));
      const all = (sql) => { const r = db.exec(sql)[0]; return r ? r.values : []; };
      let meta = { name: '', abbr: '', description: '' };

      if (lower.details) {
        const r = db.exec(`SELECT * FROM "${lower.details}" LIMIT 1`)[0];
        if (r) {
          const o = Object.fromEntries(r.columns.map((c, i) => [c.toLowerCase(), r.values[0][i]]));
          meta = { name: o.title || o.description || '', abbr: o.abbreviation || '', description: o.comments || o.description || '' };
        }
      }
      if (lower.info) {
        const o = Object.fromEntries(all(`SELECT name, value FROM "${lower.info}"`).map(([k, v]) => [String(k).toLowerCase(), v]));
        meta = { name: o.description || '', abbr: '', description: o.detailed_info || '' };
      }

      const B = new Builder();
      if (lower.verses && cols(lower.verses).map((c) => c.toLowerCase()).includes('book_number')) {
        const rows = all(`SELECT book_number, chapter, verse, text FROM "${lower.verses}"`);
        if (looksEncrypted(rows.map((r) => ({ text: r[3] })))) throw new Error('ENCRYPTED');
        for (const [bn, c, v, t] of rows) { const b = C.MYBIBLE[bn] || null; if (b) B.add(b, c, v, myBibleToText(t, b)); }
        return B.result('MyBible module', meta);
      }
      const bibleTable = lower.bible;
      if (bibleTable) {
        const cs = cols(bibleTable);
        const find = (re) => cs.find((c) => re.test(c));
        const cb = find(/^book$/i); const cc = find(/^chapter$/i); const cv = find(/^verse$/i); const ct = find(/^(scripture|text)$/i);
        if (cb && cc && cv && ct) {
          const rows = all(`SELECT "${cb}", "${cc}", "${cv}", "${ct}" FROM "${bibleTable}"`);
          if (looksEncrypted(rows.map((r) => ({ text: r[3] })))) throw new Error('ENCRYPTED');
          const sample = rows.slice(0, 200).map((r) => String(r[3])).join(' ');
          const isRtf = /\\[a-z]+\d*/.test(sample);
          const isGbf = /<(W[HG]\d+|FI|CM|RF)>/.test(sample);
          for (const [b, c, v, t] of rows) {
            const bn = +b;
            B.add(bn, c, v, isRtf ? rtfToText(t, bn) : isGbf ? gbfToText(t, bn) : sanitize(t));
          }
          return B.result(isRtf ? 'e-Sword Bible' : isGbf ? 'MySword Bible' : 'SQLite Bible', meta);
        }
      }
      // Generic: any table with book/chapter/verse/text columns
      for (const t of names) {
        const cs = cols(t);
        const find = (re) => cs.find((c) => re.test(c));
        const cb = find(/^(book|book_?(id|number|nr|num)|b)$/i); const cc = find(/^(chapter|c|chapter_?(id|number|nr|num))$/i);
        const cv = find(/^(verse|v|verse_?(id|number|nr|num))$/i); const ct = find(/^(text|scripture|content|t|verse_?text)$/i);
        if (cb && cc && cv && ct) {
          for (const [b, c, v, tx] of all(`SELECT "${cb}", "${cc}", "${cv}", "${ct}" FROM "${t}"`)) B.add(isNaN(+b) ? b : +b, c, v, sanitize(tx));
          return B.result('SQLite Bible', meta);
        }
      }
      throw new Error('No Bible verse table was found in this database. Tables: ' + names.join(', '));
    } finally {
      db.close();
    }
  }

  // ---------- JSON ----------
  function json(text) {
    const d = JSON.parse(text);
    const B = new Builder();
    let name = '';
    if (d && d.books && !Array.isArray(d.books) && typeof d.books === 'object') {
      // Nerot module
      for (const [b, chs] of Object.entries(d.books)) chs.forEach((vs, ci) => vs.forEach((t, vi) => { if (t) B.add(+b, ci + 1, vi + 1, sanitize(t.replace(/\[([HG]\d+)\]/g, '\u0006$1\u0007')).replace(/\u0006([HG]\d+)\u0007/g, '[$1]')); }));
      return B.result('Nerot Study Bible module', { name: d.name, abbr: d.abbr, description: d.copyright });
    }
    if (d && Array.isArray(d.books)) {
      // { books: [ { name, chapters: [ { chapter, verses: [ { verse, text } ] } ] } ] }
      name = d.translation || d.name || '';
      d.books.forEach((bk, bi) => {
        const bn = C.bookNumber(bk.name || bk.abbrev || bk.id || bk.book) || (typeof bk.number === 'number' ? bk.number : null) || bi + 1;
        (bk.chapters || []).forEach((ch, ci) => {
          if (Array.isArray(ch)) ch.forEach((t, vi) => B.add(bn, ci + 1, vi + 1, sanitize(t)));
          else (ch.verses || []).forEach((v, vi) => B.add(bn, ch.chapter || ch.number || ci + 1, v.verse || v.number || vi + 1, sanitize(v.text)));
        });
      });
      return B.result('JSON', { name });
    }
    const arr = Array.isArray(d) ? d : d.verses || d.data || d.resultset && d.resultset.row;
    if (Array.isArray(arr)) {
      for (const r of arr) {
        if (Array.isArray(r)) { B.add(isNaN(+r[0]) ? r[0] : +r[0], r[1], r[2], sanitize(r[3])); continue; }
        if (r.field) { const f = r.field; const id = String(f[1]); B.add(+id.slice(0, -6), +id.slice(-6, -3), +id.slice(-3), sanitize(f[4])); continue; }
        const book = r.book_name || r.bookName || r.book || r.b || r.book_id;
        B.add(isNaN(+book) ? book : +book, r.chapter || r.c, r.verse || r.v, sanitize(r.text || r.t || r.content || ''));
      }
      return B.result('JSON', { name: d.name || d.translation || '' });
    }
    throw new Error('Unrecognised JSON layout.');
  }

  // ---------- CSV / TSV / plain text ----------
  function splitCsvLine(line, sep) {
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
      } else if (ch === '"' && cur === '') q = true;
      else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  }

  function delimited(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const B = new Builder();
    const first = lines[0] || '';
    const sep = (first.match(/\t/g) || []).length >= 2 ? '\t' : (first.match(/\|/g) || []).length >= 3 ? '|' : ',';
    const refLine = /^\s*((?:[1-3]|i{1,3})?\s*[A-Za-z][A-Za-z .]*?)\s*(\d+)\s*[:.]\s*(\d+)\s*[\t ,:-]?\s*(.+)$/;
    // Try "Book C:V text" plain text first
    let plainHits = 0;
    for (const l of lines.slice(0, 50)) { const m = l.match(refLine); if (m && C.bookNumber(m[1])) plainHits++; }
    if (plainHits > Math.min(lines.length, 50) * 0.6) {
      for (const l of lines) { const m = l.match(refLine); if (m) B.add(m[1].trim(), m[2], m[3], sanitize(m[4])); }
      return B.result('Plain text');
    }
    let header = splitCsvLine(first, sep).map((h) => h.trim().toLowerCase());
    let idx;
    const hasHeader = header.some((h) => /^(book|chapter|verse|text|scripture|b|c|v|t)$/.test(h));
    if (hasHeader) {
      const f = (re) => header.findIndex((h) => re.test(h));
      idx = { b: f(/^(book|book_?name|book_?id|b)$/), c: f(/^(chapter|c)$/), v: f(/^(verse|v)$/), t: f(/^(text|scripture|t|content)$/) };
    }
    const rows = hasHeader ? lines.slice(1) : lines;
    for (const l of rows) {
      const p = splitCsvLine(l, sep);
      if (idx && idx.b >= 0 && idx.c >= 0 && idx.v >= 0 && idx.t >= 0) {
        const b = p[idx.b]; B.add(isNaN(+b) ? b.trim() : +b, p[idx.c], p[idx.v], sanitize(p[idx.t] || ''));
      } else if (p.length >= 4) {
        // id,book,chapter,verse,text  or  book,chapter,verse,text
        const off = p.length >= 5 && !isNaN(+p[1]) && !isNaN(+p[2]) && !isNaN(+p[3]) ? 1 : 0;
        const b = p[off];
        B.add(isNaN(+b) ? b.trim() : +b, p[off + 1], p[off + 2], sanitize(p.slice(off + 3).join(sep === ',' ? ',' : ' ')));
      }
    }
    return B.result(sep === '\t' ? 'TSV' : 'CSV');
  }

  // ---------- entry point ----------
  async function parseText(name, text, getSql) {
    const t = text.trimStart();
    if (t[0] === '<') {
      const doc = parseXml(text);
      const root = doc.documentElement.localName.toLowerCase();
      if (root === 'osis' || doc.getElementsByTagName('osisText').length) return osis(doc);
      if (root === 'xmlbible' || doc.getElementsByTagName('BIBLEBOOK').length) return zefania(doc);
      if (root === 'usx') { const B = usx(doc); return B.result('USX'); }
      if (doc.getElementsByTagName('book').length && doc.getElementsByTagName('verse').length) return beblia(doc);
      throw new Error(`Unrecognised XML format (root element <${root}>).`);
    }
    if (t[0] === '{' || t[0] === '[') return json(text);
    if (/\\id\s+[1-4A-Z]{3}/.test(text) && /\\v\s+\d/.test(text)) { const B = usfm(text); return B.result('USFM'); }
    return delimited(text);
  }

  async function parse(name, bytes, getSql) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const head = String.fromCharCode(...bytes.slice(0, 16));
    if (head.startsWith('SQLite format 3')) {
      try { return await sqlite(bytes, getSql); } catch (e) {
        if (e.message === 'ENCRYPTED') throw new Error('This module is encrypted (copy-protected). Encrypted modules sold for e-Sword, MySword and similar programs can only be opened in that program. Ask your publisher for an unencrypted file (USFM, USX, OSIS or Zefania XML), or export the text to CSV.');
        throw e;
      }
    }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return parse(name.replace(/\.gz$/i, ''), root.fflate.gunzipSync(bytes), getSql);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const files = root.fflate.unzipSync(bytes);
      const entries = Object.entries(files).filter(([n, d]) => d.length && !/(^|\/)(__MACOSX|\.)/.test(n));
      const usfmFiles = entries.filter(([n]) => /\.(usfm|sfm|ptx)$/i.test(n));
      const usxFiles = entries.filter(([n]) => /\.usx$/i.test(n));
      if (usfmFiles.length) { const B = new Builder(); for (const [, d] of usfmFiles) usfm(decode(d), B); return B.result('USFM (zip)'); }
      if (usxFiles.length) { const B = new Builder(); for (const [, d] of usxFiles) usx(parseXml(decode(d)), B); return B.result('USX (zip)'); }
      // Multiple single-book text files (USFM without extension) or one main file
      const best = entries.sort((a, b) => b[1].length - a[1].length)[0];
      if (!best) throw new Error('The zip file is empty.');
      const txts = entries.filter(([, d]) => /\\id\s+[1-4A-Z]{3}/.test(decode(d.slice(0, 400))));
      if (txts.length > 1) { const B = new Builder(); for (const [, d] of txts) usfm(decode(d), B); return B.result('USFM (zip)'); }
      return parse(best[0], best[1], getSql);
    }
    return parseText(name, decode(bytes), getSql);
  }

  root.Importer = { parse, sanitize };
})(typeof self !== 'undefined' ? self : this);
