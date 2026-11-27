// A tree file takes its checkout copy's time only once a byte compare, bracketed by two stats of
// the copy that agree, shows both hold the same bytes, since that time is what lets the seeded
// import cache skip the file.
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git, type Workspace } from 'dev-runtime'
import { describe, expect, it } from 'vitest'

import { carryMtimes } from '../../src/verify/carry-mtimes.ts'
import { sameBytes } from '../../src/verify/same-bytes.ts'
import { useFixtures } from '../support/fixtures.ts'
import { lfsFixture } from '../support/lfs-fixture.ts'
import { held, seen, seenCarried } from '../support/staged-fixture.ts'

const fixture = useFixtures()
const lfs = Bun.which('git-lfs') !== null
const past = new Date('2001-02-03T04:05:06Z')

/** Writes `bytes` to a file dated in the past. */
function writeDated(file: string, bytes: string | Buffer): void {
  writeFileSync(file, bytes)
  utimesSync(file, past, past)
}

/** Writes `bytes` to a checkout file dated in the past, then stages it, so git holds it unchanged. */
function stageDated(root: string, path: string, bytes: string | Buffer): void {
  writeDated(join(root, path), bytes)
  git(root, ['add', path])
}

/** Adds a line to the checkout's own attributes, which the staged tree never reads. */
function localAttributes(root: string, line: string): void {
  const file = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'info/attributes'])
  appendFileSync(file, `${line}\n`)
}

const keptPast = (file: string): boolean => lstatSync(file).mtime.getTime() === past.getTime()

/** Whether each path of the staged tree took its checkout copy's time, once `carry` (or not) ran. */
const carried = (ws: Workspace, paths: readonly string[], carry = true) =>
  (carry ? seenCarried : seen)(ws, (tree) =>
    paths.map((path) => ({
      path,
      kept: keptPast(join(tree.root, path)),
      text: held(tree, path),
    })),
  )

// Each case's checkout file holds what the checkout's local conversion writes, and the tree what
// the same blob is without it.
const plainCases = [
  {
    name: 'a filter',
    line: '*.md filter=shout',
    config: [
      ['filter.shout.smudge', 'tr a-z A-Z'],
      ['filter.shout.clean', 'tr A-Z a-z'],
    ],
    bytes: '# LOUD\n',
  },
  { name: 'an eol', line: '*.md eol=crlf', config: [], bytes: 'a\r\nb\r\n' },
  { name: 'an ident', line: '*.md ident', config: [], bytes: `$Id: ${'0'.repeat(40)} $\n` },
  {
    name: 'a working-tree-encoding',
    line: '*.md working-tree-encoding=UTF-16LE',
    config: [],
    bytes: Buffer.from('# Wide\n', 'utf16le'),
  },
] as const

describe('a plain file', () => {
  it('unchanged in bytes keeps the checkout time once the gate asks, and not before', async () => {
    const f = fixture()
    stageDated(f.ws.root, 'same.md', '# Same\n')
    expect(await carried(f.ws, ['same.md'], false)).toEqual([
      { path: 'same.md', kept: false, text: '# Same\n' },
    ])
    expect(await carried(f.ws, ['same.md'])).toEqual([
      { path: 'same.md', kept: true, text: '# Same\n' },
    ])
  })

  it('carried leaves git in the tree seeing it unchanged', async () => {
    const f = fixture()
    stageDated(f.ws.root, 'same.md', '# Same\n')
    const status = await seenCarried(f.ws, (tree) => git(tree.root, ['diff', '--name-only']))
    expect(status).toBe('')
  })

  it.each(plainCases)(
    'converted by $name the checkout alone applies keeps the tree time',
    async ({ line, config, bytes }) => {
      const f = fixture()
      for (const [key, value] of config) git(f.ws.root, ['config', key, value])
      localAttributes(f.ws.root, line)
      stageDated(f.ws.root, 'note.md', bytes)
      const [note] = await carried(f.ws, ['note.md'])
      expect(note?.text).not.toBe(Buffer.from(bytes).toString('utf8'))
      expect(note?.kept).toBe(false)
    },
  )

  it('converted by a tracked .gitattributes that differs keeps the tree time', async () => {
    const f = fixture()
    stageDated(f.ws.root, '.gitattributes', '*.md text eol=lf\n')
    stageDated(f.ws.root, 'note.md', 'a\nb\n')
    f.write('.gitattributes', '*.md text eol=crlf\n')
    writeDated(join(f.ws.root, 'note.md'), 'a\r\nb\r\n')
    const [note] = await carried(f.ws, ['note.md'])
    expect(note).toEqual({ path: 'note.md', kept: false, text: 'a\nb\n' })
  })
})

