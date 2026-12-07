import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { checkoutFixture, detachFromFixture } from '../src/worktree.ts'
import { loadGreet } from './harness-fixtures.ts'

let work = ''
let clone = ''
let fixture: Fixture | undefined

/**
 * Reads every file under a folder, at any depth.
 *
 * @param dir - The folder.
 * @returns Each file's text.
 */
async function textsUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile())
  return Promise.all(
    files.map(async (entry) => readFile(join(entry.parentPath, entry.name), 'utf8')),
  )
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-worktree-'))
  clone = join(work, 'repo')
  ;({ fixture } = await loadGreet())
  await checkoutFixture(fixture, clone, spawnExec)
  await detachFromFixture(clone, spawnExec)
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('detachFromFixture', () => {
  it('leaves the clone with no remote', async () => {
    const { stdout } = await spawnExec(['git', '-C', clone, 'remote'])
    expect(stdout).toBe('')
  })

  it('leaves no file in the clone’s git folder that names the fixture', async () => {
    for (const text of await textsUnder(join(clone, '.git'))) {
      expect(text).not.toContain(fixture!.dir)
    }
  })

  it('keeps the pinned commit checked out', async () => {
    const { stdout } = await spawnExec(['git', '-C', clone, 'rev-parse', 'HEAD'])
    expect(stdout.trim()).toBe(fixture!.commit)
  })
})
