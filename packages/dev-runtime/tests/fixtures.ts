// A checkout to run in: a scratch folder standing for a repository's main checkout.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect } from 'vitest'

import type { Workspace } from '../src/index.ts'

/** A scratch checkout of its own, and the removal of it. */
export function checkout(name = 'repo'): { ws: Workspace; close: () => void } {
  const base = join(tmpdir(), 'dev-runtime-tests')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, `${name}-`))
  const ws: Workspace = {
    root,
    commonDir: join(root, '.git'),
    mainRoot: root,
    isWorktree: false,
    state: join(root, '.tmp/dev-runtime'),
    hasGit: false,
  }
  return {
    ws,
    close: () => {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

/** Resolves once `ready` holds, polling, or fails after five seconds. */
export async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}
