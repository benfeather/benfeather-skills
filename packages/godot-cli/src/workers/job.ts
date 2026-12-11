import {
  type Result,
  atomicJson,
  readJson,
  dedicateToJob,
  runCancellation,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import { execute } from '../core/operations.ts'
import { loadOperations } from '../registry.ts'

/**
 * Runs the request at `request` in this checkout and answers with its result in `marker`.
 * @param request - The request.
 * @param marker - The marker.
 * @param signal - Cancels it.
 * @returns The result.
 */
export async function runWorker(
  request: string,
  marker: string,
  signal: AbortSignal,
): Promise<Result> {
  await loadOperations()
  const { operation, input } = readJson<{ operation: string; input: unknown }>(request)
  // Queued by job start, it waits its turn for the checkout lease however long that takes.
  const result = await execute(operation, input, process.cwd(), { signal, inLine: true })
  atomicJson(marker, result)
  return result
}

if (import.meta.main) {
  const marker = present(process.argv[3], 'the marker path')
  ownEnv()['ENGINE_RUNTIME_JOB_MARKER'] = marker
  // This process runs the one job alone, so `job cancel` may SIGTERM it; the signal handler stops it.
  dedicateToJob()
  const cancellation = runCancellation()
  const result = await runWorker(
    present(process.argv[2], 'the job path'),
    marker,
    cancellation.signal,
  ).finally(cancellation.stop)
  process.exitCode = Number(!result.ok)
}
