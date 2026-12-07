// What a job's owner checks as it runs: a cancel request, the end of the job it was started inside,
// and its own heartbeat, which it beats as it goes.

import { existsSync, writeFileSync } from 'node:fs'

import { stampText } from './beat-stamp.ts'
import { heartbeatTiming } from './heartbeat.ts'
import { cancelRequest } from './job-cancellation.ts'
import { jobHeartbeat } from './job-heartbeat.ts'
import { wrapperEnded } from './wrapper-ended.ts'

/**
 * Starts the job in `directory`'s heartbeat, and returns the check its owner polls: the cause once
 * a cancel request waits, or the job `wrapper` (the folder of the job it was started inside, if
 * any) has ended. Each check also beats the heartbeat when one is due, stamping it (beatStamp).
 * @param directory - The job's folder.
 * @param wrapper - The folder of the job it was started inside, if any.
 * @param now - The clock beats are timed by.
 * @returns The check, which gives the cause to cancel, if any.
 */
export function jobPoll(
  directory: string,
  wrapper: string | undefined,
  now: () => number = Date.now,
): () => 'job-request' | 'wrapper-ended' | undefined {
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
    if (existsSync(cancelRequest(directory))) return 'job-request'
    return ended() ? 'wrapper-ended' : undefined
  }
}
