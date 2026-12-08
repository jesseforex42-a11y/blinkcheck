import http from "node:http";
import { fileURLToPath } from "node:url";
import { COINGECKO_ATTRIBUTION, createCoinGeckoClient } from "./coingecko.mjs";
import { buildNutritionLabel } from "./nutritionEngine.mjs";
import { stripBidi, toFiniteNumber } from "./sanitize.mjs";
import {
  ACTIONS_SPEC_VERSION,
  buildActionsManifest,
  createActionsHandlers,
  getActionsHeaders
} from "./actions.mjs";
import {
  DEFAULT_SOLANA_RPC_URL,
  fetchLatestBlockhash,
  SOLANA_DEVNET_CHAIN_ID
} from "./solanaTx.mjs";

const MAX_BODY_BYTES = 64 * 1024;

function resolveBaseUrl(req, configuredBaseUrl) {
  if (configuredBaseUrl) return configuredBaseUrl.replace(/\/+$/, "");
  const proto = req.headers["x-forwarded-proto"] || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:8080";
  return `${proto}://${host}`;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...getActionsHeaders(),
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function renderBadgeSvg(symbol, grade, trafficLight) {
  const colorMap = {
    GREEN: "#10b981",
    YELLOW: "#f59e0b",
    RED: "#ef4444"
  };
  const accent = colorMap[trafficLight] || "#10b981";
  const safeSym = stripBidi(symbol || "SOL", 10).replace(/[<>&"']/g, "");
  const safeGrade = stripBidi(grade || "?", 2).replace(/[<>&"']/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="48" fill="#0f172a"/>
  <rect x="24" y="24" width="464" height="464" rx="36" fill="none" stroke="${accent}" stroke-width="10"/>
  <text x="256" y="112" text-anchor="middle" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="34" font-weight="700">BLINKCHECK</text>
  <text x="256" y="168" text-anchor="middle" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="44" font-weight="800">${safeSym}</text>
  <circle cx="256" cy="306" r="108" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-width="8"/>
  <text x="256" y="338" text-anchor="middle" fill="${accent}" font-family="system-ui,sans-serif" font-size="120" font-weight="900">${safeGrade}</text>
  <text x="256" y="458" text-anchor="middle" fill="#cbd5e1" font-family="system-ui,sans-serif" font-size="24">Token Nutrition Label</text>
</svg>`;
}

export function createAppServer(options = {}) {
  const coingecko = options.coingecko ?? createCoinGeckoClient(options.coingeckoOptions);
  const rpcUrl = options.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_SOLANA_RPC_URL;
  const publicBaseUrl = options.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? "";
  const actions = createActionsHandlers({
    coingecko,
    rpcUrl,
    fetchFn: options.fetchFn
  });

  const startedAt = new Date().toISOString();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const pathname = url.pathname;
      const method = (req.method || "GET").toUpperCase();
      const baseUrl = resolveBaseUrl(req, publicBaseUrl);

      if (method === "OPTIONS") {
        res.writeHead(204, getActionsHeaders());
        res.end();
        return;
      }

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          status: "ok",
          service: "blinkcheck-api",
          version: "1.0.0",
          startedAt,
          timestamp: new Date().toISOString(),
          attribution: COINGECKO_ATTRIBUTION
        });
        return;
      }

      if (method === "GET" && pathname === "/actions.json") {
        sendJson(res, 200, buildActionsManifest());
        return;
      }

      if (method === "GET" && pathname === "/api/judge-trace") {
        let devnetProbe = null;
        try {
          const probe = await fetchLatestBlockhash(rpcUrl, { fetchFn: options.fetchFn });
          devnetProbe = {
            ok: true,
            rpcUrl,
            chainId: SOLANA_DEVNET_CHAIN_ID,
            blockhash: probe.blockhash,
            slot: probe.slot,
            latencyMs: probe.latencyMs
          };
        } catch (err) {
          devnetProbe = {
            ok: false,
            rpcUrl,
            chainId: SOLANA_DEVNET_CHAIN_ID,
            error: err.message
          };
        }

        sendJson(res, 200, {
          service: "blinkcheck-api",
          consumerLens: "Plain-English Token Nutrition Label & $100 AMM Stress Simulator",
          actionsSpecVersion: ACTIONS_SPEC_VERSION,
          blockchainId: SOLANA_DEVNET_CHAIN_ID,
          coingecko: coingecko.getStats(),
          devnetRpcProbe: devnetProbe,
          endpoints: [
            "/health",
            "/actions.json",
            "/api/judge-trace",
            "/api/discover",
            "/api/search",
            "/api/check/:mintOrPool",
            "/api/actions/check/:mint"
          ],
          attribution: COINGECKO_ATTRIBUTION
        });
        return;
      }

      if (method === "GET" && pathname === "/api/discover") {
        const limit = Math.min(40, Math.max(1, Math.floor(toFiniteNumber(url.searchParams.get("limit"), 12))));
        const usd = Math.min(1_000_000, Math.max(1, toFiniteNumber(url.searchParams.get("usd"), 100)));

        const [trending, newest] = await Promise.all([
          coingecko.getTrendingPools(1),
          coingecko.getNewPools(1)
        ]);

        const seen = new Set();
        const combined = [];
        const tagged = [
          ...trending.pools.map((p) => ({ pool: p, feed: "trending" })),
          ...newest.pools.map((p) => ({ pool: p, feed: "new" }))
        ];

        for (const item of tagged) {
          const key = item.pool.mint || item.pool.poolAddress;
          if (!key || seen.has(key)) continue;
          seen.add(key);
          const label = buildNutritionLabel(item.pool, { usdAmount: usd });
          combined.push({
            feed: item.feed,
            ...label,
            blinkUrl: `${baseUrl}/api/actions/check/${encodeURIComponent(label.token.mint)}`
          });
          if (combined.length >= limit) break;
        }

        sendJson(res, 200, {
          count: combined.length,
          cacheStatus: { trending: trending.cacheStatus, newest: newest.cacheStatus },
          tokens: combined,
          attribution: COINGECKO_ATTRIBUTION
        });
        return;
      }

      if (method === "GET" && pathname === "/api/search") {
        const query = stripBidi(url.searchParams.get("q") || "", 80);
        const usd = Math.min(1_000_000, Math.max(1, toFiniteNumber(url.searchParams.get("usd"), 100)));
        if (!query) {
          sendJson(res, 400, {
            error: "Missing query parameter 'q'",
            attribution: COINGECKO_ATTRIBUTION
          });
          return;
        }

        const result = await coingecko.searchPools(query);
        const tokens = result.pools.slice(0, 20).map((pool) => {
          const label = buildNutritionLabel(pool, { usdAmount: usd });
          return {
            ...label,
            blinkUrl: `${baseUrl}/api/actions/check/${encodeURIComponent(label.token.mint)}`
          };
        });

        sendJson(res, 200, {
          query,
          count: tokens.length,
          cacheStatus: result.cacheStatus,
          source: result.source,
          tokens,
          attribution: COINGECKO_ATTRIBUTION
        });
        return;
      }

      const checkMatch = pathname.match(/^\/api\/check\/([^/]+)$/);
      if (method === "GET" && checkMatch) {
        const mintOrPool = decodeURIComponent(checkMatch[1]);
        const usd = Math.min(1_000_000, Math.max(1, toFiniteNumber(url.searchParams.get("usd"), 100)));
        const resolved = await coingecko.getPoolForMintOrPool(mintOrPool);

        if (!resolved?.pool) {
          sendJson(res, 404, {
            error: "Token or pool not found on Solana",
            target: stripBidi(mintOrPool, 64),
            attribution: COINGECKO_ATTRIBUTION
          });
          return;
        }

        const ohlcv24h = await coingecko.getPoolOhlcv(resolved.pool.poolAddress, 24);
        const label = buildNutritionLabel(resolved.pool, { usdAmount: usd });
        const actionUrl = `${baseUrl}/api/actions/check/${encodeURIComponent(label.token.mint)}`;

        sendJson(res, 200, {
          ...label,
          cacheStatus: resolved.cacheStatus,
          source: resolved.source,
          ohlcv24h,
          blink: {
            actionUrl,
            solanaActionUri: `solana-action:${actionUrl}`,
            dialToUrl: `https://dial.to/?action=${encodeURIComponent(`solana-action:${actionUrl}`)}`
          }
        });
        return;
      }

      const iconMatch = pathname.match(/^\/api\/icon\/([^/]+)\.svg$/);
      if (method === "GET" && iconMatch) {
        const mint = decodeURIComponent(iconMatch[1]);
        const resolved = await coingecko.getPoolForMintOrPool(mint);
        const label = resolved?.pool ? buildNutritionLabel(resolved.pool) : null;
        const svg = renderBadgeSvg(
          label?.token?.symbol || "SOL",
          label?.grade || "?",
          label?.trafficLight || "YELLOW"
        );
        res.writeHead(200, {
          "content-type": "image/svg+xml; charset=utf-8",
          "cache-control": "public, max-age=60",
          ...getActionsHeaders()
        });
        res.end(svg);
        return;
      }

      const actionMatch = pathname.match(/^\/api\/actions\/check\/([^/]+)$/);
      if (actionMatch) {
        const mint = decodeURIComponent(actionMatch[1]);
        const usd = Math.min(1_000_000, Math.max(1, toFiniteNumber(url.searchParams.get("usd"), 100)));

        if (method === "GET") {
          const result = await actions.handleActionGet(mint, { baseUrl, usdAmount: usd });
          sendJson(res, result.status, result.body);
          return;
        }

        if (method === "POST") {
          const body = await readJsonBody(req);
          const result = await actions.handleActionPost(mint, body, { usdAmount: usd });
          sendJson(res, result.status, result.body);
          return;
        }
      }

      sendJson(res, 404, {
        error: "Not Found",
        path: pathname,
        attribution: COINGECKO_ATTRIBUTION
      });
    } catch (err) {
      const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
      sendJson(res, status, {
        error: status === 500 ? "Service temporarily degraded" : err.message,
        attribution: COINGECKO_ATTRIBUTION
      });
    }
  });

  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 8080);
  const server = createAppServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`[blinkcheck-api] listening on http://0.0.0.0:${port}`);
  });
}
