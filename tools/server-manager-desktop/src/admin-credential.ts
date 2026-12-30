import { scryptAsync } from "@noble/hashes/scrypt";

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

// Only the worker imports this module in the desktop build. Match the website's login verifier.
export async function deriveAdminHash(password: Uint8Array) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await scryptAsync(password, salt, { N: 16384, r: 8, p: 1, dkLen: 64 });
  return ["scrypt", 16384, 8, 1, base64url(salt), base64url(key)].join("$");
}
