import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { engineSteps } from '../../src/verify/engine.ts'
import { policySteps } from '../../src/verify/policies.ts'
import { lintScripts } from '../../src/verify/source.ts'
import { fixture, defined } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it("the gate's policy steps follow the profile", async () => {
  const f = fixture()
  fixtures.push(f)
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const steps = policySteps(ctx)
  expect(steps.map((s) => s.name)).toEqual(['names', 'profile', 'links', 'scenarios', 'assets'])
  expect(defined(steps[1]).action()).toBeNull()
  expect(defined(steps[2]).action()).toEqual({ checked: true })
  await expect(lintScripts(ctx, [])).resolves.toBeUndefined()
})

it('a profile without the name and scenario policies runs the profile, links and assets steps alone', () => {
  const f = fixture()
  fixtures.push(f)
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none' }))
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  expect(policySteps(ctx).map((s) => s.name)).toEqual(['profile', 'links', 'assets'])
})

it.each([
  { policies: { links: false }, expected: ['profile', 'assets'] },
  { policies: { assets: false }, expected: ['profile', 'links'] },
  { policies: { links: false, assets: false }, expected: ['profile'] },
])('the gate honours policy overrides $policies', ({ policies, expected }) => {
  const f = fixture()
  fixtures.push(f)
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', policies }))
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const steps = policySteps(ctx)
  expect(steps.map((step) => step.name)).toEqual(expected)
  expect(defined(steps.find((step) => step.name === 'profile')).action()).toBeNull()
})

it("the gate's engine steps play no Godot test or scenario: those run on demand", async () => {
  const f = fixture()
  fixtures.push(f)
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const names: string[] = []
  await engineSteps(ctx, (name) => (names.push(name), Promise.resolve(true)), [])
  expect(names).toEqual(['import_cache', 'import', 'types', 'bare_load'])
})
