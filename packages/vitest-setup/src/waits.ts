// How long a test waits. No load reaches either limit: they end what hangs, and nothing else. A test
// about a deadline steps the clock, or passes a deadline of its own and waits on what follows it.

/** How long a test may run. */
export const testLimitMs = 600_000

/** How long a wait inside a test may run: less than the test, so a hang names what never came. */
export const waitLimitMs = 480_000

/**
 * Resolves once `probe` finds something, polling.
 * @param probe - What is waited for: false or undefined until it is there.
 * @param limitMs - When to give up.
 * @returns What the probe found.
 * @throws {Error} Naming the probe, once the limit has passed.
 */
export async function until<T>(
  probe: () => T | false | undefined,
  limitMs = waitLimitMs,
): Promise<T> {
  const deadline = performance.now() + limitMs
  for (;;) {
    const found = probe()
    if (found !== undefined && found !== false) return found
    if (performance.now() >= deadline)
      throw new Error(`Still not there after ${limitMs} ms: ${String(probe)}`)
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(10)
  }
}
