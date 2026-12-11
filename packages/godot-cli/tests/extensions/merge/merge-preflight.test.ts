// A branch behind its target: merge check refuses what its checks would refuse on the merged tree before
// committing the merge, so the commit hooks' gate never runs first on a tree that can't land.
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { cleanup, commit, land, merge, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A pre-commit hook in the repository that logs each run; returns the log's path.
 * @param r - The repositories.
 * @returns A pre-commit hook in the repository that logs each run.
 */
function gateLog(r: ReturnType<typeof repos>): string {
  const gated = join(r.f.dir, 'gate.log')
  const hook = join(r.root, '.git/hooks/pre-commit')
  writeFileSync(hook, `#!/bin/sh\necho gated >> "${gated}"\n`)
  chmodSync(hook, 0o755)
  return gated
}

it("a diverged branch's merged tree is refused before the commit hooks' gate runs, the merge left staged", async () => {
  const r = repos()
  commit(r.wt, 'art/hull.png', 'png')
  land(r, 'game/c.gd', 'extends Node\n')
  const gated = gateLog(r)
  const result = await merge(r)
  expect(result.error?.code).toBe('IMPORT_FILE_MISSING')
  expect(result.error?.details).toMatchObject({ files: ['art/hull.png'], worktree: r.wt })
  expect(existsSync(gated)).toBe(false)
  expect(git(r.wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).not.toBe('')
})

it("a diverged branch's input git ignores is refused before the commit hooks' gate runs, the merge left staged", async () => {
  const r = repos()
  // The profile's scenario runner is one git ignores: merge's checks would read a file it doesn't
  // push.
  commit(r.wt, '.gitignore', '.tmp/\ntests/scenarios/drive.gd\n')
  mkdirSync(join(r.wt, 'tests/scenarios'), { recursive: true })
  writeFileSync(join(r.wt, 'tests/scenarios/drive.gd'), 'extends SceneTree\n')
  land(r, 'game/c.gd', 'extends Node\n')
  const gated = gateLog(r)
  const result = await merge(r)
  expect(result.error?.code).toBe('INPUT_NOT_COMMITTED')
  expect(result.error?.details).toMatchObject({
    worktree: r.wt,
    files: [expect.stringContaining('tests/scenarios/drive.gd')],
  })
  expect(existsSync(gated)).toBe(false)
  expect(git(r.wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).not.toBe('')
  expect(git(r.wt, ['diff', '--cached', '--name-only'])).toContain('game/c.gd')
})

it('a refusal with no details of its own names the worktree, the merge left staged', async () => {
  const r = repos()
  commit(r.wt, 'godot_cli_tools/x.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  const result = await merge(r)
  expect(result.error?.code).toBe('RESERVED_PATH')
  expect(result.error?.details).toEqual({ worktree: r.wt })
  expect(git(r.wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).not.toBe('')
})
