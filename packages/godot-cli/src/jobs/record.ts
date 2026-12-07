// A godot-dev job's record: engine-runtime's, with the evidence and merge bookkeeping godot-dev keeps.

import type { JobRecord as RuntimeRecord } from '@benfeather-skills/engine-runtime'

/**
 * A godot-dev job's record: engine-runtime's, its provenance the checkout's mark (`readMark` reads
 * it), with what godot-dev's evidence and merge read. Each field is absent in records from before
 * it.
 */
export type JobRecord = RuntimeRecord & {
  /**
   * False when its operation declared it reads no Markdown file, so a doc edited while it ran
   * leaves its evidence standing; absent otherwise.
   */
  readsMarkdown?: false
  /** The hash of each artifact that was a file when the job finished. */
  artifactHashes?: Readonly<Record<string, string>>
  /** The checkout the job ran in, when a merge or worktree remove copied it here as that went. */
  adoptedFrom?: string
}

/** A job record's artifact hashes; a record written before they were sealed has none. */
export function sealedHashes(
  record: Readonly<Pick<JobRecord, 'artifactHashes'>>,
): Readonly<Record<string, string>> {
  return record.artifactHashes ?? {}
}
