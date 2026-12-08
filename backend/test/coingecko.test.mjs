import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COINGECKO_ATTRIBUTION, createCoinGeckoClient, normalizePoolRecord } from "../src/coingecko.mjs";
import { createAppServer } from "../src/server.mjs";
import { fetchLatestBlockhash } from "../src/solanaTx.mjs";

describe("CoinGecko client resilience, caching & live upstream smoke tests", () => {
  it("serves from 45s TTL cache on repeat calls and falls back cleanly on HTTP 429", async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "solana_PoolTest1",
                type: "pool",
                attributes: {
                  address: "PoolTest1",
                  name: "\u202EBlink\u202C / SOL",
                  base_token_price_usd: "1.25",
                  reserve_in_usd: "150000",
                  fdv_usd: "1000000",
                  volume_usd: { h24: "50000" },
                  transactions: { h24: { buys: 100, sells: 90, unique_traders: 180 } },
                  pool_created_at: "2026-01-01T00:00:00Z"
                },
                relationships: {
                  base_token: { data: { id: "solana_MintTest1" } },
                  quote_token: { data: { id: "solana_SOL" } },
                  dex: { data: { id: "raydium" } }
                }
              }
            ],
            included: []
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("Too Many Requests", { status: 429 });
    };

    const cg = createCoinGeckoClient({ fetchFn: mockFetch, ttlMs: 45_000 });
    const first = await cg.getTrendingPools();
    assert.equal(first.cacheStatus, "MISS");
    assert.equal(first.pools[0].symbol, "Blink"); // BiDi stripped on ingestion!
    assert.equal(first.attribution, COINGECKO_ATTRIBUTION);

    const second = await cg.getTrendingPools();
    assert.equal(second.cacheStatus, "HIT");
    assert.equal(calls, 1);

    // Trigger new_pools which hits 429 -> must gracefully serve fallback-snapshot.json, not throw!
    const fallbackNew = await cg.getNewPools();
    assert.equal(fallbackNew.cacheStatus, "FALLBACK");
    assert.equal(fallbackNew.source, "fallback-snapshot");
    assert.ok(fallbackNew.pools.length > 0);
  });

  it("strips BiDi characters in normalizePoolRecord", () => {
    const normalized = normalizePoolRecord({
      id: "solana_PoolX",
      attributes: {
        address: "PoolX",
        name: "\u2066BAD\u202E / SOL",
        reserve_in_usd: "50000"
      },
      relationships: {
        base_token: { data: { id: "solana_MintX" } }
      }
    });
    assert.equal(normalized.symbol, "BAD");
    assert.equal(normalized.poolName, "BAD / SOL");
  });

  it("serves stale cache immediately while revalidating in background", async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "solana_StalePool",
              type: "pool",
              attributes: {
                address: "StalePool",
                name: "STALE / SOL",
                reserve_in_usd: String(100_000 + calls)
              },
              relationships: { base_token: { data: { id: "solana_StaleMint" } } }
            }
          ],
          included: []
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const cg = createCoinGeckoClient({ fetchFn: mockFetch, ttlMs: 10, staleMs: 60_000 });
    const first = await cg.getTrendingPools();
    assert.equal(first.cacheStatus, "MISS");
    await new Promise((r) => setTimeout(r, 25));
    const second = await cg.getTrendingPools();
    assert.equal(second.cacheStatus, "STALE");
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(calls >= 2);
  });

  it("handles missing search query cleanly with HTTP 400 and SVG badge icon with HTTP 200", async () => {
    const cg = createCoinGeckoClient({ fetchFn: async () => new Response("Err", { status: 500 }) });
    const server = createAppServer({ coingecko: cg });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      const badSearch = await fetch(`${baseUrl}/api/search`);
      assert.equal(badSearch.status, 400);
      const iconRes = await fetch(`${baseUrl}/api/icon/So11111111111111111111111111111111111111112.svg`);
      assert.equal(iconRes.status, 200);
      assert.match(iconRes.headers.get("content-type") || "", /image\/svg\+xml/);
      const svg = await iconRes.text();
      assert.match(svg, /<svg/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("live smoke test: GeckoTerminal Solana API + Solana Devnet getLatestBlockhash + HTTP server endpoints", async () => {
    const cg = createCoinGeckoClient();
    const server = createAppServer({ coingecko: cg });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.status, "ok");

      const discoverRes = await fetch(`${baseUrl}/api/discover?limit=4`);
      assert.equal(discoverRes.status, 200);
      const discover = await discoverRes.json();
      assert.equal(discover.count, 4);
      assert.ok(discover.tokens[0].nutritionFacts.length === 5);

      const firstMint = discover.tokens[0].token.mint;
      const checkRes = await fetch(`${baseUrl}/api/check/${encodeURIComponent(firstMint)}?usd=100`);
      assert.equal(checkRes.status, 200);
      const check = await checkRes.json();
      assert.match(check.grade, /^[A-F]$/);
      assert.ok(check.blink.solanaActionUri.startsWith("solana-action:"));

      const searchRes = await fetch(`${baseUrl}/api/search?q=SOL`);
      assert.equal(searchRes.status, 200);
      const search = await searchRes.json();
      assert.ok(search.count >= 1);

      const traceRes = await fetch(`${baseUrl}/api/judge-trace`);
      assert.equal(traceRes.status, 200);
      const trace = await traceRes.json();
      assert.equal(trace.actionsSpecVersion, "2.2");
      assert.equal(trace.devnetRpcProbe.ok, true);
      assert.ok(typeof trace.devnetRpcProbe.blockhash === "string");

      const devnet = await fetchLatestBlockhash();
      assert.ok(devnet.blockhash.length >= 32);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
