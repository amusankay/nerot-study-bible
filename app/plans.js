/* Reading plans: each plan is a list of days, each day a list of {book, chapter} readings. */
(function (root) {
  // Chapters per book (Protestant canon, KJV versification)
  const CHAPTERS = [50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31, 12, 8, 66, 52, 5, 48, 12, 14,
    3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4, 28, 16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 1, 1, 1, 22];

  function chapters(fromBook, toBook) {
    const out = [];
    for (let b = fromBook; b <= toBook; b++) for (let c = 1; c <= CHAPTERS[b - 1]; c++) out.push({ book: b, chapter: c });
    return out;
  }
  function spread(list, days) {
    const res = [];
    for (let d = 0; d < days; d++) {
      const a = Math.round((d * list.length) / days); const b = Math.round(((d + 1) * list.length) / days);
      res.push(list.slice(a, b));
    }
    return res;
  }
  function merge(...plans) {
    const n = Math.max(...plans.map((p) => p.length));
    return Array.from({ length: n }, (_, i) => plans.flatMap((p) => p[i] || []));
  }

  const PLANS = {
    'bible-year': { name: 'Whole Bible in a Year', desc: 'Genesis to Revelation in order, about 3–4 chapters a day.', build: () => spread(chapters(1, 66), 365) },
    'ot-nt-year': {
      name: 'Old & New Testament Together (1 year)',
      desc: 'Each day a portion of the Old Testament, a Psalm or Proverb, and a New Testament chapter.',
      build: () => {
        const ot = chapters(1, 39).filter((r) => r.book !== 19 && r.book !== 20);
        const wisdom = [...chapters(19, 19), ...chapters(20, 20)];
        return merge(spread(ot, 365), spread(wisdom, 365), spread(chapters(40, 66), 365));
      },
    },
    'nt-90': { name: 'New Testament in 90 Days', desc: 'All 260 chapters of the New Testament, about 3 a day.', build: () => spread(chapters(40, 66), 90) },
    'gospels-30': { name: 'The Four Gospels in 30 Days', desc: 'Matthew, Mark, Luke and John, about 3 chapters a day.', build: () => spread(chapters(40, 43), 30) },
    'psalms-proverbs': {
      name: 'Psalms & Proverbs in a Month',
      desc: 'Five Psalms and one chapter of Proverbs each day for 31 days.',
      build: () => merge(spread(chapters(19, 19), 31), spread(chapters(20, 20), 31)),
    },
    'nt-year': { name: 'New Testament in a Year', desc: 'A gentle pace: one chapter most days.', build: () => spread(chapters(40, 66), 365) },
  };

  const cache = {};
  function getPlan(id) {
    if (!PLANS[id]) return null;
    if (!cache[id]) cache[id] = PLANS[id].build();
    return cache[id];
  }

  // ------------------------------------------------------------ user-made plans
  // A custom plan definition: { id, name, books: [1..66], amount, unit: 'days'|'weeks'|'months'|'years',
  //   readDays: [0..6] (weekdays to read on, 0 = Sunday), balance: 'verses'|'chapters', together: bool,
  //   ranges: [{book, from, to}] (selected chapters, in addition to whole books),
  //   schedule: 'length'|'dates', start: 'YYYY-MM-DD' ('' = the day it is started), end: 'YYYY-MM-DD' (dates schedule) }
  const DAY = 86400000;
  function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  /** Number of calendar days a plan lasts when it starts on `start` (YYYY-MM-DD). */
  function totalDays(def, start) {
    if (def.schedule === 'dates' && def.end) return Math.max(1, Math.round((parseDate(def.end) - parseDate(start)) / DAY) + 1);
    const n = Math.max(1, Math.floor(def.amount) || 1);
    if (def.unit === 'weeks') return n * 7;
    if (def.unit === 'months' || def.unit === 'years') {
      const a = parseDate(start); const b = new Date(a);
      if (def.unit === 'months') b.setMonth(b.getMonth() + n); else b.setFullYear(b.getFullYear() + n);
      return Math.max(1, Math.round((b - a) / DAY));
    }
    return n;
  }
  /** Split items into `slots` consecutive groups with roughly equal total weight; chapters are never split. */
  function spreadWeighted(list, slots, weight) {
    const res = Array.from({ length: slots }, () => []);
    const w = list.map((r) => Math.max(1, weight(r)));
    const total = w.reduce((a, b) => a + b, 0);
    let cum = 0;
    list.forEach((r, i) => {
      const k = Math.min(slots - 1, Math.floor(((cum + w[i] / 2) / total) * slots));
      res[k].push(r); cum += w[i];
    });
    return res;
  }
  /**
   * Build the day-by-day schedule. Returns an array with one entry per calendar day; each entry is a list of
   * {book, chapter} readings. Days the reader chose not to read on carry `rest = true`.
   */
  function buildCustom(def, start, verseCount) {
    const days = totalDays(def, start);
    const readDays = def.readDays && def.readDays.length ? def.readDays : [0, 1, 2, 3, 4, 5, 6];
    const s = parseDate(start);
    const isRead = Array.from({ length: days }, (_, i) => readDays.includes(new Date(s.getTime() + i * DAY + 3600000 * 12).getDay()));
    let slots = isRead.filter(Boolean).length;
    if (!slots) { isRead.fill(true); slots = days; }
    const all = planChapters(def);
    const weight = def.balance === 'chapters' || !verseCount ? () => 1 : (r) => verseCount(r.book, r.chapter) || 20;
    const ot = all.filter((r) => r.book < 40); const nt = all.filter((r) => r.book >= 40);
    const portions = def.together && ot.length && nt.length
      ? merge(spreadWeighted(ot, slots, weight), spreadWeighted(nt, slots, weight))
      : spreadWeighted(all, slots, weight);
    let k = 0;
    return isRead.map((r) => { if (!r) { const d = []; d.rest = true; return d; } return portions[k++] || []; });
  }

  /** Every chapter a custom plan covers (whole books plus selected chapter ranges), once each, in Bible order. */
  function planChapters(def) {
    const seen = new Set(); const out = [];
    const add = (b, c) => { const k = b * 1000 + c; if (b >= 1 && b <= 66 && c >= 1 && c <= CHAPTERS[b - 1] && !seen.has(k)) { seen.add(k); out.push({ book: b, chapter: c }); } };
    for (const b of def.books || []) for (let c = 1; c <= (CHAPTERS[b - 1] || 0); c++) add(b, c);
    for (const r of def.ranges || []) for (let c = Math.min(r.from, r.to); c <= Math.max(r.from, r.to); c++) add(r.book, c);
    return out.sort((a, b) => a.book - b.book || a.chapter - b.chapter);
  }

  // Handy groups of books for the plan builder
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const GROUPS = [
    ['Whole Bible', range(1, 66)], ['Old Testament', range(1, 39)], ['New Testament', range(40, 66)],
    ['Law (Genesis–Deuteronomy)', range(1, 5)], ['History (Joshua–Esther)', range(6, 17)], ['Poetry & Wisdom', range(18, 22)],
    ['Psalms', [19]], ['Proverbs', [20]], ['Psalms & Proverbs', [19, 20]], ['Prophets', range(23, 39)],
    ['Gospels', range(40, 43)], ['Gospels & Acts', range(40, 44)], ["Paul's letters", range(45, 57)],
    ['General letters & Revelation', range(58, 66)],
  ];

  root.Plans = { PLANS, CHAPTERS, getPlan, buildCustom, planChapters, totalDays, GROUPS };
})(typeof self !== 'undefined' ? self : this);
