import { lstatSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { normaliseExtension } from './normalise-extension.ts'
import { readExtensionCopy } from './read-extension-copy.ts'
import { errorMessage } from '../core/error-message.ts'

/**
 * A script the install wrote: its path, its prior bytes, what was written and its prior UID, and
 * whether the write failed partway.
 */
export type ExtensionWrite = {
  readonly file: string
  readonly copy: Buffer | null
  readonly stamped: Buffer
  readonly hadUid: boolean
  readonly partial?: boolean
}

/** A stale script the install removes: its path, and its bytes and its .uid's (null for none). */
export type ExtensionRemoval = {
  readonly file: string
  readonly copy: Buffer
  readonly uid: Buffer | null
}

/** What an install changes: the scripts it writes and removes, and the folders it creates. */
export type ExtensionChanges<Write extends ExtensionWrite = ExtensionWrite> = {
  readonly writes: readonly Write[]
  readonly removals: readonly ExtensionRemoval[]
  /** The folders that didn't exist before the install, outermost first. */
  readonly missingDirs: readonly string[]
}

/**
 * Puts back a removed script and its .uid where nothing stands at their paths: one the install
 * hadn't reached yet is still there, and one written since is left alone.
 * @param extensionRemoval - The extension removal.
 * @param extensionRemoval.file - The file.
 * @param extensionRemoval.copy - The copy.
 * @param extensionRemoval.uid - The UID.
 */
function restoreRemoval({ file, copy, uid }: ExtensionRemoval): void {
  if (readExtensionCopy(file) === null) writeFileSync(file, copy)
  const uidFile = `${file}.uid`
  if (uid !== null && readExtensionCopy(uidFile) === null) writeFileSync(uidFile, uid)
}

/**
 * Puts back the script's prior bytes, or removes the script when it had none.
 * @param file - The file.
 * @param copy - The copy.
 */
function putBack(file: string, copy: Buffer | null): void {
  if (copy === null) rmSync(file, { force: true })
  else writeFileSync(file, copy)
}

const holds = (written: Buffer | null, copy: Buffer | null) =>
  written === null || copy === null ? written === copy : written.equals(copy)

function restoreFile({ file, copy, stamped, hadUid, partial }: ExtensionWrite): void {
  const written = readExtensionCopy(file)
  // A write that failed partway (a full disk, an I/O error) leaves bytes that are neither the
  // prior copy nor ours, so it is put back unless it never began. Only the offline install knows
  // which write failed: the editor's script_write batch doesn't say, so a script it left half
  // written is kept like any other changed copy.
  if (partial === true) {
    if (!holds(written, copy)) putBack(file, copy)
    return
  }
  // Only roll back our own write: the editor or another tool may have changed it since.
  if (written !== null && !normaliseExtension(written).equals(stamped)) return
  putBack(file, copy)
  if (!hadUid) rmSync(`${file}.uid`, { force: true })
}

function removeEmptyDirectory(dir: string): void {
  const entry = lstatSync(dir, { throwIfNoEntry: false })
  if (entry?.isDirectory() === true && readdirSync(dir).length === 0) rmdirSync(dir)
}

/**
 * Runs each step, collecting what it throws rather than stopping at the first failure.
 * @param steps - The steps.
 * @returns The unknown list.
 */
async function attemptEach(steps: readonly (() => unknown)[]): Promise<unknown[]> {
  const errors: unknown[] = []
  for (const step of steps) {
    try {
      // Steps run in order: a folder is removed only once the scripts in it are put back.
      // oxlint-disable-next-line eslint/no-await-in-loop -- steps run in order, as the comment above says
      await step()
    } catch (error) {
      errors.push(error)
    }
  }
  return errors
}

/**
 * The install's failure alone, or one error holding it and every rollback failure, keeping its
 * code.
 * @param failure - The failure.
 * @param errors - The errors.
 * @returns The install's failure alone, or one error holding it and every rollback failure, keeping
 *   its code.
 */
function failureWith(failure: unknown, errors: readonly unknown[]): Error {
  const original = failure instanceof Error ? failure : new Error(String(failure))
  if (errors.length === 0) return original
  // The report shows only the message, so it carries the install's failure and each rollback's.
  const rollback = errors.map((error) => errorMessage(error))
  const message = `${original.message} Rolling the install back also failed: ${rollback.join('; ')}`
  const all = new AggregateError([original, ...errors], message)
  if (!(failure instanceof ToolError)) return all
  return new ToolError(failure.code, message, failure.details, {
    retryable: failure.retryable,
    cause: all,
  })
}

/**
 * Restores each attempted write, puts back each removed script and removes the folders the install
 * created when they are empty.
 *
 * @param extensionChanges - The extension changes.
 * @param extensionChanges.writes - The writes.
 * @param extensionChanges.removals - The removals.
 * @param extensionChanges.missingDirs - The missing dirs.
 * @param failure - What stopped the install.
 * @param changes - The scripts the install attempted to write, with their prior bytes and UID
 *   state, the stale scripts it planned to remove, and the folders it created.
 * @throws The failure itself when the rollback succeeds. When a step of the rollback fails, a
 *   ToolError with the failure's code, or an AggregateError for any other failure, whose cause (or
 *   errors) holds the failure and every rollback error.
 */
export async function restoreExtensionInstall(
  { writes, removals, missingDirs }: ExtensionChanges,
  failure: unknown,
): Promise<never> {
  const errors = await attemptEach([
    ...writes.map((write) => () => {
      restoreFile(write)
    }),
    ...removals.map((removal) => () => {
      restoreRemoval(removal)
    }),
    ...missingDirs.toReversed().map((dir) => () => {
      removeEmptyDirectory(dir)
    }),
  ])
  throw failureWith(failure, errors)
}
