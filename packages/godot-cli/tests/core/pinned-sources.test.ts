// Pinned sources: one git tree's files, copied by reflink for Godot in place of the checkout's
// folders, and the passes a run on them keeps apart.
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import type { Context } from '../../src/core/operations.ts'
import { pinnedEnv, pinnedTree } from '../../src/core/pinned-sources.ts'
import { engineProject } from '../../src/engine/godot.ts'
import { earlierPass, keepPass, passKey } from '../../src/verify/passes.ts'
import { defined, useFixtures, withReflinks } from '../support/fixtures.ts'

const setup = useFixtures()

/**
 * A committed fixture, its tree, and a run started on that tree as pinned sources.
 * @returns A committed fixture, its tree, and a run started on that tree as pinned sources.
 */
function committed() {
  const f = setup({
    'project.godot': '[application]\n',
    '.gitignore': 'game/local.tres\n.tmp/\n',
    'icon.svg': '<svg/>\n',
    'icon.svg.import': '[remap]\n',
    'game/a.gd': 'extends Node\n',
    'game/deep/b.gd': 'extends Node\n',
  })
  const tree = git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])
  const onTree: Context = {
    ws: f.ws,
    env: pinnedEnv(tree),
    signal: new AbortController().signal,
    job: new Job(f.ws, 'verify', {}),
  }
  // A run on the tree HEAD holds then, for a test that commits more.
  const onHead = (): Context => ({
    ...onTree,
    env: pinnedEnv(git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])),
    job: new Job(f.ws, 'verify', {}),
  })
  return { f, tree, onTree, onHead }
}

it('a run is pinned by a tree id: none is a run on the checkout, and anything else is refused', () => {
  const tree = 'a'.repeat(40)
  expect(pinnedTree({})).toBeUndefined()
  expect(pinnedTree(pinnedEnv(tree))).toBe(tree)
  expect(() => pinnedTree(pinnedEnv('master'))).toThrow(
    expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
  )
})

it("a pinned project holds the tree's files, and nothing git ignores or never committed", () => {
  const { f, onTree } = committed()
  f.write('game/local.tres', '[gd_resource]\n')
  f.write('game/new.gd', 'extends Node\n')
  const project = engineProject(onTree)
  expect(readFileSync(join(project, 'game/deep/b.gd'), 'utf8')).toBe('extends Node\n')
  expect(existsSync(join(project, 'game/local.tres'))).toBe(false)
  expect(existsSync(join(project, 'game/new.gd'))).toBe(false)
  expect(existsSync(join(project, '.git'))).toBe(false)
})

withReflinks(
  "a pinned project's sources are reflinks: a file Godot rewrites there leaves the checkout's",
  () => {
    const { f, onTree } = committed()
    const project = engineProject(onTree)
    expect(lstatSync(join(project, 'game/deep/b.gd')).isFile()).toBe(true)
    // Godot rewrites an .import file in place, and adds a .uid beside a script: neither reaches it.
    writeFileSync(join(project, 'icon.svg.import'), '[remap]\nvalid=false\n')
    writeFileSync(join(project, 'game/deep/b.gd.uid'), 'uid://b\n')
    writeFileSync(join(project, 'game/a.gd'), 'saved\n')
    expect(git(f.ws.root, ['status', '--porcelain'])).toBe('')
  },
)

it('a tracked symbolic link stays a link in the pinned project, not the file it names', () => {
  const { f, onHead } = committed()
  symlinkSync('a.gd', join(f.ws.root, 'game/alias.gd'))
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Alias'])
  const project = engineProject(onHead())
  expect(readlinkSync(join(project, 'game/alias.gd'))).toBe('a.gd')
})

it('assets Godot imports, committed without their .import files, are refused by path, CSVs too, and none in a hidden or .gdignore folder', () => {
  const { f, onHead } = committed()
  f.write('art/hull.png', 'png')
  f.write('lang/strings.csv', 'keys,en\n')
  f.write('data/loot.csv', 'item,weight\n')
  f.write('data/loot.csv.import', '[remap]\nimporter="keep"\n')
  f.write('tools/.gdignore', '')
  f.write('tools/mock.png', 'png')
  f.write('art/.drafts/hull.png', 'png')
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Art'])
  const run = onHead()
  expect(() => engineProject(run)).toThrow(
    expect.objectContaining({
      code: 'IMPORT_FILE_MISSING',
      details: { files: ['art/hull.png', 'lang/strings.csv'] },
    }),
  )
  // A refused project leaves nothing half-filled in its job.
  expect(existsSync(join(defined(run.job).directory, 'project'))).toBe(false)
})

it('a tracked path holding a tab is copied whole', () => {
  const { f, onHead } = committed()
  f.write('game/tab\tname.gd', 'extends Node\n')
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Tab'])
  const project = engineProject(onHead())
  expect(readFileSync(join(project, 'game/tab\tname.gd'), 'utf8')).toBe('extends Node\n')
})

