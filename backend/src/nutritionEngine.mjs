import { formatUsd, stripBidi, toFiniteNumber } from "./sanitize.mjs";

const LABEL_POINTS = {
  Strong: 20,
  Thin: 11,
  Warning: 6,
  Danger: 0
};

/**
 * Constant-product AMM (x * y = k) entry slippage & $5,000 whale-exit simulator.
 * Assumes a symmetric 50/50 liquidity pool where each reserve side holds reserveUsd / 2.
 */
export function simulateStressTest(reserveUsd, usdAmount = 100, whaleUsd = 5000) {
  const liquidity = Math.max(0, toFiniteNumber(reserveUsd, 0));
  const tradeUsd = Math.max(1, toFiniteNumber(usdAmount, 100));
  const whaleSellUsd = Math.max(100, toFiniteNumber(whaleUsd, 5000));

  if (liquidity <= 0) {
    return {
      usdAmount: tradeUsd,
      whaleSellUsd,
      entrySlippagePct: 100,
      estimatedSpreadLossUsd: tradeUsd,
      whaleDropPct: 100,
      summary: `If you buy ${formatUsd(tradeUsd)} today: ~100.00% entry slippage (${formatUsd(tradeUsd)} lost to spread — pool has $0 cash backing). If one ${formatUsd(whaleSellUsd)} whale sells: estimated -100.0% price drop.`
    };
  }

  const sideReserve = liquidity / 2;
  // Constant-product execution slippage on buy: U / (R + U)
  const entrySlippageRatio = tradeUsd / (sideReserve + tradeUsd);
  const entrySlippagePct = Number((entrySlippageRatio * 100).toFixed(2));
  const estimatedSpreadLossUsd = Number((tradeUsd * entrySlippageRatio).toFixed(2));

  // Constant-product spot price drop when whale sells W worth of base token into pool:
  // New spot price / old spot price = (R / (R + W))^2
  const postWhalePriceRatio = Math.pow(sideReserve / (sideReserve + whaleSellUsd), 2);
  const whaleDropPct = Number(((1 - postWhalePriceRatio) * 100).toFixed(1));

  const summary = `If you buy ${formatUsd(tradeUsd)} today: ~${entrySlippagePct}% entry slippage ($${estimatedSpreadLossUsd.toFixed(2)} lost to spread). If one ${formatUsd(whaleSellUsd)} whale sells: estimated -${whaleDropPct}% price drop.`;

  return {
    usdAmount: tradeUsd,
    whaleSellUsd,
    entrySlippagePct,
    estimatedSpreadLossUsd,
    whaleDropPct,
    summary
  };
}

function evaluatePoolDepth(reserveUsd) {
  if (reserveUsd >= 250_000) {
    return {
      key: "poolDepth",
      name: "Backing Pool Depth",
      label: "Strong",
      value: formatUsd(reserveUsd),
      explanation: `${formatUsd(reserveUsd)} in real cash backing — everyday $100 trades go through smoothly with tiny price impact.`
    };
  }
  if (reserveUsd >= 40_000) {
    return {
      key: "poolDepth",
      name: "Backing Pool Depth",
      label: "Thin",
      value: formatUsd(reserveUsd),
      explanation: `${formatUsd(reserveUsd)} in cash backing — fine for small $50–$100 buys, but large orders will noticeably move the price.`
    };
  }
  if (reserveUsd >= 5_000) {
    return {
      key: "poolDepth",
      name: "Backing Pool Depth",
      label: "Warning",
      value: formatUsd(reserveUsd),
      explanation: `Only ${formatUsd(reserveUsd)} sits in the pool — even a modest seller can push the price down sharply.`
    };
  }
  return {
    key: "poolDepth",
    name: "Backing Pool Depth",
    label: "Danger",
    value: formatUsd(reserveUsd),
    explanation: `Critically low cash backing (${formatUsd(reserveUsd)}) — you may lose a huge chunk of value just getting in or out.`
  };
}

