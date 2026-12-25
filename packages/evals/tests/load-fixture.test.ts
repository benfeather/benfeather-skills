import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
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
    const fixture = await loadFixture(dir, spawnExec)
    expect(fixture.name).toBe('synthetic-greet')
    expect(fixture.repo).toBe(join(dir, 'repo.bundle'))
    expect(fixture.commit).toMatch(/^[0-9a-f]{40}$/u)
    expect(fixture.prompt).toContain('greet.sh')
    expect(fixture.checks.length).toBeGreaterThan(0)
    for (const check of fixture.checks) {
      expect(check).toEqual({ name: expect.any(String), run: expect.any(String) })
    }
  })

  /**
   * Reads a copy of the greet fixture with some fields of its `fixture.json` replaced.
   *
   * @param name - The copy's folder.
   * @param fields - The fields, as `fixture.json` holds them.
   * @returns The fixture.
   */
  async function withFields(name: string, fields: object): ReturnType<typeof loadFixture> {
    const dir = join(broken, name)
    await cp(join(TASKS, 'synthetic-greet'), dir, { recursive: true })
    const json = JSON.parse(await readFile(join(dir, 'fixture.json'), 'utf8'))
    await writeFile(join(dir, 'fixture.json'), JSON.stringify({ ...json, ...fields }))
    return loadFixture(dir, spawnExec)
  }

  const ASKS = { name: 'says why', of: 'REPLY.md', ask: ['Does it say why?'] }

  it('reads a check that asks', async () => {
    expect((await withFields('asks', { checks: [ASKS] })).checks).toEqual([ASKS])
  })

  it.each([
    ['asks nothing', { ...ASKS, ask: [] }],
    ['both asks and runs', { ...ASKS, run: 'true' }],
  ])('rejects a check that %s', async (name, check) => {
    await expect(withFields(name.replaceAll(' ', '-'), { checks: [check] })).rejects.toMatchObject({
      reason: 'bad-fixture',
    })
  })

  const RAN = { name: 'ran the gate', better: 'more', ranCommand: 'check\\.sh' }

  it('reads the behaviours to count, of each kind', async () => {
    const counts = [
      RAN,
      { name: 'strayed', better: 'fewer', changedOutside: ['src/', 'tests/a.py'] },
      { name: 'opened verify', better: 'more', openedSkill: 'ours:verify' },
      { name: 'left a note', better: 'fewer', run: 'test -e NOTE.md' },
    ]
    expect((await withFields('counts', { counts })).counts).toEqual(counts)
    expect((await withFields('no-counts', {})).counts).toEqual([])
  })

  it.each([
    ['looks for nothing', [{ name: 'nothing', better: 'more' }]],
    ['looks for two things', [{ ...RAN, openedSkill: 'verify' }]],
    ['doesn’t say which way is good', [{ name: 'ran', ranCommand: 'x' }]],
    ['has a broken pattern', [{ ...RAN, ranCommand: '(' }]],
    ['shares its name with another', [RAN, { ...RAN, ranCommand: 'other' }]],
  ])('rejects a count that %s', async (name, counts) => {
    await expect(withFields(name.replaceAll(' ', '-'), { counts })).rejects.toMatchObject({
      reason: 'bad-fixture',
    })
  })

  it('reads the pre-registered rubric and keep rule', async () => {
    const fixture = await loadFixture(join(TASKS, 'synthetic-greet'), spawnExec)
    expect(fixture.rubric.trim()).not.toBe('')
    expect(fixture.keep).toEqual({ baseline: expect.any(String), margin: expect.any(Number) })
  })

  it('reads a tie pair, and rejects one naming a condition twice', async () => {
    const dir = join(TASKS, 'synthetic-greet')
    const paired = async (name: string, tie: readonly string[]) => {
      const copy = join(broken, name)
      await cp(dir, copy, { recursive: true })
      const json = JSON.parse(await readFile(join(dir, 'fixture.json'), 'utf8'))
      const keep = { ...json.keep, tie }
      await writeFile(join(copy, 'fixture.json'), JSON.stringify({ ...json, keep }))
      return loadFixture(copy, spawnExec)
    }
    expect((await paired('tie-pair', ['rewritten', 'current'])).keep.tie).toEqual([
      'rewritten',
      'current',
    ])
    await expect(paired('tie-same', ['current', 'current'])).rejects.toMatchObject({
      reason: 'bad-fixture',
    })
  })

  it.each([
    ['takes an alpha between 0 and 1', 0.01, 'fulfilled'],
    ['rejects an alpha no p-value can pass', 0, 'rejected'],
    ['rejects an alpha every p-value passes', 1, 'rejected'],
  ])('%s', async (_, alpha, status) => {
    const dir = join(TASKS, 'synthetic-greet')
    const copy = join(broken, `alpha-${alpha}`)
    await cp(dir, copy, { recursive: true })
    const json = JSON.parse(await readFile(join(dir, 'fixture.json'), 'utf8'))
    const keep = { ...json.keep, alpha }
    await writeFile(join(copy, 'fixture.json'), JSON.stringify({ ...json, keep }))
    const [loaded] = await Promise.allSettled([loadFixture(copy, spawnExec)])
    expect(loaded.status).toBe(status)
  })

  it('rejects a fixture without a rubric', async () => {
    const dir = join(TASKS, 'synthetic-greet')
    const noRubric = join(broken, 'no-rubric')
    await mkdir(noRubric)
    await Promise.all(
      ['fixture.json', 'prompt.md'].map(async (file) =>
        writeFile(join(noRubric, file), await readFile(join(dir, file))),
      ),
    )
    await expect(loadFixture(noRubric, spawnExec)).rejects.toMatchObject({ reason: 'bad-fixture' })
  })

  it('rejects a fixture without a pinned commit', async () => {
    await expect(loadFixture(broken, spawnExec)).rejects.toMatchObject({ reason: 'bad-fixture' })
  })

  it('rejects a folder with no fixture', async () => {
    await expect(loadFixture(join(broken, 'missing'), spawnExec)).rejects.toMatchObject({
      reason: 'bad-fixture',
    })
  })
})
