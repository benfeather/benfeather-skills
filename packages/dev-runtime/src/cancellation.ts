// What cancels a command-line run: SIGTERM, SIGINT, and when its tool asks, the end of the process
// that started it. A killed `git commit` sends its hook no signal, and a gate would otherwise run on
// with nobody waiting for its verdict, holding the checkout lease (#624).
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
 * A run's cancellation: SIGTERM and SIGINT abort it, and with `withParent` so does the end of the
 * process that started this one (git, for a commit hook that execs the tool). Call the returned
 * stop when the run ends.
 */
export function runCancellation(withParent = false): { signal: AbortSignal; stop: () => void } {
  const controller = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      controller.abort()
    })
  const stopWatch = withParent ? abortWithParent(controller) : null
  return { signal: controller.signal, stop: () => stopWatch?.() }
}
