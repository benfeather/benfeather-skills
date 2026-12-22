// merge-tests, merge's GUT step: the tests a commit reaches, as a verdict on its tree alone.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { loggedEngine } from '../support/fake-engine.ts'
import { inIsolation, useFixtures, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const variables = ['GODOT', 'FAKE_ENGINE_FAILS', 'GODOT_CLI_PINNED_TREE']
afterEach(() => {
  for (const name of variables) delete ownEnv()[name]
})

/**
 * A fixture with GUT and two tests loading game/net.gd, which its second commit changes: fine_test
 * passes, and needs_test only where the project holds game/needed.tres, which git ignores. Returns
 * it with its engine's GUT runs and `run`, merge-tests on that commit as merge starts it.
 * @returns A fixture with GUT and two tests loading game/net.gd, which its second commit changes.
 */
function withTests() {
  const net = 'const N := preload("res://game/net.gd")\n'
  const f = setup({
    'project.godot': '[application]\n',
    '.gitignore': 'game/needed.tres\n.tmp/\n',
    'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
    'game/net.gd': 'extends Node\n',
    'tests/net/fine_test.gd': `extends GutTest\n${net}`,
  })
  const root = f.ws.root
  const engine = loggedEngine(root)
  ownEnv()['GODOT'] = engine.path
  const base = git(root, ['rev-parse', 'HEAD'])
  const commitAll = (message: string) => {
    git(root, ['add', '-A'])
    git(root, ['commit', '-qm', message])
    return git(root, ['rev-parse', 'HEAD'])
  }
  writeFileSync(join(root, 'game/net.gd'), 'extends Node\nvar peers := 0\n')
  const commit = commitAll('Count peers')
  /**
   * Starts the run on the commit's tree as pinned sources, as merge does.
   * @param sha - The commit.
   */
  const pin = (sha: string) => {
    ownEnv()['GODOT_CLI_PINNED_TREE'] = git(root, ['rev-parse', `${sha}^{tree}`])
  }
  const run = (sha = commit, extra: Readonly<Record<string, unknown>> = {}) => {
    pin(sha)
    return execute('merge-tests', { commit: sha, base, ...extra }, root)
  }
  return { f, root, engine, base, commit, commitAll, run }
}

const reusedOf = (data: unknown) =>
  z.looseObject({ reused: z.string().optional() }).parse(data).reused

inIsolation(
  "a second run on the commit returns the first's pass, naming its job, and plays nothing",
  async () => {
    const { engine, run } = withTests()
    const first = await run()
    expect(first.data).toMatchObject({ tests: ['tests/net/fine_test.gd'] })
    expect(reusedOf(first.data)).toBeUndefined()
    const second = await run()
    expect(second.data).toMatchObject({ tests: ['tests/net/fine_test.gd'] })
    expect(reusedOf(second.data)).toBe(first.jobId)
    expect(engine.gutRuns()).toHaveLength(1)
  },
  testLimitMs,
)

inIsolation(
  'a resource git ignores in the checkout is no part of the commit: a test that needs it fails',
  async () => {
    const { root, commitAll, run } = withTests()
    writeFileSync(
      join(root, 'tests/net/needs_test.gd'),
      'extends GutTest\nconst N := preload("res://game/net.gd")\n',
    )
    const commit = commitAll('Need the resource')
    writeFileSync(join(root, 'game/needed.tres'), '[gd_resource]\n')
    expect(git(root, ['status', '--porcelain'])).toBe('')
    // On the checkout as it stands Godot sees the ignored file, and the test passes.
    const live = await execute('test', { names: ['needs_test'] }, root)
    expect(live.error).toBeNull()
    // On the commit's own files it fails, so the commit can't land on a pass it wouldn't earn.
    const pinned = await run(commit)
    expect(pinned.error?.code).toBe('TESTS_FAILED')
  },
  testLimitMs,
)

inIsolation(
  'a checkout that no longer holds the commit is refused before an earlier pass is returned',
  async () => {
    const { root, engine, commit, commitAll, run } = withTests()
    expect((await run()).error).toBeNull()
    writeFileSync(join(root, 'notes.txt'), 'stray\n')
    const dirty = await run()
    expect(dirty.error?.code).toBe('UNCOMMITTED_CHANGES')
    expect(dirty.error?.details).toMatchObject({ files: ['notes.txt'] })
    commitAll('Notes')
    expect((await run(commit)).error?.code).toBe('HEAD_MOVED')
    expect(engine.gutRuns()).toHaveLength(1)
  },
  testLimitMs,
)

it('a run merge did not start, or one given test options, is refused and plays nothing', async () => {
  const { root, engine, base, commit, run } = withTests()
  const unpinned = await execute('merge-tests', { commit, base }, root)
  expect(unpinned.error?.code).toBe('NOT_PINNED')
  expect((await run(commit, { changed: true })).error).not.toBeNull()
  expect((await run(commit, { since: base })).error).not.toBeNull()
  expect((await execute('test', { names: [], commit }, root)).error).not.toBeNull()
  expect(engine.gutRuns()).toHaveLength(0)
})
