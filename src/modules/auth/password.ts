import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

function derive(password: string, salt: Buffer, N: number, r: number, p: number) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N, r, p }, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 16384, 8, 1);
  return `scrypt$16384$8$1$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, encoded: string) {
  if (!encoded.startsWith("scrypt$")) {
    // Pre-migration accounts are upgraded inside the successful sign-in transaction.
    const provided = Buffer.from(password);
    const legacy = Buffer.from(encoded);
    return provided.length === legacy.length && timingSafeEqual(provided, legacy);
  }
  const parts = encoded.split("$");
  if (parts.length !== 6) return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isSafeInteger) || N < 1024 || r < 1 || p < 1) return false;
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  if (!salt.length || expected.length !== 64) return false;
  const key = await derive(password, salt, N, r, p);
  return timingSafeEqual(key, expected);
}
