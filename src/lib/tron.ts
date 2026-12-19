import { createHash } from "node:crypto";

export const USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
export const USDT_DECIMALS = 6;
const USDT_SCALE = 1_000_000n;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ALPHABET_MAP = new Map([...ALPHABET].map((char, index) => [char, index]));

export function isTronAddress(value: string): boolean {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return false;
  const decoded = base58Decode(value);
  if (!decoded || decoded.length !== 25 || decoded[0] !== 0x41) return false;
  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21);
  const hash = createHash("sha256").update(createHash("sha256").update(payload).digest()).digest();
  return checksum[0] === hash[0] && checksum[1] === hash[1] && checksum[2] === hash[2] && checksum[3] === hash[3];
}

export function parseUsdtRaw(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

export function rawToUsdt(raw: bigint): number {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const whole = abs / USDT_SCALE;
  const fraction = abs % USDT_SCALE;
  const amount = Number(`${whole.toString()}.${fraction.toString().padStart(USDT_DECIMALS, "0")}`);
  return negative ? -amount : amount;
}

export function transferKey(transactionId: string, from: string, to: string, amountRaw: string, timestamp: number): string {
  return `${transactionId}:${from}:${to}:${amountRaw}:${timestamp}`;
}

function base58Decode(value: string): Buffer | null {
  let zeros = 0;
  while (zeros < value.length && value[zeros] === "1") zeros += 1;
  const bytes: number[] = [];
  for (const char of value) {
    const digit = ALPHABET_MAP.get(char);
    if (digit === undefined) return null;
    let carry = digit;
    for (let index = 0; index < bytes.length; index += 1) {
      const next = bytes[index] * 58 + carry;
      bytes[index] = next & 0xff;
      carry = next >> 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const decoded = Buffer.alloc(zeros + bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    decoded[decoded.length - 1 - index] = bytes[index];
  }
  return decoded;
}
