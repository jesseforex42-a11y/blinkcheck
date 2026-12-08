import { decodeBase58, encodeBase58, isValidSolanaAddress, stripBidi } from "./sanitize.mjs";

export const SPL_MEMO_V2_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const DEFAULT_SOLANA_RPC_URL = "https://api.devnet.solana.com";
export const SOLANA_DEVNET_CHAIN_ID = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

export function encodeCompactU16(value) {
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`compact-u16 out of range: ${value}`);
  }
  const out = [];
  let rem = value;
  while (true) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return Uint8Array.from(out);
}

export function decodeCompactU16(bytes, offset = 0) {
  let len = 0;
  let size = 0;
  while (true) {
    if (offset + size >= bytes.length) {
      throw new Error("Truncated compact-u16");
    }
    const elem = bytes[offset + size];
    len |= (elem & 0x7f) << (size * 7);
    size += 1;
    if ((elem & 0x80) === 0) break;
    if (size > 3) throw new Error("Invalid compact-u16 length");
  }
  return { value: len, bytesRead: size };
}

function concatBytes(chunks) {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Fetch fresh Solana Devnet blockhash via JSON-RPC getLatestBlockhash.
 */
export async function fetchLatestBlockhash(rpcUrl = DEFAULT_SOLANA_RPC_URL, options = {}) {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 6_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetchFn(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getLatestBlockhash",
        params: [{ commitment: "confirmed" }]
      }),
      signal: controller.signal
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status}`);
    }
    const json = await res.json();
    const value = json?.result?.value;
    if (!value?.blockhash) {
      throw new Error(json?.error?.message || "Missing blockhash in Solana RPC response");
    }
    return {
      blockhash: value.blockhash,
      lastValidBlockHeight: value.lastValidBlockHeight ?? null,
      slot: json?.result?.context?.slot ?? null,
      latencyMs
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build a real base64-encoded Solana Legacy Transaction containing a single
 * SPL Memo v2 instruction signed by feePayerAccount.
 */
export function buildMemoLegacyTransaction({ feePayerAccount, recentBlockhash, memoText }) {
  if (!isValidSolanaAddress(feePayerAccount)) {
    throw new Error("Invalid fee payer Solana public key");
  }
  if (!isValidSolanaAddress(recentBlockhash)) {
    throw new Error("Invalid recent blockhash");
  }

  const cleanMemo = stripBidi(memoText || "BlinkCheck", 240);
  const memoBytes = new TextEncoder().encode(cleanMemo);

  const feePayerBytes = decodeBase58(feePayerAccount);
  const memoProgramBytes = decodeBase58(SPL_MEMO_V2_PROGRAM_ID);
  const blockhashBytes = decodeBase58(recentBlockhash);

  // Message Header: 1 required signer, 0 readonly signed, 1 readonly unsigned (Memo v2)
  const header = Uint8Array.from([1, 0, 1]);

  // Account keys: [feePayer (0), SPL Memo v2 (1)]
  const accountKeys = concatBytes([encodeCompactU16(2), feePayerBytes, memoProgramBytes]);

  // Instruction 0: programIdIndex=1, accounts=[0], data=memoBytes
  const instruction = concatBytes([
    Uint8Array.from([1]), // programIdIndex
    encodeCompactU16(1), // account indices count
    Uint8Array.from([0]), // feePayer index
    encodeCompactU16(memoBytes.length),
    memoBytes
  ]);

  const instructions = concatBytes([encodeCompactU16(1), instruction]);
  const message = concatBytes([header, accountKeys, blockhashBytes, instructions]);

  // Transaction: 1 signature slot (64 zero bytes awaiting wallet signature) + message
  const transaction = concatBytes([encodeCompactU16(1), new Uint8Array(64), message]);

  return {
    base64: Buffer.from(transaction).toString("base64"),
    memo: cleanMemo,
    byteLength: transaction.length
  };
}

/**
 * Decode a base64 Solana Legacy Transaction back into structured fields for inspection/testing.
 */
export function decodeLegacyTransaction(base64Tx) {
  const bytes = Uint8Array.from(Buffer.from(base64Tx, "base64"));
  let offset = 0;

  const sigCountInfo = decodeCompactU16(bytes, offset);
  offset += sigCountInfo.bytesRead;
  const signatures = [];
  for (let i = 0; i < sigCountInfo.value; i++) {
    signatures.push(bytes.slice(offset, offset + 64));
    offset += 64;
  }

  const header = {
    numRequiredSignatures: bytes[offset],
    numReadonlySignedAccounts: bytes[offset + 1],
    numReadonlyUnsignedAccounts: bytes[offset + 2]
  };
  offset += 3;

  const keyCountInfo = decodeCompactU16(bytes, offset);
  offset += keyCountInfo.bytesRead;
  const accountKeys = [];
  for (let i = 0; i < keyCountInfo.value; i++) {
    accountKeys.push(encodeBase58(bytes.slice(offset, offset + 32)));
    offset += 32;
  }

  const recentBlockhash = encodeBase58(bytes.slice(offset, offset + 32));
  offset += 32;

  const ixCountInfo = decodeCompactU16(bytes, offset);
  offset += ixCountInfo.bytesRead;
  const instructions = [];
  for (let i = 0; i < ixCountInfo.value; i++) {
    const programIdIndex = bytes[offset++];
    const accCountInfo = decodeCompactU16(bytes, offset);
    offset += accCountInfo.bytesRead;
    const accountIndices = Array.from(bytes.slice(offset, offset + accCountInfo.value));
    offset += accCountInfo.value;
    const dataLenInfo = decodeCompactU16(bytes, offset);
    offset += dataLenInfo.bytesRead;
    const data = bytes.slice(offset, offset + dataLenInfo.value);
    offset += dataLenInfo.value;

    instructions.push({
      programIdIndex,
      programId: accountKeys[programIdIndex],
      accountIndices,
      accounts: accountIndices.map((idx) => accountKeys[idx]),
      data,
      dataUtf8: new TextDecoder().decode(data)
    });
  }

  return {
    signatureCount: sigCountInfo.value,
    signatures,
    header,
    accountKeys,
    recentBlockhash,
    instructions
  };
}
