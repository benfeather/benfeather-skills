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

/** Past `trimBytes`, the history keeps only its newest `keptLines`. */
export type HistorySize = Readonly<{ trimBytes: number; keptLines: number }>

/** Appends the lines in one write, trimming the history once it grows past its size. */
export function appendHistory(file: string, lines: readonly string[], size: HistorySize): void {
  if (lines.length === 0) return
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${lines.join('\n')}\n`)
  if (statSync(file).size <= size.trimBytes) return
  const kept = readFileSync(file, 'utf8').trimEnd().split('\n').slice(-size.keptLines)
  // A line appended between the read and the rename is lost: the history is advisory.
  const scratch = `${file}.${String(process.pid)}`
  writeFileSync(scratch, `${kept.join('\n')}\n`)
  renameSync(scratch, file)
}
