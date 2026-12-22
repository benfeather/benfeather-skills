// An editor holds an engine slot and a drawn memory claim while it runs, like any engine.
import { memoryPool, poolStatus } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { editorProject } from '../support/editor-project.ts'
import { cli } from '../support/fakes.ts'
import { unhurriedS, until } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const project = (files: Readonly<Record<string, string>> = {}) =>
  editorProject((close) => {
    cleanup.push(close)
  }, files)

it('an editor holds an engine slot and a drawn memory claim while it runs, given back once it closes', async () => {
  const { root, f } = project()
  const ws = workspace(root)
  const holding = (pool: ReturnType<typeof memoryPool>) =>
    poolStatus(pool)
      .holders.filter((h) => h.operation === 'editor')
      .filter((h) => h.stale !== true)
  const result = cli(root, ['editor', 'start', '--timeout', String(unhurriedS)], f.env())
  expect(result.error).toBeNull()
  expect(holding(godotPool(ws))).toHaveLength(1)
  expect(holding(memoryPool())).toHaveLength(1)
  expect(cli(root, ['editor', 'stop', '--main', '--grace', '5'], f.env()).error).toBeNull()
  await until(() => holding(godotPool(ws)).length === 0)
  expect(holding(memoryPool())).toEqual([])
})
