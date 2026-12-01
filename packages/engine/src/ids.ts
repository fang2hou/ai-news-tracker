import { sha256Hex } from "@tracker/kernel";

// The leading name keeps the id spaces apart, and JSON keeps the parts apart: ("a", "b:c") and
// ("a:b", "c") must not collide.
function derive(space: string, ...parts: readonly (string | number)[]): Promise<string> {
  return sha256Hex(JSON.stringify([space, ...parts]));
}

export function entryId(source: string, key: string): Promise<string> {
  return derive("entry", source, key);
}

export function readingId(
  entry: string,
  revision: number,
  inputHash: string,
  promptHash: string,
): Promise<string> {
  return derive("reading", entry, revision, inputHash, promptHash);
}

export function deliveryId(entry: string, output: string): Promise<string> {
  return derive("delivery", entry, output);
}
