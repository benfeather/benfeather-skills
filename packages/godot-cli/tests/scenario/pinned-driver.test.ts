// A scenario's driver in a private project: a draft the project lacks is linked in from the
// checkout, except in a run on pinned sources (merge's), which plays the tree's driver alone.
import { mkdirSync, mkdtempSync, readlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { pinnedEnv } from '../../src/core/pinned-sources.ts'
import type { Plan } from '../../src/scenario/plan.ts'
import { sitedPlan } from '../../src/scenario/visible-driver.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

/** The first repeat, with no shots to scope. */
const first = { index: 0, stem: undefined, repeat: 0 }

const draft: Plan = {
  name: 'draft',
  recipe: {
    script: '.tmp/draft.gd',
    args: [],
    alone: true,
    early: 0,
    late: null,
    lateWait: 1,
    covers: [],
  },
  args: [],
  timeout: 120,
}

/** A checkout holding the draft, and an empty private project in its job folder. */
function site() {
  const f = fixture({ 'project.godot': '[application]\n', '.tmp/draft.gd': 'extends Node\n' })
  mkdirSync(join(f.ws.root, '.tmp/jobs'), { recursive: true })
  return { f, project: mkdtempSync(join(f.ws.root, '.tmp/jobs/project-')) }
}

it("a draft the project lacks is linked in from the checkout's", () => {
  const { f, project } = site()
  const played = sitedPlan({ ws: f.ws, env: {} }, project, draft, first)
  expect(readlinkSync(join(project, played.recipe.script))).toBe(join(f.ws.root, '.tmp/draft.gd'))
})

it("a pinned run refuses a driver its tree lacks, never linking the checkout's", () => {
  const { f, project } = site()
  const env = pinnedEnv('a'.repeat(40))
  expect(() => sitedPlan({ ws: f.ws, env }, project, draft, first)).toThrow(
    expect.objectContaining({ code: 'DRIVER_NOT_COMMITTED' }),
  )
})

it("a pinned run refuses a driver under .godot/, the checkout's import cache the project copies", () => {
  const { f, project } = site()
  mkdirSync(join(project, '.godot'))
  writeFileSync(join(project, '.godot/draft.gd'), 'extends Node\n')
  const cached = { ...draft, recipe: { ...draft.recipe, script: '.godot/draft.gd' } }
  expect(() =>
    sitedPlan({ ws: f.ws, env: pinnedEnv('a'.repeat(40)) }, project, cached, first),
  ).toThrow(expect.objectContaining({ code: 'DRIVER_NOT_COMMITTED' }))
})
