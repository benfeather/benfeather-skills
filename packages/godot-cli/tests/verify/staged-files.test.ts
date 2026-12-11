import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { held, seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()

it('a submodule gitlink, which has no content in the index, builds as an empty folder', async () => {
  const f = fixture()
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${head},vendor/lib`])
  expect(await seen(f.ws, (tree) => [held(tree, 'vendor/lib'), held(tree, 'README.md')])).toEqual([
    'dir',
    '# Fixture\n',
  ])
})

it('populates an initialised submodule at the staged gitlink', async () => {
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
  const gate = seen(f.ws, () => null)
  await expect(gate).rejects.toMatchObject({ code: 'GIT_FAILED' })
  await expect(gate).rejects.toThrow(/git rev-parse .*says .*git submodule update.*vendor\/lib/su)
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

it("drops the copied godot-cli link whatever it points at, so a rebuild's old store path doesn't fail the gate", async () => {
  const f = fixture()
  const old = fixture()
  f.write('node_modules/left-pad/index.js', 'pad')
  symlinkSync(old.ws.root, join(f.ws.root, 'node_modules/godot-cli'))
  const link = await seen(f.ws, (tree) => existsSync(join(tree.root, 'node_modules/godot-cli')))
  expect(link).toBe(false)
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

it('a submodule replaced by a link to a checkout elsewhere is left as an empty folder', async () => {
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
  rmSync(join(f.ws.root, 'vendor/lib'), { recursive: true, force: true })
  symlinkSync(lib.ws.root, join(f.ws.root, 'vendor/lib'))
  expect(await seen(f.ws, (tree) => held(tree, 'vendor/lib'))).toBe('dir')
})
