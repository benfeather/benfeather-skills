// Waiting for processes to end, which neither Bun nor a file tells of when they are no child of
// this one: they are looked at, often enough that the wait outlasts them by no time that matters.

import { nextLook } from './next-look.ts'

/** The slowest look: asking whether a process runs takes microseconds. */
const slowestMs = 20

/**
 * Waits until `running` says nothing runs any more, for at most `withinMs`.
 * @param running - Whether any of the processes still runs.
 * @param withinMs - How long they have.
 * @returns Whether they ended in time.
 */
export async function awaitEnd(running: () => boolean, withinMs: number): Promise<boolean> {
  const deadline = performance.now() + withinMs
  using looks = nextLook({ slowestMs })
  while (running()) {
    const left = deadline - performance.now()
    if (left <= 0) return false
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(left)
  }
  return true
}
