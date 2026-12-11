// From a worker's worktree, the image commands read anywhere in this checkout, the main checkout or
// a checkout holding this one (where they write is an output's rule: tests/output). A refusal names
// the roots it allows.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { imageArgument } from '../../src/image/paths.ts'
import { fixture, scratch } from '../support/fixtures.ts'
import { onPlatform } from '../support/platform.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

function touch(path: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
  return path
}

/**
 * A worktree of `root`'s repository at `path`, removed after the test.
 * @param root - The root folder.
 * @param path - The path.
 * @returns A worktree of `root`'s repository at `path`, removed after the test.
 */
function worktree(root: string, path: string): string {
  git(root, ['worktree', 'add', '-q', '--detach', path])
  cleanup.push(() => {
    git(root, ['worktree', 'remove', '--force', path])
  })
  return path
}

/**
 * A folder outside every checkout, removed after the test.
 * @returns A folder outside every checkout, removed after the test.
 */
function outside(): string {
  mkdirSync(scratch, { recursive: true })
  const folder = mkdtempSync(join(scratch, 'outside-'))
  cleanup.push(() => {
    rmSync(folder, { recursive: true, force: true })
  })
  return folder
}

/**
 * A main checkout, and a worker's worktree under its .agents/worktrees, as the orchestrator makes.
 * @returns A main checkout, and a worker's worktree under its .agents/worktrees, as the
 *   orchestrator makes.
 */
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

it('a worktree reads in its own .tmp', () => {
  const { wt, ctx } = workerCheckout()
  const own = touch(join(wt, '.tmp/own.png'))
  expect(imageArgument(ctx, '.tmp/own.png').source).toBe(own)
  expect(imageArgument(ctx, own).source).toBe(own)
})

it('a path outside both checkouts is refused, naming the roots it may lie under', () => {
  const { main, wt, ctx } = workerCheckout()
  const stray = touch(join(outside(), 'stray.png'))
  const refuse = () => imageArgument(ctx, stray)
  expect(refuse).toThrow(`this checkout (${wt})`)
  expect(refuse).toThrow(`the main checkout`)
  expect(refuse).toThrow(main)
})

it("a worker reads a coordinator's assets, when the coordinator is a worktree", () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n', 'assets/concept.png': '' })
  cleanup.push(repo.close)
  const coordinator = worktree(repo.ws.root, join(outside(), 'coordinator'))
  const wt = worktree(repo.ws.root, join(coordinator, '.agents/worktrees/task'))
  const ctx = { ws: workspace(wt), env: {}, signal: new AbortController().signal }
  const concept = join(coordinator, 'assets/concept.png')
  expect(imageArgument(ctx, concept).source).toBe(concept)
})

it("a user:// image is looked for in the project's own data folder, Godot's on macOS", async () => {
  const repo = fixture({ 'project.godot': 'config/name="My: Game"\n' })
  cleanup.push(repo.close)
  const ctx = { ws: repo.ws, env: {}, signal: new AbortController().signal }
  const looked = (platform: NodeJS.Platform) =>
    onPlatform(platform, () => {
      try {
        imageArgument(ctx, 'user://shot.png')
      } catch (error) {
        return String(error)
      }
      return 'found'
    })
  expect(await looked('linux')).toContain('/godot/app_userdata/My_ Game/shot.png')
  expect(await looked('darwin')).toContain('/Godot/app_userdata/My_ Game/shot.png')
})
