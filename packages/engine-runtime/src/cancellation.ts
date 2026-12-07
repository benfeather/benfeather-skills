// What cancels a command-line run: SIGTERM, SIGINT, and when its tool asks, the end of the process
// that started it. A killed `git commit` sends its hook no signal, and a gate would otherwise run on
// with nobody waiting for its verdict, holding the checkout lease (#624).
import { ShutdownError } from './job-cancellation.ts'
import { alive, processIdentity } from './process-identity.ts'

const parentPollMs = 250

/**
 * Aborts `controller` once the process that started this one exits; returns the stop.
 * @param controller - The controller to abort.
 * @returns The watch's stop.
 */
function abortWithParent(controller: AbortController): () => void {
  const parent = process.ppid
  // The identity tells a reused pid from the parent.
  const identity = processIdentity(parent)
  const timer = setInterval(() => {
    if (!alive(parent, identity))
      controller.abort(new ShutdownError({ kind: 'parent-exited', pid: parent }))
  }, parentPollMs)
  timer.unref()
  return () => {
    clearInterval(timer)
  }
}

/**
 * A run's cancellation: SIGTERM, SIGINT and SIGHUP abort it, and with `withParent` so does the end
 * of the process that started this one (git, for a commit hook that execs the tool). Call the
 * returned stop when the run ends.
 * @param withParent - Whether the parent's exit cancels the run too.
 * @returns The run's signal, and the stop that removes its handlers.
 */
export function runCancellation(withParent = false): { signal: AbortSignal; stop: () => void } {
  const controller = new AbortController()
  const removers = (['SIGTERM', 'SIGINT', 'SIGHUP'] as const).map((signal) => {
    const abort = () => {
      controller.abort(new ShutdownError({ kind: 'signal', signal }))
    }
    process.on(signal, abort)
    return () => process.removeListener(signal, abort)
  })
  const stopWatch = withParent ? abortWithParent(controller) : null
  return {
    signal: controller.signal,
    stop: () => {
      stopWatch?.()
      for (const remove of removers) remove()
    },
  }
}
