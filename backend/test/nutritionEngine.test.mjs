import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildNutritionLabel, simulateStressTest } from "../src/nutritionEngine.mjs";
import { stripBidi } from "../src/sanitize.mjs";

const NOW_MS = Date.UTC(2026, 11, 8, 8, 0, 0);

describe("nutritionEngine & sanitization", () => {
  it("assigns Grade A / GREEN for a deep, balanced, established pool", () => {
    const label = buildNutritionLabel(
      {
        mint: "So11111111111111111111111111111111111111112",
        poolAddress: "PoolDeep11111111111111111111111111111111111",
        symbol: "SOL",
        name: "Wrapped SOL",
        reserveUsd: 2_500_000,
        fdvUsd: 10_000_000,
        volume24hUsd: 800_000,
        buys24h: 1200,
        sells24h: 1100,
        uniqueTraders24h: 650,
        poolCreatedAt: new Date(NOW_MS - 90 * 86_400_000).toISOString()
      },
      { nowMs: NOW_MS, usdAmount: 100 }
    );

    assert.equal(label.grade, "A");
    assert.equal(label.trafficLight, "GREEN");
    assert.equal(label.nutritionFacts.length, 5);
    assert.ok(label.nutritionFacts.every((row) => ["Strong", "Thin", "Warning", "Danger"].includes(row.label)));
    assert.match(label.headline, /SOL/);
    assert.match(label.attribution, /CoinGecko API/);
  });

  it("assigns Grade F / RED on honeypot (0 sells, multiple buys) or tiny liquidity", () => {
    const honeypot = buildNutritionLabel(
      {
        mint: "Honeypot11111111111111111111111111111111111",
        symbol: "TRAP",
        name: "Trap Coin",
        reserveUsd: 15_000,
        fdvUsd: 5_000_000,
        volume24hUsd: 4_000,
        buys24h: 42,
        sells24h: 0,
        uniqueTraders24h: 15,
        poolCreatedAt: new Date(NOW_MS - 3 * 3_600_000).toISOString()
      },
      { nowMs: NOW_MS }
    );

    assert.equal(honeypot.grade, "F");
    assert.equal(honeypot.trafficLight, "RED");
    const balanceRow = honeypot.nutritionFacts.find((r) => r.key === "buyerSellerBalance");
    assert.equal(balanceRow.label, "Danger");
    assert.match(balanceRow.explanation, /honeypot/i);

    const zeroLiq = buildNutritionLabel({ symbol: "DUST", reserveUsd: 250, buys24h: 1, sells24h: 1 }, { nowMs: NOW_MS });
    assert.equal(zeroLiq.grade, "F");
    assert.equal(zeroLiq.trafficLight, "RED");
  });

  it("assigns Grade C / YELLOW for a mid-tier thin pool", () => {
    const mid = buildNutritionLabel(
      {
        symbol: "MID",
        reserveUsd: 55_000,
        fdvUsd: 1_100_000, // 20x -> Thin
        volume24hUsd: 18_000,
        buys24h: 90,
        sells24h: 75,
        uniqueTraders24h: 65,
        poolCreatedAt: new Date(NOW_MS - 12 * 86_400_000).toISOString()
      },
      { nowMs: NOW_MS }
    );

    assert.equal(mid.grade, "C");
    assert.equal(mid.trafficLight, "YELLOW");
  });

  it("strips Unicode BiDi / RTL override control characters from token names and symbols", () => {
    const dirty = "\u202EUSDC\u2066Fake\u200F\u200E\u061C";
    assert.equal(stripBidi(dirty), "USDCFake");

    const label = buildNutritionLabel({
      symbol: "\u202ESOL\u202C",
      name: "\u2067Wrapped \u202ESOL\u2069",
      reserveUsd: 100_000
    });
    assert.equal(label.token.symbol, "SOL");
    assert.equal(label.token.name, "Wrapped SOL");
    assert.ok(!/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C]/.test(label.headline));
  });

  it("computes constant-product x*y=k $100 stress test and handles zero-liquidity edge case", () => {
    // reserveUsd = 10,000 => each side reserve R = 5,000
    // Buy $100 => slippage = 100 / (5000 + 100) = 1.96%
    const stress = simulateStressTest(10_000, 100, 5_000);
    assert.equal(stress.entrySlippagePct, 1.96);
    assert.equal(stress.estimatedSpreadLossUsd, 1.96);
    // $5,000 whale sell => 1 - (5000 / 10000)^2 = 75.0%
    assert.equal(stress.whaleDropPct, 75);
    assert.match(stress.summary, /If you buy \$100\.00 today: ~1\.96% entry slippage/);
    assert.match(stress.summary, /If one \$5\.0K whale sells: estimated -75% price drop/);

    // Zero liquidity should not produce NaN or Infinity
    const zeroStress = simulateStressTest(0, 100, 5_000);
    assert.equal(zeroStress.entrySlippagePct, 100);
    assert.equal(zeroStress.whaleDropPct, 100);
    assert.ok(Number.isFinite(zeroStress.estimatedSpreadLossUsd));
  });

  it("assigns Grade B / GREEN for a solid pool with minor thinness", () => {
    const good = buildNutritionLabel(
      {
        symbol: "GOOD",
        reserveUsd: 300_000, // Strong (20)
        fdvUsd: 3_000_000,   // 10x Strong (20)
        volume24hUsd: 80_000,
        buys24h: 220,
        sells24h: 200,       // Strong (20)
        uniqueTraders24h: 180, // Strong (20)
        poolCreatedAt: new Date(NOW_MS - 10 * 86_400_000).toISOString() // Thin (11) -> 91 => A, wait make 2 Thin => 82 => B
      },
      { nowMs: NOW_MS }
    );
    // Test explicit B boundary (3 Strong + 2 Thin = 82)
    const bPool = buildNutritionLabel(
      {
        symbol: "GOOD",
        reserveUsd: 300_000, // Strong
        fdvUsd: 6_000_000,   // 20x Thin
        volume24hUsd: 80_000,
        buys24h: 220,
        sells24h: 200,       // Strong
        uniqueTraders24h: 180, // Strong
        poolCreatedAt: new Date(NOW_MS - 10 * 86_400_000).toISOString() // Thin
      },
      { nowMs: NOW_MS }
    );
    assert.equal(good.grade, "A");
    assert.equal(bPool.grade, "B");
    assert.equal(bPool.trafficLight, "GREEN");
  });

  it("assigns Grade D / RED when pool is brand new with extreme valuation gap", () => {
    const risky = buildNutritionLabel(
      {
        symbol: "RISKY",
        reserveUsd: 12_000, // Warning (6)
        fdvUsd: 5_000_000,  // >120x Danger (0)
        volume24hUsd: 15_000,
        buys24h: 70,
        sells24h: 50,       // Strong (20)
        uniqueTraders24h: 55, // Thin (11)
        poolCreatedAt: new Date(NOW_MS - 36 * 3_600_000).toISOString() // Warning (6) -> total 43 => D
      },
      { nowMs: NOW_MS }
    );
    assert.equal(risky.grade, "D");
    assert.equal(risky.trafficLight, "RED");
  });

  it("detects wash trading when few wallets generate excessive trades", () => {
    const wash = buildNutritionLabel(
      {
        symbol: "WASH",
        reserveUsd: 80_000,
        fdvUsd: 800_000,
        volume24hUsd: 500_000,
        buys24h: 900,
        sells24h: 850,
        uniqueTraders24h: 12, // 1750 / 12 = 145 tx/trader
        poolCreatedAt: new Date(NOW_MS - 40 * 86_400_000).toISOString()
      },
      { nowMs: NOW_MS }
    );
    const authRow = wash.nutritionFacts.find((r) => r.key === "tradingAuthenticity");
    assert.equal(authRow.label, "Warning");
    assert.match(authRow.explanation, /bot|wash/i);
  });

  it("caps a $13.5K / -73.9% crashing coin to RED (D or F) regardless of volume or trader count", () => {
    const qbtc = buildNutritionLabel(
      {
        symbol: "QBTC",
        reserveUsd: 13_500,
        fdvUsd: 60_000,
        volume24hUsd: 250_000,
        priceChange24hPct: -73.9,
        buys24h: 1200,
        sells24h: 1100,
        uniqueTraders24h: 800,
        poolCreatedAt: new Date(NOW_MS - 60 * 86_400_000).toISOString()
      },
      { nowMs: NOW_MS }
    );
    assert.equal(qbtc.trafficLight, "RED");
    assert.ok(["D", "F"].includes(qbtc.grade));
    assert.ok(qbtc.score <= 44);
    assert.match(qbtc.headline, /High risk|High danger/i);
  });

  it("never labels a $44.4K / -32.6% coin GREEN (must be YELLOW C or RED)", () => {
    const blip = buildNutritionLabel(
      {
        symbol: "Blip",
        reserveUsd: 44_400,
        fdvUsd: 220_000,
        volume24hUsd: 550_000,
        priceChange24hPct: -32.6,
        buys24h: 4500,
        sells24h: 4000,
        uniqueTraders24h: 2800,
        poolCreatedAt: new Date(NOW_MS - 2 * 86_400_000).toISOString()
      },
      { nowMs: NOW_MS }
    );
    assert.notEqual(blip.trafficLight, "GREEN");
    assert.ok(!["A", "B"].includes(blip.grade));
    assert.equal(blip.trafficLight, "YELLOW");
    assert.equal(blip.grade, "C");
    assert.ok(blip.score <= 64);
    assert.match(blip.headline, /Caution/i);
  });
});
