import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, readJson } from './json-file.ts'
import { ownEnv } from './own-env.ts'

/** The per-spawn marker a nested job uses to register with its parent process group. */
export const childJobMarkerVariable = 'ENGINE_RUNTIME_CHILD_JOB_MARKER'

/** A nested job and the logs it has registered so far. */
export type ChildJobLink = {
  readonly jobId: string
  readonly logPaths: readonly string[]
}

/**
 * Publishes a nested job's link without modifying the parent's process ownership record.
 * @param jobId - The nested job's ID.
 * @param artifacts - Where its artifacts are.
 */
export function publishJobLink(jobId: string, artifacts: readonly string[]): void {
  const marker = ownEnv()[childJobMarkerVariable]
  if (marker === undefined || marker === '') return
  atomicJson(marker, { jobId, logPaths: artifacts.filter((path) => path.endsWith('.log')) })
}

/**
 * Reads a nested job's link when the child has published it.
 * @param directory - The parent job's children folder.
 * @param marker - The child's link marker, if it has one.
 * @returns The link, or undefined before it is published.
 */
export function readJobLink(
  directory: string,
  marker: string | undefined,
): ChildJobLink | undefined {
  if (marker === undefined) return undefined
  const path = join(directory, marker)
  if (!existsSync(path)) return undefined
  try {
    const link = readJson<Partial<ChildJobLink> | null>(path)
    if (typeof link?.jobId === 'string' && Array.isArray(link.logPaths))
      return { jobId: link.jobId, logPaths: link.logPaths }
  } catch {
    // The parent job may have been pruned between checking and reading the marker.
  }
  return undefined
}
