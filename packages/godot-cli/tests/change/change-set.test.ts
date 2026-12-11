// The change sets git lists for each source, on real repositories.
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  folderOf,
  plainFolder,
  refusal,
  repo,
  type Repo,
} from '@benfeather-skills/engine-runtime/testing'
import { expect, it, vi } from 'vitest'

import { changeSet, type ChangeSet, type ChangeSource } from '../../src/change/change-set.ts'

/**
 * Each listed path with its difference, and a rename's old path.
 * @param set - The change set.
 * @returns Each listed path with its difference, and a rename's old path.
 */
const listed = (set: ChangeSet) =>
  set.paths.map((change) =>
    change.from === undefined
      ? `${change.difference} ${change.path}`
      : `${change.difference} ${change.from} -> ${change.path}`,
  )

/**
 * A repository whose next state adds, modifies, deletes and renames one path each through git.
 * @returns A repository whose next state adds, modifies, deletes and renames one path each through
 *   git.
 */
function fourKinds(): Repo {
  const r = repo({
    'keep.txt': 'keep\n',
    'edit.txt': 'one\n',
    'gone.txt': 'gone\n',
    'old.txt': 'moved\n',
  })
  r.write('edit.txt', 'two\n')
  r.git(['rm', '-q', 'gone.txt'])
  r.git(['mv', 'old.txt', 'new.txt'])
  r.write('added.txt', 'added\n')
  return r
}

/**
 * Runs `then` each time git resolves `ref` to its commit, as another process moving it would.
 * @param ref - The git reference.
 * @param then - What follows.
 * @returns What it gives.
 */
function afterResolving(ref: string, then: () => void) {
  const spawn = Bun.spawnSync.bind(Bun)
  const resolves = (command: unknown) =>
    Array.isArray(command) && command.includes(`${ref}^{commit}`)
  return vi.spyOn(Bun, 'spawnSync').mockImplementation(
    new Proxy(spawn, {
      apply: (target, self, args: unknown[]): unknown => {
        const result: unknown = Reflect.apply(target, self, args)
        if (resolves(args[0])) then()
        return result
      },
    }),
  )
}

const fourListed = [
  'added added.txt',
  'modified edit.txt',
  'deleted gone.txt',
  'renamed old.txt -> new.txt',
]

it('the uncommitted change lists added, modified, deleted and renamed paths, untracked ones included', () => {
  const r = fourKinds()
  const set = changeSet(r.ws, { kind: 'uncommitted' })
  expect(listed(set).toSorted()).toEqual(fourListed.toSorted())
  expect(set.paths.map((change) => change.path)).toEqual(
    set.paths.map((change) => change.path).toSorted(),
  )
  expect(set.emptyReason).toBeUndefined()
  expect(set.paths.find((change) => change.path === 'added.txt')?.entry).toEqual({ after: 'file' })
  expect(set.paths.find((change) => change.path === 'gone.txt')?.entry).toEqual({ before: 'file' })
})

it('the staged change lists what the index holds, and not the untracked file', () => {
  const r = fourKinds()
  r.git(['add', 'edit.txt'])
  expect(listed(changeSet(r.ws, { kind: 'staged' })).toSorted()).toEqual(
    fourListed.filter((line) => !line.startsWith('added')).toSorted(),
  )
})

it('the staged change reads the index git names in GIT_INDEX_FILE, apart from the checkout’s', () => {
  const r = repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  const index = join(r.ws.root, '.git', 'partial-index')
  r.write('a.txt', 'a2\n')
  r.write('b.txt', 'b2\n')
  r.git(['add', 'b.txt'])
  r.git(['read-tree', 'HEAD'], { GIT_INDEX_FILE: index })
  r.git(['add', 'a.txt'], { GIT_INDEX_FILE: index })
  vi.stubEnv('GIT_INDEX_FILE', index)
  try {
    const set = changeSet(r.ws, { kind: 'staged' })
    expect(listed(set)).toEqual(['modified a.txt'])
    expect(set.text('a.txt', 'after')).toBe('a2\n')
  } finally {
    vi.unstubAllEnvs()
  }
  expect(listed(changeSet(r.ws, { kind: 'staged' }))).toEqual(['modified b.txt'])
})

