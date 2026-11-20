import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { onStagedTree } from '../../src/verify/staged.ts'
import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()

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

it('the commit hook judges the staged text, not an unstaged edit, and keeps the edit', async () => {
  const { result, after } = await gate(good, bad)
  expect(result.ok).toBe(true)
  expect(after).toBe(bad)
})

it('an unstaged fix does not pass a bad staged change, and stays in the working tree', async () => {
  const { result, after } = await gate(bad, good)
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result)).toContain('missing.md')
  expect(after).toBe(good)
})

it('the unstaged changes come back when a step fails or writes over them, deletions too', async () => {
  const f = fixture({ 'a.md': '# A\n', 'b.md': '# B\n' })
  f.write('a.md', '# A staged\n')
  git(f.ws.root, ['add', 'a.md'])
  f.write('a.md', '# A unstaged\n')
  rmSync(join(f.ws.root, 'b.md'))
  const read = (path: string) => readFileSync(join(f.ws.root, path), 'utf8')
  const seen = await onStagedTree(f.ws, () => Promise.resolve([read('a.md'), read('b.md')]))
  expect(seen).toEqual(['# A staged\n', '# B\n'])
  const failing = onStagedTree(f.ws, () => {
    f.write('a.md', '# written by a step\n')
    return Promise.reject(new Error('step failed'))
  })
  await expect(failing).rejects.toThrow('step failed')
  expect(read('a.md')).toBe('# A unstaged\n')
  expect(existsSync(join(f.ws.root, 'b.md'))).toBe(false)
  expect(git(f.ws.root, ['diff', '--cached', '--name-only'])).toBe('a.md')
})

it("a partial commit's gate reads the hook's index", async () => {
  const f = fixture({ 'a.md': '# A\n', 'b.md': '# B\n' })
  f.write('a.md', '# A committed\n')
  f.write('b.md', '# B left out\n')
  const index = join(f.ws.root, '.git/partial-index')
  const env = { ...process.env, GIT_INDEX_FILE: index }
  for (const args of [
    ['read-tree', 'HEAD'],
    ['add', 'a.md'],
  ])
    Bun.spawnSync(['git', ...args], { cwd: f.ws.root, env })
  process.env['GIT_INDEX_FILE'] = index
  try {
    const read = (path: string) => readFileSync(join(f.ws.root, path), 'utf8')
    const seen = await onStagedTree(f.ws, () => Promise.resolve([read('a.md'), read('b.md')]))
    expect(seen).toEqual(['# A committed\n', '# B\n'])
  } finally {
    delete process.env['GIT_INDEX_FILE']
  }
  expect(readFileSync(join(f.ws.root, 'b.md'), 'utf8')).toBe('# B left out\n')
})

it('a patch a killed gate left stops the next gate, naming how to put it back', async () => {
  const f = fixture()
  f.write('README.md', '# Edited\n')
  mkdirSync(join(f.ws.state, 'unstaged'), { recursive: true })
  writeFileSync(join(f.ws.state, 'unstaged/1.patch'), '')
  await expect(onStagedTree(f.ws, () => Promise.resolve(null))).rejects.toThrow('git apply')
  expect(readFileSync(join(f.ws.root, 'README.md'), 'utf8')).toBe('# Edited\n')
})

it('untracked files are set aside for the run and come back, even when a step fails', async () => {
  const f = fixture()
  f.write('staged.gd', 'extends Node\n')
  git(f.ws.root, ['add', 'staged.gd'])
  f.write('figure/rungs.gd', 'extends Node\n')
  f.write('figure/rungs.gd.uid', 'uid://rungs\n')
  f.write('.tmp/scratch.md', '# Ignored\n')
  const paths = ['staged.gd', 'figure/rungs.gd', 'figure/rungs.gd.uid', '.tmp/scratch.md']
  const present = () => paths.map((path) => existsSync(join(f.ws.root, path)))
  const seen = await onStagedTree(f.ws, () => Promise.resolve(present()))
  expect(seen).toEqual([true, false, false, true])
  const failing = onStagedTree(f.ws, () => Promise.reject(new Error('step failed')))
  await expect(failing).rejects.toThrow('step failed')
  expect(present()).toEqual([true, true, true, true])
  expect(readFileSync(join(f.ws.root, 'figure/rungs.gd'), 'utf8')).toBe('extends Node\n')
  expect(existsSync(join(f.ws.state, 'untracked'))).toBe(false)
})

it('untracked files a killed gate set aside stop the next gate, naming how to put them back', async () => {
  const f = fixture()
  f.write('.tmp/godot-dev/untracked/rungs.gd', 'extends Node\n')
  await expect(onStagedTree(f.ws, () => Promise.resolve(null))).rejects.toThrow(
    'untracked files it set aside',
  )
  expect(existsSync(join(f.ws.state, 'untracked/rungs.gd'))).toBe(true)
})

it('an untracked .gitignore stays for the run, so the files it ignores stay out of sight', async () => {
  const f = fixture()
  f.write('fixtures/.gitignore', '*\n!.gitignore\n')
  f.write('fixtures/licensed.png', 'png')
  f.write('fixtures/notes.gd', 'extends Node\n')
  const ignored = () => git(f.ws.root, ['ls-files', '--others', '--exclude-standard', 'fixtures'])
  const before = ignored()
  const seen = await onStagedTree(f.ws, () => Promise.resolve(ignored()))
  expect(seen).toBe(before)
  expect(readFileSync(join(f.ws.root, 'fixtures/.gitignore'), 'utf8')).toBe('*\n!.gitignore\n')
})
