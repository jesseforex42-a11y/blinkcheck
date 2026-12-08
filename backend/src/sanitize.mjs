// Unicode BiDi / RTL override control characters that can spoof token names/symbols
const BIDI_CONTROL_REGEX = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\u0000-\u001F\u007F]/g;

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP = new Map(BASE58_ALPHABET.split("").map((ch, idx) => [ch, idx]));

/**
 * Strip Unicode BiDi/RTL override and ASCII control characters from untrusted strings.
 */
export function stripBidi(value, maxLen = 120) {
  if (value === null || value === undefined) return "";
  const cleaned = String(value).replace(BIDI_CONTROL_REGEX, "").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

/**
 * Safely parse a numeric value, returning fallback if NaN or non-finite.
 */
export function toFiniteNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Decode a Base58 string into a Uint8Array (zero-dependency Solana/Bitcoin Base58).
 * Throws an Error on invalid Base58 characters.
 */
export function decodeBase58(str) {
  if (typeof str !== "string" || str.length === 0) {
    throw new Error("Empty Base58 string");
  }
  const bytes = [0];
  for (let i = 0; i < str.length; i++) {
    const charVal = BASE58_MAP.get(str[i]);
    if (charVal === undefined) {
      throw new Error(`Invalid Base58 character at index ${i}`);
    }
    let carry = charVal;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  for (let i = 0; i < str.length && str[i] === "1"; i++) {
    leadingZeros++;
  }
  const result = new Uint8Array(leadingZeros + bytes.length);
  // Note: if input is all '1's, bytes is [0], adjust cleanly
  const isAllOnes = leadingZeros === str.length;
  if (isAllOnes) {
    return new Uint8Array(leadingZeros);
  }
  for (let i = 0; i < bytes.length; i++) {
    result[leadingZeros + i] = bytes[bytes.length - 1 - i];
  }
  return result;
}

/**
 * Encode a Uint8Array into a Base58 string.
 */
export function encodeBase58(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    bytes = Uint8Array.from(bytes);
  }
  if (bytes.length === 0) return "";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }
  if (leadingZeros === bytes.length) {
    return "1".repeat(leadingZeros);
  }
  const digits = [0];
  for (let i = leadingZeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "1".repeat(leadingZeros);
  for (let i = digits.length - 1; i >= 0; i--) {
    out += BASE58_ALPHABET[digits[i]];
  }
  return out;
}

/**
 * Validate whether a string is a valid 32-byte Solana public key / mint address.
 */
export function isValidSolanaAddress(value) {
  if (typeof value !== "string") return false;
  if (value.length < 32 || value.length > 44) return false;
  try {
    const decoded = decodeBase58(value);
    return decoded.length === 32;
  } catch {
    return false;
  }
}

/**
 * Format a USD amount into human-friendly shorthand ($1.24M, $47.3K, $120.50).
 */
export function formatUsd(amount) {
  const n = toFiniteNumber(amount, 0);
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n > 0) return `$${n.toPrecision(3)}`;
  return "$0.00";
}
