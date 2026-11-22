// What merge prints for a person: one line a step, from the report it returns.
import { expect, it } from 'vitest'

import { operations } from '../../../src/core/operations.ts'
import { defined } from '../../support/fixtures.ts'
import '../../../src/registry.ts'
import '../../../src/extensions/merge/index.ts'

const text = (report: Readonly<Record<string, unknown>>) =>
  defined(defined(operations.get('merge')).text)({
    state: null,
    branch: 'agent',
    into: 'master',
    remote: 'origin',
    worktree: null,
    evidence: [],
    update: null,
    tests: null,
    scenarios: null,
    pushed: null,
    pr: null,
    pulled: null,
    refresh: null,
    removed: null,
    closed: [],
    adoptedJobs: [],
    warnings: [],
    next: null,
    ...report,
  })

const pr = {
  number: 7,
  url: 'https://github.com/o/r/pull/7',
  labels: [],
  approved: false,
  rewritten: false,
}

it('a full landing names the evidence, the update, the PR, the pull and the clean-up', () => {
  const lines = text({
    state: 'merged',
    evidence: [{ item: '.tmp/shot.png', kind: 'path', copiedTo: '/r/.tmp/evidence/x/shot.png' }],
    update: { state: 'merge commit', from: 'a'.repeat(40), to: 'b'.repeat(40) },
    scenarios: { suite: null, scenarios: ['hive'], reason: 'scenario affected names hive.' },
    pushed: { remote: 'origin', branch: 'agent', commit: 'b'.repeat(40) },
    pr: { ...pr, created: true },
    pulled: { from: 'c'.repeat(40), to: 'd'.repeat(40) },
    refresh: { import: { imported: true } },
    removed: { worktree: '/wt/agent', branch: 'agent' },
    adoptedJobs: ['j1', 'j2'],
    adoptedJobsStore: '/r/.tmp/godot-dev/jobs',
  }).split('\n')
  expect(lines).toEqual([
    'Copied .tmp/shot.png to /r/.tmp/evidence/x/shot.png.',
    `Merged origin/master into agent through the gate: ${'a'.repeat(9)}..${'b'.repeat(9)}.`,
    'Played scenarios (hive): scenario affected names hive.',
    `Pushed agent (${'b'.repeat(9)}) to origin.`,
    'Opened PR #7 https://github.com/o/r/pull/7.',
    'Merged PR #7 with a merge commit.',
    `Pulled master: ${'c'.repeat(9)}..${'d'.repeat(9)}.`,
    'Refresh: {"import":{"imported":true}}',
    'Removed /wt/agent and branch agent, keeping its 2 jobs in /r/.tmp/godot-dev/jobs/.',
    'State: merged.',
  ])
})

it('a PR held for the human, a landed branch and a failed refresh each say so', () => {
  expect(
    text({
      state: 'awaiting-human',
      update: { state: 'up to date', from: 'abc', to: 'abc' },
      pr: { ...pr, created: false },
      next: 'Approve it.',
    }),
  ).toBe(
    'agent (abc) already holds origin/master.\nFound PR #7 https://github.com/o/r/pull/7.\nState: awaiting-human.\nNext: Approve it.',
  )
  expect(
    text({
      state: 'merged',
      update: { state: 'already landed', from: 'abc', to: 'abc' },
      removed: { worktree: null, branch: 'agent' },
    }),
  ).toBe(
    'agent (abc) is already in origin/master; pulling and cleaning up.\nRemoved branch agent.\nState: merged.',
  )
  const failed = (failure: unknown) => text({ refresh: { failed: failure } })
  expect(failed('Error: gone')).toStartWith('Refresh FAILED: Error: gone. Run godot-dev editor')
  expect(failed({ code: 'EDITOR_BUSY', message: 'Busy.' })).toStartWith(
    'Refresh FAILED: EDITOR_BUSY: Busy.',
  )
  expect(text({ pr: { ...pr, created: true } })).toBe('Opened PR #7 https://github.com/o/r/pull/7.')
  expect(text({ pr: { ...pr, created: false, rewritten: true } })).toBe(
    "Found PR #7 https://github.com/o/r/pull/7; rewrote its title and body from this run's fields and evidence, with those kept from the runs before.",
  )
})