function evaluateValuationRatio(fdvUsd, reserveUsd) {
  if (reserveUsd <= 0) {
    return {
      key: "valuationRatio",
      name: "Valuation vs Cash Backing",
      label: "Danger",
      value: "Unbacked",
      explanation: "No measurable cash backing in this pool to support the token price."
    };
  }
  if (fdvUsd <= 0) {
    return {
      key: "valuationRatio",
      name: "Valuation vs Cash Backing",
      label: "Warning",
      value: "Unknown FDV",
      explanation: "Total paper valuation is unreported, making it harder to tell if the price is inflated."
    };
  }

  const ratio = fdvUsd / reserveUsd;
  const ratioText = `${ratio.toFixed(1)}x`;
  if (ratio <= 12) {
    return {
      key: "valuationRatio",
      name: "Valuation vs Cash Backing",
      label: "Strong",
      value: `${ratioText} (${formatUsd(fdvUsd)} FDV)`,
      explanation: `Paper valuation (${formatUsd(fdvUsd)}) is grounded by real pool cash (${ratioText} ratio).`
    };
  }
  if (ratio <= 40) {
    return {
      key: "valuationRatio",
      name: "Valuation vs Cash Backing",
      label: "Thin",
      value: `${ratioText} (${formatUsd(fdvUsd)} FDV)`,
      explanation: `Paper valuation (${formatUsd(fdvUsd)}) is ${ratioText} the cash in the pool — moderate swing risk.`
    };
  }
  if (ratio <= 120) {
    return {
      key: "valuationRatio",
      name: "Valuation vs Cash Backing",
      label: "Warning",
      value: `${ratioText} (${formatUsd(fdvUsd)} FDV)`,
      explanation: `Paper valuation (${formatUsd(fdvUsd)}) is ${ratioText} larger than actual pool cash — sharp pullbacks are likely.`
    };
  }
  return {
    key: "valuationRatio",
    name: "Valuation vs Cash Backing",
    label: "Danger",
    value: `${ratioText} (${formatUsd(fdvUsd)} FDV)`,
    explanation: `Extreme ${ratioText} gap between paper value (${formatUsd(fdvUsd)}) and real cash (${formatUsd(reserveUsd)}) — high crash risk.`
  };
}

function evaluateTradingAuthenticity(volume24hUsd, reserveUsd, buys24h, sells24h, uniqueTraders24h) {
  const totalTx = buys24h + sells24h;
  const txPerTrader = uniqueTraders24h > 0 ? totalTx / uniqueTraders24h : totalTx;
  const turnover = reserveUsd > 0 ? volume24hUsd / reserveUsd : 0;

  if (totalTx < 5 || volume24hUsd < 250) {
    return {
      key: "tradingAuthenticity",
      name: "Trading Authenticity",
      label: "Danger",
      value: `${formatUsd(volume24hUsd)} / 24h`,
      explanation: `Almost no real trading (${totalTx} trades in 24h) — if you buy, there may be nobody there to buy from you later.`
    };
  }
  if (uniqueTraders24h > 0 && txPerTrader > 25 && uniqueTraders24h < 80) {
    return {
      key: "tradingAuthenticity",
      name: "Trading Authenticity",
      label: "Warning",
      value: `${uniqueTraders24h} traders / ${totalTx} trades`,
      explanation: `A tiny group (${uniqueTraders24h} wallets) is making ${totalTx} trades — a classic sign of automated bot or wash trading.`
    };
  }
  if (turnover > 45 && uniqueTraders24h < 100) {
    return {
      key: "tradingAuthenticity",
      name: "Trading Authenticity",
      label: "Danger",
      value: `${turnover.toFixed(1)}x turnover`,
      explanation: `Volume (${formatUsd(volume24hUsd)}) looks artificially recycled relative to pool cash and trader count (${uniqueTraders24h} wallets).`
    };
  }
  if (uniqueTraders24h >= 150 && volume24hUsd >= 25_000) {
    return {
      key: "tradingAuthenticity",
      name: "Trading Authenticity",
      label: "Strong",
      value: `${uniqueTraders24h.toLocaleString("en-US")} traders`,
      explanation: `Active, broad market with ${uniqueTraders24h.toLocaleString("en-US")} unique wallets trading ${formatUsd(volume24hUsd)} in 24h.`
    };
  }
  return {
    key: "tradingAuthenticity",
    name: "Trading Authenticity",
    label: "Thin",
    value: `${totalTx} trades / 24h`,
    explanation: `Modest organic activity (${totalTx} trades, ${formatUsd(volume24hUsd)} volume in 24h).`
  };
}

