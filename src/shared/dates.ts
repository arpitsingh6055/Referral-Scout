/**
 * Dates written the way a form wants them. ChatGPT gives every date as YYYY-MM-DD (or YYYY-MM); a form shows what it
 * wants either as a format ("DD/MM/YYYY") or as an example date in its placeholder ("16 June 2014", Keka). A date in
 * any other shape is rejected or cleared by the site's date picker, which is how dates were left empty.
 */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Year, month and day from an ISO date or month ("2023-08-01", "2023-08"). A month alone is its first day. */
export function isoParts(iso: string): { y: string; m: number; d: number } | null {
  const hit = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(iso.trim());
  if (!hit) return null;
  const m = Number(hit[2]);
  const d = hit[3] ? Number(hit[3]) : 1;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y: hit[1]!, m, d };
}

/** Whether a placeholder or hint is a date format or an example date, so the box it belongs to takes a date. */
export function looksLikeDateHint(hint: string): boolean {
  const h = hint.trim().toLowerCase();
  if (!h || h.length > 40) return false;
  if (/\b(dd|mm|yyyy|yy)\b/.test(h) && /[/\-. ]/.test(h)) return true;
  if (/^\d{1,4}[/\-.]\d{1,2}[/\-.]\d{2,4}$/.test(h)) return true;
  const month = MONTHS.some(name => h.includes(name.slice(0, 3)));
  return month && /\b\d{4}\b/.test(h) && /^[\w\s,.-]+$/.test(h);
}

/**
 * The date written like the hint: a format ("DD/MM/YYYY", "MM-DD-YYYY", "MMM YYYY") or an example ("16 June 2014",
 * "Jun 16, 2014", "16/06/2014", "2014-06-16"). Without a usable hint the ISO date is returned unchanged.
 */
export function formatDateLike(hint: string, iso: string): string {
  const p = isoParts(iso);
  if (!p) return iso;
  const dd = String(p.d).padStart(2, '0');
  const mm = String(p.m).padStart(2, '0');
  const full = cap(MONTHS[p.m - 1]!);
  const short = full.slice(0, 3);
  const h = hint.trim();
  if (!h) return iso;
  // A written format.
  if (/\b(dd|mm|yyyy|yy|mmm+|d|m)\b/i.test(h) && /y/i.test(h)) {
    return h.replace(/yyyy|yy|mmmm|mmm|mm|dd|m|d/gi, token => {
      const t = token.toLowerCase();
      if (t === 'yyyy') return p.y;
      if (t === 'yy') return p.y.slice(2);
      if (t === 'mmmm') return full;
      if (t === 'mmm') return short;
      if (t === 'mm') return mm;
      if (t === 'dd') return dd;
      if (t === 'm') return String(p.m);
      return String(p.d);
    });
  }
  // An example with the month written out: keep its order, its separators and its month length.
  const named = MONTHS.findIndex(name => h.toLowerCase().includes(name.slice(0, 3)));
  if (named >= 0) {
    const word = /[a-z]+/i.exec(h.slice(h.toLowerCase().indexOf(MONTHS[named]!.slice(0, 3))))![0];
    const month = word.length > 3 ? full : short;
    const hasDay = /\b\d{1,2}\b/.test(h.replace(/\b\d{4}\b/, ''));
    return (
      h
        .replace(/\b\d{4}\b/, '\u0000Y')
        .replace(word, '\u0000M')
        .replace(/\b\d{1,2}(st|nd|rd|th)?\b/, hasDay ? '\u0000D' : '$&')
        .replace('\u0000Y', p.y)
        .replace('\u0000M', month)
        // "06 June" pads the day; "16 June" does not say, and a plain day is what such a box shows.
        .replace('\u0000D', /^0\d/.test(/\b\d{1,2}\b/.exec(h.replace(/\b\d{4}\b/, ''))?.[0] ?? '') ? dd : String(p.d))
    );
  }
  // A numeric example: the four-digit part is the year; with a day over 12 the order is plain, otherwise the
  // country's habit decides it, and an Indian or European form writes the day first.
  const nums = /^(\d{1,4})([/\-.])(\d{1,2})\2(\d{2,4})$/.exec(h);
  if (nums) {
    const [, a, sep, b] = nums;
    if (a!.length === 4) return [p.y, mm, dd].join(sep);
    const monthFirst = Number(b) > 12;
    return monthFirst ? [mm, dd, p.y].join(sep) : [dd, mm, p.y].join(sep);
  }
  return iso;
}
