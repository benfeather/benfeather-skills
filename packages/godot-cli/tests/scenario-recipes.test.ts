import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { execute } from '../src/core/operations.ts'
import '../src/operations/index.ts'
import { lateJoinerRisk, recipeLine } from '../src/operations/scenario-recipes.ts'
import { removeWork, work } from './scenario-work.ts'

afterEach(() => {
  removeWork()
})

it('a late-joiner recipe risks a deadlock only when fewer join early than the host awaits', () => {
  const recipe = work('', {}).recipe
  const late = { ...recipe, late: 'Scenario: ready', args: ['--auto-start'] }
  expect(lateJoinerRisk(late, '--peers')).toContain("--peers 1, the runner's default")
  expect(lateJoinerRisk({ ...late, args: ['--auto-start', '--peers', '0'] }, '--peers')).toBeNull()
  expect(lateJoinerRisk({ ...late, early: 1 }, '--peers')).toBeNull()
  expect(lateJoinerRisk({ ...late, early: 1, args: ['--peers', '2'] }, '--peers')).toContain(
    'only 1 joins',
  )
  expect(lateJoinerRisk(recipe, '--peers')).toBeNull()
  expect(lateJoinerRisk({ ...late, alone: true }, '--peers')).toBeNull()
})

it('scenario list gives each recipe its players, drawing, timeout and options on one line', () => {
  const recipe = work('', {}).recipe
  expect(recipeLine('plain', { ...recipe, args: ['--seed', '1'] })).toBe(
    'plain  (host+client)  --seed 1',
  )
  expect(
    recipeLine('busy', {
      ...recipe,
      early: 2,
      late: 'Scenario: ready',
      render: 'gpu',
      timeout: 900,
    }),
  ).toBe(
    'busy  (host+client, +2 early, late joiner on "Scenario: ready", render gpu, timeout 900 s)',
  )
  expect(recipeLine('solo', { ...recipe, alone: true, late: '' })).toBe('solo  (alone)')
  expect(recipeLine('look', { ...recipe, alone: true, shots: true })).toBe('look  (alone, shots)')
  expect(recipeLine('aa', { ...recipe, alone: true, sweep: true })).toBe('aa  (alone, sweep)')
})

it('a recipe that misses a field fails SCENARIO_INVALID naming its entry and field', async () => {
  const root = mkdtempSync(join(tmpdir(), 'recipes-'))
  try {
    writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
    writeFileSync(
      join(root, 'godot-dev.json'),
      JSON.stringify({ scenarios: { manifest: 'recipes.json', runner: 'driver.gd' } }),
    )
    writeFileSync(join(root, 'recipes.json'), JSON.stringify({ broken: { args: [] } }))
    const listed = await execute('scenario list', {}, root)
    expect(listed.error?.code).toBe('SCENARIO_INVALID')
    expect(listed.error?.message).toContain('recipes.json has entries')
    expect(listed.error?.message).toContain('broken.script: missing (a string)')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
