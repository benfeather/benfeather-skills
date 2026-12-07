import { runMemory } from './memory-watch.ts'

/**
 * Whether the memory watch reads what this machine's processes hold. The Nix darwin build sandbox's
 * ps reports every process at no memory, so the tests of a run past its limit skip there.
 * @returns Whether it does.
 */
export function memoryReadable(): boolean {
  return runMemory(process.pid).some((entry) => entry.pid === process.pid && entry.rssBytes > 0)
}
