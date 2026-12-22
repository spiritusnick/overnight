// Exchange schedules and clock maths. Shared by the browser and the server.
export const CT = 'America/Chicago';

// NYSE full closures and 1 PM ET early closes. Extend each year.
const US_HOLIDAYS = new Set(['2026-11-26','2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24']);
const US_EARLY = new Set(['2026-11-27','2026-12-24','2027-11-26']);

// In the order the trading day moves around the world after the US close.
export const MARKETS = [
  { id:'fut', name:'US futures', index:'S&P 500 futures', sym:'@SP.1', tz:CT, kind:'cme' },
  { id:'syd', name:'Sydney', index:'ASX 200', sym:'.AXJO', tz:'Australia/Sydney', hours:[['10:00','16:00']] },
  { id:'tyo', name:'Tokyo', index:'Nikkei 225', sym:'.N225', tz:'Asia/Tokyo', hours:[['09:00','11:30'],['12:30','15:30']] },
  { id:'sel', name:'Seoul', index:'KOSPI', sym:'.KS11', tz:'Asia/Seoul', hours:[['09:00','15:30']] },
  { id:'tpe', name:'Taipei', index:'TAIEX', sym:'.TWII', tz:'Asia/Taipei', hours:[['09:00','13:30']] },
  { id:'sha', name:'Shanghai', index:'Shanghai Comp', sym:'.SSEC', tz:'Asia/Shanghai', hours:[['09:30','11:30'],['13:00','15:00']] },
  { id:'hkg', name:'Hong Kong', index:'Hang Seng', sym:'.HSI', tz:'Asia/Hong_Kong', hours:[['09:30','12:00'],['13:00','16:00']] },
  { id:'bom', name:'Mumbai', index:'Nifty 50', sym:'.NSEI', tz:'Asia/Kolkata', hours:[['09:15','15:30']] },
  { id:'fra', name:'Frankfurt', index:'DAX', sym:'.GDAXI', tz:'Europe/Berlin', hours:[['09:00','17:30']] },
  { id:'par', name:'Paris', index:'CAC 40', sym:'.FCHI', tz:'Europe/Paris', hours:[['09:00','17:30']] },
  { id:'lon', name:'London', index:'FTSE 100', sym:'.FTSE', tz:'Europe/London', hours:[['08:00','16:30']] },
  { id:'nyc', name:'New York', index:'S&P 500', sym:'.SPX', tz:'America/New_York', kind:'us' },
];

const fmtCache = new Map();
function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts);
  if (!fmtCache.has(key)) fmtCache.set(key, new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }));
  return fmtCache.get(key);
}

function offsetMs(ms, tz) {
  const p = {};
  for (const { type, value } of fmt(tz, { hourCycle:'h23', year:'numeric', month:'numeric', day:'numeric', hour:'numeric', minute:'numeric', second:'numeric' }).formatToParts(ms)) p[type] = +value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

export function zoned(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = guess - offsetMs(guess, tz);
  return guess - offsetMs(first, tz);
}

export function localDate(ms, tz) {
  const p = {};
  for (const { type, value } of fmt(tz, { year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(ms)) p[type] = value;
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDays(date, n) {
  const t = new Date(date + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export const weekday = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
export const isUsTradingDay = (d) => weekday(d) % 6 !== 0 && !US_HOLIDAYS.has(d);

function daySpans(m, date) {
  const wd = weekday(date);
  if (m.kind === 'cme') {
    // CME equity index futures: Sunday 5 PM to Friday 4 PM CT, with a one-hour daily break.
    return wd <= 4 ? [{ start: zoned(date, '17:00', CT), end: zoned(addDays(date, 1), '16:00', CT), kind:'regular' }] : [];
  }
  if (m.kind === 'us') {
    if (!isUsTradingDay(date)) return [];
    const close = US_EARLY.has(date) ? '13:00' : '16:00';
    return [
      { start: zoned(date, '04:00', m.tz), end: zoned(date, '09:30', m.tz), kind:'pre' },
      { start: zoned(date, '09:30', m.tz), end: zoned(date, close, m.tz), kind:'regular' },
      { start: zoned(date, close, m.tz), end: zoned(date, US_EARLY.has(date) ? '17:00' : '20:00', m.tz), kind:'post' },
    ];
  }
  if (wd === 0 || wd === 6) return [];
  return m.hours.map(([o, c]) => ({ start: zoned(date, o, m.tz), end: zoned(date, c, m.tz), kind:'regular' }));
}

export function spans(m, from, to) {
  const out = [];
  const last = addDays(localDate(to, m.tz), 1);
  for (let d = addDays(localDate(from, m.tz), -1); d <= last; d = addDays(d, 1)) {
    for (const s of daySpans(m, d)) if (s.end > from && s.start < to) out.push(s);
  }
  return out.sort((a, b) => a.start - b.start);
}

const DAY = 864e5;

// Where a market stands right now: the span it is in, and the next one that opens.
export function marketStatus(m, now) {
  const list = spans(m, now, now + 10 * DAY);
  const current = list.find((s) => s.start <= now && now < s.end) || null;
  const next = list.find((s) => s.start > now && (m.kind !== 'us' || s.kind === 'regular' || !current)) || null;
  return { current, next };
}

export function usClock(now) {
  const nyc = MARKETS.find((m) => m.id === 'nyc');
  const list = spans(nyc, now - 10 * DAY, now + 10 * DAY);
  const current = list.find((s) => s.start <= now && now < s.end) || null;
  const nextOpen = list.find((s) => s.kind === 'regular' && s.start > now);
  const lastClose = [...list].reverse().find((s) => s.kind === 'regular' && s.end <= now);
  return { phase: current ? current.kind : 'closed', currentEnd: current?.end ?? null, nextOpen: nextOpen.start, lastClose: lastClose.end };
}

// The 24 hours the page draws. It starts at the US close, and over a weekend it
// jumps ahead to Sunday because no stock market opens before then.
export function nightWindow(now) {
  let date = localDate(now, CT);
  if (now < zoned(date, '15:00', CT)) date = addDays(date, -1);
  const wd = weekday(date);
  if (wd === 5) date = addDays(date, 2);
  if (wd === 6) date = addDays(date, 1);
  const start = zoned(date, '15:00', CT);
  return { start, end: start + DAY };
}

// Trading dates whose earnings matter tonight: the last session reported, the next one to come.
export function earningsDates(now) {
  const today = localDate(now, 'America/New_York');
  const afterOpen = now >= zoned(today, '09:30', 'America/New_York');
  let last = today;
  if (!afterOpen || !isUsTradingDay(last)) { last = addDays(last, -1); while (!isUsTradingDay(last)) last = addDays(last, -1); }
  let next = addDays(today, afterOpen || !isUsTradingDay(today) ? 1 : 0);
  while (!isUsTradingDay(next)) next = addDays(next, 1);
  return { last, next };
}
