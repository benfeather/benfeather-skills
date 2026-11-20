import { lstatSync, readFileSync } from 'node:fs'

import { ToolError } from 'dev-runtime'

/** Reads an installed script without following a symlink at its path. */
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
