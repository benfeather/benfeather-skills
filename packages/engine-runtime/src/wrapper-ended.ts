// Watching the job a run was started inside, so the run ends with it.

import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { cancelRequest } from './job-cancellation.ts'
import { unsettled, type JobRecord } from './job-store.ts'
import { readJson } from './json-file.ts'
import { ownerGone } from './owner-gone.ts'

type Owner = Pick<JobRecord, 'pid' | 'identity' | 'namespace' | 'state'>

function readOwner(path: string): Owner | undefined {
  try {
    const { pid, identity, namespace, state } = readJson<JobRecord>(path)
    return { pid, identity, state, ...(namespace === undefined ? {} : { namespace }) }
  } catch {
    // A record mid-write is read again at the next look.
    return undefined
  }
}

/**
 * The version of the file at `path`: a write renames a new file into place, so a new inode.
 * @param path - The wrapper's file.
 * @returns Its version, or undefined.
 */
function version(path: string): string | undefined {
  try {
    const stat = statSync(path, { throwIfNoEntry: false })
    return stat && `${stat.ino}:${stat.mtimeMs}`
  } catch {
    // A folder pruned mid-look reads as no record.
    return undefined
  }
}

/**
 * A check of whether the wrapper job in `directory` has ended: settled, asked to cancel, or its
 * owner gone (ownerGone). Its record, which can run to hundreds of kilobytes, is read again only
 * when it changes.
 * @param directory - The job's folder.
 * @returns Whether the wrapper has ended.
 */
export function wrapperEnded(directory: string): () => boolean {
  const path = join(directory, 'job.json')
  let seen: string | undefined
  let owner: Owner | undefined
  return () => {
    if (existsSync(cancelRequest(directory))) return true
    const current = version(path)
    if (current === undefined) return false
    if (current !== seen) {
      seen = current
      owner = readOwner(path) ?? owner
    }
    if (owner === undefined) return false
    return !unsettled(owner) || ownerGone(directory, owner)
  }
}
