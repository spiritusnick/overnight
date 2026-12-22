// Free RSS and Atom feeds. `gate` keeps only market-relevant headlines from general news feeds.
const gn = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:1d')}&hl=en-US&gl=US&ceid=US:en`;
const cnbc = (id) => `https://www.cnbc.com/id/${id}/device/rss/rss.html`;

export const FEEDS = [
  { name:'CNBC', url:cnbc(100003114), tags:['us'] },
  { name:'CNBC Asia', url:cnbc(19832390), tags:['asia'] },
  { name:'CNBC Europe', url:cnbc(19794221), tags:['europe'] },
  { name:'CNBC Economy', url:cnbc(20910258), tags:['us'] },
  { name:'MarketWatch', url:'https://feeds.content.dowjones.io/public/rss/mw_topstories', tags:['us'], gate:true },
  { name:'Financial Times', url:'https://www.ft.com/markets?format=rss', tags:[] },
  { name:'Seeking Alpha', url:'https://seekingalpha.com/market_currents.xml', tags:['us'] },
  { name:'Investing.com', url:'https://www.investing.com/rss/news_25.rss', tags:[] },
  { name:'Benzinga', url:'https://www.benzinga.com/feed', tags:['us'] },
  { name:'BBC Business', url:'https://feeds.bbci.co.uk/news/business/rss.xml', tags:['europe'], gate:true },
  { name:'The Guardian', url:'https://www.theguardian.com/uk/business/rss', tags:['europe'], gate:true },
  { name:'Euronews', url:'https://www.euronews.com/rss?level=vertical&name=business', tags:['europe'], gate:true },
  { name:'Nikkei Asia', url:'https://asia.nikkei.com/rss/feed/nar', tags:['asia'], gate:true },
  { name:'South China Morning Post', url:'https://www.scmp.com/rss/92/feed', tags:['asia'] },
  { name:'Japan Times', url:'https://www.japantimes.co.jp/feed/', tags:['asia'], gate:true },
  { name:'Economic Times', url:'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', tags:['asia'] },
  { name:'Mint', url:'https://www.livemint.com/rss/markets', tags:['asia'] },
  { name:'Sydney Morning Herald', url:'https://www.smh.com.au/rss/business.xml', tags:['asia'], gate:true },
  { name:'Al Jazeera', url:'https://www.aljazeera.com/xml/rss/all.xml', tags:['mideast'], gate:true },
  { name:'OilPrice', url:'https://oilprice.com/rss/main', tags:['energy'] },
  { name:'Rigzone', url:'https://www.rigzone.com/news/rss/rigzone_latest.aspx', tags:['energy'] },
  { name:'CoinDesk', url:'https://www.coindesk.com/arc/outboundfeeds/rss', tags:['crypto'] },
  { name:'Federal Reserve', url:'https://www.federalreserve.gov/feeds/press_all.xml', tags:['cb','us'] },
  { name:'ECB', url:'https://www.ecb.europa.eu/rss/press.html', tags:['cb','europe'] },
  { name:'Bank of Japan', url:'https://www.boj.or.jp/en/rss/whatsnew.xml', tags:['cb','asia'] },
  { name:'Bank of England', url:'https://www.bankofengland.co.uk/rss/news', tags:['cb','europe'] },
  { name:'Reserve Bank of Australia', url:'https://www.rba.gov.au/rss/rss-cb-media-releases.xml', tags:['cb','asia'] },
  { name:'Google News: Reuters', url:gn('site:reuters.com markets'), tags:[], ttl:600, gate:true },
  { name:'Google News: Bloomberg', url:gn('site:bloomberg.com markets'), tags:[], ttl:600, gate:true },
  { name:'Google News: WSJ', url:gn('site:wsj.com markets'), tags:[], ttl:600, gate:true },
  { name:'Google News: futures', url:gn('stock futures overnight'), tags:['us'], ttl:600 },
  { name:'Google News: Asia', url:gn('Asian markets stocks Nikkei Hang Seng'), tags:['asia'], ttl:600 },
  { name:'Google News: Europe', url:gn('European stocks STOXX DAX FTSE'), tags:['europe'], ttl:600 },
  { name:'Google News: Middle East', url:gn('Middle East oil markets Iran Gulf'), tags:['mideast'], ttl:600 },
];

// Instruments for the cross-asset tables.
export const QUOTE_GROUPS = {
  futures: ['@SP.1','@ND.1','@DJ.1'],
  rates: ['US2Y','US10Y','US30Y','DE10Y-DE','GB10Y-GB','JP10Y-JP'],
  fx: ['.DXY','EUR=','JPY=','GBP=','CNY=','AUD='],
  commodities: ['@CL.1','@LCO.1','@NG.1','@GC.1','@SI.1','@HG.1'],
  crypto: ['BTC.CM=','ETH.CM='],
  risk: ['.VIX'],
  etf: ['SPY'],
};

// Baseline list for after-hours movers. Tonight's earnings names, the most active and the
// trending symbols are added to it on each refresh.
export const UNIVERSE = 'AAPL MSFT NVDA GOOGL AMZN META TSLA AVGO BRK.B LLY JPM V XOM UNH MA ORCL COST HD PG JNJ WMT NFLX BAC ABBV CVX KO CRM AMD PEP TMO WFC CSCO MRK ACN LIN ADBE MCD DIS ABT PM GE IBM CAT TXN QCOM INTU VZ NOW GS AMGN ISRG BKNG MS T PFE UBER SPGI RTX CMCSA NEE AXP LOW HON UNP PGR BLK ETN SCHW TJX BA C DE MU LRCX KLAC AMAT ADI PANW INTC ANET PLTR CRWD SNOW SHOP ARM SMCI MRVL DELL HPQ COIN HOOD MSTR RIVN LCID F GM NIO BABA PDD JD TSM ASML SAP SONY TM NVO SPOT SQ PYPL DKNG RBLX ROKU SNAP PINS ABNB DASH ZM SOFI MARA RIOT AAL DAL UAL CCL OXY SLB SPY QQQ IWM DIA TQQQ SQQQ SOXL SOXS SMH XLF XLE ARKK GLD SLV USO TLT HYG EEM FXI EWJ'.split(' ');
