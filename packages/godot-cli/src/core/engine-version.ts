// The engine's version, remembered between calls: every engine run checks it, and asking starts
// Godot once more. It is kept with what would change it, the executable's file, in the checkout's
// state, where a lost or torn record only costs another probe.

import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { atomicJson, readJson, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

const fileSchema = z.object({
  path: z.string(),
  // Two builds put in place within a tick of the file system's clock share their times.
  inode: z.number(),
  size: z.number(),
  modifiedMs: z.number(),
  changedMs: z.number(),
})
const recordSchema = z.object({ file: fileSchema, version: z.string() })

/** An executable's file, by what a new build or a swapped symlink changes of it. */
type EngineFile = z.output<typeof fileSchema>

/**
 * Whether the file at `path` is a script, which may start a different Godot from one call to the
 * next while it stays the same itself.
 * @param path - The file.
 * @returns Whether it opens with `#!`.
 */
function isScript(path: string): boolean {
  const start = Buffer.alloc(2)
  const file = openSync(path, 'r')
  try {
    readSync(file, start)
  } finally {
    closeSync(file)
  }
  return start.toString('latin1') === '#!'
}

/**
 * The file that decides what `executable` prints as its version, when one does: a Godot binary,
 * past any symlinks. A wrapper script, or a version manager's launcher under another name, picks
 * its Godot as it starts, so nothing about it can vouch for the answer.
 * @param executable - The executable's path; null when it wasn't found.
 * @returns The file, or undefined.
 */
function engineFile(executable: string | null): EngineFile | undefined {
  if (executable === null) return undefined
  try {
    const path = realpathSync(executable)
    if (!/godot/iu.test(basename(path)) || isScript(path)) return undefined
    const { ino, size, mtimeMs, ctimeMs } = statSync(path)
    return { path, inode: ino, size, modifiedMs: mtimeMs, changedMs: ctimeMs }
  } catch {
    return undefined
  }
}

/**
 * The version recorded for `file`, if the record is of that very file.
 * @param record - The record's path.
 * @param file - The engine's file.
 * @returns The version, or undefined.
 */
function recorded(record: string, file: EngineFile): string | undefined {
  try {
    const known = recordSchema.parse(readJson(record))
    return Bun.deepEquals(known.file, file) ? known.version : undefined
  } catch {
    return undefined
  }
}

/**
 * The version of the engine at `executable`: as this checkout last read it from the same file, else
 * as `probe` reads it now.
 * @param ws - The checkout, whose state keeps the record.
 * @param executable - The executable's path; null when it wasn't found.
 * @param probe - Starts the engine to ask.
 * @returns The version.
 */
export async function engineVersion(
  ws: Workspace,
  executable: string | null,
  probe: () => Promise<string>,
): Promise<string> {
  const record = join(ws.state, 'engine-version.json')
  // Read before the probe, so a Godot replaced meanwhile is never recorded under its new file.
  const file = engineFile(executable)
  const known = file && recorded(record, file)
  if (known !== undefined) return known
  const version = await probe()
  if (file) atomicJson(record, { file, version })
  return version
}
