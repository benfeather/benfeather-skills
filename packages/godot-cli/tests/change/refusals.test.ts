// Every refusal and empty reason a change listing gives names its fix: an agent reading one
// alone knows what to run or do next.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { changeSet, git, mark, readMark, ToolError, type Workspace } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { reachOf } from '../../src/change/reach.ts'
import { selectBesideNames, selectByChange } from '../../src/change/select.ts'
import { targets } from '../../src/change/targets.ts'
import { assertHolds } from '../../src/core/held-commit.ts'
import { assertCommitted } from '../../src/extensions/merge/merge-clean.ts'
import { assertUntouched } from '../../src/extensions/merge/merge-steps.ts'
import { stagedPaths } from '../../src/verify/staged.ts'
import { useFixtures } from '../support/fixtures.ts'
import { editing } from './project.ts'

const make = useFixtures()
const edit = editing(make)

const folders: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const folder = () => {
  const made = mkdtempSync(join(tmpdir(), 'refusals-'))
  folders.push(made)
  return made
}

/** The message a refusal gives; fails the test when the act refuses nothing. */
function refusal(act: () => unknown): string {
  try {
    act()
  } catch (error) {
    if (error instanceof ToolError) return error.message
    throw error
  }
  throw new Error('the act refused nothing')
}

const contextOf = (ws: Workspace) => ({ ws, signal: new AbortController().signal, env: {} })

/** A committed project with nothing changed. */
const clean = () => edit({})

/** A checkout of the project beside a worktree of branch `b`, which changes game/a.gd. */
function landing() {
  const f = edit({ write: { 'game/a.gd': 'extends Node\n' }, git: [['add', '.'], ['commit', '-qm', 'a']] })
  const worktree = join(folder(), 'b')
  git(f.ws.root, ['worktree', 'add', '-q', '-b', 'b', worktree])
  writeFileSync(join(worktree, 'game/a.gd'), 'extends Node3D\n')
  git(worktree, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'b'])
  f.write('game/a.gd', 'extends Node2D\n')
  return { root: f.ws.root, what: 'The main checkout', branch: 'b', worktree }
}

/** Every refusal and empty reason, each triggered through its interface. */
const messages: Readonly<Record<string, () => string>> = {
  'changeSet: a folder git does not track': () =>
    refusal(() => changeSet({ ...clean().ws, root: folder(), hasGit: false }, { kind: 'staged' })),
  'changeSet: a ref naming no commit': () =>
    refusal(() => changeSet(clean().ws, { kind: 'since', ref: 'no-such-ref' })),
  'changeSet: git failing': () => {
    const ws = clean().ws
    const index = join(folder(), 'index')
    writeFileSync(index, 'not an index')
    vi.stubEnv('GIT_INDEX_FILE', index)
    return refusal(() => changeSet(ws, { kind: 'staged' }))
  },
  'changeSet: a mark of another repository': () => {
    const ws = clean().ws
    const foreign = { kind: 'mark' as const, head: '0'.repeat(40), digests: {} }
    return refusal(() => changeSet(ws, { kind: 'between', from: foreign, to: mark(ws) }))
  },
  'changeSet: the text a mark keeps only a digest of': () => {
    const f = edit({ write: { 'game/a.gd': 'extends Node\n' } })
    const before = mark(f.ws)
    f.write('game/a.gd', 'extends Node2D\n')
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
    const ws = edit({ write: { 'docs/a.md': '# A\n' } }).ws
    return reachOf(ws, changeSet(ws, { kind: 'uncommitted' })).reason
  },
  'selectByChange: nothing uncommitted': () =>
    selectByChange(contextOf(clean().ws), { changed: true }, targets.tests)?.reason ?? '',
  'selectByChange: both change flags': () =>
    refusal(() =>
      selectByChange(contextOf(clean().ws), { changed: true, since: 'HEAD' }, targets.tests),
    ),
  'selectBesideNames: names beside a change flag': () =>
    refusal(() =>
      selectBesideNames(
        contextOf(clean().ws),
        { changed: true },
        { given: true, what: 'test files' },
        targets.tests,
      ),
    ),
  'stagedPaths: a folder git does not track': () =>
    refusal(() => stagedPaths({ ...clean().ws, root: folder(), hasGit: false })),
  "assertUntouched: an uncommitted edit to a path the branch changes": () =>
    refusal(() => assertUntouched(landing())),
  'assertCommitted: an untracked file in the worktree': () => {
    const f = clean()
    f.write('stray.txt', 'stray\n')
    return refusal(() => assertCommitted(f.ws.root, false))
  },
  'assertHolds: HEAD moved': () => {
    const ws = clean().ws
    return refusal(() => assertHolds(ws.root, '0'.repeat(40), 'Its gate'))
  },
  'assertHolds: a file the commit lacks': () => {
    const f = clean()
    f.write('stray.txt', 'stray\n')
    return refusal(() => assertHolds(f.ws.root, git(f.ws.root, ['rev-parse', 'HEAD']), 'Its gate'))
  },
}

/**
 * A fix: a flag, a command in backticks, or a clause opening on a verb the agent acts on ("run
 * merge again", "; stage the change with git add first").
 */
const namesFix =
  /--[a-z]|`[^`]+`|(?:^|[.;:]\s+|,\s+(?:then\s+)?|\bor\s+)(?:run|give|name|commit|stage|edit|make|delete|take|compare|fix|change|list|stash|use|add|cut|find)\b/iu

it.each(Object.entries(messages))('%s names its fix', (_, message) => {
  const text = message()
  expect(text).not.toBe('')
  expect(text).toMatch(namesFix)
})
