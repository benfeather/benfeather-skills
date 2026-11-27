// A branch behind its target: merge refuses what its checks would refuse on the merged tree before
// committing the merge, so the commit hooks' gate never runs first on a tree that can't land.
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { cleanup, commit, land, merge, originTip, pr, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it("a diverged branch's merged tree is refused before the commit hooks' gate runs, the merge left staged", async () => {
  const r = repos()
  commit(r.wt, 'art/hull.png', 'png')
  land(r, 'game/c.gd', 'extends Node\n')
  const gated = join(r.f.dir, 'gate.log')
  const hook = join(r.root, '.git/hooks/pre-commit')
  writeFileSync(hook, `#!/bin/sh\necho gated >> "${gated}"\n`)
  chmodSync(hook, 0o755)
  const tip = originTip(r)
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('IMPORT_FILE_MISSING')
  expect(result.error?.details).toMatchObject({ files: ['art/hull.png'], worktree: r.wt })
  expect(existsSync(gated)).toBe(false)
  expect(git(r.wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).not.toBe('')
  expect(originTip(r)).toBe(tip)
  expect(r.gh.prs()).toEqual([])
})
