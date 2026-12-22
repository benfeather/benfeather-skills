// An editor on macOS, which has no private display: one asked to stay off the desktop, or a
// worktree's, opens headless.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { editorProject, editorWorktree } from '../support/editor-project.ts'
import type { Fakes } from '../support/fakes.ts'
import { inProcess } from '../support/in-process.ts'
import { onPlatform } from '../support/platform.ts'
import { unhurriedS } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const later = (close: () => void) => {
  cleanup.push(close)
}

const opened = z.object({ registry: z.object({ pid: z.number() }) })

/**
 * Runs an editor operation as on macOS, where the registry lies under HOME and files each checkout
 * under its lowercased path.
 * @param f - The fakes.
 * @param root - The checkout.
 * @param name - The operation.
 * @param input - Its input.
 * @returns The operation's data.
 */
async function onMacOs(f: Fakes, root: string, name: string, input: object): Promise<unknown> {
  const env = f.env({
    HOME: f.dir,
    XDG_DATA_HOME: join(f.dir, 'Library/Application Support'),
    FAKE_MAC: '1',
  })
  const result = await onPlatform('darwin', () => inProcess(root, name, input, env))
  expect(result.error).toBeNull()
  return result.data
}

/**
 * The arguments the fake editor behind an opened editor's data was started with.
 * @param f - The fakes.
 * @param data - What editor start or restart gave.
 * @returns The arguments.
 */
function argumentsOf(f: Fakes, data: unknown): string {
  const { pid } = opened.parse(data).registry
  const lines = readFileSync(f.godotLog, 'utf8').split('\n')
  return lines.find((line) => line.startsWith(`args ${pid} `)) ?? ''
}

it('the main checkout opens headless when asked, and a restart keeps it so', async () => {
  const { root, f } = editorProject(later)
  const started = await onMacOs(f, root, 'editor start', { timeout: unhurriedS, headless: true })
  expect(argumentsOf(f, started)).toContain('--headless')
  const restarted = await onMacOs(f, root, 'editor restart', { timeout: unhurriedS, grace: 5 })
  expect(argumentsOf(f, restarted)).toContain('--headless')
  await onMacOs(f, root, 'editor stop', { grace: 5, main: true })
})

it('the main checkout opens on the desktop unless asked, and a restart keeps it so', async () => {
  const { root, f } = editorProject(later)
  const started = await onMacOs(f, root, 'editor start', { timeout: unhurriedS })
  expect(argumentsOf(f, started)).not.toContain('--headless')
  const restarted = await onMacOs(f, root, 'editor restart', { timeout: unhurriedS, grace: 5 })
  expect(argumentsOf(f, restarted)).not.toContain('--headless')
  await onMacOs(f, root, 'editor stop', { grace: 5, main: true })
})

it("a worktree's editor is headless unless drawn on the GPU, with ports of its own", async () => {
  const { root, f } = editorProject(later)
  const worktree = editorWorktree(root, 'side', later)
  const started = await onMacOs(f, worktree, 'editor start', { timeout: unhurriedS })
  expect(argumentsOf(f, started)).toMatch(/--headless .*--lsp-port \d+/u)
  await onMacOs(f, worktree, 'editor stop', { grace: 5 })
})

it("a worktree's editor drawn on the GPU opens no window, and a restart keeps it so", async () => {
  const { root, f } = editorProject(later)
  const worktree = editorWorktree(root, 'side', later)
  const input = { timeout: unhurriedS, render: 'gpu' }
  const started = await onMacOs(f, worktree, 'editor start', input)
  expect(started).toMatchObject({ started: { display: 'embedded' } })
  // --embedded opens no window, and crashes without --debug
  const windowless = /--embedded --debug .*--lsp-port \d+/u
  expect(argumentsOf(f, started)).toMatch(windowless)
  const restarted = await onMacOs(f, worktree, 'editor restart', { timeout: unhurriedS, grace: 5 })
  expect(argumentsOf(f, restarted)).toMatch(windowless)
  await onMacOs(f, worktree, 'editor stop', { grace: 5 })
})

it('an editor asked for both no window and the GPU is refused', async () => {
  const { root, f } = editorProject(later)
  const worktree = editorWorktree(root, 'side', later)
  const input = { headless: true, render: 'gpu' }
  const result = await onPlatform('darwin', () =>
    inProcess(worktree, 'editor start', input, f.env()),
  )
  expect(result.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
})

it('a headless editor is refused off macOS, where a private display does the job', async () => {
  const { root, f } = editorProject(later)
  const result = await onPlatform('linux', () =>
    inProcess(root, 'editor start', { headless: true }, f.env()),
  )
  expect(result.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
})
