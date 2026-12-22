# Overnight

One page for what global markets and news are doing while the US market is closed: Asia and Europe
sessions, futures, FX, energy, crypto, overnight movers, headlines, and an AI estimate of the SPY open
that is scored against the real open each morning.

Plain Node, no dependencies, no API keys. The AI estimate is optional and uses the Claude CLI if you have it.

Built by Nick Bianco with Claude Code. It is a personal dashboard, not investment advice.

## Run it

```sh
npm start        # node server.mjs, listens on 127.0.0.1:4100
npm test         # node --test test/*.test.mjs
```

Needs Node 20+. Open `/?at=2026-11-03T22:00:00-06:00` to preview the page at
another moment.

## Files

| File | What it does |
|---|---|
| `server.mjs` | Gathers every source, caches each one, serves the page and the API. |
| `feeds.mjs` | News feeds, tracked instruments and the movers universe. Add sources here. |
| `lib.mjs` | Feed and SEC filing parsing, headline tagging, market-relevance gate, dedupe. |
| `estimate.mjs` | The SPY open estimate and its scoreboard. |
| `public/` | The page: `index.html`, `app.js`, `style.css`. |
| `public/sessions.js` | Exchange hours and the NYSE holiday list. **Extend the holiday list each year.** |
| `test/` | Unit tests for `lib`, `sessions` and `estimate`. |
| `data/` | Runtime state (`estimates.json`). Not in git. |

## Endpoints

- `GET /` the page
- `GET /api/state` everything the page shows, refreshed on demand from the per-source caches
- `GET /api/quotes?s=SPY,QQQ` live quotes for up to 25 symbols
- `GET /healthz` returns `ok`

## SPY open estimate

Anchor = SPY close x (S&P futures now / futures at the US close). Claude (`claude -p`,
all tools off) leans inside a VIX-based band around that anchor. It runs at most every
2 hours overnight, sooner if futures move 0.25%, and always 30 minutes before the open. Results and the
scoreboard live in `data/estimates.json`. Not adjusted for SPY ex-dividend mornings (quarterly).

## Configuration

All optional, set as environment variables.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4100` | Listen port |
| `HOST` | `127.0.0.1` | Listen address. There is no login, so only open it to a network you trust. |
| `SEC_UA` | placeholder | User-Agent sent to SEC EDGAR. Set it to your own name and email, as the SEC asks. |
| `CLAUDE_BIN` | `~/.local/bin/claude` | Claude CLI used for the estimate |
| `ESTIMATE_MODEL` | `sonnet` | Model the estimate runs on |