it('since a ref lists the change from its merge base, not what its branch did after', () => {
  const r = repo({ 'edit.txt': 'one\n', 'gone.txt': 'gone\n', 'old.txt': 'moved\n' })
  const base = r.git(['rev-parse', 'HEAD'])
  r.git(['switch', '-qc', 'feature'])
  r.write('edit.txt', 'two\n')
  r.git(['rm', '-q', 'gone.txt'])
  r.git(['mv', 'old.txt', 'new.txt'])
  r.commit('Feature')
  r.git(['switch', '-q', 'main'])
  r.write('main-only.txt', 'main\n')
  r.commit('Main moves on')
  r.git(['switch', '-q', 'feature'])
  r.write('added.txt', 'added\n')
  const set = changeSet(r.ws, { kind: 'since', ref: 'main' })
  expect(listed(set).toSorted()).toEqual(fourListed.toSorted())
  expect(set.said).toContain(base.slice(0, 7))
  expect(set.text('edit.txt', 'before')).toBe('one\n')
  expect(set.text('edit.txt', 'after')).toBe('two\n')
})

it('since a ref to a branch lists what the branch changed since it left the ref, not what the ref did after', () => {
  const r = repo({ 'branch.txt': 'one\n', 'head.txt': 'one\n', 'both.txt': 'one\n' })
  r.git(['switch', '-qc', 'feature'])
  r.write('branch.txt', 'feature\n')
  r.write('both.txt', 'feature\n')
  r.commit('Feature')
  r.git(['switch', '-q', 'main'])
  r.write('head.txt', 'main\n')
  r.write('both.txt', 'main\n')
  r.commit('Main moves on')
  r.write('worktree.txt', 'uncommitted\n')
  const set = changeSet(r.ws, { kind: 'since', ref: 'HEAD', to: 'feature' })
  expect(listed(set).toSorted()).toEqual(['modified both.txt', 'modified branch.txt'])
  expect(set.text('both.txt', 'before')).toBe('one\n')
  expect(set.text('both.txt', 'after')).toBe('feature\n')
})

it('since a ref to a branch reads the branch once, so a branch moved while it is listed gives one consistent change', () => {
  const r = repo({ 'branch.txt': 'one\n' })
  r.git(['switch', '-qc', 'feature'])
  r.write('branch.txt', 'feature\n')
  r.commit('Feature')
  r.git(['switch', '-q', '--orphan', 'stray'])
  r.write('stray.txt', 'stray\n')
  r.commit('Stray')
  r.git(['switch', '-q', 'main'])
  const moved = afterResolving('feature', () => {
    r.git(['branch', '-qf', 'feature', 'stray'])
  })
  try {
    const set = changeSet(r.ws, { kind: 'since', ref: 'main', to: 'feature' })
    expect(listed(set)).toEqual(['modified branch.txt'])
  } finally {
    moved.mockRestore()
  }
})

it('between two commits lists what the second changed, and between a commit and the working tree adds the rest', () => {
  const r = fourKinds()
  const first = r.git(['rev-parse', 'HEAD'])
  r.remove('added.txt')
  const second = r.commit('Four kinds')
  expect(listed(changeSet(r.ws, { kind: 'between', from: first, to: second })).toSorted()).toEqual(
    fourListed.filter((line) => !line.startsWith('added')).toSorted(),
  )
  r.write('later.txt', 'later\n')
  expect(listed(changeSet(r.ws, { kind: 'between', from: second, to: 'worktree' }))).toEqual([
    'added later.txt',
  ])
  expect(listed(changeSet(r.ws, { kind: 'between', from: 'worktree', to: second }))).toEqual([
    'deleted later.txt',
  ])
})

it('from the working tree back to HEAD, each change runs the other way', () => {
  const r = fourKinds()
  expect(
    listed(changeSet(r.ws, { kind: 'between', from: 'worktree', to: 'HEAD' })).toSorted(),
  ).toEqual(
    [
      'deleted added.txt',
      'modified edit.txt',
      'added gone.txt',
      'renamed new.txt -> old.txt',
    ].toSorted(),
  )
})

it('the working tree beside itself has no change', () => {
  const r = fourKinds()
  expect(changeSet(r.ws, { kind: 'between', from: 'worktree', to: 'worktree' }).paths).toEqual([])
})

