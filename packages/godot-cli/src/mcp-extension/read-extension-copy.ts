import { lstatSync, readFileSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'

/**
 * Reads an installed script without following a symlink at its path.
 *
 * @param file - The script's absolute path.
 * @returns The script's bytes, or null when nothing is at the path.
 * @throws EXTENSION_PATH_BLOCKED when a directory, symlink or other non-regular entry is at the
 *   path. File system errors from reading it propagate.
 */
export function readExtensionCopy(file: string): Buffer | null {
  const entry = lstatSync(file, { throwIfNoEntry: false })
  if (entry === undefined) return null
  if (!entry.isFile())
    throw new ToolError(
      'EXTENSION_PATH_BLOCKED',
      `Move the non-regular entry at ${file} out of the install path first.`,
    )
  return readFileSync(file)
}