function evaluateBuyerSellerBalance(buys24h, sells24h) {
  const total = buys24h + sells24h;
  if (total === 0) {
    return {
      key: "buyerSellerBalance",
      name: "Buyer vs Seller Balance",
      label: "Danger",
      value: "0 trades",
      explanation: "No completed buys or sells recorded in this window."
    };
  }

  const buyPct = Math.round((buys24h / total) * 100);
  const sellPct = 100 - buyPct;

  if (sells24h === 0 && buys24h >= 5) {
    return {
      key: "buyerSellerBalance",
      name: "Buyer vs Seller Balance",
      label: "Danger",
      value: `${buys24h} buys / 0 sells`,
      explanation: `People are buying (${buys24h} buys) but nobody has sold (${sells24h} sells) — warning sign of a honeypot where selling may fail.`
    };
  }
  if (buyPct >= 40 && buyPct <= 68) {
    return {
      key: "buyerSellerBalance",
      name: "Buyer vs Seller Balance",
      label: "Strong",
      value: `${buyPct}% buys / ${sellPct}% sells`,
      explanation: `Healthy two-way trading (${buys24h} buys vs ${sells24h} sells) shows buyers and sellers can freely enter and exit.`
    };
  }
  if (buyPct < 30) {
    return {
      key: "buyerSellerBalance",
      name: "Buyer vs Seller Balance",
      label: "Warning",
      value: `${buyPct}% buys / ${sellPct}% sells`,
      explanation: `Heavy selling pressure (${sellPct}% sells) — more people are cashing out than stepping in.`
    };
  }
  if (buyPct > 82) {
    return {
      key: "buyerSellerBalance",
      name: "Buyer vs Seller Balance",
      label: "Warning",
      value: `${buyPct}% buys / ${sellPct}% sells`,
      explanation: `One-sided buying rush (${buyPct}% buys) — late entrants risk sharp dumps when early buyers take profit.`
    };
  }
  return {
    key: "buyerSellerBalance",
    name: "Buyer vs Seller Balance",
    label: "Thin",
    value: `${buyPct}% buys / ${sellPct}% sells`,
    explanation: `Slightly tilted order flow (${buys24h} buys vs ${sells24h} sells over 24h).`
  };
}

function evaluatePoolTrackRecord(poolCreatedAt, nowMs = Date.now()) {
  if (!poolCreatedAt) {
    return {
      key: "poolTrackRecord",
      name: "Pool Track Record",
      label: "Warning",
      value: "Unknown age",
      explanation: "Pool launch date is unavailable — treat as an unverified new market."
    };
  }

  const createdMs = Date.parse(poolCreatedAt);
  if (!Number.isFinite(createdMs)) {
    return {
      key: "poolTrackRecord",
      name: "Pool Track Record",
      label: "Warning",
      value: "Unknown age",
      explanation: "Pool launch date could not be verified."
    };
  }

  const ageHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
  const ageDays = ageHours / 24;

  if (ageDays >= 30) {
    return {
      key: "poolTrackRecord",
      name: "Pool Track Record",
      label: "Strong",
      value: `${Math.floor(ageDays)} days old`,
      explanation: `Established market operating for ${Math.floor(ageDays)} days.`
    };
  }
  if (ageDays >= 7) {
    return {
      key: "poolTrackRecord",
      name: "Pool Track Record",
      label: "Thin",
      value: `${Math.floor(ageDays)} days old`,
      explanation: `Young market (${Math.floor(ageDays)} days old) — survived its first week, still maturing.`
    };
  }
  if (ageHours >= 24) {
    return {
      key: "poolTrackRecord",
      name: "Pool Track Record",
      label: "Warning",
      value: `${ageDays.toFixed(1)} days old`,
      explanation: `Very fresh pool (${ageDays.toFixed(1)} days old) — early price swings are often extreme.`
    };
  }
  return {
    key: "poolTrackRecord",
    name: "Pool Track Record",
    label: "Danger",
    value: `${Math.max(1, Math.round(ageHours))}h old`,
    explanation: `Launched less than 24 hours ago (${Math.max(1, Math.round(ageHours))}h old) — brand-new pools carry the highest rug-pull risk.`
  };
}

function scoreToGrade(score) {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  if (score >= 30) return "D";
  return "F";
}

function gradeToTrafficLight(grade) {
  if (grade === "A" || grade === "B") return "GREEN";
  if (grade === "C") return "YELLOW";
  return "RED";
}

function buildHeadline(symbol, grade, pool, stress) {
  const cleanSymbol = stripBidi(symbol || "This token", 24) || "This token";
  const depth = formatUsd(pool.reserveUsd);
  const drawdown = pool.priceChange24hPct <= -25 ? `down ${pool.priceChange24hPct.toFixed(1)}% in 24h` : "";

  if (grade === "A") {
    return `${cleanSymbol} looks solid for everyday buyers: deep ${depth} cash backing and healthy two-way trading.`;
  }
  if (grade === "B") {
    return `${cleanSymbol} passes key safety checks with ${depth} in pool cash, though bigger trades still move the price.`;
  }
  if (grade === "C") {
    if (drawdown) {
      return `Caution on ${cleanSymbol}: ${drawdown} with a ${depth} pool — a single $5,000 whale sell can drop price ~${stress.whaleDropPct}%.`;
    }
    return `Caution on ${cleanSymbol}: moderate ${depth} pool — a single $5,000 whale sell can move price ~${stress.whaleDropPct}%.`;
  }
  if (grade === "D") {
    if (pool.priceChange24hPct <= -40) {
      return `High risk on ${cleanSymbol}: thin ${depth} pool and steep ${pool.priceChange24hPct.toFixed(1)}% 24h drop — a $5,000 sell could drop it ~${stress.whaleDropPct}%.`;
    }
    return `High risk on ${cleanSymbol}: shallow ${depth} cash backing means a single $5,000 sell could drop the price ~${stress.whaleDropPct}%.`;
  }
  return `High danger on ${cleanSymbol}: ${depth} backing${drawdown ? ` and ${drawdown}` : ""} with red-flag signals — you risk losing most of your money on exit.`;
}