it('before the first commit, the uncommitted change and the change since a branch list from what HEAD lacks', () => {
  const r = repo({ 'base.txt': 'base\n' })
  r.git(['branch', 'other'])
  r.git(['checkout', '-q', '--orphan', 'fresh'])
  r.write('first.txt', 'first\n')
  expect(listed(changeSet(r.ws, { kind: 'uncommitted' })).toSorted()).toEqual([
    'added base.txt',
    'added first.txt',
  ])
  expect(listed(changeSet(r.ws, { kind: 'since', ref: 'other' }))).toEqual(['added first.txt'])
})

it('the before side holds deleted and modified paths but not added or renamed-to ones', () => {
  const set = changeSet(fourKinds().ws, { kind: 'uncommitted' })
  expect(['gone.txt', 'edit.txt', 'old.txt', 'keep.txt'].every((p) => set.heldBefore(p))).toBe(true)
  expect(['added.txt', 'new.txt', 'never.txt'].some((p) => set.heldBefore(p))).toBe(false)
  expect(set.text('gone.txt', 'after')).toBeUndefined()
  expect(set.text('added.txt', 'before')).toBeUndefined()
})

it('a merge being committed names the heads it brings in, and none otherwise', () => {
  const r = repo({ 'a.txt': 'a\n' })
  expect(changeSet(r.ws, { kind: 'uncommitted' }).merging).toEqual([])
  r.git(['switch', '-qc', 'other'])
  r.write('b.txt', 'b\n')
  const other = r.commit('Other')
  r.git(['switch', '-q', 'main'])
  r.write('c.txt', 'c\n')
  r.commit('Main')
  r.git(['merge', '--no-commit', '--no-ff', '-q', 'other'])
  const set = changeSet(r.ws, { kind: 'staged' })
  expect(set.merging).toEqual([other])
  expect(listed(set)).toEqual(['added b.txt'])
})

it("a merge committing at once names its heads from git's GITHEAD variables, as pre-merge-commit sees them", () => {
  const r = repo({ 'a.txt': 'a\n' })
  r.git(['switch', '-qc', 'other'])
  r.write('b.txt', 'b\n')
  const other = r.commit('Other')
  r.git(['switch', '-q', 'main'])
  r.git(['merge', '--no-commit', '--no-ff', '-q', 'other'])
  // Git runs pre-merge-commit before it writes MERGE_HEAD, naming each head in GITHEAD_<commit>.
  rmSync(join(r.ws.root, '.git', 'MERGE_HEAD'))
  expect(changeSet(r.ws, { kind: 'staged' }).merging).toEqual([])
  vi.stubEnv(`GITHEAD_${other}`, 'other')
  try {
    expect(changeSet(r.ws, { kind: 'staged' }).merging).toEqual([other])
  } finally {
    vi.unstubAllEnvs()
  }
})

it('an empty set says why and how to get a change, for each source', () => {
  const r = repo()
  const head = r.git(['rev-parse', 'HEAD'])
  const sources: ChangeSource[] = [
    { kind: 'uncommitted' },
    { kind: 'staged' },
    { kind: 'since', ref: 'main' },
    { kind: 'between', from: head, to: 'worktree' },
  ]
  for (const source of sources) {
    const set = changeSet(r.ws, source)
    expect(set.paths).toEqual([])
    expect(set.emptyReason).toMatch(/;/u)
  }
})

it('private execution files never enter a change set, even without a root gitignore', () => {
  const r = repo({ '.gitignore': '' })
  r.write('.tmp/engine-runtime/logs/job.log', 'private output')
  expect(changeSet(r.ws, { kind: 'uncommitted' }).paths).toEqual([])
})

it('a ref naming no commit, a folder with no git and a git failure are refused with their fix', () => {
  const r = repo()
  const ref = refusal(() => changeSet(r.ws, { kind: 'since', ref: 'no-such-branch' }))
  expect(ref.code).toBe('INVALID_ARGUMENT')
  expect(ref.message).toMatch(/no-such-branch.*; give/u)
  const plain = refusal(() => changeSet(plainFolder(), { kind: 'uncommitted' }))
  expect(plain.code).toBe('NOT_A_CHECKOUT')
  expect(plain.message).toMatch(/; run/u)
  const folder = plainFolder()
  const broken = refusal(() => changeSet({ ...folder, gitRoot: folder.root }, { kind: 'staged' }))
  expect(broken.code).toBe('GIT_FAILED')
  expect(broken.message).toMatch(/; fix/u)
})

