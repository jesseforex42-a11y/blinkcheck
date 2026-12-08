import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isValidSolanaAddress, stripBidi, toFiniteNumber } from "./sanitize.mjs";

export const COINGECKO_ATTRIBUTION = "Data powered by CoinGecko API (https://www.coingecko.com)";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SNAPSHOT_PATH = resolve(__dirname, "../data/fallback-snapshot.json");

const DEFAULT_TTL_MS = 45_000;
const DEFAULT_STALE_MS = 300_000; // 5 minutes stale-while-revalidate window
const DEFAULT_TIMEOUT_MS = 8_000;

function stripSolanaPrefix(id) {
  if (typeof id !== "string") return "";
  return id.startsWith("solana_") ? id.slice(7) : id;
}

function buildIncludedMap(included = []) {
  const map = new Map();
  for (const item of included) {
    if (item?.id) {
      map.set(item.id, item);
    }
  }
  return map;
}

/**
 * Normalize a raw GeckoTerminal / CoinGecko Onchain pool record into a sanitized,
 * uniform BlinkCheck pool object.
 */
export function normalizePoolRecord(poolObj, includedMap = new Map(), baseTokenOverride = null) {
  if (!poolObj || !poolObj.attributes) return null;
  const attr = poolObj.attributes;
  const rel = poolObj.relationships || {};

  const poolAddress = stripBidi(attr.address || stripSolanaPrefix(poolObj.id), 64);
  const baseTokenId = rel.base_token?.data?.id || "";
  const quoteTokenId = rel.quote_token?.data?.id || "";
  const dexId = rel.dex?.data?.id || "";

  const baseIncluded = baseTokenOverride || includedMap.get(baseTokenId) || null;
  const quoteIncluded = includedMap.get(quoteTokenId) || null;
  const dexIncluded = includedMap.get(dexId) || null;

  const poolName = stripBidi(attr.name || "Unknown / SOL", 80);
  const fallbackSymbol = poolName.split("/")[0]?.trim() || "TOKEN";

  const baseAttr = baseIncluded?.attributes || {};
  const quoteAttr = quoteIncluded?.attributes || {};

  const mint = stripBidi(baseAttr.address || stripSolanaPrefix(baseTokenId) || poolAddress, 64);
  const symbol = stripBidi(baseAttr.symbol || fallbackSymbol, 24) || "TOKEN";
  const name = stripBidi(baseAttr.name || symbol, 64) || symbol;
  const quoteSymbol = stripBidi(quoteAttr.symbol || poolName.split("/")[1]?.trim() || "SOL", 24);
  const dexName = stripBidi(dexIncluded?.attributes?.name || dexId || "Solana DEX", 40);

  const tx24 = attr.transactions?.h24 || attr.transactions?.h6 || attr.transactions?.h1 || {};
  const tx1 = attr.transactions?.h1 || {};
  const vol = attr.volume_usd || {};
  const chg = attr.price_change_percentage || {};

  return {
    mint,
    poolAddress,
    symbol,
    name,
    poolName,
    quoteSymbol,
    dex: dexName,
    imageUrl: stripBidi(baseAttr.image_url || "", 300) || null,
    coingeckoCoinId: stripBidi(baseAttr.coingecko_coin_id || "", 80) || null,
    priceUsd: toFiniteNumber(attr.base_token_price_usd, 0),
    fdvUsd: toFiniteNumber(attr.fdv_usd, 0),
    marketCapUsd: toFiniteNumber(attr.market_cap_usd, 0),
    reserveUsd: toFiniteNumber(attr.reserve_in_usd, 0),
    volume24hUsd: toFiniteNumber(vol.h24, 0),
    volume1hUsd: toFiniteNumber(vol.h1, 0),
    priceChange24hPct: toFiniteNumber(chg.h24, 0),
    priceChange1hPct: toFiniteNumber(chg.h1, 0),
    buys24h: toFiniteNumber(tx24.buys, 0),
    sells24h: toFiniteNumber(tx24.sells, 0),
    buyers24h: toFiniteNumber(tx24.buyers, 0),
    sellers24h: toFiniteNumber(tx24.sellers, 0),
    uniqueTraders24h: toFiniteNumber(tx24.unique_traders, 0),
    buys1h: toFiniteNumber(tx1.buys, 0),
    sells1h: toFiniteNumber(tx1.sells, 0),
    poolCreatedAt: stripBidi(attr.pool_created_at || "", 40) || null,
    attribution: COINGECKO_ATTRIBUTION
  };
}

