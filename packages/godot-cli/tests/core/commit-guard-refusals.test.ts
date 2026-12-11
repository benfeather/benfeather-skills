// Every refusal a commit guard gives names its fix: an agent reading one alone knows what to run
// or do next.
import { git, type Workspace } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { assertHolds } from '../../src/core/held-commit.ts'
import { assertCommitted } from '../../src/extensions/merge/merge-clean.ts'
import { commitPaths } from '../../src/verify/staged.ts'
import { useFixtures } from '../support/fixtures.ts'
import { namesFix, refusal } from '../support/refusals.ts'

const make = useFixtures()

/**
 * A committed fixture with nothing changed.
 * @returns A committed fixture with nothing changed.
 */
const clean = () => make({ 'game/a.gd': 'extends Node\n' })

/**
 * The fixture's checkout as a folder git doesn't track.
 * @returns The fixture's checkout as a folder git doesn't track.
 */
const untracked = (): Workspace => {
  const { ws } = clean()
  return { ...ws, root: `${ws.root}/untracked`, gitRoot: null }
}

/** Every commit guard's refusal, each triggered through its interface. */
const messages: Readonly<Record<string, () => string>> = {
  'commitPaths: a folder git does not track': () => refusal(() => commitPaths(untracked())),
  'assertCommitted: an untracked file in the worktree': () => {
    const f = clean()
    f.write('stray.txt', 'stray\n')
    return refusal(() => {
      assertCommitted(f.ws.root, false)
    })
  },
  'assertHolds: HEAD moved': () => {
    const ws = clean().ws
    return refusal(() => {
      assertHolds(ws.root, '0'.repeat(40), 'Its gate')
    })
  },
  'assertHolds: a file the commit lacks': () => {
    const f = clean()
    f.write('stray.txt', 'stray\n')
    const head = git(f.ws.root, ['rev-parse', 'HEAD'])
    return refusal(() => {
      assertHolds(f.ws.root, head, 'Its gate')
    })
  },
}

it.each(Object.entries(messages))('%s names its fix', (_, message) => {
  const text = message()
  expect(text).not.toBe('')
  expect(text).toMatch(namesFix)
})
