// An output's path: where it may lie (this checkout, or another checkout's .tmp from a worktree),
// what a folder asked for a file writes, and whether an existing output is replaced.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { git, type Workspace } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { Job } from '../../src/core/jobs.ts'
import { outputPath, type OutputRequest } from '../../src/output/output-path.ts'
import { fixture, scratch, useFixtures } from '../support/fixtures.ts'

const make = useFixtures()
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A file output asked at `asked`, sheet.png inside a folder, refused when it exists elsewhere.
 * @param asked - What was asked for.
 * @param more - More of the request.
 * @returns A file output asked at `asked`, sheet.png inside a folder, refused when it exists
 *   elsewhere.
 */
const sheet = (asked: string | undefined, more: Partial<OutputRequest> = {}): OutputRequest => ({
  asked,
  name: 'sheet.png',
  kind: 'file',
  overwrite: false,
  ...more,
})

const at = (ws: Workspace, request: OutputRequest) => outputPath({ ws }, request)

/**
 * A main checkout and a worker's worktree inside it, under .agents/worktrees as orchestrators make.
 * @returns A main checkout and a worker's worktree inside it, under .agents/worktrees as
 *   orchestrators make.
 */
function workerCheckout(): { main: string; wt: Workspace } {
  const repo = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(repo.close)
  const main = repo.ws.root
  const path = join(main, '.agents/worktrees/task')
  git(main, ['worktree', 'add', '-q', '--detach', path])
  cleanup.push(() => {
    git(main, ['worktree', 'remove', '--force', path])
  })
  return { main, wt: workspace(path) }
}

it("writes anywhere in its own checkout, and from a worktree only in the main checkout's .tmp", () => {
  const { main, wt } = workerCheckout()
  expect(at(wt, sheet('docs/sheet.png'))).toBe(join(wt.root, 'docs/sheet.png'))
  const shared = join(main, '.tmp/evidence/sheet.png')
  expect(at(wt, sheet(shared))).toBe(shared)
  const refuse = () => at(wt, sheet(join(main, 'docs/sheet.png')))
  expect(refuse).toThrow(`the main checkout's .tmp (${join(main, '.tmp')})`)
  expect(refuse).toThrow(`this checkout (${wt.root})`)
})

it('a worker writes under the .tmp of a checkout holding it, and nowhere else in it', () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(repo.close)
  mkdirSync(scratch, { recursive: true })
  const outside = mkdtempSync(join(scratch, 'outside-'))
  cleanup.push(() => {
    rmSync(outside, { recursive: true, force: true })
  })
  const coordinator = join(outside, 'coordinator')
  const worker = join(coordinator, '.agents/worktrees/task')
  for (const path of [coordinator, worker])
    git(repo.ws.root, ['worktree', 'add', '-q', '--detach', path])
  cleanup.push(() => {
    for (const path of [worker, coordinator])
      git(repo.ws.root, ['worktree', 'remove', '--force', path])
  })
  const ws = workspace(worker)
  const out = join(coordinator, '.tmp/evidence/sheet.png')
  expect(at(ws, sheet(out))).toBe(out)
  expect(() => at(ws, sheet(join(coordinator, 'assets/sheet.png')))).toThrow(
    `the checkout holding this one's .tmp (${join(coordinator, '.tmp')})`,
  )
})

it('refuses a path outside every writable checkout, and one that reaches out through a symlink', () => {
  const { main, wt } = workerCheckout()
  expect(() => at(wt, sheet('../../../elsewhere.png'))).toThrow(
    `a relative path is taken from the checkout's root, ${wt.root}`,
  )
  mkdirSync(join(main, '.tmp'), { recursive: true })
  symlinkSync(main, join(main, '.tmp/out'))
  expect(() => at(wt, sheet(join(main, '.tmp/out/x.png')))).toThrow('through a symlink')
})

