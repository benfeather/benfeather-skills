// An advisory history of JSON lines in a checkout's state (scenario-times.jsonl, gut-times.jsonl):
// appended by concurrent runs, trimmed to its newest lines once it grows past its size.

import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

import { mutex } from '@benfeather-skills/engine-runtime'

/** Past `trimBytes`, the history keeps only its newest `keptLines`. */
export type HistorySize = Readonly<{ trimBytes: number; keptLines: number }>

/**
 * The lock every append and trim of `file` holds, so a trim's rewrite keeps a sibling's append.
 * @param file - The file.
 * @returns The lock every append and trim of `file` holds, so a trim's rewrite keeps a sibling's
 *   append.
 */
export const historyLock = (file: string): string => `${file}.lock`

/**
 * Appends the lines in one write, trimming the history once it grows past its size. Runs in every
 * checkout of the project write the one file, so each append and trim holds its lock
 * (historyLock).
 * @param file - The file.
 * @param lines - The lines.
 * @param size - The size.
 */
export async function appendHistory(
  file: string,
  lines: readonly string[],
  size: HistorySize,
): Promise<void> {
  if (lines.length === 0) return
  mkdirSync(dirname(file), { recursive: true })
  const release = await mutex(historyLock(file), 'append history')
  try {
    appendFileSync(file, `${lines.join('\n')}\n`)
    if (statSync(file).size > size.trimBytes) trim(file, size.keptLines)
  } finally {
    release()
  }
}

/**
 * Rewrites the history as its newest `keptLines`, in one rename.
 * @param file - The file.
 * @param keptLines - The kept lines.
 */
function trim(file: string, keptLines: number): void {
  const kept = readFileSync(file, 'utf8').trimEnd().split('\n').slice(-keptLines)
  const scratch = `${file}.${String(process.pid)}`
  writeFileSync(scratch, `${kept.join('\n')}\n`)
  renameSync(scratch, file)
}
