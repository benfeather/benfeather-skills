import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { type Job } from '../core/jobs.ts'

/** Rehomes completed subprocess logs before the result points the reader at them. */
export function rehomeStagedLogs(job: Job | undefined, tree: string, root: string): void {
  if (job === undefined) return
  const logs = join(job.directory, 'logs')
  for (const path of job.record.artifacts) {
    if (dirname(path) !== logs || !path.endsWith('.log')) continue
    try {
      if (lstatSync(path, { throwIfNoEntry: false })?.isFile() !== true) continue
      const output = readFileSync(path, 'utf8')
      const mapped = output.replaceAll(tree, root)
      if (mapped !== output) writeFileSync(path, mapped)
    } catch {
      // A pruned or unreadable log must not hide the gate's outcome.
    }
  }
}
