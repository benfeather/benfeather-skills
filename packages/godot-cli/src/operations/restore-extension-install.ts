import { lstatSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'

import { normaliseExtension } from './normalise-extension.ts'
import { readExtensionCopy } from './read-extension-copy.ts'

/** A script the install wrote: its path, its prior bytes, what was written and its prior UID. */
export type Write = {
  readonly file: string
  readonly copy: Buffer | null
  readonly stamped: Buffer
  readonly hadUid: boolean
}

/** Puts back the script's prior bytes, or removes the script when it had none. */
function putBack(file: string, copy: Buffer | null): void {
  if (copy === null) rmSync(file, { force: true })
  else writeFileSync(file, copy)
}

function restoreFile({ file, copy, stamped, hadUid }: Write): void {
  const written = readExtensionCopy(file)
  // Only roll back our own write: the editor or another tool may have changed it since.
  if (written !== null && !normaliseExtension(written).equals(stamped)) return
  putBack(file, copy)
  if (!hadUid) rmSync(`${file}.uid`, { force: true })
}

function removeEmptyDirectory(dir: string): void {
  const entry = lstatSync(dir, { throwIfNoEntry: false })
  if (entry?.isDirectory() === true && readdirSync(dir).length === 0) rmdirSync(dir)
}

/** Restores each attempted write and then refreshes the editor, keeping the original failure. */
export async function restoreExtensionInstall(
  writes: readonly Write[],
  missingDirs: readonly string[],
  refresh: () => Promise<unknown>,
  failure: unknown,
): Promise<never> {
  const errors: unknown[] = []
  for (const write of writes) {
    try {
      restoreFile(write)
    } catch (error) {
      errors.push(error)
    }
  }
  for (const dir of missingDirs.toReversed()) {
    try {
      removeEmptyDirectory(dir)
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    await refresh()
  } catch (error) {
    errors.push(error)
  }
  const original = failure instanceof Error ? failure : new Error(String(failure))
  if (errors.length > 0) {
    const cause =
      errors.length === 1 ? errors[0] : new AggregateError(errors, 'Extension rollback failed')
    Object.defineProperty(original, 'cause', { value: cause, writable: true, configurable: true })
  }
  throw original
}
