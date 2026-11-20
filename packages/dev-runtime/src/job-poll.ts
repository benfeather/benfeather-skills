// What a job's owner checks as it runs: a cancel request, the end of the job it was started inside,
// and its own heartbeat, which it touches as it goes.

import { existsSync, utimesSync, writeFileSync } from 'node:fs'

import { cancelRequest } from './cancel-request.ts'
import { jobHeartbeat } from './job-heartbeat.ts'
import { wrapperEnded } from './wrapper-ended.ts'

/** How often the heartbeat is touched; ownerGone reads an owner dead only after several missed. */
const BEAT_MS = 5_000

/**
 * Starts the job in `directory`'s heartbeat, and returns the check its owner polls: true once a
 * cancel request waits, or the job `wrapper` (the folder of the job it was started inside, if any)
 * has ended. Each check also touches the heartbeat when a beat is due.
 */
export function jobPoll(
  directory: string,
  wrapper: string | undefined,
  now: () => number = Date.now,
): () => boolean {
  const ended =
    wrapper !== undefined && wrapper !== '' && wrapper !== directory
      ? wrapperEnded(wrapper)
      : () => false
  const heartbeat = jobHeartbeat(directory)
  writeFileSync(heartbeat, '')
  let beat = now()
  return () => {
    if (now() - beat >= BEAT_MS) {
      beat = now()
      try {
        utimesSync(heartbeat, new Date(beat), new Date(beat))
      } catch {
        // A pruned folder has no job left to vouch for.
      }
    }
    return existsSync(cancelRequest(directory)) || ended()
  }
}
