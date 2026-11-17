import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { localPath, readablePath, writablePath } from '../src/core/context.ts'
import { fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

/** A worktree's view: `here` is the checkout, `main` the main checkout holding the scratch. */
function checkouts() {
  const here = fixture({ 'notes.md': '# Notes\n' })
  const main = fixture()
  fixtures.push(here, main)
  main.write('.tmp/next/brief.md', '# Brief\n')
  return { here, main, ws: { ...here.ws, isWorktree: true, mainRoot: main.ws.root } }
}

test("a path reads from the checkout first, then from the main checkout's .tmp", () => {
  const { here, main, ws } = checkouts()
  expect(readablePath(ws, 'notes.md')).toBe(join(here.ws.root, 'notes.md'))
  expect(readablePath(ws, 'res://notes.md')).toBe(join(here.ws.root, 'notes.md'))
  expect(readablePath(ws, '.tmp/next/brief.md')).toBe(join(main.ws.root, '.tmp/next/brief.md'))
  const absolute = join(main.ws.root, '.tmp/next/brief.md')
  expect(readablePath(ws, absolute)).toBe(absolute)
})

test('a main checkout reads only its own files', () => {
  const { here } = checkouts()
  expect(() => readablePath(here.ws, 'missing.md')).toThrow('No file missing.md')
})

test('a path outside both, missing, or linking out of the main .tmp is refused', () => {
  const { main, ws } = checkouts()
  expect(() => readablePath(ws, 'docs/missing.md')).toThrow('outside this checkout and the main')
  expect(() => readablePath(ws, '.tmp/next/missing.md')).toThrow(
    "No file .tmp/next/missing.md, here or in the main checkout's .tmp",
  )
  const absolute = join(main.ws.root, '.tmp/next/gone.md')
  expect(() => readablePath(ws, absolute)).toThrow(`No file ${absolute}`)
  mkdirSync(join(main.ws.root, '.tmp/linked'), { recursive: true })
  symlinkSync(main.ws.root, join(main.ws.root, '.tmp/linked/out'))
  expect(() => readablePath(ws, '.tmp/linked/out/README.md')).toThrow('symlink outside')
})

test('a relative path outside the checkout says it is taken from the root', () => {
  const f = fixture()
  fixtures.push(f)
  expect(() => localPath(f.ws, '../elsewhere.png')).toThrow("taken from the checkout's root")
})

test("a worktree writes in itself, or by absolute path under the main checkout's .tmp", () => {
  const { here, main, ws } = checkouts()
  expect(writablePath(ws, '.tmp/sheet.png')).toBe(join(here.ws.root, '.tmp/sheet.png'))
  const shared = join(main.ws.root, '.tmp/next/sheet.png')
  expect(writablePath(ws, shared)).toBe(shared)
  expect(() => writablePath(ws, join(main.ws.root, 'docs/sheet.png'))).toThrow(
    'outside this checkout',
  )
  expect(() => writablePath(here.ws, shared)).toThrow('outside this checkout')
  symlinkSync(here.ws.root, join(main.ws.root, '.tmp/out'))
  expect(() => writablePath(ws, join(main.ws.root, '.tmp/out/x.png'))).toThrow('symlink outside')
})
