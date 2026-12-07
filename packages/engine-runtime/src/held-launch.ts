// For the tools' tests: an admission held as another process's running engine holds it, until the
// test releases it.

import type { Admission } from './admission-types.ts'

/** An admission held for a test: whether it is granted yet, its grant, and its release. */
export type HeldLaunch = Readonly<{
  /** Resolves once granted; rejects with the admission's refusal. */
  ready: Promise<Admission>
  granted: () => boolean
  /** Ends its launch and waits for its grants to be given back. */
  release: () => Promise<void>
}>

/**
 * Holds what `start` admits until released: `start` runs the admission (admit, or a tool's own
 * wrapper of it), handing `launch` its grant, whose promise ends at release.
 * @param start - Runs the admission, handing `launch` its grant.
 * @returns The grant once ready, and its release.
 */
export function heldLaunch(
  start: (launch: (held: Admission) => Promise<void>) => Promise<unknown>,
): HeldLaunch {
  const ready = Promise.withResolvers<Admission>()
  const done = Promise.withResolvers<void>()
  let granted = false
  const running = start(async (held) => {
    granted = true
    ready.resolve(held)
    await done.promise
  })
  void (async () => {
    try {
      await running
    } catch (error) {
      ready.reject(error)
    }
  })()
  return {
    ready: ready.promise,
    granted: () => granted,
    release: async () => {
      done.resolve()
      await running
    },
  }
}
