// The staged tree's checkout costs what a checkout's does: LFS content by reflink, no rehashing.
import { createHash } from 'node:crypto'
import { chmodSync, lstatSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanEnv, git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { lfsFixture } from '../support/lfs-fixture.ts'
import { held, seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()
const lfs = Bun.which('git-lfs') !== null

/**
 * What `git diff` in a tree finds unstaged, and its trace, which names each filter it starts.
 * @param root - The root folder.
 * @returns What `git diff` in a tree finds unstaged, and its trace, which names each filter it
 *   starts.
 */
function diffTrace(root: string): Readonly<{ changes: string; trace: string }> {
  const proc = Bun.spawnSync(['git', 'diff', '--name-only'], {
    cwd: root,
    env: { ...cleanEnv(), GIT_TRACE: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const trace = proc.stderr.toString()
  if (proc.exitCode !== 0) throw new Error(`git diff exited ${proc.exitCode}: ${trace}`)
  return { changes: proc.stdout.toString().trim(), trace }
}

/**
 * An LFS fixture whose `a.png` a rot13 extension, set only in the checkout's own config, reworks:
 * its pointer names the extension, and only that config can smudge it.
 * @returns An LFS fixture whose `a.png` a rot13 extension, set only in the checkout's own config,
 *   reworks.
 */
function rotFixture(): ReturnType<typeof fixture> {
  const f = fixture()
  for (const [key, value] of [
    ['lfs.extension.rot.clean', 'tr a-z n-za-m'],
    ['lfs.extension.rot.smudge', 'tr a-z n-za-m'],
    ['lfs.extension.rot.priority', '0'],
  ] as const)
    git(f.ws.root, ['config', '--local', key, value])
  return lfsFixture(() => f, { 'a.png': 'png bytes\n' })
}

it.skipIf(!lfs)('LFS files come out smudged, keeping their mode', async () => {
  const f = lfsFixture(fixture, { 'a.png': 'png bytes', 'tool.png': 'tool bytes' })
  chmodSync(join(f.ws.root, 'tool.png'), 0o755)
  git(f.ws.root, ['add', 'tool.png'])
  expect(git(f.ws.root, ['cat-file', '-p', ':a.png'])).toContain('git-lfs')
  const facts = await seen(f.ws, (tree) => ({
    a: held(tree, 'a.png'),
    tool: held(tree, 'tool.png'),
    executable: (lstatSync(join(tree.root, 'tool.png')).mode & 0o111) !== 0,
  }))
  expect(facts).toEqual({ a: 'png bytes', tool: 'tool bytes', executable: true })
  rmSync(join(f.ws.root, '.git/lfs/objects'), { recursive: true })
  await expect(seen(f.ws, () => null)).rejects.toThrow(
    /git checkout-index .*says .*(smudge|download).*git lfs fetch/su,
  )
})

it.skipIf(!lfs)(
  'git in the tree sees placed LFS files unchanged without cleaning them',
  async () => {
    const f = lfsFixture(fixture, { 'a.png': 'png bytes' })
    const diff = await seen(f.ws, (tree) => {
      // A file placed in the index's own timestamp tick is racily clean, so Git rereads it; the
      // gate's git calls come later, which stepping the index's time on models.
      const later = new Date(Date.now() + 2000)
      utimesSync(join(tree.root, '.git/index'), later, later)
      return diffTrace(tree.root)
    })
    const placed = createHash('sha256').update('png bytes').digest('hex')
    expect(diff.changes).toBe('')
    expect(diff.trace).not.toContain(placed)
  },
)

it.skipIf(!lfs)(
  "an LFS extension the checkout's own config names smudges in the tree",
  async () => {
    const staged = rotFixture()
    expect(git(staged.ws.root, ['cat-file', '-p', ':a.png'])).toContain('ext-0-rot')
    expect(await seen(staged.ws, (tree) => held(tree, 'a.png'))).toBe('png bytes\n')
  },
)

it.skipIf(!lfs)(
  'an added LFS object of the right size but wrong bytes fails the build',
  async () => {
    const f = lfsFixture(fixture, { 'a.png': 'png bytes' })
    const oid = createHash('sha256').update('png bytes').digest('hex')
    const object = join(f.ws.root, '.git/lfs/objects', oid.slice(0, 2), oid.slice(2, 4), oid)
    chmodSync(object, 0o644)
    writeFileSync(object, 'png bytez')
    const failing = seen(f.ws, () => null)
    await expect(failing).rejects.toMatchObject({ code: 'LFS_OBJECT_CORRUPT' })
    await expect(failing).rejects.toThrow(/a\.png.*git lfs fsck/su)
  },
)

it.skipIf(!lfs)('the tree links no checkout LFS object, so none changes its ctime', async () => {
  const staged = rotFixture()
  staged.write('b.png', 'plain bytes')
  git(staged.ws.root, ['add', 'b.png'])
  const store = join(staged.ws.root, '.git/lfs/objects')
  const objects = readdirSync(store, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
  const stats = (): readonly (readonly [bigint, bigint])[] =>
    objects.map((object) => {
      const { ctimeNs, nlink } = lstatSync(object, { bigint: true })
      return [ctimeNs, nlink] as const
    })
  const before = stats()
  expect(objects).toHaveLength(2)
  expect(await seen(staged.ws, stats)).toEqual(before)
  expect(stats()).toEqual(before)
})

it.skipIf(!lfs)(
  "an LFS object HEAD records is placed unhashed; one whose size isn't the pointer's is refused",
  async () => {
    const f = lfsFixture(fixture, { 'a.png': 'png bytes' })
    git(f.ws.root, ['commit', '-qm', 'art'])
    expect(await seen(f.ws, (tree) => held(tree, 'a.png'))).toBe('png bytes')
    const oid = createHash('sha256').update('png bytes').digest('hex')
    writeFileSync(
      join(f.ws.root, '.git/lfs/objects', oid.slice(0, 2), oid.slice(2, 4), oid),
      'other bytes, longer',
    )
    await expect(seen(f.ws, () => null)).rejects.toThrow(/git checkout-index/u)
  },
)

it.skipIf(!lfs)('a file LFS would own but git holds whole comes out as git holds it', async () => {
  const f = lfsFixture(fixture, {})
  // One past the size LFS reads as a pointer, and one under it that isn't one.
  const whole = { 'big.png': 'x'.repeat(4096), 'small.png': 'small bytes\n' }
  for (const [path, text] of Object.entries(whole)) f.write(path, text)
  git(f.ws.root, [
    '-c',
    'filter.lfs.process=',
    '-c',
    'filter.lfs.clean=cat',
    '-c',
    'filter.lfs.required=false',
    'add',
    ...Object.keys(whole),
  ])
  expect(
    await seen(f.ws, (tree) => ({ big: held(tree, 'big.png'), small: held(tree, 'small.png') })),
  ).toEqual({ big: whole['big.png'], small: whole['small.png'] })
})
