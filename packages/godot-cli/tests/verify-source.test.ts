import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { git } from '../src/core/context.ts'
import { engineSteps } from '../src/operations/verify-engine.ts'
import { policySteps } from '../src/operations/verify-policies.ts'
import { gateToolChecks, lintScripts } from '../src/operations/verify-source.ts'
import { fixture, defined } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it("the gate's policy steps follow the profile", async () => {
  const f = fixture()
  fixtures.push(f)
  const ctx = { ws: f.ws, env: process.env, signal: new AbortController().signal }
  const steps = policySteps(ctx)
  expect(steps.map((s) => s.name)).toEqual(['names', 'profile', 'links', 'scenarios', 'assets'])
  expect(defined(steps[1]).action()).toBeNull()
  expect(defined(steps[2]).action()).toEqual({ checked: true })
  await expect(lintScripts(ctx, [])).resolves.toBeUndefined()
})

it('a profile without the name, asset and scenario policies runs the profile and links steps alone', () => {
  const f = fixture()
  fixtures.push(f)
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none' }))
  const ctx = { ws: f.ws, env: process.env, signal: new AbortController().signal }
  expect(policySteps(ctx).map((s) => s.name)).toEqual(['profile', 'links'])
})

/** A checkout whose profile budgets AGENTS.md at 10 tokens, with a doc over it. */
function budgetedCheckout() {
  const f = fixture({ 'AGENTS.md': 'x'.repeat(48), 'docs/other.md': '# Other\n' })
  fixtures.push(f)
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      policies: { docBudgets: { files: { 'AGENTS.md': 10 } } },
    }),
  )
  git(f.ws.root, ['add', 'godot-dev.json'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Budgets'])
  return { f, ctx: { ws: f.ws, env: process.env, signal: new AbortController().signal } }
}

it('a profile with doc budgets adds the docs step, which fails a doc over its budget', () => {
  const { ctx } = budgetedCheckout()
  const steps = policySteps(ctx)
  expect(steps.map((s) => s.name)).toEqual(['profile', 'links', 'docs'])
  expect(() => defined(steps[2]).action()).toThrow(
    expect.objectContaining({ code: 'DOCS_OVER_BUDGET' }),
  )
})

it("a commit's gate checks the docs only when it stages a budgeted doc or the budgets", () => {
  const { f, ctx } = budgetedCheckout()
  f.write('docs/other.md', '# Changed\n')
  git(f.ws.root, ['add', 'docs/other.md'])
  expect(policySteps(ctx, true).map((s) => s.name)).toEqual(['profile', 'links'])
  f.write('AGENTS.md', 'x'.repeat(44))
  git(f.ws.root, ['add', 'AGENTS.md'])
  expect(policySteps(ctx, true).map((s) => s.name)).toEqual(['profile', 'links', 'docs'])
  git(f.ws.root, ['reset', '-q', 'AGENTS.md'])
  f.write('godot-dev.json', readFileSync(join(f.ws.root, 'godot-dev.json'), 'utf8') + '\n')
  git(f.ws.root, ['add', 'godot-dev.json'])
  expect(policySteps(ctx, true).map((s) => s.name)).toEqual(['profile', 'links', 'docs'])
})

it("the gate's engine steps play no Godot test or scenario: those run on demand", async () => {
  const f = fixture()
  fixtures.push(f)
  const ctx = { ws: f.ws, env: process.env, signal: new AbortController().signal }
  const names: string[] = []
  await engineSteps(ctx, (name) => (names.push(name), Promise.resolve(true)), [])
  expect(names).toEqual(['import_cache', 'import', 'types', 'bare_load'])
})

it("verify FILES skips the project's TypeScript checks unless one of the files is its", () => {
  const f = fixture({ 'tsconfig.json': '{}', 'tools/cli.ts': '' })
  fixtures.push(f)
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      typescript: { project: 'tsconfig.json', sources: ['tools'] },
    }),
  )
  const ctx = { ws: f.ws, env: process.env, signal: new AbortController().signal }
  expect(gateToolChecks(ctx, { staged: false, files: ['README.md'] })).toEqual([])
  expect(gateToolChecks(ctx, { staged: false, files: ['tools/cli.ts'] }).length).toBeGreaterThan(0)
  expect(gateToolChecks(ctx, { staged: false, files: [] }).length).toBeGreaterThan(0)
})
