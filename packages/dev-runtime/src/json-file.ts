// JSON records on disk, written whole or not at all, as every pool, job and lock record is.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { ToolError } from './tool-error.ts'

/** Writes `value` to `path` through a temporary file and a rename, so no reader sees half of it. */
export function atomicJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomUUID()}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, path)
}

/** The JSON at `path`, or INVALID_JSON naming it. */
export function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch (error) {
    throw new ToolError('INVALID_JSON', `Cannot read JSON at ${path}`, String(error))
  }
}
