import '../operations/index.ts'
import { atomicJson, readJson } from '../core/context.ts'
import { dedicateToJob } from '../core/jobs.ts'
import { execute, type Result } from '../core/operations.ts'

/** Runs the request at `request` in this checkout and answers with its result in `marker`. */
export async function runWorker(
  request: string,
  marker: string,
  signal: AbortSignal,
): Promise<Result> {
  const { operation, input } = readJson<{ operation: string; input: unknown }>(request)
  // Queued by job start, it waits its turn for the checkout lease however long that takes.
  const result = await execute(operation, input, process.cwd(), signal, true)
  atomicJson(marker, result)
  return result
}

if (import.meta.main) {
  const marker = process.argv[3]!
  process.env['GODOT_DEV_JOB_MARKER'] = marker
  // This process runs the one job alone, so `job cancel` may SIGTERM it; the handler cancels it.
  dedicateToJob()
  const controller = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      controller.abort()
    })
  const result = await runWorker(process.argv[2]!, marker, controller.signal)
  process.exitCode = result.ok ? 0 : 1
}
