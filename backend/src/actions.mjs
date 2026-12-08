import { COINGECKO_ATTRIBUTION } from "./coingecko.mjs";
import { buildNutritionLabel } from "./nutritionEngine.mjs";
import { formatUsd, isValidSolanaAddress, stripBidi, toFiniteNumber } from "./sanitize.mjs";
import {
  buildMemoLegacyTransaction,
  DEFAULT_SOLANA_RPC_URL,
  fetchLatestBlockhash,
  SOLANA_DEVNET_CHAIN_ID
} from "./solanaTx.mjs";

export const ACTIONS_SPEC_VERSION = "2.2";

export function getActionsHeaders(chainId = process.env.SOLANA_CHAIN_ID || SOLANA_DEVNET_CHAIN_ID) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding",
    "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
    "X-Action-Version": ACTIONS_SPEC_VERSION,
    "X-Blockchain-Ids": chainId
  };
}

export function buildActionsManifest() {
  return {
    rules: [
      {
        pathPattern: "/api/actions/**",
        apiPath: "/api/actions/**"
      },
      {
        pathPattern: "/check/**",
        apiPath: "/api/actions/check/**"
      }
    ]
  };
}

function resolveActionIconUrl(label, baseUrl, mint) {
  const img = label?.token?.imageUrl;
  if (typeof img === "string" && img.startsWith("https://")) {
    return img;
  }
  return `${baseUrl}/api/icon/${encodeURIComponent(mint)}.svg`;
}

export function createActionsHandlers({ coingecko, rpcUrl = DEFAULT_SOLANA_RPC_URL, fetchFn } = {}) {
  async function handleActionGet(mintOrPool, { baseUrl, usdAmount = 100 }) {
    const resolved = await coingecko.getPoolForMintOrPool(mintOrPool);
    if (!resolved?.pool) {
      return {
        status: 404,
        body: {
          error: "Token or pool not found on Solana",
          mint: stripBidi(mintOrPool, 64),
          attribution: COINGECKO_ATTRIBUTION
        }
      };
    }

    const label = buildNutritionLabel(resolved.pool, { usdAmount });
    const mint = label.token.mint || stripBidi(mintOrPool, 64);
    const title = `BlinkCheck: ${label.token.symbol} — Grade ${label.grade} (${label.trafficLight})`;
    const description = `${label.headline} ${label.stressTest.summary} Data powered by CoinGecko API.`;

    return {
      status: 200,
      body: {
        type: "action",
        icon: resolveActionIconUrl(label, baseUrl, mint),
        title,
        description,
        label: "Attest Safety Check on Devnet",
        links: {
          actions: [
            {
              type: "transaction",
              label: "Attest Safety Check on Devnet",
              href: `${baseUrl}/api/actions/check/${encodeURIComponent(mint)}?usd=${label.stressTest.usdAmount}`
            },
            {
              type: "transaction",
              label: "Run Custom $ Stress Check",
              href: `${baseUrl}/api/actions/check/${encodeURIComponent(mint)}?usd={usd}`,
              parameters: [
                {
                  name: "usd",
                  label: "Buy amount in USD (default 100)",
                  required: false
                }
              ]
            }
          ]
        }
      }
    };
  }

  async function handleActionPost(mintOrPool, rawBody, { usdAmount = 100 } = {}) {
    const account = typeof rawBody?.account === "string" ? rawBody.account.trim() : "";
    if (!isValidSolanaAddress(account)) {
      return {
        status: 400,
        body: {
          error: "Invalid or missing Solana 'account' public key",
          attribution: COINGECKO_ATTRIBUTION
        }
      };
    }

    const resolved = await coingecko.getPoolForMintOrPool(mintOrPool);
    if (!resolved?.pool) {
      return {
        status: 404,
        body: {
          error: "Token or pool not found on Solana",
          mint: stripBidi(mintOrPool, 64),
          attribution: COINGECKO_ATTRIBUTION
        }
      };
    }

    const parsedUsd = Math.min(1_000_000, Math.max(1, toFiniteNumber(usdAmount, 100)));
    const label = buildNutritionLabel(resolved.pool, { usdAmount: parsedUsd });
    const liqCompact = formatUsd(label.token.reserveUsd);
    const memoText = `BlinkCheck|${label.token.symbol}|GRADE:${label.grade}|LIQ:${liqCompact}|CG`;

    const { blockhash } = await fetchLatestBlockhash(rpcUrl, { fetchFn });
    const tx = buildMemoLegacyTransaction({
      feePayerAccount: account,
      recentBlockhash: blockhash,
      memoText
    });

    return {
      status: 200,
      body: {
        type: "transaction",
        transaction: tx.base64,
        message: `BlinkCheck Grade ${label.grade} (${label.trafficLight}) attested for ${label.token.symbol}. ${label.stressTest.summary}`
      }
    };
  }

  return {
    handleActionGet,
    handleActionPost
  };
}
