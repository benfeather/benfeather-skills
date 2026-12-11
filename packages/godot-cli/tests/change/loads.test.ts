// Whether a run could have loaded a path before a change, and the reference graph as the tree
// stood then, read through a change set.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import type { ChangeSet } from '../../src/change/change-set.ts'
import { beforeGraph, loadedBefore } from '../../src/change/loads.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/**
 * A set that deleted game/gone.gd, whose before text `before` gives.
 * @param before - The state before.
 * @returns A set that deleted game/gone.gd, whose before text `before` gives.
 */
const deleting = (before: () => string | undefined): ChangeSet => ({
  source: { kind: 'uncommitted' },
  paths: [{ path: 'game/gone.gd', difference: 'deleted', entry: { before: 'file' } }],
  merging: [],
  said: 'the uncommitted change',
  heldBefore: () => true,
  text: before,
})

it('a test could always have been loaded before, by its path', () => {
  const f = setup({ 'project.godot': '' })
  const set = deleting(() => undefined)
  expect(loadedBefore(f.ws, set, 'tests/gone_test.gd')).toBe(true)
})

it('the graph before a change reads a path with no text then as empty, and has none when the text is unknown', () => {
  const f = setup({ 'project.godot': '', 'game/kept.gd': 'extends Node\n' })
  expect(
    beforeGraph(
      f.ws,
      deleting(() => undefined),
    ),
  ).toBeDefined()
  const unknown = () => {
    throw new ToolError('MARK_TEXT_UNKNOWN', 'a digest only')
  }
  expect(beforeGraph(f.ws, deleting(unknown))).toBeUndefined()
  const broken = () => {
    throw new ToolError('GIT_FAILED', 'git broke')
  }
  expect(() => beforeGraph(f.ws, deleting(broken))).toThrow('git broke')
})
