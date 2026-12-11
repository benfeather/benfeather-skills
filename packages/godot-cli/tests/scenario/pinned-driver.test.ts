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

/**
 * A checkout holding the draft, and an empty private project in its job folder.
 * @returns A checkout holding the draft, and an empty private project in its job folder.
 */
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

/**
 * The draft plan with its driver at `script`.
 * @param script - The script.
 * @returns The draft plan with its driver at `script`.
 */
const at = (script: string): Plan => ({ ...draft, recipe: { ...draft.recipe, script } })

/**
 * A pinned run's site whose private project holds game/driver.gd, as the tree supplies it.
 * @returns A pinned run's site whose private project holds game/driver.gd, as the tree supplies it.
 */
function pinnedSite() {
  const { f, project } = site()
  mkdirSync(join(project, 'game'))
  writeFileSync(join(project, 'game/driver.gd'), 'extends Node\n')
  return { ctx: { ws: f.ws, env: pinnedEnv('a'.repeat(40)) }, project, root: f.ws.root }
}

it('a pinned run plays a committed driver however its path is spelt: ./game/ or absolute', () => {
  const { ctx, project, root } = pinnedSite()
  for (const script of ['./game/driver.gd', join(root, 'game/driver.gd')]) {
    const played = sitedPlan(ctx, project, at(script), first)
    expect(played.recipe.script).toBe('game/driver.gd')
  }
})

it('a pinned run refuses a driver that reaches .godot/ through a parent step', () => {
  const { ctx, project } = pinnedSite()
  mkdirSync(join(project, '.godot'))
  writeFileSync(join(project, '.godot/draft.gd'), 'extends Node\n')
  expect(() => sitedPlan(ctx, project, at('game/../.godot/draft.gd'), first)).toThrow(
    expect.objectContaining({ code: 'DRIVER_NOT_COMMITTED' }),
  )
})

it('a driver outside the checkout is refused, pinned or not', () => {
  const { f, project } = site()
  for (const env of [{}, pinnedEnv('a'.repeat(40))])
    expect(() => sitedPlan({ ws: f.ws, env }, project, at('../outside.gd'), first)).toThrow(
      expect.objectContaining({ code: 'PATH_OUTSIDE_WORKSPACE' }),
    )
})

it('each repeat plays the one link its first made', () => {
  const { f, project } = site()
  const played = sitedPlan({ ws: f.ws, env: {} }, project, draft, first)
  const again = sitedPlan({ ws: f.ws, env: {} }, project, draft, { ...first, repeat: 1 })
  expect(again.recipe.script).toBe(played.recipe.script)
})
