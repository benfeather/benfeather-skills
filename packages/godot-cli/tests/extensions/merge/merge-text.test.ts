// merge check's text: a branch it never checked, and the scenarios it played or didn't.
import { expect, it } from 'vitest'

import { mergeText } from '../../../src/extensions/merge/merge-text.ts'
import type { MergeReport } from '../../../src/extensions/merge/merge-target.ts'

const unchecked: MergeReport = {
  branch: 'agent',
  into: 'master',
  worktree: '/work/agent',
  evidence: [],
  update: null,
  tests: null,
  scenarios: null,
  jobs: [],
  checked: null,
}

it('a branch merge check stopped before checking says only that', () => {
  expect(mergeText(unchecked)).toBe('agent: not checked.')
})

it('the scenarios line names those played, or says none were', () => {
  const choice = { suite: null, scenarios: ['hive', 'nest'], reason: 'the diff reaches them' }
  expect(mergeText({ ...unchecked, scenarios: choice })).toContain(
    'Played scenarios (hive, nest): the diff reaches them',
  )
  expect(mergeText({ ...unchecked, scenarios: { ...choice, scenarios: [] } })).toContain(
    'Played no scenarios: the diff reaches them',
  )
})

it('the tests line names the tests it ran, by file name', () => {
  const tests = { tests: ['tests/hive_test.gd'], reason: 'the diff reaches them' }
  expect(mergeText({ ...unchecked, tests })).toContain(
    'Ran GUT tests (hive_test): the diff reaches them.',
  )
})
