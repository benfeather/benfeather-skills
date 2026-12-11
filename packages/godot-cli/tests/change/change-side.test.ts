// What each side of a change holds at a path, and its text there, on a real repository.
import { symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it } from 'vitest'

import { type Side, sideHolds, sideText } from '../../src/change/change-side.ts'
import { deletedDigest } from '../../src/change/mark.ts'

function sides() {
  const r = repo({ 'kept.txt': 'kept\n', 'gone.txt': 'gone\n' })
  const head = r.git(['rev-parse', 'HEAD'])
  r.write('staged.txt', 'staged\n')
  r.git(['add', 'staged.txt'])
  symlinkSync('kept.txt', join(r.ws.root, 'alias.txt'))
  const mark: Side = {
    kind: 'mark',
    mark: { kind: 'mark', head, digests: { 'gone.txt': deletedDigest, 'kept.txt': 'file:abc' } },
  }
  return { r, head, mark }
}

it('each side holds what its state holds: the index what is staged, a mark what it digested or its commit holds', () => {
  const { r, mark } = sides()
  const holds = (side: Side) =>
    ['kept.txt', 'gone.txt', 'staged.txt', 'alias.txt', 'none.txt'].filter((path) =>
      sideHolds(r.ws, side, path),
    )
  expect(holds({ kind: 'index' })).toEqual(['kept.txt', 'gone.txt', 'staged.txt'])
  expect(holds({ kind: 'worktree' })).toEqual(['kept.txt', 'gone.txt', 'staged.txt', 'alias.txt'])
  expect(holds({ kind: 'tree', commit: null })).toEqual([])
  expect(holds(mark)).toEqual(['kept.txt'])
})

it("each side's text is its file's content or link's target; a mark reads its commit for paths it kept no digest of", () => {
  const { r, mark } = sides()
  expect(sideText(r.ws, { kind: 'worktree' }, 'alias.txt')).toBe('kept.txt')
  expect(sideText(r.ws, { kind: 'worktree' }, 'none.txt')).toBeUndefined()
  expect(sideText(r.ws, { kind: 'index' }, 'staged.txt')).toBe('staged\n')
  expect(sideText(r.ws, { kind: 'tree', commit: null }, 'kept.txt')).toBeUndefined()
  r.write('later.txt', 'later\n')
  expect(sideText(r.ws, mark, 'later.txt')).toBeUndefined()
  expect(() => sideText(r.ws, mark, 'kept.txt')).toThrow(ToolError)
})
