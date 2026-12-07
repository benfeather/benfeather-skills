// JSON records on disk, written whole or not at all, as every pool, job and lock record is.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { ToolError } from './tool-error.ts'

/**
 * Writes `value` to `path` through a temporary file and a rename, so no reader sees half of it.
 * @param path - The file.
 * @param value - What to write, as JSON.
 */
export function atomicJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomUUID()}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, path)
}

/**
 * The JSON at `path`, or INVALID_JSON naming it. Its shape is the caller's word: the runtime's own
 * records, written by atomicJson, which a caller that may meet another's narrows itself.
 * @param path - The file.
 * @returns The JSON, as the caller says it is.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the record's shape
export function readJson<T>(path: string): T {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one trusted read of a record (above)
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch (error) {
    throw new ToolError('INVALID_JSON', `Cannot read JSON at ${path}`, String(error))
  }
}
