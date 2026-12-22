// A scratch worktree's import cache: the checkout's serves it with no engine while the two hold the
// same files, and Godot imports what differs. The engine is the fake one, which logs each import.
import {
  existsSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'

import { fakes } from '../support/fakes.ts'
import { fixture, inIsolation } from '../support/fixtures.ts'
import { ageSources, importBase, importedAssets } from '../support/import-fixture.ts'
import { inProcess } from '../support/in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const asset = { source: 'art/a.glb', ext: 'scn', bytes: 'model', cached: 'model' }

/**
 * A checkout with a current import cache, and what adds a worktree of its HEAD.
 * @returns The checkout's root, and the adding, which gives the worktree and the imports run.
 */
function checkout() {
  const f = fakes()
  const repo = fixture({
    'project.godot': 'config_version=5\n',
    '.gitignore': '.godot/\n.tmp/\n',
    'notes.txt': 'as committed\n',
    ...importedAssets([asset]),
  })
  cleanup.push(f.close, repo.close)
  const { root } = repo.ws
  ageSources(root, [asset])
  const log = join(f.dir, 'engine.log')
  const add = async () => {
    const env = f.env({ FAKE_GODOT_LOG: log })
    const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    const { path } = z.looseObject({ path: z.string() }).parse(result.data)
    const imports = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0
    return { path, imports }
  }
  return { root, add }
}

/**
 * A file's time in whole milliseconds, which is what a copy keeps of it.
 * @param root - The file's checkout.
 * @param path - Its path there.
 * @returns The time.
 */
const time = (root: string, path: string) => Math.floor(statSync(join(root, path)).mtimeMs)

inIsolation('a worktree of what the checkout holds takes its current cache as it is', async () => {
  const { root, add } = checkout()
  const { path, imports } = await add()
  expect(imports).toBe(0)
  const imported = `${importBase(asset.source)}.md5`
  for (const file of [asset.source, `${asset.source}.import`, imported])
    expect(time(path, file)).toBe(time(root, file))
  expect(git(path, ['status', '--porcelain'])).toBe('')
})

inIsolation(
  'a file the checkout changed keeps its own time, and the worktree imports',
  async () => {
    const { root, add } = checkout()
    writeFileSync(join(root, asset.source), 'later')
    ageSources(root, [asset])
    const { path, imports } = await add()
    expect(imports).toBe(1)
    expect(readFileSync(join(path, asset.source), 'utf8')).toBe('model')
    expect(time(path, asset.source)).toBeGreaterThan(time(root, asset.source))
    expect(time(path, 'notes.txt')).toBe(time(root, 'notes.txt'))
  },
)

inIsolation(
  'a checkout with a stale cache, or a file of its own, imports the worktree',
  async () => {
    const own = checkout()
    writeFileSync(join(own.root, 'new.gd'), 'extends Node\n')
    expect((await own.add()).imports).toBe(1)
    const stale = checkout()
    writeFileSync(join(stale.root, `${importBase(asset.source)}.md5`), 'source_md5="0"\n')
    const later = new Date(Date.now() + 60_000)
    utimesSync(join(stale.root, asset.source), later, later)
    expect((await stale.add()).imports).toBe(1)
  },
)

inIsolation(
  'a link is left as it is checked out, and a checkout with no cache imports',
  async () => {
    const { root, add } = checkout()
    symlinkSync('notes.txt', join(root, 'link.txt'))
    git(root, ['add', '--all'])
    git(root, ['-c', 'user.name=A', '-c', 'user.email=a@example.invalid', 'commit', '-qm', 'link'])
    const { path, imports } = await add()
    expect(imports).toBe(0)
    expect(readlinkSync(join(path, 'link.txt'))).toBe('notes.txt')
    const bare = checkout()
    rmSync(join(bare.root, '.godot'), { recursive: true })
    expect((await bare.add()).imports).toBe(1)
  },
)
