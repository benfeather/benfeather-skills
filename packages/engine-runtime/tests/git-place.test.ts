// gitPlace: the checkout tracking a folder and its copy in the main checkout.
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { gitPlace } from '../src/index.ts'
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

it('a git that names the checkout but answers nothing else places the folder as its own repository', () => {
  const root = realpathSync(plainFolder().root)
  mkdirSync(join(root, '.git'))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const stand = '#!/bin/sh\n[ "$*" = "rev-parse --show-toplevel" ] && pwd && exit 0\nexit 1\n'
  writeFileSync(join(bin, 'git'), stand)
  chmodSync(join(bin, 'git'), 0o755)
  vi.stubEnv('PATH', `${bin}:${ownEnv()['PATH'] ?? ''}`)
  try {
    expect(gitPlace(root)).toEqual({
      gitRoot: root,
      commonDir: join(root, '.git'),
      mainRoot: root,
      isWorktree: false,
    })
  } finally {
    vi.unstubAllEnvs()
  }
})
