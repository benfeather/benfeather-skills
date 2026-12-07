import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { git, inCommitHook } from '../src/git.ts'
import { files, privatePath } from '../src/index.ts'
import { plainFolder, refusal, repo } from '../src/testing.ts'

afterEach(() => {
  vi.unstubAllEnvs()
})

it("a path in git's folder, a cache, a tool's state or a dependency store is private", () => {
  expect(privatePath('node_modules/pkg/index.js')).toBe(true)
  expect(privatePath('game/.godot/imported/a.ctex')).toBe(true)
  expect(privatePath('game/scenes/main.tscn')).toBe(false)
})

it("a folder git doesn't track lists every file below it but its private ones", () => {
  const ws = plainFolder()
  for (const path of ['a.txt', 'src/b.ts', '.tmp/state.json', 'src/node_modules/c.js']) {
    mkdirSync(join(ws.root, path, '..'), { recursive: true })
    writeFileSync(join(ws.root, path), '')
  }
  expect(files(ws)).toEqual(['a.txt', 'src/b.ts'])
  expect(files(ws, ['src/'])).toEqual(['src/b.ts'])
})

it('a repository lists its tracked and untracked files, not its ignored, private or deleted ones', () => {
  const r = repo({ '.gitignore': 'ignored.txt\n', 'kept.txt': '', 'gone.txt': '' })
  r.write('new.txt', '')
  r.write('ignored.txt', '')
  r.remove('gone.txt')
  expect(files(r.ws)).toEqual(['.gitignore', 'kept.txt', 'new.txt'])
})

it('git fails GIT_FAILED with its error; the fixtures fail as loudly', () => {
  const r = repo()
  expect(refusal(() => git(r.ws.root, ['no-such-command']))).toMatchObject({ code: 'GIT_FAILED' })
  expect(() => r.git(['no-such-command'])).toThrow(/git no-such-command/u)
  expect(() => refusal(() => undefined)).toThrow('nothing was refused')
  expect(() =>
    refusal(() => {
      throw new Error('not a refusal')
    }),
  ).toThrow('not a refusal')
})

it('a process git runs as a commit hook knows it by GIT_INDEX_FILE', () => {
  vi.stubEnv('GIT_INDEX_FILE', '')
  expect(inCommitHook()).toBe(false)
  vi.stubEnv('GIT_INDEX_FILE', '/repo/.git/index')
  expect(inCommitHook()).toBe(true)
})
