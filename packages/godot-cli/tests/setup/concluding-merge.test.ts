// Whether a checkout is concluding a merge: git's MERGE_HEAD, or the hook's word for one committed at once.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { concludingMerge, concludingMergeVariable } from '../../src/setup/concluding-merge.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

it('a checkout holding MERGE_HEAD concludes a merge; one outside git never does', () => {
  vi.stubEnv(concludingMergeVariable, '')
  const f = setup({})
  expect(concludingMerge(f.ws)).toBe(false)
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), 'abc\n')
  expect(concludingMerge(f.ws)).toBe(true)
  expect(concludingMerge({ ...f.ws, gitRoot: null })).toBe(false)
})

it("the pre-merge-commit hook's word says so before git writes MERGE_HEAD", () => {
  vi.stubEnv(concludingMergeVariable, '1')
  expect(concludingMerge({ ...setup({}).ws, gitRoot: null })).toBe(true)
})
