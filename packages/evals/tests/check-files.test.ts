import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { digestFiles } from '../src/check-files.ts'
import { type Exec, spawnExec } from '../src/exec.ts'
import { makeRepo, writeFiles } from './git-repo.ts'

let work = ''

/** A checks folder's script, and the cache running it leaves. */
const SCRIPT = { 'checks/checks.py': 'print("ok")\n' }
const CACHE = { 'checks/__pycache__/checks.cpython-313.pyc': 'bytecode' }

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-check-files-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Makes a repo ignoring the patterns, holding a fixture's checks folder under `fixture/`.
 *
 * @param name - The repo's folder, under the test's work folder.
 * @param ignore - The repo's `.gitignore`.
 * @returns The checks folder.
 */
async function checksIn(name: string, ignore: string): Promise<string> {
  const root = join(work, name)
  await makeRepo(root, { '.gitignore': ignore })
  await writeFiles(join(root, 'fixture'), SCRIPT)
  return join(root, 'fixture', 'checks')
}

describe('digestFiles', () => {
  it('leaves out the files git ignores', async () => {
    const checks = await checksIn('cache', '__pycache__/\n')
    const before = await digestFiles(checks, spawnExec)
    await writeFiles(join(checks, '..'), CACHE)
    expect(await digestFiles(checks, spawnExec)).toEqual(before)
  })

  it('counts every file in a folder git ignores as a whole', async () => {
    const checks = await checksIn('ignored', 'fixture/\n')
    const before = await digestFiles(checks, spawnExec)
    await writeFiles(join(checks, '..'), CACHE)
    expect(await digestFiles(checks, spawnExec)).not.toEqual(before)
  })

  it('refuses to guess when git can’t tell which files it ignores', async () => {
    const checks = await checksIn('broken', '')
    const failing: Exec = (command, options) =>
      command.includes('check-ignore')
        ? Promise.resolve({ exitCode: 128, stdout: '', stderr: 'fatal: index file corrupt' })
        : spawnExec(command, options)
    await expect(digestFiles(checks, failing)).rejects.toMatchObject({ reason: 'command-failed' })
  })

  it('counts every file outside a git work tree', async () => {
    const checks = join(work, 'loose', 'checks')
    await writeFiles(join(checks, '..'), SCRIPT)
    const before = await digestFiles(checks, spawnExec)
    await writeFiles(join(checks, '..'), CACHE)
    expect(await digestFiles(checks, spawnExec)).not.toEqual(before)
  })
})
