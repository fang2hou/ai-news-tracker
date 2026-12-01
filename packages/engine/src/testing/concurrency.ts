import type { EngineStore } from "../store.ts";

export type Make<T> = () => T | Promise<T>;

// Enough simultaneous calls that a store which only serializes by luck will interleave.
export const RACERS = 10;

export function race<T>(call: (index: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: RACERS }, (_, index) => call(index)));
}

export type StoreTest = (title: string, body: (store: EngineStore) => Promise<void>) => void;
