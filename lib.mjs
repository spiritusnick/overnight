// Feed parsing, headline tagging and de-duplication.
const ENTITIES = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' ', hellip:'…', mdash:'—', ndash:'–', rsquo:'’', lsquo:'‘', rdquo:'”', ldquo:'“' };

export function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
}

export const clean = (s) => decode(decode(s)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function tag(block, names) {
  for (const n of names) {
    const m = block.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m) return m[1];
  }
  return '';
}

export function parseFeed(xml) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  return blocks.map((b) => {
    let link = clean(tag(b, ['link']));
    if (!/^https?:/i.test(link)) link = (b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)/i) || b.match(/<link[^>]*href=["']([^"']+)/i) || [])[1] || '';
    const date = clean(tag(b, ['pubDate', 'published', 'updated', 'dc:date']));
    // Some feeds give a bare "2026-10-31 16:18:20", which is UTC but parses as local time.
    const t = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(date) ? `${date.replace(' ', 'T')}Z` : date);
    return { title: clean(tag(b, ['title'])), url: decode(link).trim(), t: Number.isFinite(t) ? t : null, summary: clean(tag(b, ['summary', 'description'])) };
  }).filter((i) => i.title && /^https?:/i.test(i.url));
}

const RULES = {
  asia: /\b(asia|asian|china|chinese|beijing|shanghai|hong kong|hang seng|japan|japanese|tokyo|nikkei|topix|korea|kospi|taiwan|taiex|tsmc|india|indian|nifty|sensex|rbi|australia|asx|singapore|indonesia|yen|yuan|renminbi|pboc)\b/i,
  europe: /\b(europe|european|eurozone|euro zone|\beu\b|stoxx|dax|ftse|cac|germany|german|france|french|britain|british|\buk\b|london|italy|spain|gilt|bund|sterling)\b/i,
  mideast: /\b(middle east|iran|iranian|israel|israeli|gaza|lebanon|saudi|gulf|hormuz|red sea|houthi|yemen|qatar|uae|dubai|iraq|opec)\b/i,
  cb: /\b(federal reserve|the fed|fed's|fomc|powell|ecb|lagarde|bank of japan|boj|ueda|bank of england|boe|pboc|rba|snb|rate cut|rate hike|central bank|interest rates?)\b/i,
  energy: /\b(oil|crude|brent|wti|opec|natural gas|lng|gasoline|refiner|gold|silver|copper|commodit\w+)\b/i,
  crypto: /\b(bitcoin|btc|ether|ethereum|crypto\w*|stablecoin|solana|xrp)\b/i,
};

const MARKET_WORDS = /\b(market|markets|stocks?|shares|equities|wall street|nasdaq|dow|s&p|futures|rally|sell-?off|economy|economic|inflation|recession|jobs report|payrolls|tariffs?|trade war|sanctions|banks?|lenders?|yields?|bonds?|treasur\w+|currency|dollar|investors?|earnings|profits?|revenue|forecast|guidance|gdp|ipo|merger|acquisition|takeover|buyout|bankruptcy|layoffs|chips?|semiconductors?|nvidia|openai|war|strike|strikes|attack|ceasefire|missile|russia|ukraine|china|taiwan|election|midterms?)\b/i;

export const passesGate = (title) => MARKET_WORDS.test(title) || RULES.mideast.test(title) || RULES.cb.test(title) || RULES.energy.test(title) || RULES.crypto.test(title);

export function tagsFor(title, base = []) {
  const tags = new Set(base);
  for (const [t, re] of Object.entries(RULES)) if (re.test(title)) tags.add(t);
  return [...tags];
}

// Google News appends the publisher to the title.
export function splitPublisher(title) {
  const m = title.match(/^(.*\S)\s+[-–|]\s+([^-–|]{2,40})$/);
  return m ? { title: m[1], publisher: m[2] } : { title, publisher: null };
}

const STOP = new Set('a an and the of to in on for at as is are be by with from after over amid into its it this that will says say said new more than up down'.split(' '));
const tokens = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9$%. ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)));

function similar(a, b) {
  let hit = 0;
  for (const w of a) if (b.has(w)) hit++;
  return hit / (a.size + b.size - hit || 1);
}

// Items must arrive newest first. The earliest copy keeps its time, later copies add a source.
export function dedupe(items, threshold = 0.6) {
  const kept = [];
  for (const it of items) {
    const tk = tokens(it.title);
    const dup = kept.find((k) => Math.abs(k.t - it.t) < 2 * 864e5 && similar(k._tk, tk) >= threshold);
    if (dup) {
      if (it.source !== dup.source && !dup.also.includes(it.source)) dup.also.push(it.source);
      dup.tags = [...new Set([...dup.tags, ...it.tags])];
    } else kept.push({ ...it, also: [], _tk: tk });
  }
  return kept.map(({ _tk, ...rest }) => rest);
}

export function num(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === 'UNCH') return 0;
  const n = parseFloat(s.replace(/[,%$+]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// Bankruptcy, deals, earnings, restructuring, restatements, leadership changes and big agreements.
const MATERIAL_ITEMS = new Set(['1.01', '1.02', '1.03', '2.01', '2.02', '2.05', '2.06', '4.01', '4.02', '5.01', '5.02']);

// SEC summaries list items as "Item 2.02: Results of Operations...".
export function parseFiling(entry) {
  const m = entry.title.match(/^(\S+)\s+-\s+(.*?)\s+\((\d+)\)/);
  const items = [...entry.summary.matchAll(/Item\s+(\d+\.\d+):\s*([^]*?)(?=Item\s+\d+\.\d+:|$)/g)].map((x) => ({ code: x[1], text: x[2].trim() }));
  return { form: m?.[1] ?? '', material: items.some((i) => MATERIAL_ITEMS.has(i.code)), company: m?.[2] ?? entry.title, url: entry.url, t: entry.t, items };
}