it("an unpopulated submodule's gitlink is listed against the working tree as the index holds it", () => {
  const r = repo()
  const first = r.git(['rev-parse', 'HEAD'])
  r.write('b.txt', 'b\n')
  const second = r.commit('Second')
  const pin = (commit: string) => {
    r.git(['update-index', '--add', '--cacheinfo', `160000,${commit},lib`])
  }
  pin(first)
  expect(listed(changeSet(r.ws, { kind: 'uncommitted' }))).toEqual(['added lib'])
  r.git(['commit', '-qm', 'Lib'])
  const pinned = r.git(['rev-parse', 'HEAD'])
  pin(second)
  const bump = changeSet(r.ws, { kind: 'uncommitted' })
  expect(bump.paths).toEqual([
    { path: 'lib', difference: 'modified', entry: { before: 'submodule', after: 'submodule' } },
  ])
  r.git(['commit', '-qm', 'Bump'])
  expect(listed(changeSet(r.ws, { kind: 'since', ref: pinned }))).toEqual(['modified lib'])
  expect(listed(changeSet(r.ws, { kind: 'between', from: 'worktree', to: pinned }))).toEqual([
    'modified lib',
  ])
  expect(changeSet(r.ws, { kind: 'uncommitted' }).paths).toEqual([])
})

it('a bumped gitlink is listed even where git config ignores submodules (diff.ignoreSubmodules)', () => {
  const r = repo()
  const first = r.git(['rev-parse', 'HEAD'])
  r.write('b.txt', 'b\n')
  const second = r.commit('Second')
  r.git(['config', 'diff.ignoreSubmodules', 'all'])
  r.git(['update-index', '--add', '--cacheinfo', `160000,${first},lib`])
  r.git(['commit', '-qm', 'Lib'])
  const pinned = r.git(['rev-parse', 'HEAD'])
  r.git(['update-index', '--cacheinfo', `160000,${second},lib`])
  expect(listed(changeSet(r.ws, { kind: 'staged' }))).toEqual(['modified lib'])
  expect(listed(changeSet(r.ws, { kind: 'uncommitted' }))).toEqual(['modified lib'])
  r.git(['commit', '-qm', 'Bump'])
  expect(listed(changeSet(r.ws, { kind: 'since', ref: pinned }))).toEqual(['modified lib'])
})

it('a workspace in a subfolder of its repository lists from its own folder, nothing outside it', () => {
  const r = repo({ 'game/a.gd': 'a\n', 'game/old.gd': 'old\n', 'tools/notes.md': 'n\n' })
  const ws = folderOf(r, 'game')
  const first = r.git(['rev-parse', 'HEAD'])
  r.write('game/a.gd', 'b\n')
  r.write('game/new.gd', 'new\n')
  r.git(['mv', 'game/old.gd', 'game/moved.gd'])
  r.write('tools/notes.md', 'm\n')
  r.write('tools/extra.md', 'e\n')
  const edits = ['modified a.gd', 'renamed old.gd -> moved.gd', 'added new.gd']
  const set = changeSet(ws, { kind: 'uncommitted' })
  expect(listed(set)).toEqual(edits)
  expect([set.text('a.gd', 'before'), set.text('a.gd', 'after')]).toEqual(['a\n', 'b\n'])
  expect([set.heldBefore('old.gd'), set.heldBefore('moved.gd')]).toEqual([true, false])
  expect(listed(changeSet(ws, { kind: 'staged' }))).toEqual(['renamed old.gd -> moved.gd'])
  r.commit('Edit')
  expect(listed(changeSet(ws, { kind: 'since', ref: first }))).toEqual(edits)
  expect(listed(changeSet(ws, { kind: 'between', from: first, to: 'HEAD' }))).toEqual(edits)
})

it('a folder its repository ignores is no checkout, so its change is refused', () => {
  const r = repo({ '.gitignore': 'build/\n' })
  r.write('build/out.txt', 'out\n')
  const ws = folderOf(r, 'build')
  expect(refusal(() => changeSet(ws, { kind: 'uncommitted' })).code).toBe('NOT_A_CHECKOUT')
})
