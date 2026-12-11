import { engineClaims, type ClaimRun } from '../../src/core/engine-limits.ts'

/**
 * What `copies` engines of `run` in `ws` claim together, and their caps together.
 * @param ws - The checkout.
 * @param copies - The copies.
 * @param run - The run.
 * @returns What `copies` engines of `run` in `ws` claim together, and their caps together.
 */
export function claimOf(
  ws: Parameters<typeof engineClaims>[0],
  copies = 1,
  run: ClaimRun = {},
): { claimBytes: number; totalBytes: number } {
  const engines = engineClaims(ws, copies, run)
  return {
    claimBytes: engines.reduce((sum, { memory }) => sum + memory.claimBytes, 0),
    totalBytes: engines.reduce((sum, { memory }) => sum + (memory.limitBytes ?? 0), 0),
  }
}
