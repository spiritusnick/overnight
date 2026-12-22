import { MARKETS, CT, spans, marketStatus, usClock, nightWindow, localDate } from './sessions.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');

const f = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: CT, ...opts });
const fTime = f({ hour:'numeric', minute:'2-digit' });
const fDay = f({ weekday:'long' });
const fShortDay = f({ weekday:'short' });
const fDate = f({ weekday:'short', month:'short', day:'numeric' });
const fDayTime = f({ weekday:'short', hour:'numeric', minute:'2-digit' });
const time = (t) => fTime.format(t);
const hourLabel = (t) => fTime.format(t).replace(':00', '').replace(' AM', 'a').replace(' PM', 'p').replace(/:(\d\d)/, ':$1');

const dayName = (t, now) => {
  const d = localDate(t, CT);
  if (d === localDate(now, CT)) return 'today';
  if (d === localDate(now + 864e5, CT)) return 'tomorrow';
  return fDay.format(t);
};
const at = (t, now) => `${dayName(t, now)} at ${time(t)} CT`;

function until(t, now) {
  const m = Math.max(0, Math.round((t - now) / 6e4));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}
function ago(t, now) {
  const m = Math.round((now - t) / 6e4);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

const cls = (n) => (n == null || n === 0 ? 'flat' : n > 0 ? 'up' : 'down');
const pct = (n) => (n == null ? '' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`);
const quotePage = (sym) => `https://www.cnbc.com/quotes/${encodeURIComponent(sym)}`;

let S = null;

// ?at=2026-11-03T22:00:00-06:00 previews the page at another moment.
const previewAt = Date.parse(new URLSearchParams(location.search).get('at') || '');
function clock() { return Number.isFinite(previewAt) ? previewAt : Date.now(); }

// Hero sentence --------------------------------------------------------------
function renderHeadline(now) {
  const c = usClock(now);
  const open = c.nextOpen;
  let h;
  if (c.phase === 'regular') h = `The US market is open until ${time(c.currentEnd)} CT.`;
  else if (c.phase === 'pre') h = `Pre-market is trading. The opening bell is ${at(open, now)}, in ${until(open, now)}.`;
  else if (c.phase === 'post') h = `After-hours is trading until ${time(c.currentEnd)} CT. The next open is ${at(open, now)}.`;
  else h = `The US market is closed. It opens ${at(open, now)}, in ${until(open, now)}.`;
  $('headline').textContent = h;

  const live = MARKETS.filter((m) => m.kind !== 'us' && marketStatus(m, now).current);
  const cash = live.filter((m) => m.id !== 'fut').map((m) => m.name);
  const parts = [];
  if (cash.length) parts.push(`Trading now: ${list(cash)}.`);
  if (live.some((m) => m.id === 'fut')) parts.push('US futures are trading.');
  if (!live.length) parts.push('Only crypto is trading right now.');
  const upcoming = MARKETS.filter((m) => m.kind !== 'us' && !marketStatus(m, now).current)
    .map((m) => ({ m, t: marketStatus(m, now).next?.start }))
    .filter((x) => x.t).sort((a, b) => a.t - b.t)[0];
  if (upcoming) parts.push(`${upcoming.m.name} ${upcoming.m.id === 'fut' ? 'reopen' : 'opens'} ${at(upcoming.t, now)}.`);
  $('subline').textContent = parts.join(' ');
}
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

// Sparkline ------------------------------------------------------------------
function sparkline(sym, q, h = 28) {
  const bars = S.charts[sym] || [];
  if (bars.length < 3) return '';
  const w = 100;
  const base = q && q.last != null && q.chg != null ? q.last - q.chg : null;
  const vals = bars.map((b) => b[1]);
  const lo = Math.min(...vals, base ?? Infinity), hi = Math.max(...vals, base ?? -Infinity);
  const x = (i) => (i / (bars.length - 1)) * w;
  const y = (v) => h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4);
  const pts = bars.map((b, i) => `${x(i).toFixed(2)},${y(b[1]).toFixed(1)}`).join(' ');
  const color = q && q.chg < 0 ? 'var(--down)' : q && q.chg > 0 ? 'var(--up)' : 'var(--haze)';
  const label = `${q?.short || sym}: ${vals[0]} to ${vals.at(-1)} over the last session`;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}" data-spark="${esc(sym)}">
    ${base != null ? `<line x1="0" x2="${w}" y1="${y(base).toFixed(1)}" y2="${y(base).toFixed(1)}" stroke="var(--done)" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : ''}
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

// SPY estimate ---------------------------------------------------------------
const usd = (n) => (n == null ? 'n/a' : `$${n.toFixed(2)}`);
function spyMoveText(n, close) {
  return `${n >= close ? '+' : '−'}${Math.abs(((n - close) / close) * 100).toFixed(2)}% from the close`;
}
function spyScale(b, ai) {
  const points = [b.low, b.high, b.close, b.implied, ai?.estimate].filter((n) => n != null);
  const lo = Math.min(...points), hi = Math.max(...points), pad = (hi - lo || 1) * 0.04;
  const x = (n) => (((n - lo + pad) / (hi - lo + 2 * pad)) * 100).toFixed(2);
  const mark = (n, kind, label) => `<i class="m ${kind}" style="left:${x(n)}%" data-tip="${esc(`${label}: ${usd(n)}`)}" aria-hidden="true"></i>`;
  return `<div class="scale" role="img" aria-label="Likely range ${usd(b.low)} to ${usd(b.high)}. Last close ${usd(b.close)}. Futures imply ${usd(b.implied)}.${ai ? ` AI estimate ${usd(ai.estimate)}.` : ''}">
    <i class="rng" style="left:${x(b.low)}%;width:${(x(b.high) - x(b.low)).toFixed(2)}%" data-tip="${esc(`Likely range: ${usd(b.low)} to ${usd(b.high)}`)}"></i>
    ${mark(b.close, 'close', 'Last close')}${mark(b.implied, 'fut', 'Futures imply')}${ai ? mark(ai.estimate, 'ai', 'AI estimate') : ''}
  </div>
  <ul class="scale-key">
    <li><i class="k close"></i>Last close ${usd(b.close)}</li>
    <li><i class="k fut"></i>Futures imply ${usd(b.implied)}</li>
    ${ai ? `<li><i class="k ai"></i>AI estimate ${usd(ai.estimate)}</li>` : ''}
    <li><i class="k rng"></i>Likely range ${usd(b.low)} to ${usd(b.high)}</li>
  </ul>`;
}
function spyRecord(sp, now) {
  const s = sp.scoreboard;
  if (!s) return '<p class="note">Track record starts after the first open. Each estimate gets scored against the real opening price.</p>';
  const miss = (v, a) => (v == null ? '' : `$${Math.abs(v - a).toFixed(2)}`);
  return `<details class="record"><summary>Track record: AI missed by ${usd(s.ai)} on average, futures alone by ${usd(s.futures)}, over ${s.count} ${s.count === 1 ? 'open' : 'opens'}</summary>
    <p class="note">The last close alone missed by ${usd(s.close)}. The open landed inside the range ${s.inRange} of ${s.count} times.</p>
    <table class="tbl"><thead><tr><th scope="col">Open</th><th scope="col">Actual</th><th scope="col">AI</th><th scope="col">AI miss</th><th scope="col">Futures miss</th></tr></thead><tbody>${sp.history.map((h) => `<tr><td>${esc(fDate.format(h.target))}</td><td>${usd(h.actual)}</td><td>${usd(h.estimate)}</td><td>${miss(h.estimate, h.actual)}</td><td>${miss(h.implied, h.actual)}</td></tr>`).join('')}</tbody></table>
  </details>`;
}
function renderSpy(now) {
  const sp = S.spy;
  if (!sp) return;
  const c = usClock(now);
  if (c.phase === 'regular') {
    const h = sp.history[0];
    const today = h && localDate(h.target, CT) === localDate(now, CT);
    $('spy').innerHTML = `<h2 id="spy-h">SPY at the open</h2>${today
      ? `<div class="spy-top"><p class="spy-num">${usd(h.actual)}</p><p class="spy-for">Opened today. The AI said ${usd(h.estimate)} and missed by $${Math.abs(h.estimate - h.actual).toFixed(2)}. Futures implied ${usd(h.implied)}.</p></div>`
      : '<p class="note">Today\'s open is being scored. The next estimate starts after the 3:00 PM CT close.</p>'}${spyRecord(sp, now)}`;
    return;
  }
  const b = sp.baseline, ai = sp.ai;
  if (!b) {
    $('spy').innerHTML = '<h2 id="spy-h">SPY at the open</h2><p class="empty">No estimate yet because SPY or futures data is missing. It retries in 5 minutes.</p>';
    return;
  }
  const dest = `${dayName(c.nextOpen, now) === 'today' ? "today's" : `${cap(dayName(c.nextOpen, now))}'s`} open`;
  const big = ai ? ai.estimate : b.implied;
  const status = ai
    ? `Speculation from Claude, ${esc(ai.confidence)} confidence, written ${esc(fDayTime.format(ai.at))} CT.`
    : sp.running ? 'Claude is working on an estimate. This is the futures-implied price for now.'
    : esc(sp.error || 'Futures-implied price. The AI estimate is on its way.');
  const reasons = (title, list) => (list?.length ? `<div><h3>${title}</h3><ul class="reasons">${list.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : '');
  $('spy').innerHTML = `<h2 id="spy-h">SPY at the open</h2>
    <div class="spy-grid">
      <div>
        <div class="spy-top"><p class="spy-num">${usd(big)}</p><p class="spy-for">${ai ? 'AI estimate' : 'Futures-implied price'} for ${esc(dest)}<br><span class="${cls(big - b.close)}">${spyMoveText(big, b.close)}</span></p></div>
        ${spyScale(b, ai)}
        <p class="note">${status}${sp.error && ai ? ` ${esc(sp.error)}` : ''} The range is about a two-in-three band based on the VIX. The futures quote can be delayed.</p>
      </div>
      <div class="spy-why">
        ${ai ? `<p class="spy-summary">${esc(ai.summary)}</p><div class="reason-cols">${reasons('Could push it higher', ai.up)}${reasons('Could push it lower', ai.down)}</div>` : ''}
        ${spyRecord(sp, now)}
      </div>
    </div>`;
}

// Trading-day chart ----------------------------------------------------------
function renderPath(now) {
  const win = nightWindow(now);
  const pos = (t) => ((Math.max(win.start, Math.min(win.end, t)) - win.start) / (win.end - win.start)) * 100;
  const ticks = [];
  for (let i = 0; i <= 8; i++) ticks.push(win.start + i * 3 * 36e5);
  const grid = ticks.slice(1, -1).map((t) => `<i class="tick" style="left:${pos(t)}%"></i>`).join('');
  const inWindow = now >= win.start && now <= win.end;
  $('pathNote').textContent = inWindow
    ? 'Central Time, starting at the US close.'
    : `Showing the coming session in Central Time, starting ${fDayTime.format(win.start)}.`;

  const axis = `<div class="sp-axis"><div></div><div class="sp-last note">Last</div><div class="sp-pct note" style="font:inherit;font-size:12.5px;color:var(--haze)">Change</div><div class="note">Last session</div>
    <div class="sp-ticks" aria-hidden="true">${ticks.map((t) => {
      const midnight = fTime.format(t) === '12:00 AM';
      return `<span style="left:${pos(t)}%">${midnight ? fShortDay.format(t) : hourLabel(t)}</span>`;
    }).join('')}</div></div>`;

  const rows = MARKETS.map((m) => {
    const q = S.quotes[m.sym];
    const st = marketStatus(m, now);
    const bars = spans(m, win.start, win.end).map((s) => {
      const left = pos(s.start), right = pos(s.end);
      const state = s.end <= now ? 'past' : s.start <= now ? 'live' : 'upcoming';
      const ext = s.kind !== 'regular';
      const label = `${m.name}${ext ? (s.kind === 'pre' ? ' pre-market' : ' after-hours') : ''}: ${time(s.start)} to ${time(s.end)} CT`;
      const text = !ext && right - left > 7 ? hourLabel(s.start) : '';
      return `<div class="bar ${state}${ext ? ' ext' : ''}" style="left:${left}%;width:${right - left}%" data-tip="${esc(label)}" aria-label="${esc(label)}">${text}</div>`;
    }).join('');
    const state = st.current ? (st.current.kind === 'regular' ? 'Trading now' : st.current.kind === 'pre' ? 'Pre-market' : 'After-hours') : st.next ? `Opens ${fDayTime.format(st.next.start)}` : 'Closed';
    const lastText = q ? q.lastText : 'No quote';
    return `<div class="sp-row">
      <div class="sp-name"><b>${esc(m.name)}</b><span>${esc(m.index)}</span></div>
      <div class="sp-last">${q ? `<a href="${quotePage(m.sym)}" target="_blank" rel="noopener" style="text-decoration:none">${esc(lastText)}</a>` : `<span class="flat">${lastText}</span>`}</div>
      <div class="sp-pct ${cls(q?.pct)}">${pct(q?.pct)}</div>
      <div class="sp-spark">${q ? sparkline(m.sym, q) : ''}</div>
      <div class="sp-band" data-tip="${esc(state)}">${grid}${bars}${inWindow ? `<i class="now-line" style="left:${pos(now)}%"></i>` : ''}</div>
    </div>`;
  }).join('');
  $('sunpath').innerHTML = axis + rows;
}

// Cross-asset ----------------------------------------------------------------
const GROUPS = [
  ['Rates', [['US2Y','US 2-year'],['US10Y','US 10-year'],['US30Y','US 30-year'],['DE10Y-DE','German 10-year'],['GB10Y-GB','UK 10-year'],['JP10Y-JP','Japan 10-year']], 'bp'],
  ['Currencies', [['.DXY','US dollar index'],['EUR=','EUR/USD'],['JPY=','USD/JPY'],['GBP=','GBP/USD'],['CNY=','USD/CNY'],['AUD=','AUD/USD']]],
  ['Commodities', [['@CL.1','WTI crude'],['@LCO.1','Brent crude'],['@NG.1','Natural gas'],['@GC.1','Gold'],['@SI.1','Silver'],['@HG.1','Copper']]],
  ['Crypto and volatility', [['BTC.CM=','Bitcoin'],['ETH.CM=','Ether'],['.VIX','VIX']]],
];

function renderCross(now) {
  const fut = marketStatus(MARKETS.find((m) => m.id === 'fut'), now);
  $('usNote').textContent = fut.current ? 'Change is against the last settlement.' : `Futures aren't trading, so these are their final prices. They update when trading resumes ${at(fut.next.start, now)}.`;
  $('futures').innerHTML = [['@SP.1','S&P 500 futures'],['@ND.1','Nasdaq 100 futures'],['@DJ.1','Dow futures']].map(([sym, label]) => {
    const q = S.quotes[sym];
    if (!q) return `<div class="fut"><b>${label}</b><div class="empty">Quote unavailable.</div></div>`;
    return `<div class="fut"><b>${label}</b><div class="fut-line"><span class="fut-last">${esc(q.lastText)}</span><span class="fut-pct ${cls(q.pct)}">${pct(q.pct)}</span></div>${sparkline(sym, q, 54)}</div>`;
  }).join('');
  $('assets').innerHTML = GROUPS.map(([title, rows, mode]) => `<div><h3>${title}</h3><ul class="rows">${rows.map(([sym, label]) => {
    const q = S.quotes[sym];
    if (!q) return `<li><span class="lbl">${label}</span><span class="flat">n/a</span><span></span></li>`;
    const delta = mode === 'bp' ? `${q.chg > 0 ? '+' : q.chg < 0 ? '−' : ''}${Math.abs((q.chg ?? 0) * 100).toFixed(1)} bp` : pct(q.pct);
    return `<li><span class="lbl">${label}</span><span>${esc(q.lastText)}</span><span class="pct ${cls(q.chg)}">${delta}</span></li>`;
  }).join('')}</ul></div>`).join('');
}

// News -----------------------------------------------------------------------
const TOPICS = [['all','All'],['asia','Asia'],['europe','Europe'],['mideast','Middle East'],['us','US'],['cb','Central banks'],['energy','Energy and metals'],['crypto','Crypto']];
let topic = 'all', query = '', shown = 80;

function renderNews(now) {
  $('newsFilters').innerHTML = TOPICS.map(([id, label]) => `<button type="button" data-topic="${id}" aria-pressed="${id === topic}">${label}</button>`).join('');
  const q = query.toLowerCase();
  const items = S.news.filter((n) => (topic === 'all' || n.tags.includes(topic)) && (!q || n.title.toLowerCase().includes(q) || n.source.toLowerCase().includes(q)));
  const close = usClock(now).lastClose;
  const cutoff = usClock(now).phase === 'regular' ? null : close;
  const fresh = cutoff ? items.filter((n) => n.t >= cutoff).length : 0;
  let out = '';
  let marked = !cutoff;
  items.slice(0, shown).forEach((n) => {
    if (!marked && n.t < cutoff) {
      out += `<li class="close-mark">US close, ${esc(fDayTime.format(cutoff))} CT. ${fresh} ${fresh === 1 ? 'headline' : 'headlines'} since.</li>`;
      marked = true;
    }
    const also = n.also.length ? `, plus ${n.also.length === 1 ? esc(n.also[0]) : `${n.also.length} others`}` : '';
    out += `<li class="item${cutoff && n.t < cutoff ? ' older' : ''}"><time class="when" datetime="${new Date(n.t).toISOString()}" title="${esc(fDayTime.format(n.t))} CT">${ago(n.t, now)}</time><a class="head" href="${esc(safeUrl(n.url))}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><div class="meta">${esc(n.source)}${also}</div></li>`;
  });
  $('news').innerHTML = out || `<li class="empty">No headlines match. Clear the search or pick another topic.</li>`;
  $('moreNews').hidden = items.length <= shown;
}

// Movers and tickers ---------------------------------------------------------
function moverTable(title, rows, reported) {
  if (!rows.length) return '';
  return `<div><h3>${title}</h3><table class="tbl"><thead><tr><th scope="col">Ticker</th><th scope="col">Last</th><th scope="col">Move</th><th scope="col">Volume</th></tr></thead><tbody>${rows.map((r) => `<tr>
    <td><a href="${quotePage(r.sym)}" target="_blank" rel="noopener">${esc(r.sym)}</a>${reported.has(r.sym) ? '<span class="tag" title="On the earnings calendar">Earnings</span>' : ''}<small>${esc(r.name)}</small></td>
    <td>${esc(r.lastText)}</td><td class="${cls(r.pct)}">${pct(r.pct)}</td><td>${esc(r.volText || '')}</td></tr>`).join('')}</tbody></table></div>`;
}
function renderMovers(now) {
  const m = S.movers;
  if (!m || (!m.up.length && !m.down.length)) {
    $('moversNote').textContent = usClock(now).phase === 'regular' ? 'Movers return when after-hours starts at 3:00 PM CT.' : 'No extended-hours trades yet. Pre-market starts at 3:00 AM CT.';
    $('movers').innerHTML = '';
    return;
  }
  const session = m.type === 'PRE_MKT' ? 'Pre-market' : 'After-hours';
  const when = m.time ? ` on ${fDate.format(new Date(m.time + (m.time.length === 10 ? 'T12:00:00-05:00' : '')))}` : '';
  $('moversNote').textContent = `${session}${when}, compared with the close. Scanned ${m.scanned} large and active names with at least 20K shares traded.`;
  const reported = new Set([...(S.earnings?.last.rows || []), ...(S.earnings?.next.rows || [])].map((r) => r.sym));
  $('movers').innerHTML = moverTable('Up', m.up.slice(0, 8), reported) + moverTable('Down', m.down.slice(0, 8), reported);
}

let watch = ['SPY', 'QQQ', 'IWM'];
try { const v = JSON.parse(localStorage.getItem('overnight.watch')); if (Array.isArray(v)) watch = v; } catch {}
const saveWatch = () => { try { localStorage.setItem('overnight.watch', JSON.stringify(watch)); } catch {} };
let watchQuotes = {};
async function loadWatch() {
  if (!watch.length) { watchQuotes = {}; return renderWatch(); }
  try {
    const r = await fetch(`/api/quotes?s=${encodeURIComponent(watch.join(','))}`);
    if (r.ok) watchQuotes = await r.json();
  } catch {}
  renderWatch();
}
function renderWatch() {
  if (!watch.length) { $('watch').innerHTML = '<p class="empty">Add a ticker to follow its extended-hours price.</p>'; return; }
  $('watch').innerHTML = `<table class="tbl"><thead><tr><th scope="col">Ticker</th><th scope="col">Close</th><th scope="col">Ext. hours</th><th scope="col"><span class="vh">Remove</span></th></tr></thead><tbody>${watch.map((s) => {
    const q = watchQuotes[s];
    const remove = `<button type="button" class="x" data-rm="${esc(s)}" aria-label="Remove ${esc(s)}">×</button>`;
    if (!q) return `<tr><td>${esc(s)}<small>No quote found</small></td><td></td><td></td><td>${remove}</td></tr>`;
    return `<tr><td><a href="${quotePage(s)}" target="_blank" rel="noopener">${esc(s)}</a><small>${esc(q.name)}</small></td><td>${esc(q.lastText)}<small class="${cls(q.pct)}">${pct(q.pct)}</small></td><td>${q.ext ? `${esc(q.ext.lastText)}<small class="${cls(q.ext.pct)}">${pct(q.ext.pct)}</small>` : '<span class="flat">None</span>'}</td><td>${remove}</td></tr>`;
  }).join('')}</tbody></table>`;
}

// Earnings -------------------------------------------------------------------
const dayOf = (d) => new Date(d + 'T17:00:00Z').toLocaleDateString('en-US', { weekday:'long', month:'short', day:'numeric', timeZone:'UTC' });
const bigCap = (c) => (c >= 1e12 ? `$${(c / 1e12).toFixed(1)}T` : c >= 1e9 ? `$${Math.round(c / 1e9)}B` : '');
function renderEarnings() {
  const e = S.earnings;
  if (!e) { $('earnings').innerHTML = '<p class="empty">Earnings calendar unavailable. It retries on the next refresh.</p>'; return; }
  const next = e.next.rows.slice(0, 8);
  const done = e.last.rows.filter((r) => r.eps).slice(0, 8);
  const nextHtml = next.length ? `<table class="tbl"><thead><tr><th scope="col">Company</th><th scope="col">When</th><th scope="col">EPS est.</th></tr></thead><tbody>${next.map((r) => `<tr><td>${esc(r.sym)} <span class="note">${bigCap(r.cap)}</span><small>${esc(r.name)}</small></td><td>${esc(r.when) || '<span class="flat">Not set</span>'}</td><td>${esc(r.forecast || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No large reports scheduled.</p>';
  const doneHtml = done.length ? `<table class="tbl"><thead><tr><th scope="col">Company</th><th scope="col">EPS</th><th scope="col">Surprise</th></tr></thead><tbody>${done.map((r) => `<tr><td>${esc(r.sym)} <span class="note">${bigCap(r.cap)}</span><small>${esc(r.name)}</small></td><td>${esc(r.eps)}</td><td class="${cls(r.surprise)}">${r.surprise == null ? '' : pct(r.surprise)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No results posted yet.</p>';
  $('earnings').innerHTML = `<h3 style="margin-top:6px">Coming ${esc(dayOf(e.next.date))}</h3>${nextHtml}<h3 class="subhead">Reported ${esc(dayOf(e.last.date))}</h3>${doneHtml}`;
}

// Calendar, mood, filings ----------------------------------------------------
const FLAGS = { USD:'US', EUR:'Eurozone', GBP:'UK', JPY:'Japan', CNY:'China', AUD:'Australia', NZD:'New Zealand', CAD:'Canada', CHF:'Switzerland' };
function renderEcon(now) {
  const upcoming = S.econ.filter((e) => e.t >= now - 2 * 36e5).sort((a, b) => a.t - b.t).slice(0, 18);
  if (!upcoming.length) { $('econ').innerHTML = '<li class="empty" style="display:block;border:0">Nothing left this week. Next week\'s calendar posts on Sunday.</li>'; return; }
  let day = '';
  $('econ').innerHTML = upcoming.map((e) => {
    const d = fDate.format(e.t);
    const head = d !== day ? `<li class="day-row"><span class="day">${esc(d)}</span></li>` : '';
    day = d;
    const detail = [e.forecast && `Forecast ${e.forecast}`, e.previous && `Previous ${e.previous}`].filter(Boolean).join(', ');
    return `${head}<li class="${e.t < now ? 'past' : ''}"><span class="when">${time(e.t)}</span><span class="${e.impact === 'High' ? 'imp' : ''}">${esc(FLAGS[e.country] || e.country)}: ${esc(e.title)}${e.impact === 'High' ? ' <span class="tag">High</span>' : ''}</span>${detail ? `<small>${esc(detail)}</small>` : ''}</li>`;
  }).join('');
}
function renderMood(now) {
  const { stocks, crypto } = S.sentiment;
  const row = (label, x, extra) => (x ? `<div class="mood-row"><span>${label}: ${esc(x.rating)}</span><span>${x.score}/100</span><small>${esc(extra)}</small></div>` : '');
  const st = S.crowd.stocktwits.filter((s) => s.sym);
  const wsb = S.crowd.wsb;
  $('mood').innerHTML =
    row('Stocks', stocks && { ...stocks, rating: cap(stocks.rating) }, stocks ? `CNN Fear & Greed. ${stocks.prev} at the last close, ${stocks.week} a week ago.` : '') +
    row('Crypto', crypto, crypto ? `Alternative.me index. ${crypto.prev ?? 'n/a'} yesterday.` : '') +
    (st.length ? `<h3 class="subhead">Trending on StockTwits</h3><div class="chip-list">${st.slice(0, 16).map((s) => `<a href="https://stocktwits.com/symbol/${encodeURIComponent(s.sym)}" target="_blank" rel="noopener noreferrer" title="${esc(s.title || '')}">${esc(s.sym)}</a>`).join('')}</div>` : '') +
    (wsb.length ? `<h3 class="subhead">Hot on r/wallstreetbets</h3><ol class="plain">${wsb.slice(0, 6).map((p) => `<li><a href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a></li>`).join('')}</ol>` : '');
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
function renderFilings(now) {
  const rows = S.filings.slice(0, 14);
  $('filings').innerHTML = rows.length ? rows.map((x) => `<li><b><a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.company)}</a></b><small>${x.items.length ? esc(x.items.map((i) => i.text).join('; ')) : 'Report filed'}</small><small>${x.t ? `${ago(x.t, now)} ago` : ''}</small></li>`).join('') : '<li class="empty">No recent filings loaded.</li>';
}

function renderSources(now) {
  const bad = S.sources.filter((s) => s.err);
  $('sourcesSummary').textContent = `${S.sources.length - bad.length} of ${S.sources.length} sources working${bad.length ? `. Not responding: ${bad.map((b) => b.name).join(', ')}` : ''}. Updated ${time(S.now)} CT.`;
  $('sources').innerHTML = S.sources.map((s) => `<li class="${s.err ? 'bad' : ''}">${esc(s.name)}: ${s.err ? esc(s.err) + (s.at ? `, showing data from ${ago(s.at, now)} ago` : '') : s.at ? `${ago(s.at, now)} ago` : 'loading'}</li>`).join('');
}

function renderAll() {
  const now = clock();
  renderHeadline(now); renderSpy(now); renderPath(now); renderCross(now); renderNews(now); renderMovers(now); renderEarnings(); renderEcon(now); renderMood(now); renderFilings(now); renderSources(now);
}

async function load() {
  try {
    const r = await fetch('/api/state');
    if (!r.ok) throw new Error(`server answered ${r.status}`);
    S = await r.json();
    $('fetchError').hidden = true;
    renderAll();
  } catch (e) {
    const el = $('fetchError');
    el.hidden = false;
    el.textContent = S ? `Can't reach the server. Showing data from ${time(S.now)} CT and retrying every minute.` : "Can't reach the server. Retrying every minute.";
  }
}

// Events ---------------------------------------------------------------------
$('newsFilters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-topic]');
  if (!b || !S) return;
  topic = b.dataset.topic; shown = 80; renderNews(clock());
  $('newsFilters').querySelector(`[data-topic="${topic}"]`)?.focus();
});
$('newsSearch').addEventListener('input', (e) => { query = e.target.value.trim(); shown = 80; if (S) renderNews(clock()); });
$('moreNews').addEventListener('click', () => { shown += 100; renderNews(clock()); });
$('watchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const s = $('watchInput').value.trim().toUpperCase();
  if (!/^[A-Z0-9.\-=@]{1,12}$/.test(s) || watch.includes(s)) return;
  watch.push(s); saveWatch(); $('watchInput').value = ''; loadWatch();
});
$('watch').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rm]');
  if (!b) return;
  watch = watch.filter((s) => s !== b.dataset.rm); saveWatch(); renderWatch();
});

// One shared tooltip: session bars show hours, sparklines show the price under the pointer.
const tip = $('tip');
function placeTip(e, text) {
  tip.textContent = text; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(6, Math.min(innerWidth - r.width - 6, e.clientX + 12))}px`;
  tip.style.top = `${Math.max(6, e.clientY - r.height - 10)}px`;
}
document.addEventListener('pointermove', (e) => {
  const spark = e.target.closest?.('[data-spark]');
  if (spark && S) {
    const bars = S.charts[spark.dataset.spark] || [];
    const box = spark.getBoundingClientRect();
    const b = bars[Math.round(((e.clientX - box.left) / box.width) * (bars.length - 1))];
    if (b) return placeTip(e, `${fDayTime.format(b[0])} CT: ${b[1].toLocaleString('en-US')}`);
  }
  const bar = e.target.closest?.('[data-tip]');
  if (bar) return placeTip(e, bar.dataset.tip);
  tip.hidden = true;
});

load();
loadWatch();
setInterval(load, 60000);
setInterval(loadWatch, 120000);
setInterval(() => { if (S) { const now = clock(); renderHeadline(now); renderPath(now); } }, 30000);
