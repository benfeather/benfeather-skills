// From a worker's worktree, image sheet and scenario run --out share one rule: read anywhere in this
// checkout, the main checkout or a checkout holding this one; write in this checkout or the others'
// .tmp. A refusal names the roots it allows.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace, writablePath } from '../../src/core/context.ts'
import { imageArgument, imageOutput } from '../../src/image/paths.ts'
import { fixture, scratch } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

function touch(path: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
  return path
}

/** A worktree of `root`'s repository at `path`, removed after the test. */
function worktree(root: string, path: string): string {
  git(root, ['worktree', 'add', '-q', '--detach', path])
  cleanup.push(() => {
    git(root, ['worktree', 'remove', '--force', path])
  })
  return path
}

/** A folder outside every checkout, removed after the test. */
function outside(): string {
  mkdirSync(scratch, { recursive: true })
  const folder = mkdtempSync(join(scratch, 'outside-'))
  cleanup.push(() => {
    rmSync(folder, { recursive: true, force: true })
  })
  return folder
}

/** A main checkout, and a worker's worktree under its .agents/worktrees, as the orchestrator makes. */
function workerCheckout() {
  const repo = fixture({ 'project.godot': 'config_version=5\n', 'assets/concept.png': '' })
  cleanup.push(repo.close)
  const main = repo.ws.root
  const wt = worktree(main, join(main, '.agents/worktrees/task'))
  const ctx = { ws: workspace(wt), env: {}, signal: new AbortController().signal }
  return { main, wt, ctx }
}

it("a worktree reads an image in the main checkout's assets", () => {
  const { main, ctx } = workerCheckout()
  const concept = join(main, 'assets/concept.png')
  expect(imageArgument(ctx, `${concept}=Concept`)).toEqual({ source: concept, label: 'Concept' })
})

it('a worktree reads and writes in its own .tmp', () => {
  const { wt, ctx } = workerCheckout()
  const own = touch(join(wt, '.tmp/own.png'))
  expect(imageArgument(ctx, '.tmp/own.png').source).toBe(own)
  expect(imageArgument(ctx, own).source).toBe(own)
  for (const out of ['.tmp/sheet.png', join(wt, '.tmp/sheet.png')]) {
    expect(imageOutput(ctx, out)).toBe(join(wt, '.tmp/sheet.png'))
    expect(writablePath(ctx.ws, out)).toBe(join(wt, '.tmp/sheet.png'))
  }
})

it("a worktree writes under the main checkout's .tmp/evidence, as scenario run --out does", () => {
  const { main, ctx } = workerCheckout()
  const out = join(main, '.tmp/evidence/sheet.png')
  expect(imageOutput(ctx, out)).toBe(out)
  expect(writablePath(ctx.ws, out)).toBe(out)
})

it('a path outside both checkouts is refused, naming the roots it may lie under', () => {
  const { main, wt, ctx } = workerCheckout()
  const stray = touch(join(outside(), 'stray.png'))
  for (const refuse of [
    () => imageArgument(ctx, stray),
    () => imageOutput(ctx, stray),
    () => writablePath(ctx.ws, stray),
  ]) {
    expect(refuse).toThrow(`this checkout (${wt})`)
    expect(refuse).toThrow(`the main checkout`)
    expect(refuse).toThrow(main)
  }
})

it('a worktree writes nowhere in the main checkout but its .tmp, and says so', () => {
  const { main, ctx } = workerCheckout()
  expect(() => imageOutput(ctx, join(main, 'assets/sheet.png'))).toThrow(
    `the main checkout's .tmp (${join(main, '.tmp')})`,
  )
})

it("a worker reads a coordinator's assets and writes its .tmp, when the coordinator is a worktree", () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n', 'assets/concept.png': '' })
  cleanup.push(repo.close)
  const coordinator = worktree(repo.ws.root, join(outside(), 'coordinator'))
  const wt = worktree(repo.ws.root, join(coordinator, '.agents/worktrees/task'))
  const ctx = { ws: workspace(wt), env: {}, signal: new AbortController().signal }
  const concept = join(coordinator, 'assets/concept.png')
  expect(imageArgument(ctx, concept).source).toBe(concept)
  const out = join(coordinator, '.tmp/evidence/sheet.png')
  expect(imageOutput(ctx, out)).toBe(out)
  expect(() => imageOutput(ctx, join(coordinator, 'assets/sheet.png'))).toThrow(
    `the checkout holding this one's .tmp (${join(coordinator, '.tmp')})`,
  )
})