// Each case's checkout file is what git's own checkout writes under the checkout's local
// conversion, its index refreshed so git holds it unchanged; the tree holds the object's bytes.
// Git converts an LFS file's pointer before smudging it, so an eol or ident changes nothing.
const lfsCases: readonly Readonly<{
  name: string
  line: string
  bytes: string
  config: readonly (readonly [string, string])[]
}>[] = [
  { name: 'an eol', line: '*.png eol=crlf', bytes: 'png\nbytes\n', config: [] },
  { name: 'an ident', line: '*.png ident', bytes: '$Id$\n', config: [] },
  {
    name: 'a working-tree-encoding',
    line: '*.png working-tree-encoding=UTF-16LE',
    bytes: 'png bytes\n',
    config: [],
  },
  {
    name: 'a filter',
    line: '*.png filter=shout',
    bytes: 'png bytes\n',
    config: [['filter.shout.smudge', 'tr a-z A-Z']],
  },
  {
    name: 'core.autocrlf',
    line: '*.png -filter',
    bytes: 'png\nbytes\n',
    config: [['core.autocrlf', 'true']],
  },
]

describe.skipIf(!lfs)('an LFS file', () => {
  it('whose staged attributes no longer give it to Git LFS keeps the tree time', async () => {
    const f = lfsFixture(fixture, {})
    stageDated(f.ws.root, 'a.png', 'png bytes')
    f.write('.gitattributes', '')
    git(f.ws.root, ['add', '.gitattributes'])
    const [png] = await carried(f.ws, ['a.png'])
    expect(png?.text).toContain('git-lfs')
    expect(png?.kept).toBe(false)
  })

  it.each(lfsCases)(
    'the checkout alone converting it by $name carries only if its bytes stay the object’s',
    async (each) => {
      const f = lfsFixture(fixture, { 'a.png': each.bytes })
      for (const [key, value] of each.config) git(f.ws.root, ['config', key, value])
      localAttributes(f.ws.root, each.line)
      rmSync(join(f.ws.root, 'a.png'))
      git(f.ws.root, ['checkout', '--', 'a.png'])
      utimesSync(join(f.ws.root, 'a.png'), past, past)
      git(f.ws.root, ['update-index', '-q', '--refresh'])
      const [png] = await carried(f.ws, ['a.png'])
      const same = readFileSync(join(f.ws.root, 'a.png'), 'latin1') === each.bytes
      expect(png).toEqual({ path: 'a.png', kept: same, text: each.bytes })
    },
  )

  it('left a pointer by a checkout that skips smudging keeps the tree time', async () => {
    const f = lfsFixture(fixture, { 'a.png': 'png bytes' })
    const pointer = git(f.ws.root, ['cat-file', '-p', ':a.png'])
    git(f.ws.root, ['config', 'filter.lfs.process', 'git-lfs filter-process --skip'])
    stageDated(f.ws.root, 'a.png', `${pointer}\n`)
    const [png] = await carried(f.ws, ['a.png'])
    expect(png).toEqual({ path: 'a.png', kept: false, text: 'png bytes' })
  })

  it('whose index a local filter refreshed, then gave back to Git LFS, keeps the tree time', async () => {
    // Larger than a pointer, so no size rule tells it from its object.
    const bytes = 'png bytes '.repeat(200)
    const f = lfsFixture(fixture, { 'a.png': bytes })
    writeDated(join(f.ws.root, 'a.png'), bytes.toUpperCase())
    localAttributes(f.ws.root, '*.png filter=lower')
    git(f.ws.root, [
      '-c',
      'filter.lower.clean=tr A-Z a-z | git-lfs clean -- %f',
      'update-index',
      '--refresh',
    ])
    localAttributes(f.ws.root, '*.png filter=lfs')
    expect(git(f.ws.root, ['diff', '--name-only', '--', 'a.png'])).toBe('')
    const [png] = await carried(f.ws, ['a.png'])
    expect(png).toEqual({ path: 'a.png', kept: false, text: bytes })
  })

  it('unchanged keeps the checkout time, however large', async () => {
    const big = 'png bytes '.repeat(1000)
    const f = lfsFixture(fixture, {})
    stageDated(f.ws.root, 'a.png', big)
    expect(await carried(f.ws, ['a.png'])).toEqual([{ path: 'a.png', kept: true, text: big }])
  })
})

describe('the proof', () => {
  /** A checkout and a tree side by side, each holding `path` with its own bytes. */
  function pair(checkout: string, tree: string) {
    const f = fixture()
    const source = join(f.ws.root, 'checkout')
    const target = join(f.ws.root, 'tree')
    mkdirSync(source)
    mkdirSync(target)
    writeDated(join(source, 'a.png'), checkout)
    writeFileSync(join(target, 'a.png'), tree)
    return { source, target, paths: ['a.png'], workers: 2 }
  }

  it('carries the time of a copy that holds the same bytes throughout', async () => {
    const input = pair('bytes A!', 'bytes A!')
    await carryMtimes(input)
    expect(keptPast(join(input.target, 'a.png'))).toBe(true)
  })

  it('carries nothing when a same-size save restoring the time lands between stat and compare', async () => {
    const input = pair('bytes B!', 'bytes A!')
    const rewritten = (from: string, to: string) => {
      writeDated(from, 'bytes A!')
      return sameBytes(from, to)
    }
    await carryMtimes(input, rewritten)
    expect(keptPast(join(input.source, 'a.png'))).toBe(true)
    expect(keptPast(join(input.target, 'a.png'))).toBe(false)
  })
})
