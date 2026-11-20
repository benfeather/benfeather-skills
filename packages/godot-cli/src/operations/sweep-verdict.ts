import { fullOutput, requireSuccess, ToolError, type ProcessResult } from 'dev-runtime'

/** A finished sweep shard: its first seed and its engine run. */
export type SweepShard = Readonly<{ start: number; result: ProcessResult }>

// A failed seed, as a sweep script reports it, or an engine or script error.
const failure = /Seed \d+: FAILED|ERROR:/u

/** The first failure line of a shard's output, with the script location Godot logs under it. */
function firstFailure(output: string): string | undefined {
  const lines = output.split('\n')
  for (const [index, line] of lines.entries()) {
    if (!failure.test(line)) continue
    const next = lines[index + 1]?.trim() ?? ''
    return next.startsWith('at:') ? `${line.trim()} ${next}` : line.trim()
  }
  return undefined
}

/**
 * Fails a sweep whose shards logged a failed seed or an error, naming the first one, the script
 * location under it and its shard's log, and otherwise one that timed out or exited nonzero. The
 * logged failure comes first, as a shard stopped at its SCRIPT ERROR also exits by a signal.
 *
 * @param shards - Every shard of the sweep, in seed order
 * @throws SWEEP_FAILED with every shard's result, or requireSuccess's PROCESS_TIMEOUT or
 *   PROCESS_FAILED
 */
export function requireSweep(shards: readonly SweepShard[]): void {
  const failed = shards.flatMap(({ start, result }) => {
    const line = firstFailure(fullOutput(result))
    return line === undefined ? [] : [{ start, line, log: result.log ?? 'none' }]
  })
  const [first] = failed
  if (first !== undefined)
    throw new ToolError(
      'SWEEP_FAILED',
      `Sweep logged failures in ${failed.length} of ${shards.length} shards; first, in the shard from seed ${first.start}: ${first.line} Log: ${first.log}.`,
      shards.map((shard) => shard.result),
    )
  for (const { result } of shards) requireSuccess(result)
}
