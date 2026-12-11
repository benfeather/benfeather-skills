// copyEvidence's edges, on one checkout with no worktree: names that look like job ids but are
// paths, clashes with copies an earlier run kept, and items given twice under two names.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { Job } from '../../../src/core/jobs.ts'
import { copyEvidence, evidenceFolder } from '../../../src/extensions/merge/merge-evidence.ts'
import { useFixtures } from '../../support/fixtures.ts'

const fixture = useFixtures()

/**
 * A checkout with notes.md and a passed job, and the folder its evidence goes to.
 * @returns A checkout with notes.md and a passed job, and the folder its evidence goes to.
 */
function checkout() {
  const f = fixture({ 'project.godot': '[application]\n', 'notes.md': 'notes', 'shot.png': 'png' })
  const job = new Job(f.ws, 'verify', {})
  job.finish('passed', {})
  return { f, id: job.record.id, folder: join(f.ws.root, '.tmp/evidence/run') }
}

/**
 * The evidence a job pin left in the checkout's state.
 * @param state - The state.
 * @returns The evidence a job pin left in the checkout's state.
 */
const pins = (state: string) =>
  existsSync(join(state, 'evidence')) ? readdirSync(join(state, 'evidence')) : []

it('a bare file name no job has is a path in the checkout, with no worktree named', () => {
  const { f, folder } = checkout()
  for (const worktree of [null, '']) {
    const copied = copyEvidence(f.ws, { worktree, folder, items: ['notes.md'] })
    expect(copied).toEqual([{ item: 'notes.md', kind: 'path', copiedTo: join(folder, 'notes.md') }])
  }
})

it('a copy onto one an earlier run kept for another item clashes, and unpins the jobs it pinned', () => {
  const { f, id, folder } = checkout()
  const kept = [{ item: 'other.md', kind: 'path' as const, copiedTo: join(folder, 'notes.md') }]
  expect(() =>
    copyEvidence(f.ws, { worktree: null, folder, items: [id, 'notes.md'], kept }),
  ).toThrow(expect.objectContaining({ code: 'EVIDENCE_CLASH' }))
  expect(pins(f.ws.state)).toEqual([])
})

it('the item an earlier run kept, or one file named two ways, copies without a clash', () => {
  const { f, folder } = checkout()
  const kept = [{ item: 'notes.md', kind: 'path' as const, copiedTo: join(folder, 'notes.md') }]
  const items = ['notes.md', join(f.ws.root, 'notes.md')]
  expect(copyEvidence(f.ws, { worktree: null, folder, items, kept })).toHaveLength(2)
})

it('a folder where a copied file would go is refused, and the pinned jobs unpinned', () => {
  const { f, id, folder } = checkout()
  mkdirSync(join(folder, 'notes.md'), { recursive: true })
  expect(() => copyEvidence(f.ws, { worktree: null, folder, items: [id, 'notes.md'] })).toThrow(
    expect.objectContaining({ code: 'OUTPUT_EXISTS' }),
  )
  expect(pins(f.ws.state)).toEqual([])
})

it('a rejected item unpins the jobs found beside it', () => {
  const { f, id, folder } = checkout()
  expect(() =>
    copyEvidence(f.ws, { worktree: null, folder, items: [id, 'notes.md', 'failed:nope'] }),
  ).toThrow(expect.objectContaining({ code: 'EVIDENCE_NOT_JOB' }))
  expect(pins(f.ws.state)).toEqual([])
})

it('a job that cannot be pinned for want of a writable store stops with that failure', () => {
  const { f, id, folder } = checkout()
  writeFileSync(join(f.ws.state, 'evidence'), 'not a folder')
  expect(() => copyEvidence(f.ws, { worktree: null, folder, items: [id] })).toThrow(
    expect.objectContaining({ code: 'ENOTDIR' }),
  )
})

it('--as takes a folder name only', () => {
  const { f } = checkout()
  expect(() => evidenceFolder(f.ws, { as: '../up', branch: 'b' })).toThrow(
    expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
  )
})
