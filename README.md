# BlinkCheck

**Plain-English Token Nutrition Label & Solana Blink Safety Translator**

Built for the Long Tail Solana Hackathon (Consumer Apps). Translates raw Solana DEX liquidity, buy/sell counts, FDV, and pool age into an everyday Nutrition Label (Grade A–F, traffic-light status, 5 plain-English facts, and a `$100` AMM stress test) plus spec-compliant Solana Actions (Blinks) for 1-click Devnet safety attestation.

## Architecture

- `backend/src/coingecko.mjs` — CoinGecko / GeckoTerminal Solana client with 45s TTL + stale-while-revalidate cache, live-seeded fallback snapshot, and Unicode BiDi sanitization.
- `backend/src/nutritionEngine.mjs` — Plain-English Token Nutrition Label & `$100` constant-product (`x * y = k`) stress simulator.
- `backend/src/solanaTx.mjs` — Zero-dependency pure-JS Solana legacy SPL Memo v2 transaction builder (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`).
- `backend/src/actions.mjs` — Solana Actions / Blinks v2.2 server (`/actions.json`, `/api/actions/check/:mint`).
- `backend/src/server.mjs` — Zero-dependency HTTP API (`node:22-alpine`).

## Quick Start

```bash
cd backend
npm test
npm start
```

Data powered by CoinGecko API (https://www.coingecko.com).
