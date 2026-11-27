// The staged gate's tree: a checkout of what the commit records, built apart from the working tree.
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { changeSet, git, ToolError, type Workspace } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { onStagedTree } from '../../src/verify/staged-tree.ts'
import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { namesFix, refusalOf } from '../support/refusals.ts'

const fixture = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

const good = '# Fixture\n\nSee [the notes](notes.md).\n'
const bad = '# Fixture\n\nSee [the notes](missing.md).\n'

/** The commit hook's gate on README.md staged as one text with the other left unstaged. */
async function gate(staged: string, unstaged: string) {
  const f = fixture({
    'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none' }),
    'notes.md': '# Notes\n',
  })
  f.write('README.md', staged)
  git(f.ws.root, ['add', 'README.md'])
  f.write('README.md', unstaged)
  const result = await inProcess(f.ws.root, 'verify', { staged: true }, process.env)
  return { result, after: readFileSync(join(f.ws.root, 'README.md'), 'utf8') }
}

/** What a path holds in a tree: its text, its link's target, or null when it is absent. */
function held(tree: Workspace, path: string): string | null {
  const full = join(tree.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat === undefined) return null
  if (stat.isSymbolicLink()) return `-> ${readlinkSync(full)}`
  return stat.isDirectory() ? 'dir' : readFileSync(full, 'utf8')
}

/** The staged gate's tree as `look` sees it, from inside the run. */
const seen = <T>(ws: Workspace, look: (tree: Workspace) => T) =>
  onStagedTree(ws, (tree) => Promise.resolve(look(tree)))

it('the commit hook judges the staged text, not an unstaged edit, and keeps the edit', async () => {
  const { result, after } = await gate(good, bad)
  expect(result.ok).toBe(true)
  expect(after).toBe(bad)
})

it('an unstaged fix does not pass a bad staged change, naming the checkout path', async () => {
  const { result, after } = await gate(bad, good)
  expect(result.ok).toBe(false)
  const text = JSON.stringify(result)
  expect(text).toContain('missing.md')
  expect(text).not.toContain('staged-tree')
  expect(after).toBe(good)
})

it('pass recording and reuse leave the real index and object store unchanged', async () => {
  const f = fixture({
    'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none' }),
  })
  f.write('README.md', '# Staged\n')
  git(f.ws.root, ['add', 'README.md'])
  const index = join(f.ws.root, '.git/index')
  const before = readFileSync(index)
  const objects = join(f.ws.root, '.git/objects')
  const stored = () => readdirSync(objects, { recursive: true }).toSorted()
  const initial = stored()
  const verify = () => inProcess(f.ws.root, 'verify', { staged: true, noGodot: true }, process.env)
  const first = await verify()
  expect(first).toMatchObject({ ok: true, error: null })
  expect(await verify()).toMatchObject({ ok: true, data: { reused: { job: first.jobId } } })
  expect(readFileSync(index)).toEqual(before)
  expect(stored()).toEqual(initial)
})

it('branch and config changes in the gate stay in its private repository', async () => {
  const f = fixture()
  const config = join(f.ws.root, '.git/config')
  const before = readFileSync(config)
  await seen(f.ws, (tree) => {
    git(tree.root, ['config', '--local', 'test.gate', 'private'])
    git(tree.root, ['branch', 'gate-private'])
    expect(git(tree.root, ['branch', '--list', 'gate-private'])).toContain('gate-private')
  })
  expect(git(f.ws.root, ['branch', '--list', 'gate-private'])).toBe('')
  expect(readFileSync(config)).toEqual(before)
})

it('the tree holds what is staged: not unstaged edits, untracked or ignored files', async () => {
  const f = fixture({ 'a.md': '# A\n' })
  f.write('a.md', '# A staged\n')
  git(f.ws.root, ['add', 'a.md'])
  f.write('a.md', '# A unstaged\n')
  f.write('untracked.gd', 'extends Node\n')
  f.write('.tmp/scratch.md', '# Ignored\n')
  const paths = ['a.md', 'untracked.gd', '.tmp/scratch.md']
  expect(await seen(f.ws, (tree) => paths.map((path) => held(tree, path)))).toEqual([
    '# A staged\n',
    null,
    null,
  ])
  expect(f.changes().toSorted()).toEqual(['MM a.md', '?? untracked.gd'].toSorted())
})

