// The staged tree's file times come from each file's content, and its import cache is its own,
// kept between gates (#341). Godot trusts a file whose time its cache records, so the safety
// property: a file whose bytes differ from those the record was made against never gets that time.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, type Workspace } from 'dev-runtime'
import { expect, it } from 'vitest'

import { isVouched, vouchFor } from '../../src/import/vouched.ts'
import {
  contentTime,
  keyTime,
  recordedTimes,
  type ContentTime,
} from '../../src/verify/content-times.ts'
import { useFixtures } from '../support/fixtures.ts'
import { lfsFixture } from '../support/lfs-fixture.ts'
import { seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()
const lfs = Bun.which('git-lfs') !== null

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
const randomKey = (): string => randomBytes(32).toString('hex')

/** A file's whole-second mtime. */
const timeOf = (file: string): number => Math.floor(statSync(file).mtimeMs / 1000)

/** Godot's file index recording each top-level file at a time, as its scan writes it. */
function writeIndex(project: string, times: Readonly<Record<string, number>>): void {
  const index = join(project, '.godot/editor/filesystem_cache10')
  mkdirSync(dirname(index), { recursive: true })
  const lines = Object.entries(times).map(
    ([name, time]) => `${name}::TextFile::0::${time}::0::1::::<><><>0<>0<><>::`,
  )
  writeFileSync(index, `settings-hash\n::res://::0\n${lines.join('\n')}\n`)
}

/** Records what a scan of the tree would: each named file at its time now. */
const scan = (tree: Workspace, ...names: readonly string[]): void => {
  writeIndex(
    tree.root,
    Object.fromEntries(names.map((name) => [name, timeOf(join(tree.root, name))])),
  )
}

/** The published staged cache's folder in a checkout. */
const published = (ws: Workspace): string => join(ws.state, 'staged-cache/current')

/** A checkout with `a.txt` and `b.txt` staged, after one gate whose scan recorded both. */
async function scanned(): Promise<ReturnType<typeof fixture>> {
  const f = fixture({ 'a.txt': 'one\n', 'b.txt': 'same\n' })
  git(f.ws.root, ['add', 'a.txt', 'b.txt'])
  await seen(f.ws, (tree) => {
    scan(tree, 'a.txt', 'b.txt')
  })
  return f
}

it('a changed key never gets the time the cache records, whatever the last run gave', () => {
  for (let trial = 0; trial < 2000; trial++) {
    const key = randomKey()
    const last: ContentTime = { key: randomKey(), time: keyTime(key) }
    // The worst case: the record holds exactly the time the new key maps to.
    for (const recorded of [keyTime(key), last.time, undefined])
      expect(contentTime(key, last, recorded)).not.toBe(recorded)
    expect(contentTime(key, undefined, keyTime(key))).not.toBe(keyTime(key))
  }
})

it('an unchanged key keeps its time only while the cache records that time', () => {
  const key = randomKey()
  const last = { key, time: keyTime(key) + 7 }
  expect(contentTime(key, last, last.time)).toBe(last.time)
  // Godot rewrote the file during the last run, so its record is of other bytes.
  expect(contentTime(key, last, last.time + 1)).not.toBe(last.time + 1)
  expect(contentTime(key, last)).not.toBe(last.time)
})

it('content times lie before any time a checkout writes today', () => {
  for (const key of ['0'.repeat(64), 'f'.repeat(64), randomKey()])
    expect(new Date(keyTime(key) * 1000).getUTCFullYear()).toBeLessThan(2001)
})

it("the file index's records read as each file's time and its .import file's", () => {
  const f = fixture()
  const index = join(f.ws.root, '.godot/editor/filesystem_cache10')
  mkdirSync(dirname(index), { recursive: true })
  writeFileSync(
    index,
    'hash\n::res://::5\nmain.gd::GDScript::0::11::0::1::::<>::\n::res://art/::6\nt.png::CompressedTexture2D::9::12::13::1::::<><><>0<>0<>ab<>res://x::\n',
  )
  expect(Object.fromEntries(recordedTimes(f.ws.root))).toEqual({
    'main.gd': 11,
    'main.gd.import': 0,
    'art/t.png': 12,
    'art/t.png.import': 13,
  })
})

it('a staged change never takes the time the kept cache records for the old bytes', async () => {
  const f = await scanned()
  const recorded = recordedTimes(published(f.ws))
  f.write('a.txt', 'two\n')
  git(f.ws.root, ['add', 'a.txt'])
  const times = await seen(f.ws, (tree) => ({
    a: timeOf(join(tree.root, 'a.txt')),
    b: timeOf(join(tree.root, 'b.txt')),
    vouched: [isVouched(tree.root, 'a.txt'), isVouched(tree.root, 'b.txt')],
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
  const next = await seen(f.ws, (tree) => ({
    a: timeOf(join(tree.root, 'a.txt')),
    vouched: isVouched(tree.root, 'a.txt'),
  }))
  expect(next.a).not.toBe(recorded)
  expect(next.vouched).toBe(false)
})

it('a vouched file stops being vouched once rewritten in the tree', async () => {
  const f = await scanned()
  const during = await seen(f.ws, (tree) => {
    const before = isVouched(tree.root, 'b.txt')
    writeFileSync(join(tree.root, 'b.txt'), 'same\n')
    return [before, isVouched(tree.root, 'b.txt')]
  })
  expect(during).toEqual([true, false])
})

it('vouching ends with its release, the file unchanged', () => {
  const f = fixture({ 'a.txt': 'one\n' })
  const release = vouchFor(f.ws.root, new Map([['a.txt', timeOf(join(f.ws.root, 'a.txt'))]]))
  // Whole seconds only: a time with a fraction is never a content time.
  const whole = new Date(timeOf(join(f.ws.root, 'a.txt')) * 1000)
  utimesSync(join(f.ws.root, 'a.txt'), whole, whole)
  expect(isVouched(f.ws.root, 'a.txt')).toBe(true)
  release()
  expect(isVouched(f.ws.root, 'a.txt')).toBe(false)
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
