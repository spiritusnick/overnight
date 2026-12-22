// Overnight: a small, dependency-free server that gathers free market data and news.
// It refreshes a source only when someone is looking and that source's data has aged out.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEEDS, QUOTE_GROUPS, UNIVERSE } from './feeds.mjs';
import { parseFeed, tagsFor, passesGate, splitPublisher, dedupe, num, parseFiling } from './lib.mjs';
import { MARKETS, earningsDates, usClock, marketStatus } from './public/sessions.js';
import { createEstimator, impliedOpen, futuresHours, rangePct, barAtOrBefore } from './estimate.mjs';

const PORT = +(process.env.PORT || 4100);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const SEC_UA = process.env.SEC_UA || 'Overnight dashboard contact@example.com';

async function get(url, { as = 'text', headers = {} } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': BROWSER, Accept: 'application/rss+xml, application/xml;q=0.9, application/json;q=0.9, */*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: AbortSignal.timeout(12000), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return as === 'json' ? res.json() : res.text();
}

const sources = new Map();
function source(name, ttlSec, fn, group = 'Data') {
  const s = { name, group, ttl: ttlSec * 1000, fn, data: null, at: 0, err: null, inflight: null };
  sources.set(name, s);
  return s;
}
function refresh(s) {
  if (s.inflight) return s.inflight;
  s.inflight = s.fn()
    .then((d) => { s.data = d; s.at = Date.now(); s.err = null; })
    .catch((e) => { s.err = e.message || String(e); s.lastTry = Date.now(); })
    .finally(() => { s.inflight = null; });
  return s.inflight;
}
function touch(s) {
  const retryAfter = s.err ? Math.min(s.ttl, 120000) : s.ttl;
  if (Date.now() - Math.max(s.at, s.lastTry || 0) >= retryAfter) refresh(s);
  return s.inflight;
}

// CNBC quotes ---------------------------------------------------------------
function shapeQuote(q) {
  const ext = q.ExtendedMktQuote;
  return {
    sym: q.symbol, name: q.name, short: q.shortName, open: num(q.open),
    last: num(q.last), lastText: q.last, chg: num(q.change), pct: num(q.change_pct), time: q.last_time,
    ext: ext ? { type: ext.type, last: num(ext.last), lastText: ext.last, chg: num(ext.change), pct: num(ext.change_pct), vol: num(ext.volume), volText: ext.volume_alt, time: ext.last_time } : null,
  };
}
async function cnbcQuotes(symbols) {
  const out = {};
  for (let i = 0; i < symbols.length; i += 40) {
    const batch = symbols.slice(i, i + 40).map(encodeURIComponent).join('%7C');
    const d = await get(`https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${batch}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`, { as: 'json' });
    const list = [d?.FormattedQuoteResult?.FormattedQuote ?? []].flat();
    for (const q of list) if (String(q.code) === '0' && q.last != null) out[q.symbol] = shapeQuote(q);
  }
  return out;
}

const groupSyms = [...new Set([...Object.values(QUOTE_GROUPS).flat(), ...MARKETS.map((m) => m.sym)])];
const quotes = source('CNBC quotes', 45, () => cnbcQuotes(groupSyms));

async function cnbcBars(sym) {
  const d = await get(`https://ts-api.cnbc.com/harmony/app/charts/1D.json?symbol=${encodeURIComponent(sym)}`, { as: 'json' });
  const bars = d?.barData?.priceBars || [];
  const last = bars.at(-1)?.tradeTimeinMills;
  if (!last) return [];
  // Keep the most recent trading stretch, thinned out for a sparkline.
  const recent = bars.filter((b) => +b.tradeTimeinMills >= +last - 864e5);
  const step = Math.max(1, Math.floor(recent.length / 80));
  return recent.filter((_, i) => i % step === 0 || i === recent.length - 1).map((b) => [+b.tradeTimeinMills, +b.close]);
}
const chartSyms = [...new Set([...QUOTE_GROUPS.futures, ...MARKETS.map((m) => m.sym)])];
const charts = source('CNBC charts', 300, async () => {
  const pairs = await Promise.all(chartSyms.map(async (s) => [s, await cnbcBars(s).catch(() => [])]));
  if (!pairs.some(([, b]) => b.length)) throw new Error('no chart data returned');
  return Object.fromEntries(pairs);
});

// News ----------------------------------------------------------------------
const firstSeen = new Map();
const loadedFeeds = new Set();
const feedSources = FEEDS.map((f) => source(f.name, (f.ttl || 300), async () => {
  const items = parseFeed(await get(f.url));
  if (!items.length) throw new Error('feed returned no items');
  const now = Date.now();
  const firstLoad = !loadedFeeds.has(f.name);
  loadedFeeds.add(f.name);
  return items
    .filter((i) => !f.gate || passesGate(i.title))
    .filter((i) => !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(i.title))
    .map((i) => {
      // A few feeds carry no dates. Those items are timed from when they first appear, and
      // anything already in the feed on the first load has no knowable time, so it stays out.
      if (i.t == null && !firstSeen.has(i.url)) firstSeen.set(i.url, firstLoad ? null : now);
      const t = i.t ?? firstSeen.get(i.url);
      const { title, publisher } = f.name.startsWith('Google News') ? splitPublisher(i.title) : { title: i.title, publisher: null };
      return { title, url: i.url, t: t == null ? null : Math.min(t, now), source: (publisher || f.name).replace(/\.com$/, ''), tags: tagsFor(title, f.tags) };
    })
    .filter((i) => i.t != null);
}, 'News'));

function allNews() {
  const cutoff = Date.now() - 4 * 864e5;
  const items = feedSources.flatMap((s) => s.data || []).filter((i) => i.t >= cutoff).sort((a, b) => b.t - a.t);
  return dedupe(items).slice(0, 500);
}

// Economic calendar ---------------------------------------------------------
const econ = source('Forex Factory calendar', 3600, async () => {
  const rows = await get('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { as: 'json' });
  return rows.filter((r) => ['High', 'Medium'].includes(r.impact)).map((r) => ({ title: r.title, country: r.country, t: Date.parse(r.date), impact: r.impact, forecast: r.forecast || null, previous: r.previous || null }));
});

// Earnings ------------------------------------------------------------------
const cap = (s) => num(String(s || '').replace(/[$,]/g, '')) || 0;
async function earningsFor(date) {
  const d = await get(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, { as: 'json' });
  return (d?.data?.rows || []).map((r) => ({ sym: r.symbol, name: r.name, when: r.time === 'time-pre-market' ? 'before open' : r.time === 'time-after-hours' ? 'after close' : '', eps: r.eps || null, forecast: r.epsForecast || null, surprise: num(r.surprise), cap: cap(r.marketCap) })).sort((a, b) => b.cap - a.cap);
}
const earnings = source('Nasdaq earnings', 1800, async () => {
  const { last, next } = earningsDates(Date.now());
  const [a, b] = await Promise.all([earningsFor(last), earningsFor(next)]);
  return { last: { date: last, rows: a }, next: { date: next, rows: b } };
});

// Active names on Nasdaq's board, used to widen the movers universe.
const active = source('Nasdaq most active', 900, async () => {
  const d = await get('https://api.nasdaq.com/api/marketmovers?assetclass=stocks', { as: 'json' });
  const s = d?.data?.STOCKS || {};
  return [s.MostActiveByDollarVolume, s.Nasdaq100Movers].flatMap((t) => t?.table?.rows || []).map((r) => r.symbol);
});

// Crowd ---------------------------------------------------------------------
const stocktwits = source('StockTwits trending', 600, async () => {
  const d = await get('https://api.stocktwits.com/api/2/trending/symbols.json', { as: 'json' });
  return (d.symbols || []).filter((s) => s.symbol).slice(0, 20).map((s) => ({ sym: s.symbol, title: s.title, cls: s.instrument_class, region: s.region, summary: s.trending_summary || null }));
});
const wsb = source('r/wallstreetbets', 900, async () => parseFeed(await get('https://www.reddit.com/r/wallstreetbets/hot/.rss?limit=15')).filter((p) => /[a-z]{3}/i.test(p.title)).slice(0, 12).map((p) => ({ title: p.title, url: p.url, t: p.t })));

// Filings -------------------------------------------------------------------
const filings = source('SEC 8-K filings', 300, async () => {
  const xml = await get('https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=include&count=100&output=atom', { headers: { 'User-Agent': SEC_UA } });
  return parseFeed(xml).map(parseFiling).filter((f) => f.form.startsWith('8-K') && f.material);
});

// Sentiment -----------------------------------------------------------------
const fearGreed = source('CNN Fear & Greed', 1800, async () => {
  const d = await get('https://production.dataviz.cnn.io/index/fearandgreed/graphdata', { as: 'json', headers: { Referer: 'https://www.cnn.com/markets/fear-and-greed', Origin: 'https://www.cnn.com', Accept: 'application/json' } });
  const f = d.fear_and_greed;
  return { score: Math.round(f.score), rating: f.rating, prev: Math.round(f.previous_close), week: Math.round(f.previous_1_week), t: Date.parse(f.timestamp) };
});
const cryptoFear = source('Crypto Fear & Greed', 3600, async () => {
  const d = await get('https://api.alternative.me/fng/?limit=2', { as: 'json' });
  const [a, b] = d.data;
  return { score: +a.value, rating: a.value_classification, prev: b ? +b.value : null };
});

// After-hours movers --------------------------------------------------------
const movers = source('Extended-hours movers', 180, async () => {
  const reporters = (earnings.data?.last.rows || []).concat(earnings.data?.next.rows || []).filter((r) => r.cap >= 1e9).map((r) => r.sym);
  const trending = (stocktwits.data || []).filter((s) => s.region === 'US' && s.cls === 'Stock').map((s) => s.sym);
  const universe = [...new Set([...UNIVERSE, ...reporters, ...(active.data || []), ...trending])];
  const q = await cnbcQuotes(universe);
  const rows = Object.values(q)
    .filter((x) => x.ext && x.ext.pct != null && x.ext.last != null && (x.ext.vol ?? 0) >= 20000)
    .map((x) => ({ sym: x.sym, name: x.name, close: x.last, dayPct: x.pct, last: x.ext.last, lastText: x.ext.lastText, pct: x.ext.pct, vol: x.ext.vol, volText: x.ext.volText, type: x.ext.type, time: x.ext.time }));
  const sorted = rows.sort((a, b) => b.pct - a.pct);
  return { scanned: Object.keys(q).length, up: sorted.filter((r) => r.pct > 0).slice(0, 15), down: sorted.filter((r) => r.pct < 0).slice(-15).reverse(), type: sorted[0]?.type ?? null, time: sorted[0]?.time ?? null };
});

// SPY opening estimate ------------------------------------------------------
const futuresBars = source('S&P futures history', 300, async () => {
  const d = await get('https://ts-api.cnbc.com/harmony/app/charts/5D.json?symbol=' + encodeURIComponent('@SP.1'), { as: 'json' });
  const bars = (d?.barData?.priceBars || []).map((b) => [+b.tradeTimeinMills, +b.close]);
  if (!bars.length) throw new Error('no futures bars returned');
  return bars;
});

function spyBaseline(now) {
  const q = quotes.data || {};
  const spy = q.SPY, es = q['@SP.1'], vix = q['.VIX'];
  const c = usClock(now);
  const ref = barAtOrBefore(futuresBars.data || [], c.lastClose);
  if (!spy?.last || !es?.last || !vix?.last || !ref) return null;
  const implied = impliedOpen(spy.last, es.last, ref[1]);
  const hours = futuresHours(now, c.nextOpen);
  const width = rangePct(vix.last, hours) / 100;
  return { close: spy.last, esNow: es.last, esAtClose: ref[1], implied, low: +(implied * (1 - width)).toFixed(2), high: +(implied * (1 + width)).toFixed(2), futuresHoursLeft: +hours.toFixed(1), afterHours: spy.ext?.last ?? null, target: c.nextOpen };
}

function estimateContext(now) {
  const c = usClock(now);
  const q = quotes.data || {};
  const brief = (sym) => (q[sym] ? { last: q[sym].last, pctChange: q[sym].pct } : null);
  const headlines = allNews().filter((n) => n.t >= c.lastClose)
    .sort((a, b) => b.also.length - a.also.length || b.t - a.t)
    .slice(0, 40).map((n) => ({ title: n.title, source: n.source, alsoIn: n.also.length }));
  return {
    now: new Date(now).toISOString(), nextOpen: new Date(c.nextOpen).toISOString(), lastUsClose: new Date(c.lastClose).toISOString(),
    futuresTrading: !!marketStatus(MARKETS[0], now).current,
    world: Object.fromEntries(MARKETS.map((m) => [m.index, brief(m.sym)])),
    cross: Object.fromEntries(Object.values(QUOTE_GROUPS).flat().filter((s) => s !== 'SPY').map((s) => [q[s]?.name || s, brief(s)])),
    fearGreed: fearGreed.data ? { score: fearGreed.data.score, rating: fearGreed.data.rating } : null,
    eventsBeforeOpen: (econ.data || []).filter((e) => e.t >= now && e.t <= c.nextOpen && e.impact === 'High').map((e) => ({ country: e.country, title: e.title, at: new Date(e.t).toISOString(), forecast: e.forecast })),
    largeEarnings: { reported: (earnings.data?.last.rows || []).filter((r) => r.eps).slice(0, 8).map((r) => ({ sym: r.sym, surprisePct: r.surprise })), upcoming: (earnings.data?.next.rows || []).slice(0, 8).map((r) => ({ sym: r.sym, when: r.when })) },
    movers: movers.data ? { up: movers.data.up.slice(0, 6).map((r) => ({ sym: r.sym, pct: r.pct })), down: movers.data.down.slice(0, 6).map((r) => ({ sym: r.sym, pct: r.pct })) } : null,
    headlines,
  };
}

const estimator = createEstimator({
  file: join(dirname(fileURLToPath(import.meta.url)), 'data', 'estimates.json'),
  baseline: spyBaseline,
  context: estimateContext,
  spyQuote: () => quotes.data?.SPY,
  refreshData: () => Promise.race([Promise.allSettled([...sources.values()].map(touch)), new Promise((r) => setTimeout(r, 20000))]),
});
// This runs whether or not the page is open, so every open gets an estimate to score.
const keepQuotesFresh = () => Promise.allSettled([quotes, futuresBars].map(touch)).then(() => estimator.tick()).catch((e) => console.error(e));
setTimeout(keepQuotesFresh, 20000);
setInterval(keepQuotesFresh, 300000);

// API -----------------------------------------------------------------------
function statePayload() {
  const now = Date.now();
  const reported = (earnings.data?.last.rows || []);
  return {
    now,
    quotes: quotes.data || {},
    charts: charts.data || {},
    news: allNews(),
    econ: econ.data || [],
    earnings: earnings.data ? { last: { date: earnings.data.last.date, rows: reported.slice(0, 60) }, next: { date: earnings.data.next.date, rows: earnings.data.next.rows.slice(0, 60) } } : null,
    movers: movers.data,
    spy: estimator.view(now),
    filings: (filings.data || []).slice(0, 40),
    crowd: { stocktwits: stocktwits.data || [], wsb: wsb.data || [] },
    sentiment: { stocks: fearGreed.data, crypto: cryptoFear.data },
    sources: [...sources.values()].map((s) => ({ name: s.name, group: s.group, at: s.at || null, err: s.err })),
  };
}

let everLoaded = false;
async function ensureFresh() {
  const pending = [...sources.values()].map(touch).filter(Boolean);
  if (!everLoaded) {
    // Movers needs earnings and trending first, so the first load waits for them.
    await Promise.race([Promise.allSettled(pending), new Promise((r) => setTimeout(r, 15000))]);
    await refresh(movers);
    everLoaded = true;
  }
}

const TYPES = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml' };

function send(req, res, status, type, body, cache = 'no-store') {
  const headers = { 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' };
  let out = Buffer.from(body);
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '') && out.length > 1024) { out = gzipSync(out); headers['Content-Encoding'] = 'gzip'; }
  res.writeHead(status, headers);
  res.end(out);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/state') {
      await ensureFresh();
      return send(req, res, 200, 'application/json', JSON.stringify(statePayload()));
    }
    if (url.pathname === '/api/quotes') {
      const syms = (url.searchParams.get('s') || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => /^[A-Z0-9.\-=@]{1,12}$/.test(s)).slice(0, 25);
      return send(req, res, 200, 'application/json', JSON.stringify(syms.length ? await cnbcQuotes(syms) : {}));
    }
    if (url.pathname === '/healthz') return send(req, res, 200, 'text/plain', 'ok');
    const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
    const file = join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC) || !TYPES[extname(file)]) return send(req, res, 404, 'text/plain', 'Not found');
    return send(req, res, 200, TYPES[extname(file)], await readFile(file), 'no-cache');
  } catch (e) {
    if (e.code === 'ENOENT') return send(req, res, 404, 'text/plain', 'Not found');
    console.error(new Date().toISOString(), e);
    return send(req, res, 502, 'text/plain', 'Upstream error');
  }
});

server.listen(PORT, HOST, () => console.log(`Overnight on http://${HOST}:${PORT}`, new Date(usClock(Date.now()).nextOpen).toISOString()));