it("a partial commit's tree is the hook's index, and the checkout's index stays as it was", async () => {
  const f = fixture({ 'a.md': '# A\n', 'b.md': '# B\n' })
  f.write('b.md', '# B staged\n')
  git(f.ws.root, ['add', 'b.md'])
  f.write('a.md', '# A committed\n')
  const index = join(f.ws.root, '.git/next-index.lock')
  const env = { ...process.env, GIT_INDEX_FILE: index }
  for (const args of [
    ['read-tree', 'HEAD'],
    ['add', 'a.md'],
  ])
    expect(Bun.spawnSync(['git', ...args], { cwd: f.ws.root, env }).exitCode).toBe(0)
  const before = readFileSync(index)
  vi.stubEnv('GIT_INDEX_FILE', index)
  expect(await seen(f.ws, (tree) => [held(tree, 'a.md'), held(tree, 'b.md')])).toEqual([
    '# A committed\n',
    '# B\n',
  ])
  expect(readFileSync(index)).toEqual(before)
  vi.unstubAllEnvs()
  expect(git(f.ws.root, ['diff', '--cached', '--name-only'])).toBe('b.md')
})

it('the tree leaves out intent-to-add paths, deletions and the old side of a rename', async () => {
  const f = fixture({ 'gone.md': '# Gone\n', 'old.md': '# Moved\n' })
  f.write('later.md', '# Later\n')
  git(f.ws.root, ['add', '--intent-to-add', 'later.md'])
  git(f.ws.root, ['rm', '-q', 'gone.md'])
  git(f.ws.root, ['mv', 'old.md', 'new.md'])
  const paths = ['later.md', 'gone.md', 'old.md', 'new.md']
  expect(await seen(f.ws, (tree) => paths.map((path) => held(tree, path)))).toEqual([
    null,
    null,
    null,
    '# Moved\n',
  ])
})

it('the tree keeps modes, symlinks and binary files as staged', async () => {
  const f = fixture({ 'run.sh': '#!/bin/sh\n' })
  chmodSync(join(f.ws.root, 'run.sh'), 0o755)
  symlinkSync('run.sh', join(f.ws.root, 'link'))
  const bytes = Buffer.from([0, 255, 1, 254, 10, 13])
  writeFileSync(join(f.ws.root, 'blob.bin'), bytes)
  git(f.ws.root, ['add', 'run.sh', 'link', 'blob.bin'])
  const facts = await seen(f.ws, (tree) => ({
    executable: (lstatSync(join(tree.root, 'run.sh')).mode & 0o111) !== 0,
    link: held(tree, 'link'),
    binary: readFileSync(join(tree.root, 'blob.bin')).equals(bytes),
    // The tree's files match its index: nothing differs from what is staged.
    differs: git(tree.root, ['diff', '--name-only']),
  }))
  expect(facts).toEqual({ executable: true, link: '-> run.sh', binary: true, differs: '' })
})

it.skipIf(Bun.which('git-lfs') === null)('LFS files come out smudged, as a checkout', async () => {
  const f = fixture()
  for (const [key, value] of [
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
    ['filter.lfs.required', 'true'],
  ] as const)
    git(f.ws.root, ['config', key, value])
  f.write('.gitattributes', '*.png filter=lfs diff=lfs merge=lfs -text\n')
  f.write('a.png', 'png bytes')
  git(f.ws.root, ['add', '.gitattributes', 'a.png'])
  expect(git(f.ws.root, ['cat-file', '-p', ':a.png'])).toContain('git-lfs')
  expect(await seen(f.ws, (tree) => held(tree, 'a.png'))).toBe('png bytes')
})

