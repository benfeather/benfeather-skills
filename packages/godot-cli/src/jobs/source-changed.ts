// A job's sources changing while it ran: the paths its begin and end marks differ on that it could
// have read, which keep its artifacts from standing as evidence of the final tree.

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { changeSet } from '../change/change-set.ts'
import { readMark } from '../change/mark.ts'
import type { JobRecord } from './record.ts'

/** How many changed paths a refusal names before it counts the rest. */
const namedCount = 10

/**
 * The paths that differ between the marks the job took when it began and ended; null when its
 * record can't name them: a mark from before per-path digests, an end that couldn't be read, or a
 * commit this repository no longer has.
 * @param ws - The checkout.
 * @param job - The job.
 * @returns The paths that differ between the marks the job took when it began and ended.
 */
function markedChanges(ws: Workspace, job: Readonly<JobRecord>): string[] | null {
  try {
    const from = readMark(job.provenance)
    const to = readMark(job.finalProvenance)
    return changeSet(ws, { kind: 'between', from, to }).paths.map((change) => change.path)
  } catch {
    return null
  }
}

/**
 * The paths changed while the job ran that it could have read: every one, or for a job whose
 * operation declared it reads no Markdown, every one but a `.md`. Null when its record can't name
 * them, as a record from before per-path digests can't, or when no path accounts for the change.
 * @param ws - The checkout.
 * @param job - The job.
 * @returns The paths changed while the job ran that it could have read.
 */
function changesRead(ws: Workspace, job: Readonly<JobRecord>): string[] | null {
  const changed = markedChanges(ws, job)
  if (changed === null || changed.length === 0) return null
  return job.readsMarkdown === false ? changed.filter((path) => !path.endsWith('.md')) : changed
}

/**
 * The changed paths a refusal names, the first few and a count of the rest; none when unknown.
 * @param changed - The changed.
 * @returns The changed paths a refusal names, the first few and a count of the rest.
 */
function namedChanges(changed: readonly string[] | null): string {
  if (changed === null) return ''
  const more = changed.length - namedCount
  return `: ${changed.slice(0, namedCount).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`
}

/**
 * The refusal of a job whose readable sources changed while it ran, naming them when it can.
 * @param ws - The checkout.
 * @param job - The job.
 * @returns The refusal of a job whose readable sources changed while it ran, naming them when it
 *   can.
 */
export function sourceChangedError(ws: Workspace, job: Readonly<JobRecord>): ToolError | null {
  const changed = job.sourceChanged ? changesRead(ws, job) : []
  if (changed?.length === 0) return null
  return new ToolError(
    'EVIDENCE_SOURCE_CHANGED',
    `Sources job ${job.id} could read changed while it ran${namedChanges(changed)}; verify the final tree again.`,
    { changed },
  )
}
