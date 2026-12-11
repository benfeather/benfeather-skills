// The staged gate keeps its own import cache between gates, its tree's file times derived from
// their content (#341). Godot trusts a file whose time its cache records, so the safety property:
// a file whose bytes differ from those the record was made against never gets that time, and a
// cache an import left unfinished is never kept.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, type Workspace } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import type { ContentTime } from '../../src/verify/content-time.ts'
import { keyTime } from '../../src/verify/key-time.ts'
import { recordedTimes } from '../../src/verify/recorded-times.ts'
import { useFixtures } from '../support/fixtures.ts'
import { lfsFixture } from '../support/lfs-fixture.ts'
import { seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()
const lfs = Bun.which('git-lfs') !== null

const sha256 = (data: string): string => Bun.SHA256.hash(data, 'hex')

/**
 * A file's whole-second mtime.
 * @param file - The file.
 * @returns A file's whole-second mtime.
 */
const timeOf = (file: string): number => Math.floor(statSync(file).mtimeMs / 1000)

/**
 * Godot's file index recording each top-level file at a time, as its scan writes it.
 * @param project - The project.
 * @param times - The times.
 */
function writeIndex(project: string, times: Readonly<Record<string, number>>): void {
  const index = join(project, '.godot/editor/filesystem_cache10')
  mkdirSync(dirname(index), { recursive: true })
  const lines = Object.entries(times).map(
    ([name, time]) => `${name}::TextFile::0::${time}::0::1::::<><><>0<>0<><>::`,
  )
  writeFileSync(index, `settings-hash\n::res://::0\n${lines.join('\n')}\n`)
}

/**
 * Records what a scan of the tree would: each named file at its time now.
 * @param tree - The tree.
 * @param names - The names.
 */
const scan = (tree: Workspace, ...names: readonly string[]): void => {
  writeIndex(
    tree.root,
    Object.fromEntries(names.map((name) => [name, timeOf(join(tree.root, name))])),
  )
}

/**
 * The published staged cache's folder in a checkout.
 * @param ws - The checkout.
 * @returns The published staged cache's folder in a checkout.
 */
const published = (ws: Workspace): string => join(ws.state, 'staged-cache/current')

/**
 * A checkout with `a.txt` and `b.txt` staged, after one gate whose scan recorded both.
 * @returns A checkout with `a.txt` and `b.txt` staged, after one gate whose scan recorded both.
 */
async function scanned(): Promise<ReturnType<typeof fixture>> {
  const f = fixture({ 'a.txt': 'one\n', 'b.txt': 'same\n' })
  git(f.ws.root, ['add', 'a.txt', 'b.txt'])
  await seen(f.ws, (tree) => {
    scan(tree, 'a.txt', 'b.txt')
  })
  return f
}

it('a staged change never takes the time the kept cache records for the old bytes', async () => {
  const f = await scanned()
  const recorded = recordedTimes(published(f.ws))
  f.write('a.txt', 'two\n')
  git(f.ws.root, ['add', 'a.txt'])
  const times = await seen(f.ws, (tree, snapshot) => ({
    a: timeOf(join(tree.root, 'a.txt')),
    b: timeOf(join(tree.root, 'b.txt')),
    vouched: [snapshot?.vouched.has('a.txt'), snapshot?.vouched.has('b.txt')],
  }))
  expect(times.a).not.toBe(recorded.get('a.txt'))
  expect(times.b).toBe(recorded.get('b.txt'))
  expect(times.vouched).toEqual([false, true])
})

it("a staged change whose content time is the record's still gets another", async () => {
  const f = await scanned()
  f.write('a.txt', 'two\n')
  git(f.ws.root, ['add', 'a.txt'])
  // As if the old bytes' time had collided with the new bytes' key.
  const collision = keyTime(sha256('two\n'))
  writeIndex(published(f.ws), { 'a.txt': collision })
  const a = await seen(f.ws, (tree) => timeOf(join(tree.root, 'a.txt')))
  expect(a).not.toBe(collision)
})

it('a file rewritten during a gate is not trusted at the next, though its bytes are staged', async () => {
  const f = await scanned()
  await seen(f.ws, (tree) => {
    // Godot rewrites the file and records its own write's time.
    writeFileSync(join(tree.root, 'a.txt'), 'rewritten\n')
    scan(tree, 'a.txt', 'b.txt')
  })
  const recorded = recordedTimes(published(f.ws)).get('a.txt')
  const next = await seen(f.ws, (tree, snapshot) => ({
    a: timeOf(join(tree.root, 'a.txt')),
    vouched: snapshot?.vouched.has('a.txt'),
  }))
  expect(next.a).not.toBe(recorded)
  expect(next.vouched).toBe(false)
})

it('the kept cache is the gate’s alone while it runs, and published once it ends', async () => {
  const f = await scanned()
  const during = await seen(f.ws, () => existsSync(published(f.ws)))
  expect(during).toBe(false)
  expect(existsSync(published(f.ws))).toBe(true)
  const manifest = JSON.parse(
    readFileSync(join(published(f.ws), 'content-times.json'), 'utf8'),
  ) as Record<string, ContentTime>
  expect(manifest['a.txt']?.key).toBe(sha256('one\n'))
})

it('a gate whose import dropped the cache leaves the kept one unpublished', async () => {
  const f = await scanned()
  // As an import that failed, or was cut short, does (runImport).
  await seen(f.ws, (_tree, snapshot) => {
    snapshot?.dropCache()
  })
  expect(existsSync(published(f.ws))).toBe(false)
  // The next gate starts again from the checkout's cache, its times vouching for nothing.
  const vouched = await seen(f.ws, (_tree, snapshot) => snapshot?.vouched.size)
  expect(vouched).toBe(0)
})

it('a gate whose tree fails to build gives the kept cache back as it was', async () => {
  const f = await scanned()
  const manifest = join(published(f.ws), 'content-times.json')
  const before = readFileSync(manifest, 'utf8')
  writeFileSync(join(f.ws.root, '.git/index'), 'not an index')
  await expect(seen(f.ws, () => null)).rejects.toMatchObject({ code: 'GIT_FAILED' })
  expect(readFileSync(manifest, 'utf8')).toBe(before)
})

it.skipIf(!lfs)(
  'an LFS file placed from its object is keyed by the sha256 of its bytes',
  async () => {
    const f = lfsFixture(fixture, { 'a.png': 'png bytes' })
    await seen(f.ws, (tree) => {
      scan(tree, 'a.png')
    })
    const manifest = JSON.parse(
      readFileSync(join(published(f.ws), 'content-times.json'), 'utf8'),
    ) as Record<string, ContentTime>
    expect(manifest['a.png']?.key).toBe(sha256('png bytes'))
  },
)
