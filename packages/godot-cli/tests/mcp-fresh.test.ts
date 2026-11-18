// A repo MCP server whose code or profile changed since it started runs calls in a fresh process.
import '../src/operations/index.ts'
import { realpathSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { routedCheckout } from '../src/core/context.ts'
import { codeStamp, freshNote, freshResult } from '../src/operations/mcp-fresh.ts'
import { callOperation, callTool } from '../src/operations/mcp-repo-server.ts'
import { fixture, defined } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none' }))
  return f
}

it('a changed profile moves the stamp a server started with', () => {
  const f = setup()
  const before = codeStamp(f.ws)
  const later = new Date(Date.now() + 60_000)
  utimesSync(join(f.ws.root, 'godot-dev.json'), later, later)
  expect(codeStamp(f.ws)).toBeGreaterThan(before)
})

it('a call runs in this process while current, and afresh with a note once stale', async () => {
  const f = setup()
  const signal = new AbortController().signal
  const current = await callOperation(f.ws, { name: 'job list', input: {}, signal })
  expect(current.isError).toBe(false)
  expect(defined(current.content[0]).text).not.toContain(freshNote)
  expect(defined(current.content[0]).text).toContain(`checkout: ${f.ws.root} (the main checkout)`)
  const stale = await callOperation(f.ws, { name: 'job list', input: {}, signal }, 0)
  expect(stale.isError).toBe(false)
  expect(stale.structuredContent).toMatchObject({ ok: true, operation: 'job list', data: [] })
  expect(defined(stale.content[0]).text).toContain(freshNote)
}, 30_000)

it("a fresh process's error is the call's, and one stopped before its result is named", async () => {
  const f = setup()
  const unknown = await freshResult(f.ws, 'no such', {}, { signal: new AbortController().signal })
  expect(unknown.error?.code).toBe('INVALID_ARGUMENT')
  const controller = new AbortController()
  const stopped = freshResult(f.ws, 'job list', {}, { signal: controller.signal })
  controller.abort()
  expect((await stopped).error?.code).toBe('FRESH_PROCESS_FAILED')
}, 30_000)

it('a call that names a worktree of this repository runs there, and names it', async () => {
  const f = setup()
  const worktree = join(f.ws.root, '.tmp/wt')
  Bun.spawnSync(['git', 'worktree', 'add', '-q', '-b', 'side', worktree], { cwd: f.ws.root })
  const signal = new AbortController().signal
  const routed = await callTool(
    f.ws,
    { name: 'job list', input: { checkout: worktree }, signal },
    codeStamp(f.ws),
  )
  expect(routed.isError).toBe(false)
  expect(defined(routed.content[0]).text).toContain(
    `checkout: ${realpathSync(worktree)} (a worktree)`,
  )
  // Its own checkout, by root or by any folder inside it, is no other checkout.
  expect(routedCheckout(f.ws, f.ws.root)).toBeNull()
  expect(routedCheckout(f.ws)).toBeNull()
  expect(routedCheckout(f.ws, worktree)?.root).toBe(realpathSync(worktree))
}, 30_000)

it('a call that names a checkout of another repository, or no checkout, is refused', async () => {
  const f = setup()
  const other = setup()
  const signal = new AbortController().signal
  for (const checkout of [other.ws.root, join(f.ws.root, 'missing')]) {
    const refused = await callTool(
      f.ws,
      { name: 'job list', input: { checkout }, signal },
      codeStamp(f.ws),
    )
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({ error: { code: 'CHECKOUT_NOT_FOUND' } })
  }
})
