import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { atomicText } from '../src/atomic-text.ts'

const folders: string[] = []
const pass = vi.fn<() => void>()
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/**
 * A file holding `before` with the mode, and an empty scratch folder beside it.
 * @param mode - The file's mode.
 * @param before - The file's text.
 * @returns The file's path, and the temporary file a write would leave.
 */
function setup(mode: number, before = 'before\n') {
  const folder = mkdtempSync(join(tmpdir(), 'atomic-text-'))
  folders.push(folder)
  const path = join(folder, 'scene.tscn')
  writeFileSync(path, before)
  chmodSync(path, mode)
  return { path, scratch: join(folder, '.tmp') }
}

it('replaces the file, keeps its mode, and leaves no temporary file', () => {
  const { path, scratch } = setup(0o640)
  atomicText(path, 'after\n', { scratch, precondition: pass })
  expect(readFileSync(path, 'utf8')).toBe('after\n')
  expect(statSync(path).mode & 0o777).toBe(0o640)
  expect(readdirSync(scratch)).toEqual([])
})

it('leaves the file and no temporary file when the precondition throws', () => {
  const { path, scratch } = setup(0o644)
  const refuse = () => {
    throw new Error('changed')
  }
  expect(() => {
    atomicText(path, 'after\n', { scratch, precondition: refuse })
  }).toThrow('changed')
  expect(readFileSync(path, 'utf8')).toBe('before\n')
  expect(readdirSync(scratch)).toEqual([])
})

it('refuses a file it cannot write', () => {
  const { path, scratch } = setup(0o444)
  expect(() => {
    atomicText(path, 'after\n', { scratch, precondition: pass })
  }).toThrow(/EACCES/u)
  expect(readFileSync(path, 'utf8')).toBe('before\n')
})
