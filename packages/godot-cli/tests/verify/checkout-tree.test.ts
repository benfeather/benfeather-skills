// The staged tree's checkout costs what a checkout's does: LFS content by reflink, no rehashing.
import { createHash } from 'node:crypto'
import { chmodSync, lstatSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { cleanEnv, git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { held, seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()
const lfs = Bun.which('git-lfs') !== null
const past = new Date('2001-02-03T04:05:06Z')

/** A fixture whose `*.png` files Git LFS stores, with `files` staged through it. */
function lfsFixture(files: Readonly<Record<string, string>>) {
  const f = fixture()
  for (const [key, value] of [
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
    ['filter.lfs.required', 'true'],
  ] as const)
    git(f.ws.root, ['config', key, value])
  f.write('.gitattributes', '*.png filter=lfs diff=lfs merge=lfs -text\n')
  for (const [path, text] of Object.entries(files)) f.write(path, text)
  git(f.ws.root, ['add', '.gitattributes', ...Object.keys(files)])
  return f
}

/** What `git diff` in a tree finds unstaged, and its trace, which names each filter it starts. */
function diffTrace(root: string): Readonly<{ changes: string; trace: string }> {
  const proc = Bun.spawnSync(['git', 'diff', '--name-only'], {
    cwd: root,
    env: { ...cleanEnv(), GIT_TRACE: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { changes: proc.stdout.toString().trim(), trace: proc.stderr.toString() }
}

it.skipIf(!lfs)('LFS files come out smudged, keeping their mode', async () => {
  const f = lfsFixture({ 'a.png': 'png bytes', 'tool.png': 'tool bytes' })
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
  'an unchanged LFS file keeps the checkout time, and git does not clean it again',
  async () => {
    const f = lfsFixture({ 'a.png': 'png bytes', 'b.png': 'other bytes' })
    utimesSync(join(f.ws.root, 'a.png'), past, past)
    git(f.ws.root, ['update-index', '-q', '--refresh'])
    // A staged file the checkout has since edited is written fresh, so Git may check it again.
    f.write('b.png', 'unstaged bytes')
    const { diff, mtime } = await seen(f.ws, (tree) => ({
      diff: diffTrace(tree.root),
      mtime: lstatSync(join(tree.root, 'a.png')).mtime.getTime(),
    }))
    const unchanged = createHash('sha256').update('png bytes').digest('hex')
    expect(mtime).toBe(past.getTime())
    expect(diff.changes).toBe('')
    expect(diff.trace).not.toContain(unchanged)
  },
)

it('unchanged files keep the checkout times; changed and assumed-unchanged ones do not', async () => {
  const f = fixture({ 'same.md': '# Same\n', 'edited.md': '# Edited\n', 'assumed.md': '# A\n' })
  f.write('edited.md', '# Edited, staged\n')
  f.write('assumed.md', '# Assumed, staged\n')
  git(f.ws.root, ['add', 'edited.md', 'assumed.md'])
  f.write('edited.md', '# Edited, unstaged\n')
  f.write('assumed.md', '# Assumed, unstaged\n')
  const paths = ['same.md', 'edited.md', 'assumed.md']
  for (const path of paths) utimesSync(join(f.ws.root, path), past, past)
  git(f.ws.root, ['update-index', '-q', '--refresh'])
  git(f.ws.root, ['update-index', '--assume-unchanged', 'assumed.md'])
  const seenTree = await seen(f.ws, (tree) => ({
    kept: paths.map((path) => lstatSync(join(tree.root, path)).mtime.getTime() === past.getTime()),
    texts: paths.map((path) => held(tree, path)),
    changes: diffTrace(tree.root).changes,
  }))
  expect(seenTree).toEqual({
    kept: [true, false, false],
    texts: ['# Same\n', '# Edited, staged\n', '# Assumed, staged\n'],
    changes: '',
  })
})