/**
 * Generate a complete Plain-English Token Nutrition Label and $100 AMM Stress Test.
 */
export function buildNutritionLabel(rawPool, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const usdAmount = toFiniteNumber(options.usdAmount, 100);

  const pool = {
    mint: stripBidi(rawPool?.mint || "", 64),
    poolAddress: stripBidi(rawPool?.poolAddress || "", 64),
    symbol: stripBidi(rawPool?.symbol || "TOKEN", 24) || "TOKEN",
    name: stripBidi(rawPool?.name || rawPool?.symbol || "Unknown Token", 64) || "Unknown Token",
    poolName: stripBidi(rawPool?.poolName || "", 80),
    quoteSymbol: stripBidi(rawPool?.quoteSymbol || "SOL", 24),
    dex: stripBidi(rawPool?.dex || "Solana DEX", 40),
    imageUrl: rawPool?.imageUrl || null,
    priceUsd: toFiniteNumber(rawPool?.priceUsd, 0),
    fdvUsd: toFiniteNumber(rawPool?.fdvUsd, 0),
    marketCapUsd: toFiniteNumber(rawPool?.marketCapUsd, 0),
    reserveUsd: toFiniteNumber(rawPool?.reserveUsd, 0),
    volume24hUsd: toFiniteNumber(rawPool?.volume24hUsd, 0),
    priceChange24hPct: toFiniteNumber(rawPool?.priceChange24hPct, 0),
    buys24h: toFiniteNumber(rawPool?.buys24h, 0),
    sells24h: toFiniteNumber(rawPool?.sells24h, 0),
    uniqueTraders24h: toFiniteNumber(rawPool?.uniqueTraders24h, 0),
    poolCreatedAt: rawPool?.poolCreatedAt || null
  };

  const nutritionFacts = [
    evaluatePoolDepth(pool.reserveUsd),
    evaluateValuationRatio(pool.fdvUsd, pool.reserveUsd),
    evaluateTradingAuthenticity(
      pool.volume24hUsd,
      pool.reserveUsd,
      pool.buys24h,
      pool.sells24h,
      pool.uniqueTraders24h
    ),
    evaluateBuyerSellerBalance(pool.buys24h, pool.sells24h),
    evaluatePoolTrackRecord(pool.poolCreatedAt, nowMs)
  ];

  let score = nutritionFacts.reduce((sum, row) => sum + (LABEL_POINTS[row.label] ?? 0), 0);
  const stress = simulateStressTest(pool.reserveUsd, usdAmount, 5000);

  // Hard Consumer Safety Caps: never label a crashing, whale-fragile, or micro-liquidity coin GREEN/SAFE
  if (pool.reserveUsd < 2_000 || (pool.sells24h === 0 && pool.buys24h >= 5)) {
    score = Math.min(score, 25);
  }
  if (pool.reserveUsd < 20_000 || pool.priceChange24hPct <= -40 || stress.whaleDropPct >= 40) {
    score = Math.min(score, 44);
  } else if (pool.reserveUsd < 50_000 || pool.priceChange24hPct <= -25 || stress.whaleDropPct >= 20) {
    score = Math.min(score, 64);
  }

  const grade = scoreToGrade(score);
  const trafficLight = gradeToTrafficLight(grade);
  const headline = buildHeadline(pool.symbol, grade, pool, stress);

  return {
    token: {
      mint: pool.mint,
      poolAddress: pool.poolAddress,
      symbol: pool.symbol,
      name: pool.name,
      pair: pool.poolName || `${pool.symbol} / ${pool.quoteSymbol}`,
      dex: pool.dex,
      imageUrl: pool.imageUrl,
      priceUsd: pool.priceUsd,
      priceChange24hPct: pool.priceChange24hPct,
      reserveUsd: pool.reserveUsd,
      fdvUsd: pool.fdvUsd,
      volume24hUsd: pool.volume24hUsd
    },
    grade,
    score,
    trafficLight,
    headline,
    nutritionFacts,
    stressTest: stress,
    attribution: rawPool?.attribution || "Data powered by CoinGecko API (https://www.coingecko.com)"
  };
}

export { simulateStressTest as stressTest };
