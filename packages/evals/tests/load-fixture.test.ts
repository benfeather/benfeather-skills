import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadFixture } from '../src/load-fixture.ts'
import { TASKS } from './harness-fixtures.ts'

let broken = ''

beforeAll(async () => {
  broken = await mkdtemp(join(tmpdir(), 'evals-fixture-'))
  await writeFile(join(broken, 'fixture.json'), '{"repo": "repo.bundle"}')
  await writeFile(join(broken, 'prompt.md'), 'Do it.\n')
})

afterAll(async () => {
  await rm(broken, { recursive: true, force: true })
})

describe('loadFixture', () => {
  it('reads the task, resolving its repo beside the fixture', async () => {
    const dir = join(TASKS, 'synthetic-greet')
    const fixture = await loadFixture(dir)
    expect(fixture.name).toBe('synthetic-greet')
    expect(fixture.repo).toBe(join(dir, 'repo.bundle'))
    expect(fixture.commit).toMatch(/^[0-9a-f]{40}$/u)
    expect(fixture.prompt).toContain('greet.sh')
    expect(fixture.checks.length).toBeGreaterThan(0)
    for (const check of fixture.checks) {
      expect(check).toEqual({ name: expect.any(String), run: expect.any(String) })
    }
  })

  it('rejects a fixture without a pinned commit', async () => {
    await expect(loadFixture(broken)).rejects.toMatchObject({ reason: 'bad-fixture' })
  })

  it('rejects a folder with no fixture', async () => {
    await expect(loadFixture(join(broken, 'missing'))).rejects.toMatchObject({
      reason: 'bad-fixture',
    })
  })
})
