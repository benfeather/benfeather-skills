import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { readJobLink, type ChildJobLink } from './job-link.ts'
import { atomicJson, readJson } from './json-file.ts'
import { observable } from './observable.ts'
import { alive } from './process-identity.ts'

/** One process group a job started, written by whichever process started it. */
export type ChildRecord = Partial<ChildJobLink> & {
  readonly pid: number
  /** The group the child leads; signalling it reaches every descendant that stayed in it. */
  readonly pgid: number
  readonly identity: string
  readonly active: boolean
  readonly command?: readonly string[]
  /** The pid namespace `pid` was recorded in; absent in records written before it. */
  readonly namespace?: string
}

type StoredChild = ChildRecord & { readonly marker?: string }

function storedChildren(directory: string): StoredChild[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      try {
        const child = readJson<Omit<StoredChild, 'pgid'> & { pgid?: number }>(join(directory, name))
        return [{ ...child, pgid: child.pgid ?? child.pid }]
      } catch {
        // A record mid-write is skipped; its writer still owns the child.
        return []
      }
    })
}

/**
 * The process groups a job started, with any nested jobs they registered.
 * @param job - The job's folder.
 * @returns Its children.
 */
export function readJobChildren(job: string): ChildRecord[] {
  const directory = join(job, 'children')
  return storedChildren(directory).map(({ marker, ...child }) =>
    Object.assign(child, readJobLink(directory, marker)),
  )
}

/**
 * Signals a live child's process group; false when it had already exited.
 * @param child - The child's record.
 * @param signal - The signal.
 * @returns Whether the group was there to signal.
 */
function signalGroup(child: ChildRecord, signal: NodeJS.Signals): boolean {
  if (!alive(child.pid, child.identity)) return false
  try {
    process.kill(process.platform === 'win32' ? child.pid : -child.pgid, signal)
    return true
  } catch {
    // Already exited.
    return false
  }
}

/**
 * Signals each live process group the job still owns; SIGKILL also retires their records. Groups
 * this process can't observe are left, records and all, for a cancel from where they run.
 * @param job - The job's folder.
 * @param signal - The signal.
 * @returns How many groups were signalled.
 */
export function signalChildren(job: string, signal: NodeJS.Signals): number {
  let signalled = 0
  const directory = join(job, 'children')
  for (const child of storedChildren(directory).filter((c) => c.active && observable(c))) {
    if (signalGroup(child, signal)) signalled++
    if (signal === 'SIGKILL')
      atomicJson(join(directory, `${child.pid}.json`), {
        ...child,
        ...readJobLink(directory, child.marker),
        active: false,
      })
  }
  return signalled
}
