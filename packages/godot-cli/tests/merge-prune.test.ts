import { existsSync, mkdirSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

// A merge's landing prunes the main checkout's job store and evidence copies.
import { afterEach, expect, test } from 'vitest'

import { cleanup, commit, merge, pr, repos, type MergeData } from './merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

test('merge prunes the main checkout’s store once it lands: evidence past jobs.evidenceDays goes', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const old = join(r.root, '.tmp/evidence/old-sheet')
  mkdirSync(old, { recursive: true })
  const then = new Date(Date.now() - 20 * 86_400_000)
  utimesSync(old, then, then)
  const result = await merge(r, pr)
  expect(result.error).toBeNull()
  const data = result.data as MergeData & { pruned: { evidence: { removed: { path: string }[] } } }
  expect(data.pruned.evidence.removed.map((e) => e.path)).toEqual(['.tmp/evidence/old-sheet'])
  expect(existsSync(old)).toBe(false)
}, 30_000)
