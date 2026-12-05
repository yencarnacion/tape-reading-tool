// New York consolidated equities sessions. Standalone asset for offline replay.
(function(root, factory) {
  const api = factory();
  root.EquitySession = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis, function() {
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const calendars = new Map();
const dayMS = 86400000;
const key = t => new Date(t).toISOString().slice(0, 10);
const at = (year, month, day) => Date.UTC(year, month - 1, day);
function nthWeekday(year, month, weekday, occurrence) {
  const first = at(year, month, 1);
  return first + ((weekday - new Date(first).getUTCDay() + 7) % 7 + 7 * (occurrence - 1)) * dayMS;
}
function goodFriday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = (h + l - 7 * m + 114) % 31 + 1;
  return at(year, month, day) - 2 * dayMS;
}
// NYSE equity holidays and abbreviated late sessions:
// https://www.nyse.com/trade/hours-calendars (2026–2028 calendar).
function calendar(year) {
  if (calendars.has(year)) return calendars.get(year);
  const closed = new Set();
  const add = t => closed.add(key(t));
  const observe = (month, day, observeSaturday = true) => {
    const t = at(year, month, day), weekday = new Date(t).getUTCDay();
    add(t);
    if (weekday === 0) add(t + dayMS);
    else if (weekday === 6 && observeSaturday) add(t - dayMS);
  };
  // A Saturday New Year's Day does not close the preceding Friday.
  observe(1, 1, false);
  add(nthWeekday(year, 1, 1, 3));
  add(nthWeekday(year, 2, 1, 3));
  add(goodFriday(year));
  const lastMay = at(year, 6, 1) - dayMS;
  add(lastMay - (new Date(lastMay).getUTCDay() + 6) % 7 * dayMS);
  if (year >= 2022) observe(6, 19);
  observe(7, 4);
  add(nthWeekday(year, 9, 1, 1));
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  add(thanksgiving);
  observe(12, 25);
  // These days close regular trading at 13:00 and late trading at 17:00 ET.
  const early = new Set([key(thanksgiving + dayMS), key(at(year, 7, 3)), key(at(year, 12, 24))]);
  const result = {closed, early};
  calendars.set(year, result);
  return result;
}


// Cache by minute because charts ask about the same timestamps on every redraw.
const sessions = new Map();
function marketSessionAt(now = Date.now()) {
  const slot = Math.floor(now / 60000);
  if (sessions.has(slot)) return sessions.get(slot);
  const p = Object.fromEntries(clock.formatToParts(new Date(now)).map(v => [v.type, v.value]));
  const civil = at(+p.year, +p.month, +p.day);
  const minute = +p.hour * 60 + +p.minute;
  function trading(midnight) {
    const date = new Date(midnight);
    return date.getUTCDay() % 6 !== 0 && !calendar(date.getUTCFullYear()).closed.has(key(midnight));
  }
  const launch = at(2026, 12, 7);
  const next = civil + dayMS;
  const evening = minute >= 1260 && next >= launch && trading(next);
  const midnight = evening ? next : civil;
  const day = key(midnight), early = calendar(new Date(midnight).getUTCFullYear()).early.has(day);
  const closeMinute = early ? 1020 : 1200;
  const startMinute = midnight >= launch ? -180 : 240;
  // The NY offset is constant within each scheduled session, even on DST weekends.
  const localMidnightMS = slot * 60000 - minute * 60000 + (midnight - civil);
  const stamp = m => localMidnightMS + m * 60000;
  const sessionMinute = minute - (evening ? 1440 : 0);
  const open = trading(midnight) && sessionMinute >= startMinute && sessionMinute < closeMinute;
  const result = {day, minute, sessionMinute, open, overnight: open && sessionMinute < 240,
    startMinute, closeMinute, startMS:stamp(startMinute), endMS:stamp(closeMinute),
    regularStartMS:stamp(570), regularEndMS:stamp(early ? 780 : 960)};
  if (sessions.size >= 4096) sessions.clear();
  sessions.set(slot, result);
  return result;
}
return {marketSessionAt};
});
