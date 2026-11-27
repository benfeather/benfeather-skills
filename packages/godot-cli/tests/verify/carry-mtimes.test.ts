// A tree file takes its checkout copy's time only when both hold the same bytes, since that time
// is what lets the seeded import cache skip the file.
import { appendFileSync, lstatSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { describe, expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { lfsFixture } from '../support/lfs-fixture.ts'
import { held, seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()
const lfs = Bun.which('git-lfs') !== null
const past = new Date('2001-02-03T04:05:06Z')

/** Writes `bytes` to a checkout file dated in the past, then stages it, so git holds it unchanged. */
function stageDated(root: string, path: string, bytes: string | Buffer): void {
  writeFileSync(join(root, path), bytes)
  utimesSync(join(root, path), past, past)
  git(root, ['add', path])
}

/** Adds a line to the checkout's own attributes, which the staged tree never reads. */
function localAttributes(root: string, line: string): void {
  const file = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'info/attributes'])
  appendFileSync(file, `${line}\n`)
}

/** Whether each path of the staged tree took its checkout copy's time, and what the tree holds. */
const carried = (root: Parameters<typeof seen>[0], paths: readonly string[]) =>
  seen(root, (tree) =>
    paths.map((path) => ({
      path,
      kept: lstatSync(join(tree.root, path)).mtime.getTime() === past.getTime(),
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
  it('unchanged in bytes keeps the checkout time', async () => {
    const f = fixture()
    stageDated(f.ws.root, 'same.md', '# Same\n')
    expect(await carried(f.ws, ['same.md'])).toEqual([
      { path: 'same.md', kept: true, text: '# Same\n' },
    ])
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
})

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

  it.each([
    { name: 'an eol', line: '*.png eol=crlf' },
    { name: 'an ident', line: '*.png ident' },
    { name: 'a working-tree-encoding', line: '*.png working-tree-encoding=UTF-16LE' },
    { name: 'a filter', line: '*.png filter=shout' },
  ])('the checkout alone gives $name keeps the tree time', async ({ line }) => {
    const f = lfsFixture(fixture, {})
    stageDated(f.ws.root, 'a.png', 'png bytes')
    localAttributes(f.ws.root, line)
    const [png] = await carried(f.ws, ['a.png'])
    expect(png).toEqual({ path: 'a.png', kept: false, text: 'png bytes' })
  })

  it('that core.autocrlf may convert in the checkout keeps the tree time', async () => {
    const f = lfsFixture(fixture, {})
    stageDated(f.ws.root, 'a.png', 'png bytes')
    localAttributes(f.ws.root, '*.png !text')
    git(f.ws.root, ['config', 'core.autocrlf', 'true'])
    const [png] = await carried(f.ws, ['a.png'])
    expect(png?.kept).toBe(false)
  })

  it('left a pointer by a checkout that skips smudging keeps the tree time', async () => {
    const f = lfsFixture(fixture, { 'a.png': 'png bytes' })
    const pointer = git(f.ws.root, ['cat-file', '-p', ':a.png'])
    git(f.ws.root, ['config', 'filter.lfs.process', 'git-lfs filter-process --skip'])
    stageDated(f.ws.root, 'a.png', `${pointer}\n`)
    const [png] = await carried(f.ws, ['a.png'])
    expect(png).toEqual({ path: 'a.png', kept: false, text: 'png bytes' })
  })

  it('unchanged keeps the checkout time, however large', async () => {
    const big = 'png bytes '.repeat(1000)
    const f = lfsFixture(fixture, {})
    stageDated(f.ws.root, 'a.png', big)
    expect(await carried(f.ws, ['a.png'])).toEqual([{ path: 'a.png', kept: true, text: big }])
  })
})

it.each([
  { name: 'tracked with other bytes', path: '.gitattributes', staged: ['.gitattributes'] },
  { name: 'untracked', path: 'notes/.gitattributes', staged: [] },
])('a .gitattributes the checkout holds $name carries no time at all', async ({ path, staged }) => {
  const f = fixture()
  stageDated(f.ws.root, 'same.md', '# Same\n')
  for (const tracked of staged) stageDated(f.ws.root, tracked, '*.md text\n')
  f.write(path, '*.md -text\n')
  const files = await carried(f.ws, ['same.md'])
  expect(files.map(({ kept }) => kept)).toEqual([false])
})