it('a folder asked for a file takes the default name inside it', () => {
  const f = make({ 'shots/a.png': '' })
  const inside = join(f.ws.root, '.tmp/new/sheet.png')
  for (const asked of ['.tmp/new/', '.tmp/new', 'res://.tmp/new'])
    expect(at(f.ws, sheet(asked))).toBe(inside)
  expect(at(f.ws, sheet('shots'))).toBe(join(f.ws.root, 'shots/sheet.png'))
  expect(at(f.ws, sheet('.tmp/new/named.png'))).toBe(join(f.ws.root, '.tmp/new/named.png'))
  expect(existsSync(join(f.ws.root, '.tmp/new'))).toBe(true)
})

it("none asked writes the default name in the job's folder", () => {
  const f = make()
  const job = new Job(f.ws, 'scene shot', {})
  try {
    const own = outputPath(
      { ws: f.ws, job },
      { asked: undefined, name: 'shots', kind: 'folder', overwrite: false },
    )
    expect(own).toBe(join(job.directory, 'shots'))
    expect(existsSync(own)).toBe(true)
  } finally {
    job.finish('passed', null)
  }
})

it('replaces an existing file under .tmp/, and elsewhere only with overwrite', () => {
  const f = make({ 'art/sheet.png': 'tracked' })
  f.write('.tmp/sheet.png', 'old')
  expect(at(f.ws, sheet('.tmp/sheet.png'))).toBe(join(f.ws.root, '.tmp/sheet.png'))
  const refused = () => at(f.ws, sheet('art/sheet.png'))
  expect(refused).toThrow('--overwrite')
  expect(readFileSync(join(f.ws.root, 'art/sheet.png'), 'utf8')).toBe('tracked')
  expect(at(f.ws, sheet('art/sheet.png', { overwrite: true }))).toBe(
    join(f.ws.root, 'art/sheet.png'),
  )
  expect(at(f.ws, sheet('art/new.png'))).toBe(join(f.ws.root, 'art/new.png'))
})

it('an output folder is refused outside .tmp/ once it holds files, unless overwrite', () => {
  const f = make({ 'shots/a.png': '' })
  const folder = (asked: string, overwrite = false) =>
    at(f.ws, { asked, name: 'shots', kind: 'folder', overwrite })
  mkdirSync(join(f.ws.root, 'empty'))
  expect(folder('empty')).toBe(join(f.ws.root, 'empty'))
  expect(() => folder('shots')).toThrow('holds files')
  expect(folder('shots', true)).toBe(join(f.ws.root, 'shots'))
  f.write('.tmp/shots/a.png', '')
  expect(folder('.tmp/shots')).toBe(join(f.ws.root, '.tmp/shots'))
  expect(() => folder('shots/a.png')).toThrow('is a file')
})

it('an output a record owns may replace only what the record lists, wherever it lies', () => {
  const f = make()
  f.write('.tmp/evidence/kept.png', '')
  f.write('.tmp/evidence/other.png', '')
  const kept = join(f.ws.root, '.tmp/evidence/kept.png')
  const owned = { paths: [kept], fix: 'pass a distinct --as' }
  expect(at(f.ws, sheet(kept, { owned }))).toBe(kept)
  expect(() => at(f.ws, sheet('.tmp/evidence/other.png', { owned }))).toThrow(
    'no earlier run wrote it, so it is kept: pass a distinct --as',
  )
})

it("a path the shell gave is taken from the shell's directory, and a refusal says so", () => {
  const f = make({ 'shots/a.png': '' })
  const home = process.cwd()
  process.chdir(join(f.ws.root, 'shots'))
  try {
    const shell = (asked: string) => at(f.ws, sheet(asked, { relativeTo: 'shell' }))
    expect(shell('b.png')).toBe(join(f.ws.root, 'shots/b.png'))
    expect(() => shell('a.png')).toThrow(`(given as a.png in ${join(f.ws.root, 'shots')})`)
    expect(() => shell('../../b.png')).toThrow(`(${f.ws.root})`)
  } finally {
    process.chdir(home)
  }
})
