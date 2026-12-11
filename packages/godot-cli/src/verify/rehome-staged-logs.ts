import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** What a job's logs are found by: its folder, and the artifacts its record lists. */
export type LoggedJob = Readonly<{
  directory: string
  record: Readonly<{ artifacts: readonly string[] }>
}>

/**
 * Rehomes completed subprocess logs before the result points the reader at them.
 * @param job - The job.
 * @param tree - The tree.
 * @param root - The root folder.
 */
export function rehomeStagedLogs(job: LoggedJob, tree: string, root: string): void {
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
