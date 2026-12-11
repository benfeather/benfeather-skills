// Sealing a job's artifacts as they stand when it finishes.

import { existsSync, statSync } from 'node:fs'

import { fileHash } from './file-hash.ts'

/**
 * The hash of each artifact in `paths` that is a file; a missing one, or a folder, has none.
 * @param paths - The paths.
 * @returns The hash of each artifact in `paths` that is a file.
 */
export function artifactHashes(paths: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(
    paths
      .filter((path) => existsSync(path) && statSync(path).isFile())
      .map((path) => [path, fileHash(path)]),
  )
}
