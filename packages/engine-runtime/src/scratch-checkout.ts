// A checkout to run in: a scratch folder standing for a repository's main checkout.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Workspace } from './workspace.ts'

/**
 * A scratch checkout of its own, and the removal of it.
 * @param name - The checkout folder's name.
 * @returns The checkout, and what removes it.
 */
export function checkout(name = 'repo'): { ws: Workspace; close: () => void } {
  const base = join(tmpdir(), 'engine-runtime-tests')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, `${name}-`))
  const ws: Workspace = {
    root,
    gitRoot: null,
    commonDir: join(root, '.git'),
    mainRoot: root,
    isWorktree: false,
    state: join(root, '.tmp/engine-runtime'),
  }
  return {
    ws,
    close: () => {
      rmSync(root, { recursive: true, force: true })
    },
  }
}
