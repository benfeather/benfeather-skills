// A headless play's turn: it is planned again and rebuilt when the tree moved, and takes what its
// plan then needs.
import { poolStatus, repositoryPool } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import { eachInTurn } from '../../src/scenario/turns.ts'
import { checkoutTree } from '../../src/verify/passes.ts'
import { cache } from '../support/fake-engine.ts'
import { inIsolation, useFixtures } from '../support/fixtures.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()

const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
const plan = (name: string): Plan => ({
  name,
  recipe: { ...recipe, covers: [] },
  args: [],
  timeout: 120,
})
const headless: ScenarioInput = {
  names: ['a'],
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
  render: 'headless',
}

it('a headless play on a tree that moved since the run planned is planned again, marked moved, and the run played on no one tree', async () => {
  const { f, ctx } = passCheckout(fixture)
  const replanned: string[] = []
  const turns = eachInTurn(ctx, headless, (_now, name) => {
    replanned.push(name)
    return plan(name)
  })
  expect(await turns.turn(plan('a'), (_now, turn) => Promise.resolve(turn.moved))).toBe(false)
  expect(turns.playedOn?.().tree).toBe(checkoutTree(ctx.ws))
  f.write('tests/b.gd', 'extends Node\n')
  expect(await turns.turn(plan('a'), (_now, turn) => Promise.resolve(turn.moved))).toBe(true)
  expect(replanned).toEqual(['a'])
  expect(turns.playedOn?.().tree).toBeUndefined()
})

it('a play in a project git does not track is planned again and marked moved each time, as its tree can not be told apart', async () => {
  const { ctx } = passCheckout(fixture)
  const untracked = { ...ctx, ws: { ...ctx.ws, gitRoot: null } }
  const replanned: string[] = []
  const turns = eachInTurn(untracked, headless, (_now, name) => {
    replanned.push(name)
    return plan(name)
  })
  expect(await turns.turn(plan('a'), (_now, turn) => Promise.resolve(turn.moved))).toBe(true)
  expect(replanned).toEqual(['a'])
  expect(turns.playedOn?.().tree).toBeUndefined()
})

it('a play whose plan starts more copies on the tree it finds takes a slot for each before it plays', async () => {
  const { f, ctx } = passCheckout(fixture)
  const more = { ...plan('a'), recipe: { ...plan('a').recipe, alone: false } }
  const turns = eachInTurn(ctx, headless, () => more)
  f.write('tests/b.gd', 'extends Node\n')
  const slots = await turns.turn(plan('a'), (now, turn) => {
    expect(turn.plan).toBe(more)
    const held = poolStatus(repositoryPool(now.ws)).holders
    return Promise.resolve(held.reduce((sum, holder) => sum + holder.slots, 0))
  })
  expect(slots).toBe(2)
})

inIsolation(
  'a play that imports first plays the tree the import left, whose pass the run may keep',
  async () => {
    const { f, ctx } = passCheckout(fixture)
    f.write('project.godot', '[application]\n')
    f.write('tests/clock.gd', 'class_name Clock\nextends Node\n')
    f.write('.tmp/fresh.cfg', cache([['Clock', 'tests/clock.gd']]))
    // An import that lists the class, and writes its script's .uid file to the checkout as Godot does.
    f.write(
      '.tmp/godot',
      `#!/bin/sh
case "$*" in *--version*) echo 4.7.2.stable; exit 0 ;; esac
while [ "$1" != --path ]; do shift; done
cp ${f.ws.root}/.tmp/fresh.cfg "$2/.godot/global_script_class_cache.cfg"
echo uid://clock > ${f.ws.root}/tests/clock.gd.uid
`,
    )
    const before = checkoutTree(ctx.ws)
    const turns = eachInTurn(ctx, headless, () => plan('a'))
    const imported = await turns.turn(plan('a'), (_now, turn) => Promise.resolve(turn.importCache))
    expect(imported).toMatchObject({ imported: true, classes: ['Clock'] })
    expect(checkoutTree(ctx.ws)).not.toBe(before)
    expect(turns.playedOn?.().tree).toBe(checkoutTree(ctx.ws))
  },
)

it('a play joins the one whose turn it is only while the tree stands, and is planned on it', async () => {
  const { f, ctx } = passCheckout(fixture)
  const turns = eachInTurn(ctx, headless, (_now, name) => plan(name))
  const other = { ...plan('b'), timeout: 60 }
  const joins = () => turns.join(other, (_now, turn) => Promise.resolve(turn))
  expect(await joins()).toBeUndefined()
  await turns.turn(plan('a'), async () => {
    const joined = await joins()
    expect(await joined?.played).toMatchObject({ plan: other, moved: false })
    f.write('tests/b.gd', 'extends Node\n')
    expect(await joins()).toBeUndefined()
    return true
  })
  expect(await turns.turn(other, (_now, turn) => Promise.resolve(turn.moved))).toBe(true)
  // The run now plays on the edited tree, so a join is planned again on that.
  await turns.turn(plan('a'), async () => {
    const joined = await joins()
    expect((await joined?.played)?.plan.timeout).toBe(120)
    return true
  })
})
