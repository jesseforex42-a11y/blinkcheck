import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createCoinGeckoClient } from "../src/coingecko.mjs";
import { createAppServer } from "../src/server.mjs";
import { decodeLegacyTransaction, SPL_MEMO_V2_PROGRAM_ID } from "../src/solanaTx.mjs";

const TEST_SIGNER = "11111111111111111111111111111112";
const TEST_BLOCKHASH = "6XkjvQjLaeESZXXWUE6z2tN3KQzg2JxcCqmiKLWByeoe";

describe("Solana Actions / Blinks spec compliance", () => {
  let server;
  let baseUrl;
  let sampleMint;

  before(async () => {
    // Force fallback snapshot cleanly for deterministic unit/spec tests
    const mockFetch = async (url) => {
      if (String(url).includes("devnet.solana.com")) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              context: { slot: 530754537 },
              value: { blockhash: TEST_BLOCKHASH, lastValidBlockHeight: 517797648 }
            }
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("Rate Limited", { status: 429 });
    };

    const cg = createCoinGeckoClient({ fetchFn: mockFetch });
    const trending = await cg.getTrendingPools();
    sampleMint = trending.pools[0].mint;

    server = createAppServer({ coingecko: cg, fetchFn: mockFetch });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("GET /actions.json returns official Solana Actions rules and CORS headers", async () => {
    const res = await fetch(`${baseUrl}/actions.json`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.equal(res.headers.get("x-action-version"), "2.2");
    assert.equal(res.headers.get("x-blockchain-ids"), "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1");
    assert.match(res.headers.get("access-control-allow-methods") || "", /POST/);

    const json = await res.json();
    assert.ok(Array.isArray(json.rules));
    assert.ok(json.rules.some((r) => r.pathPattern === "/api/actions/**"));
  });

  it("OPTIONS preflight returns 204 with Solana Actions CORS headers", async () => {
    const res = await fetch(`${baseUrl}/api/actions/check/${sampleMint}`, { method: "OPTIONS" });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.equal(res.headers.get("x-action-version"), "2.2");
  });

  it("GET /api/actions/check/:mint returns spec-compliant Action GET JSON", async () => {
    const res = await fetch(`${baseUrl}/api/actions/check/${sampleMint}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-action-version"), "2.2");

    const json = await res.json();
    assert.equal(json.type, "action");
    assert.ok(json.icon.startsWith("http"));
    assert.match(json.title, /^BlinkCheck: .+ — Grade [A-F] \((GREEN|YELLOW|RED)\)$/);
    assert.match(json.description, /Data powered by CoinGecko API\.$/);
    assert.ok(!/https?:\/\//.test(json.description));
    assert.equal(json.label, "Attest Safety Check on Devnet");
    assert.ok(Array.isArray(json.links?.actions));
    assert.equal(json.links.actions.length, 2);
  });

  it("POST /api/actions/check/:mint builds a valid base64 Solana SPL Memo v2 transaction", async () => {
    const res = await fetch(`${baseUrl}/api/actions/check/${sampleMint}?usd=100`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: TEST_SIGNER })
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-blockchain-ids"), "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1");

    const json = await res.json();
    assert.equal(json.type, "transaction");
    assert.equal(typeof json.transaction, "string");
    assert.ok(json.transaction.length > 50);
    assert.match(json.message, /BlinkCheck Grade [A-F]/);

    const decoded = decodeLegacyTransaction(json.transaction);
    assert.equal(decoded.signatureCount, 1);
    assert.equal(decoded.header.numRequiredSignatures, 1);
    assert.equal(decoded.header.numReadonlyUnsignedAccounts, 1);
    assert.equal(decoded.accountKeys[0], TEST_SIGNER);
    assert.equal(decoded.accountKeys[1], SPL_MEMO_V2_PROGRAM_ID);
    assert.equal(decoded.recentBlockhash, TEST_BLOCKHASH);
    assert.equal(decoded.instructions.length, 1);
    assert.equal(decoded.instructions[0].programId, SPL_MEMO_V2_PROGRAM_ID);
    assert.deepEqual(decoded.instructions[0].accounts, [TEST_SIGNER]);
    assert.match(decoded.instructions[0].dataUtf8, /^BlinkCheck\|.+\|GRADE:[A-F]\|LIQ:\$/);
  });

  it("POST /api/actions/check/:mint rejects invalid Solana pubkey with HTTP 400", async () => {
    const res = await fetch(`${baseUrl}/api/actions/check/${sampleMint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: "not-a-valid-pubkey" })
    });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    const json = await res.json();
    assert.match(json.error, /Invalid/);
  });

  it("POST /api/actions/check/:mint rejects invalid JSON body with HTTP 400", async () => {
    const res = await fetch(`${baseUrl}/api/actions/check/${sampleMint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad-json"
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.match(json.error, /Invalid JSON/i);
  });

  it("GET /api/actions/check/:mint returns HTTP 404 for unknown mint without 500", async () => {
    const res = await fetch(`${baseUrl}/api/actions/check/UnknownMint11111111111111111111111111111111`);
    assert.equal(res.status, 404);
    const json = await res.json();
    assert.match(json.error, /not found/i);
  });
});
