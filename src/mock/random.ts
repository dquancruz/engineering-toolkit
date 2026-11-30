import { createHash } from "node:crypto";

/** A number in [0, 1). */
export type Random = () => number;

/** A deterministic generator: the same parts give the same sequence on every machine (mulberry32). */
export function seededRandom(...parts: (string | number)[]): Random {
  let state = createHash("sha256").update(JSON.stringify(parts)).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number from `min` to `max`, both included. */
export const integer = (random: Random, min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
