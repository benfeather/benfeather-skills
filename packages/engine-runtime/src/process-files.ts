// The files a run reads and writes outside its pipes: the log its output goes to, and a static
// stdin written to a private file.

import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Opens `log` to write a run's output to, its folder made first; none for no log ('').
 * @param log - The log's path.
 * @returns The file's descriptor, or undefined.
 */
export function openLog(log: string): number | undefined {
  if (log === '') return undefined
  mkdirSync(dirname(log), { recursive: true })
  return openSync(log, 'w', 0o600)
}

/** A run's static stdin: the private folder holding it and its open file. */
export interface StaticInput {
  inputDir: string
  inputFd: number
}

/**
 * Writes `input` to a private file and opens it, as a run's stdin.
 * @param input - The stdin's text.
 * @returns The opened file.
 */
export function readInput(input: string): StaticInput {
  // Static stdin uses a file descriptor: Bun's pipe writer can return EPERM in restricted
  // Linux environments. No shell quoting or transient global input file is involved.
  const inputDir = mkdtempSync(join(tmpdir(), 'engine-runtime-input-'))
  const path = join(inputDir, 'stdin')
  writeFileSync(path, input, { mode: 0o600 })
  return { inputDir, inputFd: openSync(path, 'r') }
}

/**
 * Closes a run's log and stdin, removing the stdin's folder.
 * @param fd - The log's descriptor, if the run had one.
 * @param input - The stdin's file, if the run had one.
 */
export function closeFiles(fd: number | undefined, input: Readonly<StaticInput> | undefined): void {
  if (fd !== undefined) closeSync(fd)
  if (!input) return
  closeSync(input.inputFd)
  rmSync(input.inputDir, { recursive: true, force: true })
}