export function createCoinGeckoClient(options = {}) {
  const apiKey = options.apiKey ?? process.env.COINGECKO_API_KEY ?? "";
  const tier = (options.tier ?? process.env.COINGECKO_TIER ?? (apiKey ? "demo" : "public")).toLowerCase();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const snapshotPath = options.snapshotPath ?? DEFAULT_SNAPSHOT_PATH;

  let snapshotData = null;
  try {
    snapshotData = JSON.parse(readFileSync(snapshotPath, "utf8"));
  } catch {
    snapshotData = { seededAt: null, trending: { data: [], included: [] }, newest: { data: [], included: [] } };
  }

  const cache = new Map();
  const inflight = new Map();

  const stats = {
    mode: apiKey ? (tier === "pro" ? "coingecko-pro" : "coingecko-demo") : "geckoterminal-public",
    ttlMs,
    staleMs,
    cacheHits: 0,
    staleHits: 0,
    cacheMisses: 0,
    fallbackHits: 0,
    upstreamRequests: 0,
    upstreamErrors: 0,
    lastUpstreamLatencyMs: null,
    totalUpstreamLatencyMs: 0,
    lastUpstreamError: null,
    snapshotSeededAt: snapshotData?.seededAt || null
  };

  function getBaseConfig() {
    if (apiKey && tier === "pro") {
      return {
        baseUrl: "https://pro-api.coingecko.com/api/v3/onchain",
        headers: { accept: "application/json", "x-cg-pro-api-key": apiKey }
      };
    }
    if (apiKey) {
      return {
        baseUrl: "https://api.coingecko.com/api/v3/onchain",
        headers: { accept: "application/json", "x-cg-demo-api-key": apiKey }
      };
    }
    return {
      baseUrl: "https://api.geckoterminal.com/api/v2",
      headers: { accept: "application/json" }
    };
  }

  async function fetchUpstreamJson(path) {
    const { baseUrl, headers } = getBaseConfig();
    const url = `${baseUrl}/${path.replace(/^\/+/, "")}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const start = performance.now();
    stats.upstreamRequests += 1;

    try {
      const res = await fetchFn(url, { headers, signal: controller.signal });
      const latency = Math.round(performance.now() - start);
      stats.lastUpstreamLatencyMs = latency;
      stats.totalUpstreamLatencyMs += latency;

      if (!res.ok) {
        const err = new Error(`Upstream HTTP ${res.status} for ${path}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } catch (err) {
      stats.upstreamErrors += 1;
      stats.lastUpstreamError = `${err.message} (${new Date().toISOString()})`;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function refreshKey(cacheKey, path, fallbackBuilder) {
    if (inflight.has(cacheKey)) return inflight.get(cacheKey);

    const promise = fetchUpstreamJson(path)
      .then((payload) => {
        const entry = {
          data: payload,
          fetchedAt: Date.now(),
          source: "live"
        };
        cache.set(cacheKey, entry);
        return entry;
      })
      .catch((err) => {
        const existing = cache.get(cacheKey);
        if (existing) {
          return { ...existing, staleFallback: true, error: err.message };
        }
        const fallbackPayload = fallbackBuilder ? fallbackBuilder() : null;
        if (fallbackPayload !== null) {
          stats.fallbackHits += 1;
          return {
            data: fallbackPayload,
            fetchedAt: Date.now(),
            source: "fallback-snapshot",
            error: err.message
          };
        }
        throw err;
      })
      .finally(() => {
        inflight.delete(cacheKey);
      });

    inflight.set(cacheKey, promise);
    return promise;
  }

  /**
   * Cached fetch with 45s fresh TTL, stale-while-revalidate up to 5 min,
   * and graceful fallback-snapshot degradation.
   */
  async function cachedFetch(cacheKey, path, fallbackBuilder) {
    const now = Date.now();
    const entry = cache.get(cacheKey);

    if (entry) {
      const age = now - entry.fetchedAt;
      if (age <= ttlMs) {
        stats.cacheHits += 1;
        return { payload: entry.data, cacheStatus: "HIT", source: entry.source };
      }
      if (age <= staleMs) {
        stats.staleHits += 1;
        // Revalidate in background without blocking caller
        refreshKey(cacheKey, path, fallbackBuilder).catch(() => {});
        return { payload: entry.data, cacheStatus: "STALE", source: entry.source };
      }
    }

    stats.cacheMisses += 1;
    const result = await refreshKey(cacheKey, path, fallbackBuilder);
    return {
      payload: result.data,
      cacheStatus: result.source === "fallback-snapshot" ? "FALLBACK" : "MISS",
      source: result.source
    };
  }

  function snapshotPoolsList(kind = "trending") {
    const raw = kind === "newest" ? snapshotData?.newest : snapshotData?.trending;
    return raw || { data: [], included: [] };
  }

  function normalizeListPayload(payload) {
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const includedMap = buildIncludedMap(payload?.included || []);
    return list.map((pool) => normalizePoolRecord(pool, includedMap)).filter(Boolean);
  }

  function allSnapshotNormalizedPools() {
    const trending = normalizeListPayload(snapshotPoolsList("trending"));
    const newest = normalizeListPayload(snapshotPoolsList("newest"));
    const seen = new Set();
    const merged = [];
    for (const p of [...trending, ...newest]) {
      const key = p.poolAddress || p.mint;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(p);
      }
    }
    return merged;
  }

  async function getTrendingPools(page = 1) {
    const path = `networks/solana/trending_pools?include=base_token,quote_token,dex&page=${page}`;
    const { payload, cacheStatus, source } = await cachedFetch(
      `trending:${page}`,
      path,
      () => snapshotPoolsList("trending")
    );
    return {
      pools: normalizeListPayload(payload),
      cacheStatus,
      source,
      attribution: COINGECKO_ATTRIBUTION
    };
  }

  async function getNewPools(page = 1) {
    const path = `networks/solana/new_pools?include=base_token,quote_token,dex&page=${page}`;
    const { payload, cacheStatus, source } = await cachedFetch(
      `newest:${page}`,
      path,
      () => snapshotPoolsList("newest")
    );
    return {
      pools: normalizeListPayload(payload),
      cacheStatus,
      source,
      attribution: COINGECKO_ATTRIBUTION
    };
  }

  async function searchPools(query) {
    const cleanQuery = stripBidi(query, 80);
    if (!cleanQuery) {
      return { pools: [], cacheStatus: "EMPTY", source: "none", attribution: COINGECKO_ATTRIBUTION };
    }

    // If the user pasted a Solana mint address, also try direct token lookup!
    if (isValidSolanaAddress(cleanQuery)) {
      const direct = await getPoolForMintOrPool(cleanQuery);
      if (direct?.pool) {
        return {
          pools: [direct.pool],
          cacheStatus: direct.cacheStatus,
          source: direct.source,
          attribution: COINGECKO_ATTRIBUTION
        };
      }
    }

    const encoded = encodeURIComponent(cleanQuery);
    const path = `search/pools?query=${encoded}&network=solana&include=base_token,quote_token,dex`;
    const { payload, cacheStatus, source } = await cachedFetch(
      `search:${cleanQuery.toLowerCase()}`,
      path,
      () => {
        const q = cleanQuery.toLowerCase();
        const matches = allSnapshotNormalizedPools().filter(
          (p) =>
            p.symbol.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q) ||
            p.mint.toLowerCase() === q ||
            p.poolAddress.toLowerCase() === q
        );
        return { __preNormalized: matches };
      }
    );

    const pools = payload?.__preNormalized ? payload.__preNormalized : normalizeListPayload(payload);
    return {
      pools,
      cacheStatus,
      source,
      attribution: COINGECKO_ATTRIBUTION
    };
  }

  async function getPoolForMintOrPool(mintOrPool) {
    const cleanTarget = stripBidi(mintOrPool, 64);
    if (!cleanTarget) return null;

    // 1. Try token endpoint first
    try {
      const tokenRes = await cachedFetch(
        `token:${cleanTarget}`,
        `networks/solana/tokens/${encodeURIComponent(cleanTarget)}?include=top_pools`,
        () => {
          const hit = allSnapshotNormalizedPools().find(
            (p) => p.mint === cleanTarget || p.poolAddress === cleanTarget
          );
          return hit ? { __preNormalizedPool: hit } : null;
        }
      );

      if (tokenRes.payload?.__preNormalizedPool) {
        return {
          pool: tokenRes.payload.__preNormalizedPool,
          cacheStatus: tokenRes.cacheStatus,
          source: tokenRes.source
        };
      }

      const tokenObj = tokenRes.payload?.data;
      const includedPools = (tokenRes.payload?.included || []).filter((item) => item.type === "pool");
      if (tokenObj && includedPools.length > 0) {
        // Prefer pools where this token is the base_token, sorted by highest reserve_in_usd
        const baseId = `solana_${cleanTarget}`;
        const basePools = includedPools.filter(
          (p) => p.relationships?.base_token?.data?.id === baseId
        );
        const candidates = basePools.length > 0 ? basePools : includedPools;
        candidates.sort(
          (a, b) => toFiniteNumber(b.attributes?.reserve_in_usd, 0) - toFiniteNumber(a.attributes?.reserve_in_usd, 0)
        );
        const topPool = candidates[0];
        // Pass tokenObj only when it matches base_token
        const override =
          topPool.relationships?.base_token?.data?.id === tokenObj.id ? tokenObj : null;
        const normalized = normalizePoolRecord(topPool, new Map(), override);
        if (normalized) {
          return {
            pool: normalized,
            cacheStatus: tokenRes.cacheStatus,
            source: tokenRes.source
          };
        }
      }
    } catch {
      // Fall through to pool lookup
    }

    // 2. Try direct pool endpoint in case caller passed a pool address
    try {
      const poolRes = await cachedFetch(
        `pool:${cleanTarget}`,
        `networks/solana/pools/${encodeURIComponent(cleanTarget)}?include=base_token,quote_token,dex`,
        () => {
          const hit = allSnapshotNormalizedPools().find(
            (p) => p.poolAddress === cleanTarget || p.mint === cleanTarget
          );
          return hit ? { __preNormalizedPool: hit } : null;
        }
      );

      if (poolRes.payload?.__preNormalizedPool) {
        return {
          pool: poolRes.payload.__preNormalizedPool,
          cacheStatus: poolRes.cacheStatus,
          source: poolRes.source
        };
      }

      const includedMap = buildIncludedMap(poolRes.payload?.included || []);
      const normalized = normalizePoolRecord(poolRes.payload?.data, includedMap);
      if (normalized) {
        return {
          pool: normalized,
          cacheStatus: poolRes.cacheStatus,
          source: poolRes.source
        };
      }
    } catch {
      // Final fallback to snapshot
    }

    const snapHit = allSnapshotNormalizedPools().find(
      (p) => p.mint === cleanTarget || p.poolAddress === cleanTarget
    );
    if (snapHit) {
      stats.fallbackHits += 1;
      return { pool: snapHit, cacheStatus: "FALLBACK", source: "fallback-snapshot" };
    }
    return null;
  }

  async function getPoolOhlcv(poolAddress, limit = 24) {
    const cleanPool = stripBidi(poolAddress, 64);
    if (!cleanPool) return [];
    try {
      const { payload } = await cachedFetch(
        `ohlcv:${cleanPool}:${limit}`,
        `networks/solana/pools/${encodeURIComponent(cleanPool)}/ohlcv/hour?limit=${limit}`,
        () => ({ data: { attributes: { ohlcv_list: [] } } })
      );
      const list = payload?.data?.attributes?.ohlcv_list;
      if (!Array.isArray(list)) return [];
      return list
        .map((row) => ({
          timestamp: toFiniteNumber(row[0], 0),
          open: toFiniteNumber(row[1], 0),
          high: toFiniteNumber(row[2], 0),
          low: toFiniteNumber(row[3], 0),
          close: toFiniteNumber(row[4], 0),
          volumeUsd: toFiniteNumber(row[5], 0)
        }))
        .reverse();
    } catch {
      return [];
    }
  }

  function getStats() {
    const totalLookups = stats.cacheHits + stats.staleHits + stats.cacheMisses;
    const hitRate = totalLookups > 0 ? Number(((stats.cacheHits + stats.staleHits) / totalLookups).toFixed(3)) : 0;
    const avgLatency =
      stats.upstreamRequests > 0
        ? Math.round(stats.totalUpstreamLatencyMs / stats.upstreamRequests)
        : null;

    return {
      mode: stats.mode,
      attribution: COINGECKO_ATTRIBUTION,
      cacheTtlSeconds: Math.round(ttlMs / 1000),
      cacheSize: cache.size,
      cacheHits: stats.cacheHits,
      staleHits: stats.staleHits,
      cacheMisses: stats.cacheMisses,
      cacheHitRate: hitRate,
      fallbackHits: stats.fallbackHits,
      upstreamRequests: stats.upstreamRequests,
      upstreamErrors: stats.upstreamErrors,
      lastUpstreamLatencyMs: stats.lastUpstreamLatencyMs,
      avgUpstreamLatencyMs: avgLatency,
      lastUpstreamError: stats.lastUpstreamError,
      snapshotSeededAt: stats.snapshotSeededAt
    };
  }

  return {
    getTrendingPools,
    getNewPools,
    searchPools,
    getPoolForMintOrPool,
    getPoolOhlcv,
    getStats
  };
}
