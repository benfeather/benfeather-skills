// What a job's owner checks as it runs: a cancel request, the end of the job it was started inside,
// and its own heartbeat, which it beats as it goes.

import { existsSync, writeFileSync } from 'node:fs'

import { beatStamp } from './beat-stamp.ts'
import { cancelRequest } from './cancel-request.ts'
import { heartbeatTiming } from './heartbeat.ts'
import { jobHeartbeat } from './job-heartbeat.ts'
import { wrapperEnded } from './wrapper-ended.ts'

/**
 * A beat's text: its stamp, which one-look readers age it by (staleOnSight), or nothing where the
 * clocks are unknown, leaving them its mtime.
 */
function stampText(): string {
  const stamp = beatStamp()
  return stamp === null ? '' : JSON.stringify(stamp)
}

/**
 * Starts the job in `directory`'s heartbeat, and returns the check its owner polls: true once a
 * cancel request waits, or the job `wrapper` (the folder of the job it was started inside, if any)
 * has ended. Each check also beats the heartbeat when one is due, stamping it (beatStamp).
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
  writeFileSync(heartbeat, stampText())
  let beat = now()
  return () => {
    if (now() - beat >= heartbeatTiming.beatMs) {
      beat = now()
      try {
        writeFileSync(heartbeat, stampText())
      } catch {
        // A pruned folder has no job left to vouch for.
      }
    }
    return existsSync(cancelRequest(directory)) || ended()
  }
}