it("tracked links to what the tree doesn't hold are refused, each by path", () => {
  const { f, onHead } = committed()
  f.write('game/local.tres', '[gd_resource]\n')
  symlinkSync('local.tres', join(f.ws.root, 'game/ignored.tres'))
  symlinkSync('../../outside.gd', join(f.ws.root, 'game/out.gd'))
  symlinkSync(join(f.ws.root, 'game/a.gd'), join(f.ws.root, 'game/absolute.gd'))
  symlinkSync('deep', join(f.ws.root, 'game/folder'))
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Links'])
  expect(() => engineProject(onHead())).toThrow(
    expect.objectContaining({
      code: 'LINK_OUTSIDE_TREE',
      details: {
        links: [
          `game/absolute.gd -> ${join(f.ws.root, 'game/a.gd')}`,
          'game/ignored.tres -> local.tres',
          'game/out.gd -> ../../outside.gd',
        ],
      },
    }),
  )
})

it('tracked links resolve through the tree, its folders and its other links, as the filesystem would', () => {
  const { f, onHead } = committed()
  const link = (target: string, path: string) => {
    symlinkSync(target, join(f.ws.root, path))
  }
  link('missing/../a.gd', 'game/dangling.gd')
  link('deep/', 'game/folder')
  link('folder/b.gd', 'game/through.gd')
  link('..', 'game/up')
  link('up/../../outside.gd', 'game/escape.gd')
  link('loop-b', 'game/loop-a')
  link('loop-a', 'game/loop-b')
  link('a.gd/x', 'game/under-file.gd')
  link('a.gd', 'game/file-link')
  link('file-link/x', 'game/past-file.gd')
  link('game/a.gd', 'top.gd')
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Links'])
  expect(() => engineProject(onHead())).toThrow(
    expect.objectContaining({
      code: 'LINK_OUTSIDE_TREE',
      details: {
        links: [
          'game/dangling.gd -> missing/../a.gd',
          'game/escape.gd -> up/../../outside.gd',
          'game/loop-a -> loop-b',
          'game/loop-b -> loop-a',
          'game/past-file.gd -> file-link/x',
          'game/under-file.gd -> a.gd/x',
        ],
      },
    }),
  )
})

it('a tracked link to a tracked folder is placed', () => {
  const { f, onHead } = committed()
  symlinkSync('deep/', join(f.ws.root, 'game/folder'))
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Folder link'])
  const project = engineProject(onHead())
  expect(readFileSync(join(project, 'game/folder/b.gd'), 'utf8')).toBe('extends Node\n')
})

it('an LFS file is the asset the checkout holds, not the pointer git stores for it', () => {
  const { f, onHead } = committed()
  const root = f.ws.root
  // Git LFS as git sees it: a filter that stores a pointer for the asset in the checkout. Under a
  // name of its own, since a machine's git-lfs settings would run the real one for `filter=lfs`.
  git(root, ['config', 'filter.pointer.clean', 'cat >/dev/null; echo pointer'])
  git(root, ['config', 'filter.pointer.smudge', 'cat'])
  f.write('.gitattributes', '*.bin filter=pointer -text\n')
  f.write('game/texture.bin', 'the asset itself\n')
  git(root, ['add', '-A'])
  git(root, ['commit', '-qm', 'Texture'])
  expect(git(root, ['cat-file', '-p', 'HEAD:game/texture.bin'])).toBe('pointer')
  expect(git(root, ['status', '--porcelain'])).toBe('')
  const project = engineProject(onHead())
  expect(readFileSync(join(project, 'game/texture.bin'), 'utf8')).toBe('the asset itself\n')
})

it('a pass is kept apart by what Godot saw: the pinned tree, or the checkout with what git ignores', () => {
  const { f, onTree } = committed()
  const onCheckout: Context = { ...onTree, env: {} }
  f.write('game/local.tres', '[gd_resource]\n')
  // A pass the checkout's folders gave, the ignored file among them, is none for the tree alone.
  const live = defined(passKey(onCheckout, 'verify', null))
  expect(keepPass(onCheckout, live)).toBe(true)
  const key = defined(passKey(onTree, 'verify', null))
  expect(key.tree).toBe(live.tree)
  expect(earlierPass(f.ws, [key])).toBeUndefined()
  expect(keepPass(onTree, key)).toBe(true)
  expect(earlierPass(f.ws, [key])).toBeDefined()
})

it('a pinned run on a checkout whose files make another tree is refused', () => {
  const { f, onTree } = committed()
  f.write('game/new.gd', 'extends Node\n')
  expect(() => passKey(onTree, 'verify', null)).toThrow(
    expect.objectContaining({ code: 'PINNED_TREE_MISMATCH' }),
  )
})
