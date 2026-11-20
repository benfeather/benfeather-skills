// The job a run was started inside (its wrapper, as network run wraps render run), seen from the
// run: the run ends with it, so a run waiting for its turn never starts once its wrapper has ended.

import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { observable, unsettled, type JobRecord } from './job-store.ts'
import { readJson } from './json-file.ts'
import { alive } from './process-identity.ts'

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
 * A check of whether the wrapper job in `directory` has ended: settled, asked to cancel, or its
 * owner gone. Its record, which can run to hundreds of kilobytes, is read again only when it
 * changes; a wrapper whose owner this process can't observe ends only by its record.
 */
export function wrapperEnded(directory: string): () => boolean {
  const path = join(directory, 'job.json')
  let seen = -1
  let owner: Owner | undefined
  return () => {
    if (existsSync(join(directory, 'cancel.json'))) return true
    if (!existsSync(path)) return false
    const changed = statSync(path).mtimeMs
    if (changed !== seen) {
      seen = changed
      owner = readOwner(path) ?? owner
    }
    if (owner === undefined) return false
    return !unsettled(owner) || (observable(owner) && !alive(owner.pid, owner.identity))
  }
}
