// Every refusal and empty reason a change listing gives names its fix: an agent reading one
// alone knows what to run or do next.
import { changeSet, git, mark, readMark, type Workspace } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { reachOf } from '../../src/change/reach.ts'
import { selectBesideNames, selectByChange, type Targets } from '../../src/change/select.ts'
import { assertHolds } from '../../src/core/held-commit.ts'
import { assertCommitted } from '../../src/extensions/merge/merge-clean.ts'
import { assertUntouched } from '../../src/extensions/merge/merge-steps.ts'
import { onStagedTree, stagedPaths } from '../../src/verify/staged.ts'
import { useFixtures } from '../support/fixtures.ts'
import { namesFix, refusal, refusalOf } from '../support/refusals.ts'

const make = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

const contextOf = (ws: Workspace) => ({ ws, signal: new AbortController().signal, env: {} })

/** Targets reading every path, so a selection's reason is the reach's own. */
const tests: Targets<string> = {
  noun: 'test',
  candidates: () => ['tests/a_test.gd'],
  reads: () => ({ has: () => true }),
}

/** A committed fixture with nothing changed. */
const clean = () => make({ 'game/a.gd': 'extends Node\n' })

/** The fixture's checkout as a folder git doesn't track. */
const untracked = (): Workspace => {
  const { ws } = clean()
  return { ...ws, root: `${ws.root}/untracked`, gitRoot: null }
}

/** A checkout with an uncommitted edit to game/a.gd, which branch b changes too. */
function landing(): string {
  const f = clean()
  const commit = ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'b']
  git(f.ws.root, ['switch', '-qc', 'b'])
  f.write('game/a.gd', 'extends Node3D\n')
  git(f.ws.root, commit)
  git(f.ws.root, ['switch', '-q', '-'])
  f.write('game/a.gd', 'extends Node2D\n')
  return f.ws.root
}

/** Every refusal and empty reason, each triggered through its interface. */
const messages: Readonly<Record<string, () => string | Promise<string>>> = {
  'changeSet: a folder git does not track': () =>
    refusal(() => changeSet(untracked(), { kind: 'staged' })),
  'changeSet: a ref naming no commit': () =>
    refusal(() => changeSet(clean().ws, { kind: 'since', ref: 'no-such-ref' })),
  'changeSet: git failing': () => {
    const { ws, write } = clean()
    write('broken-index', 'not an index')
    const index = `${ws.root}/broken-index`
    vi.stubEnv('GIT_INDEX_FILE', index)
    return refusal(() => changeSet(ws, { kind: 'staged' }))
  },
  'changeSet: a mark of another repository': () => {
    const ws = clean().ws
    const foreign = { kind: 'mark' as const, head: '0'.repeat(40), digests: {} }
    return refusal(() => changeSet(ws, { kind: 'between', from: foreign, to: mark(ws) }))
  },
  'changeSet: a mark beside a commit': () => {
    const ws = clean().ws
    return refusal(() => changeSet(ws, { kind: 'between', from: 'HEAD', to: mark(ws) }))
  },
  'changeSet: the text a mark keeps only a digest of': () => {
    const f = clean()
    f.write('game/a.gd', 'extends Node2D\n')
    const before = mark(f.ws)
    f.write('game/a.gd', 'extends Node3D\n')
    const set = changeSet(f.ws, { kind: 'between', from: before, to: 'worktree' })
    return refusal(() => set.text('game/a.gd', 'before'))
  },
  'readMark: a mark from before per-path digests': () => refusal(() => readMark({ head: 'abc' })),
  'changeSet: nothing uncommitted': () =>
    changeSet(clean().ws, { kind: 'uncommitted' }).emptyReason ?? '',
  'changeSet: nothing staged': () => changeSet(clean().ws, { kind: 'staged' }).emptyReason ?? '',
  'changeSet: nothing since a ref': () =>
    changeSet(clean().ws, { kind: 'since', ref: 'HEAD' }).emptyReason ?? '',
  'changeSet: nothing between two states': () =>
    changeSet(clean().ws, { kind: 'between', from: 'HEAD', to: 'HEAD' }).emptyReason ?? '',
  'reachOf: a change Godot loads none of': () => {
    const f = clean()
    f.write('docs/a.md', '# A\n')
    const reach = reachOf(f.ws, changeSet(f.ws, { kind: 'uncommitted' }))
    return reach.kind === 'empty' ? reach.reason : ''
  },
  'selectByChange: nothing uncommitted': () =>
    selectByChange(contextOf(clean().ws), { changed: true }, tests)?.reason ?? '',
  'selectByChange: both change flags': () =>
    refusal(() => selectByChange(contextOf(clean().ws), { changed: true, since: 'HEAD' }, tests)),
  'selectBesideNames: names beside a change flag': () =>
    refusal(() =>
      selectBesideNames(
        contextOf(clean().ws),
        { changed: true },
        { given: true, what: 'test files' },
        tests,
      ),
    ),
  'stagedPaths: a folder git does not track': () => refusal(() => stagedPaths(untracked())),
  'assertUntouched: an uncommitted edit to a path the branch changes': () =>
    refusal(() => {
      assertUntouched(landing(), 'The main checkout', 'b')
    }),
  'assertUntouched: a branch sharing no history with HEAD': () => {
    const f = clean()
    const home = git(f.ws.root, ['branch', '--show-current'])
    git(f.ws.root, ['switch', '-q', '--orphan', 'stray'])
    f.write('stray.txt', 'stray\n')
    git(f.ws.root, ['add', '-A'])
    git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'stray'])
    git(f.ws.root, ['switch', '-q', home])
    return refusal(() => {
      assertUntouched(f.ws.root, 'The main checkout', 'stray')
    })
  },
  'onStagedTree: git failing': () => {
    const { ws, write } = clean()
    write('broken-index', 'not an index')
    vi.stubEnv('GIT_INDEX_FILE', `${ws.root}/broken-index`)
    return refusalOf(() => onStagedTree(ws, () => Promise.resolve()))
  },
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

it.each(Object.entries(messages))('%s names its fix', async (_, message) => {
  const text = await message()
  expect(text).not.toBe('')
  expect(text).toMatch(namesFix)
})
