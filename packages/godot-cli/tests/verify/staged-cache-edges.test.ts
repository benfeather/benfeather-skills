// The staged cache at its edges: a manifest it can't read, the leftovers of ended gates, and a tree
// that tracks a `.godot` of its own.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, processIdentity } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { held, seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()

/**
 * A checkout with `a.txt` staged, after one gate that recorded it in its import cache.
 *
 * @returns The checkout.
 */
async function cached(): Promise<ReturnType<typeof fixture>> {
  const f = fixture({ 'a.txt': 'one\n' })
  git(f.ws.root, ['add', 'a.txt'])
  await seen(f.ws, (tree) => {
    mkdirSync(join(tree.root, '.godot/editor'), { recursive: true })
    writeFileSync(join(tree.root, '.godot/editor/filesystem_cache10'), 'settings-hash\n')
  })
  return f
}

it("a kept cache whose manifest can't be read vouches for nothing", async () => {
  const f = await cached()
  const manifest = join(f.ws.state, 'staged-cache/current/content-times.json')
  for (const text of ['{"a.txt": 1}', '{']) {
    writeFileSync(manifest, text)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    expect(await seen(f.ws, (_tree, snapshot) => snapshot?.vouched.size)).toBe(0)
  }
})

it("an ended gate's leftovers are swept, and a running gate's kept", async () => {
  const f = await cached()
  const live = `${process.pid}-${processIdentity(process.pid)}-running`
  const ended = `${Bun.spawnSync(['true']).pid}-ended-held`
  const leftovers = ['staged-cache', 'staged-tree'].flatMap((folder) => {
    const gone = join(f.ws.state, folder, ended)
    const running = join(f.ws.state, folder, live)
    mkdirSync(gone, { recursive: true })
    mkdirSync(running, { recursive: true })
    return [
      { path: gone, kept: false },
      { path: running, kept: true },
    ]
  })
  await seen(f.ws, () => null)
  expect(leftovers.map(({ path }) => existsSync(path))).toEqual(leftovers.map(({ kept }) => kept))
})

it('a tree tracking a .godot of its own gets the kept cache copied into it', async () => {
  const f = await cached()
  f.write('.godot/tracked.txt', 'tracked\n')
  git(f.ws.root, ['add', '-f', '.godot/tracked.txt'])
  expect(
    await seen(f.ws, (tree) => [
      held(tree, '.godot/tracked.txt'),
      held(tree, '.godot/editor/filesystem_cache10'),
    ]),
  ).toEqual(['tracked\n', 'settings-hash\n'])
})
