// What cancels a command-line run: SIGTERM, SIGINT, and under the commit hook the end of the commit.
// A killed `git commit` sends its gate no signal, and the gate would otherwise run on with nobody
// waiting for its verdict, holding the checkout lease (#624).
import { inCommitHook } from './git.ts'
import { alive, processIdentity } from './process-identity.ts'

const parentPollMs = 250

/** Aborts `controller` once the process that started this one exits; returns the stop. */
function abortWithParent(controller: AbortController): () => void {
  const parent = process.ppid
  // The identity tells a reused pid from the parent.
  const identity = processIdentity(parent)
  const timer = setInterval(() => {
    if (!alive(parent, identity)) controller.abort()
  }, parentPollMs)
  timer.unref()
  return () => {
    clearInterval(timer)
  }
}

/**
 * A run's cancellation: SIGTERM and SIGINT abort it, and so does the death of the commit whose hook
 * started it (the hook execs the toolkit, so its parent is git). Call the returned stop when the
 * run ends.
 */
export function runCancellation(): { signal: AbortSignal; stop: () => void } {
  const controller = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      controller.abort()
    })
  const stopWatch = inCommitHook() ? abortWithParent(controller) : null
  return { signal: controller.signal, stop: () => stopWatch?.() }
}
