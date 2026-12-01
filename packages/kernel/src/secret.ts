import { sha256Hex } from "./hash.ts";

/**
 * Whether a value someone sent equals a secret, in time that depends on neither: both are hashed
 * to the same length first, and every character of the digests is compared.
 */
export async function sameSecret(given: string, secret: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Hex(given), sha256Hex(secret)]);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}
