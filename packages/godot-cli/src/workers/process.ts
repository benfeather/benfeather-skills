import {
  readJson,
  atomicJson,
  processIdentity,
  run,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'

/**
 * Runs the command a process start request names, then records how it ended.
 * @param requestPath - The request path.
 * @param signal - Cancels it.
 */
export async function superviseProcess(requestPath: string, signal: AbortSignal): Promise<void> {
  const request = readJson<{
    name: string
    command: string[]
    cwd: string
    log: string
    record: string
  }>(requestPath)
  try {
    const result = await run(request.command, {
      cwd: request.cwd,
      env: ownEnv(),
      signal,
      log: request.log,
      timeoutMs: 2147483647,
    })
    atomicJson(request.record, {
      ...request,
      pid: process.pid,
      identity: processIdentity(process.pid),
      state: result.exitCode === 0 ? 'passed' : 'failed',
      result,
    })
  } catch (error) {
    atomicJson(request.record, {
      ...request,
      pid: process.pid,
      identity: processIdentity(process.pid),
      state: signal.aborted ? 'cancelled' : 'failed',
      error: String(error),
    })
  }
}

if (import.meta.main) {
  const controller = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      controller.abort()
    })
  await superviseProcess(present(process.argv[2], 'the process spec path'), controller.signal)
}
