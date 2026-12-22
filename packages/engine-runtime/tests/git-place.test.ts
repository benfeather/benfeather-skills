// gitPlace: the checkout tracking a folder and its copy in the main checkout.
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { git, gitPlace } from '../src/index.ts'
import { ownEnv } from '../src/own-env.ts'
import { plainFolder, repo } from '../src/testing.ts'

it("a repository's root is its own git root and main copy", () => {
  const root = realpathSync(repo().ws.root)
  expect(gitPlace(root)).toEqual({
    gitRoot: root,
    commonDir: join(root, '.git'),
    mainRoot: root,
    isWorktree: false,
  })
})

it("a subfolder of a repository has the repository's root as its git root", () => {
  const r = repo({ 'game/project.godot': '' })
  const root = realpathSync(r.ws.root)
  expect(gitPlace(join(root, 'game'))).toEqual({
    gitRoot: root,
    commonDir: join(root, '.git'),
    mainRoot: join(root, 'game'),
    isWorktree: false,
  })
})

it("a subfolder of a linked worktree has the worktree as its git root and the main checkout's subfolder as its main copy", () => {
  const r = repo({ 'game/project.godot': '' })
  const root = realpathSync(r.ws.root)
  r.git(['worktree', 'add', '-q', '-b', 'side', '.tmp/side'])
  const side = join(root, '.tmp/side')
  expect(gitPlace(join(side, 'game'))).toEqual({
    gitRoot: side,
    commonDir: join(root, '.git'),
    mainRoot: join(root, 'game'),
    isWorktree: true,
  })
})

it('a folder with no git, or one its repository ignores, has no git root and is its own main copy', () => {
  const plain = realpathSync(plainFolder().root)
  const r = repo({ '.gitignore': 'build/\n', 'build/out.txt': 'out\n' })
  const ignored = join(realpathSync(r.ws.root), 'build')
  for (const root of [plain, ignored])
    expect(gitPlace(root)).toMatchObject({ gitRoot: null, mainRoot: root, isWorktree: false })
})

it('a checkout whose git directory is no .git folder has the main checkout git lists for it', () => {
  const root = realpathSync(plainFolder().root)
  const store = join(root, 'store')
  const work = join(root, 'work')
  git(root, ['init', '--quiet', `--separate-git-dir=${store}`, work])
  const listed = git(work, ['worktree', 'list', '--porcelain']).split('\n')[0]
  const { gitRoot, commonDir, mainRoot } = gitPlace(work)
  expect({ gitRoot, commonDir }).toEqual({ gitRoot: work, commonDir: store })
  expect(`worktree ${mainRoot}`).toBe(listed)
})

it('a git that lists no checkouts places the folder as its own repository', () => {
  const root = realpathSync(plainFolder().root)
  const store = join(root, 'store')
  const bin = join(root, 'bin')
  for (const folder of [store, bin]) mkdirSync(folder)
  const stand = `#!/bin/sh\n[ "$1" = rev-parse ] || exit 1\nprintf '%s\\n' '${root}' '${store}'\n`
  writeFileSync(join(bin, 'git'), stand)
  chmodSync(join(bin, 'git'), 0o755)
  vi.stubEnv('PATH', `${bin}:${ownEnv()['PATH'] ?? ''}`)
  try {
    expect(gitPlace(root)).toEqual({
      gitRoot: root,
      commonDir: store,
      mainRoot: root,
      isWorktree: false,
    })
  } finally {
    vi.unstubAllEnvs()
  }
})