it('a submodule gitlink, which has no content in the index, builds as an empty folder', async () => {
  const f = fixture()
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${head},vendor/lib`])
  expect(await seen(f.ws, (tree) => [held(tree, 'vendor/lib'), held(tree, 'README.md')])).toEqual([
    'dir',
    '# Fixture\n',
  ])
})

it('populates an initialised submodule at the staged gitlink with recursive checkout configured', async () => {
  const f = fixture()
  const lib = fixture({ 'lib.txt': 'pinned' })
  git(f.ws.root, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    lib.ws.root,
    'vendor/lib',
  ])
  git(f.ws.root, ['config', 'submodule.recurse', 'true'])
  const original = join(f.ws.root, 'vendor/lib')
  const pinned = git(original, ['rev-parse', 'HEAD'])
  f.write('vendor/lib/lib.txt', 'live edit')
  git(original, ['add', 'lib.txt'])
  const facts = await seen(f.ws, (tree) => ({
    file: held(tree, 'vendor/lib/lib.txt'),
    head: git(join(tree.root, 'vendor/lib'), ['rev-parse', 'HEAD']),
    changed: git(tree.root, ['diff', '--name-only']),
  }))
  expect(facts).toEqual({ file: 'pinned', head: pinned, changed: '' })
  expect(readFileSync(join(original, 'lib.txt'), 'utf8')).toBe('live edit')
})

it('names the submodule and how to restore a pinned commit missing from its local object store', async () => {
  const f = fixture()
  const lib = fixture()
  git(f.ws.root, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    lib.ws.root,
    'vendor/lib',
  ])
  const unknown = '1'.repeat(40)
  git(f.ws.root, ['update-index', '--cacheinfo', `160000,${unknown},vendor/lib`])
  await expect(seen(f.ws, () => null)).rejects.toMatchObject({
    code: 'GIT_FAILED',
    message: expect.stringMatching(/git rev-parse .*says .*vendor\/lib/su),
  })
  await expect(seen(f.ws, () => null)).rejects.toThrow(/git submodule update/u)
})

it('an edit to the working tree during the gate stays, and the gate writes none there', async () => {
  const f = fixture({ 'a.md': '# A\n' })
  f.write('a.md', '# A staged\n')
  git(f.ws.root, ['add', 'a.md'])
  await onStagedTree(f.ws, (tree) => {
    f.write('a.md', '# Saved during the gate\n')
    writeFileSync(join(tree.root, 'a.md'), '# Written by a step\n')
    writeFileSync(join(tree.root, 'new.md'), '# New from a step\n')
    return Promise.resolve()
  })
  expect(readFileSync(join(f.ws.root, 'a.md'), 'utf8')).toBe('# Saved during the gate\n')
  expect(existsSync(join(f.ws.root, 'new.md'))).toBe(false)
  expect(git(f.ws.root, ['diff', '--cached', '--name-only'])).toBe('a.md')
})

it("the tree goes when the gate ends, failed or not, and a killed gate's at the next", async () => {
  const f = fixture()
  const base = join(f.ws.state, 'staged-tree')
  const left = join(base, '999999999-1-dead')
  mkdirSync(join(left, 'game'), { recursive: true })
  writeFileSync(`${left}.index`, '')
  const roots: string[] = []
  await onStagedTree(f.ws, (tree) => Promise.resolve(roots.push(tree.root)))
  const failing = onStagedTree(f.ws, (tree) => {
    roots.push(tree.root)
    return Promise.reject(new Error('step failed'))
  })
  await expect(failing).rejects.toThrow('step failed')
  expect(roots.map((root) => existsSync(root))).toEqual([false, false])
  expect(readdirSync(base)).toEqual([])
})

it("the result and errors name the checkout's paths, not the tree's", async () => {
  const f = fixture()
  const named = await seen(f.ws, (tree) => ({ file: join(tree.root, 'a.gd'), list: [tree.root] }))
  expect(named).toEqual({ file: join(f.ws.root, 'a.gd'), list: [f.ws.root] })
  const failing = onStagedTree(f.ws, (tree) =>
    Promise.reject(
      new ToolError('STEP_FAILED', `${tree.root}/a.gd:1: error`, { at: `${tree.root}/a.gd` }),
    ),
  )
  await expect(failing).rejects.toMatchObject({
    code: 'STEP_FAILED',
    message: `${f.ws.root}/a.gd:1: error`,
    details: { at: `${f.ws.root}/a.gd` },
  })
})

it("an unmerged path fails the build naming git's error and the fix", async () => {
  const f = fixture({ 'a.md': '# A\n' })
  const blob = git(f.ws.root, ['rev-parse', ':a.md'])
  const stages = [1, 2, 3].map((stage) => `100644 ${blob} ${String(stage)}\ta.md`).join('\n')
  git(f.ws.root, ['rm', '-q', '--cached', 'a.md'])
  const index = Bun.spawnSync(['git', 'update-index', '--index-info'], {
    cwd: f.ws.root,
    stdin: Buffer.from(`${stages}\n`),
  })
  expect(index.exitCode).toBe(0)
  const failing = seen(f.ws, () => null)
  await expect(failing).rejects.toMatchObject({ code: 'GIT_FAILED' })
  await expect(failing).rejects.toThrow(/git write-tree says .*a\.md.*git add/su)
  expect(readFileSync(join(f.ws.root, 'a.md'), 'utf8')).toBe('# A\n')
})

it("an index git can't read fails the build naming git's error and the fix", async () => {
  const f = fixture()
  f.write('broken-index', 'not an index')
  vi.stubEnv('GIT_INDEX_FILE', join(f.ws.root, 'broken-index'))
  const text = await refusalOf(() => seen(f.ws, () => null))
  expect(text).toContain('git write-tree says')
  expect(text).toMatch(namesFix)
})

it('the tree reads as the same merge, with the checkout’s MERGE_HEAD', async () => {
  const f = fixture()
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${head}\n`)
  expect(await seen(f.ws, (tree) => changeSet(tree, { kind: 'staged' }).merging)).toEqual([head])
})

