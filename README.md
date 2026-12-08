# BlinkCheck — Plain-English Token Nutrition Label & Solana Blink Safety Check

> **Read the nutrition label before you buy a Solana coin.**  
> Search any Solana token (or paste a mint/pool address) to get an instant **A–F consumer safety grade**, a plain-English **FDA-style Token Nutrition Label**, an interactive **$100 AMM Stress Simulator** (entry slippage + single `$5,000` whale dump simulation), a downloadable **PNG Safety Card**, and a live **Solana Action / Blink v2.2** card with **Devnet SPL Memo v2** on-chain attestation — all powered live by the **CoinGecko On-Chain API**.

**Long Tail Solana Hackathon — Track 2: Consumer Apps (CoinGecko × Superteam)**

---

## Judge-Ready Live Proof Table

| Deliverable | Live Proof Link / Verification |
|---|---|
| **Live Consumer Web App** | https://jesseforex42-a11y.github.io/blinkcheck/ |
| **Live Backend Health (`us-west1` Cloud Run)** | https://blinkcheck-api-814530091538.us-west1.run.app/health |
| **Live CoinGecko + Devnet Judge Trace** | https://blinkcheck-api-814530091538.us-west1.run.app/api/judge-trace |
| **Solana Actions Discovery (`/actions.json`)** | https://blinkcheck-api-814530091538.us-west1.run.app/actions.json |
| **Live Solana Action v2.2 Endpoint (BONK)** | https://blinkcheck-api-814530091538.us-west1.run.app/api/actions/check/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 |
| **Shareable `dial.to` Blink Link (BONK)** | https://dial.to/?action=solana-action:https%3A%2F%2Fblinkcheck-api-814530091538.us-west1.run.app%2Fapi%2Factions%2Fcheck%2FDezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 |
| **1080p Narrated Live Browser Demo Video** | [`docs/blinkcheck_demo_1080p.mp4`](docs/blinkcheck_demo_1080p.mp4) ([Direct Pages Stream](https://jesseforex42-a11y.github.io/blinkcheck/blinkcheck_demo_1080p.mp4)) |
| **Automated Test Suite (`node --test`)** | **22 / 22 PASS** (Nutrition Engine, BiDi Sanitizer, CoinGecko SWR Cache, Solana Actions v2.2 & Live Devnet Smoke) |

---

## Product Screenshots (Real Live Captures)

### 1. Consumer Home & Instant Long-Tail Triage (`1440×900`)
Warm editorial alabaster surface (`#FAF9F6`) with live CoinGecko trending Solana pools immediately graded `A · SAFE` (green), `C · CAUTION` (amber), or `D · HIGH RISK` (red) — no candlestick clutter or wallet jargon.

![BlinkCheck Consumer Home](docs/screenshots/01_consumer_home.png)

### 2. FDA-Style Token Nutrition Label & Interactive `$100` AMM Stress Simulator (`1440×900`)
Plain-English 5-ingredient breakdown with expandable beginner tooltips (`What does this mean?`), 24-hour price rhythm sparkline, and a real constant-product (`x · y = k`) stress simulator showing instant entry slippage vs. what remains of `$100` if a single `$5,000` whale sells.

![Token Nutrition Label and $100 AMM Stress Simulator](docs/screenshots/02_nutrition_label_stress.png)

### 3. Mobile Live Solana Blink v2.2 Preview & Shareable `dial.to` Link (`375×812`)
Zero-overflow responsive mobile preview of the exact Solana Action v2.2 card rendered by `dial.to` and Blink-compatible wallets, including one-tap `Copy` and Devnet SPL Memo v2 attestation.

![Mobile Solana Blink Card Preview](docs/screenshots/03_blink_card_mobile.png)

---

## Why BlinkCheck Exists (The Consumer Problem)

Every day, thousands of everyday Solana users see a trending memecoin or long-tail token on X, Telegram, or group chats and buy `$25–$100` without understanding DEX pool depth, FDV-to-liquidity inflation, or honeypot sell traps. Existing analytics terminals speak in raw liquidity ratios, tick arrays, and candlestick jargon designed for pro traders.

**BlinkCheck flips the UX completely:**
1. **Plain-English Nutrition Facts (A–F Grade):** Translates 5 on-chain risk dimensions (`Backing Pool Depth`, `Valuation vs Cash Backing`, `24h Volatility`, `Buyer vs Seller Balance`, `Pool Age & Activity`) into plain English with hard consumer safety caps (e.g., thin pools under `$50K` with sharp drawdowns or extreme spikes are capped at `C` / `D` / `F` so retail users are never misled by a `GREEN` badge).
2. **`$100` AMM Stress Simulator (`x · y = k`):** Drag from `$10` to `$5,000` to see exact entry slippage in dollars AND what happens to your `$100` position if one `$5,000` whale dumps into the pool.
3. **Shareable PNG Safety Card:** Generates a crisp, self-contained client-side PNG safety label so users can warn friends in Telegram/Discord/X replies in one click.
4. **Native Solana Blink (Actions Spec v2.2):** Every checked token automatically exposes a live `GET` + `POST` Solana Action URL compatible with `dial.to` and Solana wallets, building a real base64 **SPL Memo v2** Devnet transaction recording `BLINKCHECK|<symbol>|<grade>|<score>|LIQ:$<k>|...`.

---

## System Architecture

```mermaid
flowchart LR
    U["Consumer Browser / Mobile\n(GitHub Pages — Static HTML/CSS/JS)"] -->|"GET /api/discover\nGET /api/search?q=\nGET /api/check/:mint"| API["BlinkCheck Cloud Run API\n(Node 22, us-west1, $0 Always-Free)"]
    W["X / dial.to / Phantom / Solflare\n(Solana Actions v2.2 Client)"] -->|"GET /actions.json\nGET|POST /api/actions/check/:mint"| API
    API -->|"SWR 45s Cache +\n429 Backoff + BiDi Sanitizer"| CG["CoinGecko On-Chain API\n(GeckoTerminal / Pro On-Chain)"]
    API -->|"Deterministic A-F Scoring +\nx*y=k AMM Stress Engine"| ENG["nutritionEngine.mjs"]
    API -->|"getLatestBlockhash +\nSPL Memo v2 Base64 Tx"| SOL["Solana Devnet RPC\n(api.devnet.solana.com)"]
```

---

## How CoinGecko API is Used

BlinkCheck uses **CoinGecko On-Chain (GeckoTerminal / CoinGecko Pro On-Chain)** data exclusively through our hardened server-side proxy ([`backend/src/coingecko.mjs`](backend/src/coingecko.mjs)) — **zero API keys ever touch browser code**.

- **Endpoints Integrated:**
  - `GET /networks/solana/trending_pools` — powers the live `Live on Solana Right Now` consumer discovery shelf.
  - `GET /networks/solana/new_pools` — surfaces freshly launched long-tail Solana pools for early rug/thin-liquidity warnings.
  - `GET /search/pools?query=<q>&network=solana` — powers instant symbol, name, and mint search (`SOL`, `BONK`, `JUP`, `WIF`, `USDC`, or any long-tail mint).
  - `GET /networks/solana/tokens/{mint}/pools` & `GET /networks/solana/pools/{pool}` — resolves canonical pool liquidity (`reserve_in_usd`), FDV, 24h buy/sell transaction counts, unique buyers/sellers, and pool creation timestamp.
  - `GET /networks/solana/pools/{pool}/ohlcv/hour?limit=24` — feeds the 24-hour interactive SVG price rhythm sparkline and realized volatility signal.
- **Production Resilience & Attribution:**
  - Dual-mode support: automatically switches between CoinGecko Pro (`COINGECKO_API_KEY` via `x-cg-pro-api-key`) and public CoinGecko On-Chain (`api.geckoterminal.com/api/v2`).
  - **45-second Stale-While-Revalidate (SWR) cache** + graceful HTTP `429` stale fallback + seeded fallback snapshot so consumer checks never crash during rate-limit bursts.
  - Full live telemetry exposed at [`/api/judge-trace`](https://blinkcheck-api-814530091538.us-west1.run.app/api/judge-trace) (`cacheHitRate`, `upstreamRequests`, `avgUpstreamLatencyMs`, `attribution`).
  - **Unicode BiDi / RTL Spoof Sanitizer** ([`backend/src/sanitize.mjs`](backend/src/sanitize.mjs)) strips malicious directional override characters (`U+202A–U+202E`, `U+2066–U+2069`) from untrusted long-tail token names before rendering.
  - Clear visible attribution (`Data powered by CoinGecko API`) across web UI, PNG safety cards, Blink metadata, and `/health`.

---

## How Solana is Used

1. **Solana Actions & Blinks Specification v2.2 ([`backend/src/actions.mjs`](backend/src/actions.mjs)):**
   - Serves [`/actions.json`](https://blinkcheck-api-814530091538.us-west1.run.app/actions.json) with full Actions CORS headers (`X-Action-Version: 2.2`, `X-Blockchain-Ids: solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`).
   - `GET /api/actions/check/:mint` returns a live Blink card with dynamic SVG grade badge icon, plain-English safety summary, `$100` stress preview, and linked parameter action (`Run Custom $ Check`).
   - `POST /api/actions/check/:mint` validates the caller's Base58 Solana public key and returns a spec-compliant `{ transaction, message }` payload.
2. **Real On-Chain SPL Memo v2 Transaction Builder ([`backend/src/solanaTx.mjs`](backend/src/solanaTx.mjs)):**
   - Fetches a fresh blockhash from Solana Devnet RPC (`https://api.devnet.solana.com`), compiles a zero-dependency legacy Solana transaction invoking **SPL Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`)**, and encodes it to Base64 for direct wallet signing (Phantom / Solflare / `dial.to`) with zero SOL spent on token swaps.
3. **Browser Wallet Attestation:**
   - Users with Phantom or Solflare installed on Devnet can sign & broadcast the BlinkCheck Safety Receipt directly from the web app, with instant Solana Explorer (`?cluster=devnet`) verification links.

---

## Repository Layout

```text
superteam-2026-longtail-blinkcheck/
├── backend/
│   ├── Dockerfile                 # Node 22-alpine Cloud Run container
│   ├── package.json               # Zero-bloat Node 22 ESM backend
│   ├── src/
│   │   ├── server.mjs             # HTTP router, CORS, /health, /api/judge-trace, /api/check/:mint
│   │   ├── coingecko.mjs          # CoinGecko On-Chain client, 45s SWR cache, 429 fallback
│   │   ├── nutritionEngine.mjs    # Deterministic A-F grading, hard safety caps, x*y=k stress math
│   │   ├── actions.mjs            # Solana Actions/Blinks v2.2 GET/POST + dynamic SVG badge
│   │   ├── solanaTx.mjs           # Pure-JS Base58 + SPL Memo v2 Devnet tx serializer
│   │   └── sanitize.mjs           # Unicode BiDi/RTL & control-character sanitizer
│   └── test/
│       ├── nutritionEngine.test.mjs
│       ├── actions.test.mjs
│       └── coingecko.test.mjs     # Includes live CoinGecko + Devnet RPC smoke test
├── docs/                          # GitHub Pages consumer web app
│   ├── index.html                 # Apple-Health / Yuka inspired Nutrition Label UI
│   ├── styles.css                 # Editorial typography, warm alabaster tokens, mobile-first layout
│   ├── app.js                     # Live search, AMM stress slider, Canvas PNG card, Blink preview
│   ├── config.js                  # Cloud Run API endpoint config (no secrets)
│   ├── screenshots/               # Verified Desktop 1440×900 & Mobile 375×812 captures
│   └── blinkcheck_demo_1080p.mp4  # 1080p narrated live browser walkthrough
└── .env.example                   # Optional COINGECKO_API_KEY, PORT, SOLANA_RPC_URL
```

---

## How to Run & Verify Locally

### 1. Run Backend & Full 22-Test Suite (Node 22+)
```bash
cd backend
npm test
PORT=8080 npm start
```

### 2. Verify Live Cloud Run & Solana Blink Endpoints
```bash
# Health + CoinGecko attribution
curl -sS https://blinkcheck-api-814530091538.us-west1.run.app/health

# Live CoinGecko cache telemetry + Solana Devnet blockhash probe
curl -sS https://blinkcheck-api-814530091538.us-west1.run.app/api/judge-trace

# Solana Actions v2.2 discovery & BONK Action GET
curl -sS https://blinkcheck-api-814530091538.us-west1.run.app/actions.json
curl -sS https://blinkcheck-api-814530091538.us-west1.run.app/api/actions/check/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
```

### 3. Run the Consumer Web App Locally
```bash
python3 -m http.server 8791 --directory docs
# Open http://localhost:8791
```

---

## Honest Scope & Residual Limitations

- **Devnet Attestations:** On-chain SPL Memo v2 receipts target **Solana Devnet** (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`) so judges and consumers can test attestations for `$0` real SOL without risking mainnet funds.
- **Public CoinGecko On-Chain Rate Limits:** When deployed without a paid `COINGECKO_API_KEY`, upstream public GeckoTerminal rate limits (~30 req/min) can trigger HTTP `429` bursts during rapid clicking; our 45s SWR cache + stale fallback handles this transparently and reports live hit/fallback counters in `/api/judge-trace`.
- **Constant-Product Approximation:** The `$100` AMM Stress Simulator uses constant-product (`x · y = k`) pool math as an intuitive consumer estimate; concentrated liquidity pools (CLMM/DLMM) can exhibit sharper slippage outside active tick ranges.

---

**Built by AlphaRail Studio** · Data powered by [CoinGecko API](https://www.coingecko.com) · MIT License
