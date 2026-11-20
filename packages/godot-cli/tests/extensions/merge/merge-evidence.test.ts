// merge's evidence: what it copies into the main checkout's .tmp/evidence/<as>/, and what it leaves.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { cleanup, commit, merge, pr, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it('evidence that is the --as folder, or a folder in it, stays where it is', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp/evidence/753/shots'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/evidence/753/shots/a.png'), 'png')
  const result = await merge(r, {
    ...pr,
    evidence: ['.tmp/evidence/753', '.tmp/evidence/753/shots'],
    as: '753',
  })
  expect(result.error).toBeNull()
  expect(readFileSync(join(r.root, '.tmp/evidence/753/shots/a.png'), 'utf8')).toBe('png')
  // Nothing is copied into itself.
  expect(existsSync(join(r.root, '.tmp/evidence/753/753'))).toBe(false)
  expect(existsSync(join(r.root, '.tmp/evidence/753/shots/shots'))).toBe(false)
})