it("the tree's import cache is seeded from the checkout's, and its packages copied", async () => {
  const f = fixture({ 'tools/pkg/index.ts': 'export {}\n' })
  f.write('.godot/imported/a.png-1.ctex', 'texture')
  f.write('.godot/uid_cache.bin', 'uids')
  f.write('.godot/editor/state.cfg', 'editor')
  f.write('node_modules/left-pad/index.js', 'pad')
  f.write('node_modules/@scope/dep/index.js', 'dep')
  symlinkSync('../tools/pkg', join(f.ws.root, 'node_modules/pkg'))
  const facts = await seen(f.ws, (tree) => ({
    imported: held(tree, '.godot/imported/a.png-1.ctex'),
    uids: held(tree, '.godot/uid_cache.bin'),
    editor: held(tree, '.godot/editor/state.cfg'),
    package: readFileSync(join(tree.root, 'node_modules/left-pad/index.js'), 'utf8'),
    scoped: readFileSync(join(tree.root, 'node_modules/@scope/dep/index.js'), 'utf8'),
    workspace: realpathSync(join(tree.root, 'node_modules/pkg')) === join(tree.root, 'tools/pkg'),
  }))
  expect(facts).toEqual({
    imported: 'texture',
    uids: 'uids',
    editor: null,
    package: 'pad',
    scoped: 'dep',
    workspace: true,
  })
})

it('a tool creating or rewriting files in copied dependencies cannot touch the checkout', async () => {
  const f = fixture()
  const path = 'node_modules/.vite-temp/config.mjs'
  f.write(path, 'original')
  await seen(f.ws, (tree) => {
    writeFileSync(join(tree.root, path), 'rewritten')
    writeFileSync(join(tree.root, 'node_modules/.vite-temp/new.mjs'), 'created')
  })
  expect(readFileSync(join(f.ws.root, path), 'utf8')).toBe('original')
  expect(existsSync(join(f.ws.root, 'node_modules/.vite-temp/new.mjs'))).toBe(false)
})

it('refuses a staged cache symlink before writing through it', async () => {
  const f = fixture()
  const outside = fixture()
  symlinkSync(join(outside.ws.root, '.godot'), join(f.ws.root, '.godot/imported'))
  git(f.ws.root, ['add', '.godot/imported'])
  // The real cache now has a directory where the snapshot still has an escaping link.
  rmSync(join(f.ws.root, '.godot/imported'))
  f.write('.godot/imported/texture.ctex', 'cached artifact')
  await expect(seen(f.ws, () => null)).rejects.toMatchObject({
    code: 'PATH_OUTSIDE_WORKSPACE',
    details: { path: '.godot/imported' },
  })
  expect(readdirSync(join(outside.ws.root, '.godot'))).toEqual([])
})

it('follows chained symlinks before resolving parent components and refuses a dangling escape', async () => {
  const f = fixture()
  symlinkSync('.', join(f.ws.root, 'parent'))
  symlinkSync('parent/../absent', join(f.ws.root, 'escape'))
  git(f.ws.root, ['add', 'parent', 'escape'])
  await expect(seen(f.ws, () => null)).rejects.toMatchObject({
    code: 'PATH_OUTSIDE_WORKSPACE',
    details: { path: 'escape' },
  })
})

it('staged path selection keeps using the snapshot if the hook index changes during a gate', async () => {
  const f = fixture({ 'a.md': '# A\n', 'b.md': '# B\n' })
  f.write('a.md', '# Staged A\n')
  f.write('b.md', '# Changed B\n')
  const index = join(f.ws.root, '.git/hook-index')
  const hookGit = (...args: string[]) =>
    Bun.spawnSync(['git', ...args], {
      cwd: f.ws.root,
      env: { ...process.env, GIT_INDEX_FILE: index },
    }).exitCode
  expect(hookGit('read-tree', 'HEAD')).toBe(0)
  expect(hookGit('add', 'a.md')).toBe(0)
  vi.stubEnv('GIT_INDEX_FILE', index)
  const selected = await seen(f.ws, (tree) => {
    expect(hookGit('add', 'b.md')).toBe(0)
    return changeSet(tree, { kind: 'staged' }).paths.map(({ path }) => path)
  })
  expect(selected).toEqual(['a.md'])
})
