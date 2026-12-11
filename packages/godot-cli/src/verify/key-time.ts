// 1973-03-03 on: long before any time a checkout writes today, so a fresh file never reads as one.
const firstTime = 100_000_000
// About 17 years of whole seconds: a key's first 29 bits pick its time.
const span = 2 ** 29

/**
 * The time a content key (content-time.ts) maps to, in whole seconds.
 * @param key - The key.
 * @returns The time a content key.
 */
export const keyTime = (key: string): number =>
  firstTime + (Number.parseInt(key.slice(0, 8), 16) % span)
