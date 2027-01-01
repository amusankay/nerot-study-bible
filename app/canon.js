/* Book list, abbreviations and scripture reference parsing. Works in Node and in the browser. */
(function (root) {
  // [number, display name, usfm code, osis code, extra aliases...]
  const BOOKS = [
    [1, 'Genesis', 'GEN', 'Gen', 'ge', 'gn'], [2, 'Exodus', 'EXO', 'Exod', 'ex', 'exo'],
    [3, 'Leviticus', 'LEV', 'Lev', 'le', 'lv'], [4, 'Numbers', 'NUM', 'Num', 'nu', 'nm', 'nb'],
    [5, 'Deuteronomy', 'DEU', 'Deut', 'de', 'dt'], [6, 'Joshua', 'JOS', 'Josh', 'jsh'],
    [7, 'Judges', 'JDG', 'Judg', 'jg', 'jdgs'], [8, 'Ruth', 'RUT', 'Ruth', 'ru', 'rth'],
    [9, '1 Samuel', '1SA', '1Sam', '1 sa', 'i samuel', '1st samuel', 'first samuel', '1 kingdoms'],
    [10, '2 Samuel', '2SA', '2Sam', '2 sa', 'ii samuel', '2nd samuel', 'second samuel', '2 kingdoms'],
    [11, '1 Kings', '1KI', '1Kgs', '1 ki', 'i kings', '1st kings', 'first kings', '1 kgs', '3 kingdoms'],
    [12, '2 Kings', '2KI', '2Kgs', '2 ki', 'ii kings', '2nd kings', 'second kings', '2 kgs', '4 kingdoms'],
    [13, '1 Chronicles', '1CH', '1Chr', '1 ch', 'i chronicles', '1st chronicles', 'first chronicles', '1 chron'],
    [14, '2 Chronicles', '2CH', '2Chr', '2 ch', 'ii chronicles', '2nd chronicles', 'second chronicles', '2 chron'],
    [15, 'Ezra', 'EZR', 'Ezra', 'ezr'], [16, 'Nehemiah', 'NEH', 'Neh', 'ne'],
    [17, 'Esther', 'EST', 'Esth', 'es', 'esth'], [18, 'Job', 'JOB', 'Job', 'jb'],
    [19, 'Psalms', 'PSA', 'Ps', 'psalm', 'ps', 'psa', 'pss', 'psm'], [20, 'Proverbs', 'PRO', 'Prov', 'pr', 'prv', 'prov'],
    [21, 'Ecclesiastes', 'ECC', 'Eccl', 'ec', 'eccl', 'qoh', 'qoheleth'],
    [22, 'Song of Solomon', 'SNG', 'Song', 'song of songs', 'so', 'sos', 'song', 'canticles', 'cant', 'ss'],
    [23, 'Isaiah', 'ISA', 'Isa', 'is'], [24, 'Jeremiah', 'JER', 'Jer', 'je', 'jr'],
    [25, 'Lamentations', 'LAM', 'Lam', 'la'], [26, 'Ezekiel', 'EZK', 'Ezek', 'eze', 'ezk', 'ezek'],
    [27, 'Daniel', 'DAN', 'Dan', 'da', 'dn'], [28, 'Hosea', 'HOS', 'Hos', 'ho'],
    [29, 'Joel', 'JOL', 'Joel', 'joe', 'jl'], [30, 'Amos', 'AMO', 'Amos', 'am'],
    [31, 'Obadiah', 'OBA', 'Obad', 'ob', 'obad'], [32, 'Jonah', 'JON', 'Jonah', 'jnh', 'jon'],
    [33, 'Micah', 'MIC', 'Mic', 'mi'], [34, 'Nahum', 'NAM', 'Nah', 'na'],
    [35, 'Habakkuk', 'HAB', 'Hab', 'hb'], [36, 'Zephaniah', 'ZEP', 'Zeph', 'zp', 'zeph'],
    [37, 'Haggai', 'HAG', 'Hag', 'hg'], [38, 'Zechariah', 'ZEC', 'Zech', 'zc', 'zech'],
    [39, 'Malachi', 'MAL', 'Mal', 'ml'], [40, 'Matthew', 'MAT', 'Matt', 'mt', 'matt'],
    [41, 'Mark', 'MRK', 'Mark', 'mk', 'mr', 'mrk'], [42, 'Luke', 'LUK', 'Luke', 'lk', 'lu'],
    [43, 'John', 'JHN', 'John', 'jn', 'jhn', 'joh'], [44, 'Acts', 'ACT', 'Acts', 'ac', 'act'],
    [45, 'Romans', 'ROM', 'Rom', 'ro', 'rm'],
    [46, '1 Corinthians', '1CO', '1Cor', '1 co', 'i corinthians', '1st corinthians', 'first corinthians'],
    [47, '2 Corinthians', '2CO', '2Cor', '2 co', 'ii corinthians', '2nd corinthians', 'second corinthians'],
    [48, 'Galatians', 'GAL', 'Gal', 'ga'], [49, 'Ephesians', 'EPH', 'Eph', 'ephes'],
    [50, 'Philippians', 'PHP', 'Phil', 'php', 'pp', 'philip'], [51, 'Colossians', 'COL', 'Col', 'co'],
    [52, '1 Thessalonians', '1TH', '1Thess', '1 th', 'i thessalonians', '1st thessalonians', 'first thessalonians'],
    [53, '2 Thessalonians', '2TH', '2Thess', '2 th', 'ii thessalonians', '2nd thessalonians', 'second thessalonians'],
    [54, '1 Timothy', '1TI', '1Tim', '1 ti', 'i timothy', '1st timothy', 'first timothy'],
    [55, '2 Timothy', '2TI', '2Tim', '2 ti', 'ii timothy', '2nd timothy', 'second timothy'],
    [56, 'Titus', 'TIT', 'Titus', 'ti', 'tit'], [57, 'Philemon', 'PHM', 'Phlm', 'phm', 'philem', 'pm'],
    [58, 'Hebrews', 'HEB', 'Heb', 'he'], [59, 'James', 'JAS', 'Jas', 'jm', 'jas'],
    [60, '1 Peter', '1PE', '1Pet', '1 pe', 'i peter', '1st peter', 'first peter', '1 pt'],
    [61, '2 Peter', '2PE', '2Pet', '2 pe', 'ii peter', '2nd peter', 'second peter', '2 pt'],
    [62, '1 John', '1JN', '1John', '1 jn', 'i john', '1st john', 'first john', '1 jo', '1 joh'],
    [63, '2 John', '2JN', '2John', '2 jn', 'ii john', '2nd john', 'second john', '2 jo', '2 joh'],
    [64, '3 John', '3JN', '3John', '3 jn', 'iii john', '3rd john', 'third john', '3 jo', '3 joh'],
    [65, 'Jude', 'JUD', 'Jude', 'jud', 'jd'], [66, 'Revelation', 'REV', 'Rev', 'revelation of john', 'revelations', 're', 'rv', 'apocalypse'],
    [67, 'Tobit', 'TOB', 'Tob', 'tb'], [68, 'Judith', 'JDT', 'Jdt', 'jdth'],
    [69, 'Wisdom', 'WIS', 'Wis', 'wisdom of solomon', 'ws'], [70, 'Sirach', 'SIR', 'Sir', 'ecclesiasticus', 'ecclus'],
    [71, 'Baruch', 'BAR', 'Bar'], [72, '1 Maccabees', '1MA', '1Macc', '1 macc', 'i maccabees', '1 mac'],
    [73, '2 Maccabees', '2MA', '2Macc', '2 macc', 'ii maccabees', '2 mac'], [74, '1 Esdras', '1ES', '1Esd', 'i esdras', '3 esdras'],
    [75, '2 Esdras', '2ES', '2Esd', 'ii esdras', '4 esdras'], [76, 'Prayer of Manasseh', 'MAN', 'PrMan', 'prayer of manasses', 'pr man'],
    [77, 'Psalm 151', 'PS2', 'AddPs', 'additional psalm', 'ps 151'], [78, 'Laodiceans', 'LAO', 'EpLao'],
  ];

  // MyBible numbering (book_number) -> canonical number
  const MYBIBLE = {
    10: 1, 20: 2, 30: 3, 40: 4, 50: 5, 60: 6, 70: 7, 80: 8, 90: 9, 100: 10, 110: 11, 120: 12, 130: 13, 140: 14,
    150: 15, 160: 16, 190: 17, 220: 18, 230: 19, 240: 20, 250: 21, 260: 22, 290: 23, 300: 24, 310: 25, 330: 26,
    340: 27, 350: 28, 360: 29, 370: 30, 380: 31, 390: 32, 400: 33, 410: 34, 420: 35, 430: 36, 440: 37, 450: 38,
    460: 39, 470: 40, 480: 41, 490: 42, 500: 43, 510: 44, 520: 45, 530: 46, 540: 47, 550: 48, 560: 49, 570: 50,
    580: 51, 590: 52, 600: 53, 610: 54, 620: 55, 630: 56, 640: 57, 650: 58, 660: 59, 670: 60, 680: 61, 690: 62,
    700: 63, 710: 64, 720: 65, 730: 66, 170: 67, 180: 68, 270: 69, 280: 70, 320: 71, 462: 72, 464: 73, 165: 74,
    468: 75, 790: 76,
  };

  const byNum = {};
  const alias = new Map();
  const norm = (s) => String(s).toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  for (const [n, name, usfm, osis, ...rest] of BOOKS) {
    byNum[n] = { num: n, name, usfm, osis, testament: n <= 39 ? 'OT' : n <= 66 ? 'NT' : 'AP' };
    for (const a of [name, usfm, osis, ...rest]) {
      const k = norm(a);
      alias.set(k, n);
      alias.set(k.replace(/ /g, ''), n);
    }
  }
  // Roman numeral / ordinal prefixes for numbered books
  for (const [n, name] of BOOKS) {
    const m = name.match(/^([123]) (.+)$/);
    if (!m) continue;
    const base = norm(m[2]);
    const roman = ['i', 'ii', 'iii'][m[1] - 1];
    for (const p of [m[1], roman]) {
      alias.set(`${p} ${base}`, n);
      alias.set(`${p}${base}`, n);
    }
  }

  // Unique prefix matching over full names, e.g. "gal", "philip", "1 thes"
  const fullNames = BOOKS.map(([n, name]) => [norm(name).replace(/ /g, ''), n]);

  function bookNumber(input) {
    if (input == null) return null;
    if (typeof input === 'number') return byNum[input] ? input : null;
    let k = norm(input);
    if (/^\d+$/.test(k)) { const n = +k; return byNum[n] ? n : null; }
    if (alias.has(k)) return alias.get(k);
    k = k.replace(/^(first|1st)\s*/, '1').replace(/^(second|2nd)\s*/, '2').replace(/^(third|3rd)\s*/, '3')
      .replace(/^iii\s+/, '3').replace(/^ii\s+/, '2').replace(/^i\s+/, '1');
    const c = k.replace(/ /g, '');
    if (alias.has(c)) return alias.get(c);
    if (c.length >= 2) {
      const hits = fullNames.filter(([fn]) => fn.startsWith(c));
      if (hits.length >= 1) {
        // prefer canonical books when ambiguous (e.g. "jud" -> Judges vs Jude handled by alias already)
        hits.sort((a, b) => a[1] - b[1]);
        if (hits.length === 1 || hits[0][1] <= 66) return hits[0][1];
      }
    }
    return null;
  }

  const SINGLE_CHAPTER = new Set([31, 57, 63, 64, 65]);

  function bookName(n) { return byNum[n] ? byNum[n].name : `Book ${n}`; }
  function bookShort(n) {
    const b = byNum[n]; if (!b) return String(n);
    const m = b.name.match(/^([123]) (.+)$/);
    return m ? `${m[1]} ${m[2].slice(0, 3)}` : b.name.length <= 5 ? b.name : b.name.slice(0, 3);
  }

  /**
   * Parse a reference string. Returns an array of {book, chapter, verse, verseEnd} (verse may be null).
   * Supports "John 3:16", "jn 3:16-18", "Rom 8", "1 Cor 13:4,7", "Ps 23; Isa 53:5". A bare chapter or
   * verse continues the previous book, e.g. "Gen 1:1; 2:3".
   */
  function parseRefs(text, ctxBook) {
    const out = [];
    let lastBook = ctxBook || null;
    let lastChapter = null;
    for (const raw of String(text).split(/[;\n]/)) {
      const part = raw.trim();
      if (!part) continue;
      const m = part.match(/^((?:[1-3]|i{1,3}|first|second|third|1st|2nd|3rd)?\s*[a-z][a-z .]*?)?\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–]\s*(\d+))?((?:\s*,\s*\d+(?:\s*[-–]\s*\d+)?)*))?\s*$/i);
      if (!m) continue;
      let book = lastBook;
      if (m[1] && m[1].trim()) {
        book = bookNumber(m[1].trim());
        if (!book) continue;
      }
      if (!book) continue;
      const ch = +m[2];
      if (!m[1] && m[3] == null && lastChapter && part.match(/^\d+$/) && out.length && out[out.length - 1].verse) {
        // bare number after a verse ref -> another verse of the same chapter
        out.push({ book, chapter: lastChapter, verse: ch, verseEnd: null });
        continue;
      }
      if (SINGLE_CHAPTER.has(book) && m[3] == null && ch > 1) {
        out.push({ book, chapter: 1, verse: ch, verseEnd: null });
        lastBook = book; lastChapter = 1;
        continue;
      }
      out.push({ book, chapter: ch, verse: m[3] ? +m[3] : null, verseEnd: m[4] ? +m[4] : null });
      if (m[5]) {
        for (const extra of m[5].split(',').map((s) => s.trim()).filter(Boolean)) {
          const [a, b] = extra.split(/[-–]/).map((s) => +s.trim());
          out.push({ book, chapter: ch, verse: a, verseEnd: b || null });
        }
      }
      lastBook = book; lastChapter = ch;
    }
    return out;
  }

  function formatRef(r, short) {
    const name = short ? bookShort(r.book) : bookName(r.book);
    if (!r.chapter) return name;
    let s = `${name} ${r.chapter}`;
    if (r.verse) s += `:${r.verse}`;
    if (r.verseEnd && r.verseEnd !== r.verse) s += `-${r.verseEnd}`;
    return s;
  }

  // Regex that finds scripture references inside running text (commentary, dictionary, notes)
  const nameAlts = Array.from(new Set([...alias.keys()].filter((k) => k.length >= 2 && !/^\d+$/.test(k))))
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\.?\\s*'));
  const REF_IN_TEXT = new RegExp(
    `\\b(${nameAlts.join('|')})\\.?\\s+(\\d{1,3})(?:\\s*:\\s*(\\d{1,3})(?:\\s*[-–]\\s*(\\d{1,3}))?((?:\\s*,\\s*\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?)*))?(?![\\d:])`,
    'gi');
  // References in text must look like real references: names of 1-2 letters need a chapter:verse
  function findRefs(text) {
    const res = [];
    REF_IN_TEXT.lastIndex = 0;
    let m;
    while ((m = REF_IN_TEXT.exec(text))) {
      const nm = m[1];
      const n = bookNumber(nm.replace(/\s+/g, ' '));
      if (!n) continue;
      if (nm.replace(/[\s.]/g, '').length <= 2 && !m[3]) continue;
      if (!m[3] && !/^[A-Z1-3]/.test(nm)) continue; // lower-case word followed by a number, e.g. "am 3"
      if (/^(is|am|so|he|ex|job|acts|mark|co|be|ma|na)$/i.test(nm) && !(m[3] && /^[A-Z]/.test(nm))) continue;
      res.push({ index: m.index, length: m[0].length, text: m[0], book: n, chapter: +m[2], verse: m[3] ? +m[3] : null, verseEnd: m[4] ? +m[4] : null });
    }
    return res;
  }

  const api = { BOOKS: Object.values(byNum), MYBIBLE, bookNumber, bookName, bookShort, parseRefs, formatRef, findRefs, byNum };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Canon = api;
})(typeof self !== 'undefined' ? self : this);
