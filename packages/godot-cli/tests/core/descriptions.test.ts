import '../../src/registry.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { renderUsage } from 'citty'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { commandTree } from '../../src/core/command.ts'
import { type Context, operations } from '../../src/core/operations.ts'
import { policySteps } from '../../src/verify/policies.ts'
import { requireSteps } from '../../src/verify/step-cases.ts'
import { useFixtures, defined } from '../support/fixtures.ts'

const fixture = useFixtures()

// The checks' operations, whose every field MCP clients discover by its description.
const described = [
  'format',
  'format comments',
  'check links',
  'check docs',
  'check names',
  'check library',
  'check options',
  'check bare-load',
  'check tools',
  'assets audit',
  'assets generated',
  'verify',
]

function isDescribed(property: Readonly<{ description?: string }>): boolean {
  return (property.description ?? '') !== ''
}

it('each check operation says when to use it and describes every field', () => {
  for (const name of described) {
    const op = defined(operations.get(name))
    expect(op.description.length).toBeGreaterThan(60)
    const schema = z.toJSONSchema(op.schema) as {
      properties: Record<string, { description?: string }>
    }
    for (const [field, property] of Object.entries(schema.properties))
      expect({ name, field, described: isDescribed(property) }).toEqual({
        name,
        field,
        described: true,
      })
  }
})

it("godot-dev help and catalog state what holds for every operation's call", async () => {
  const help = await renderUsage(commandTree())
  for (const text of [help, defined(operations.get('catalog')).description])
    for (const fact of [
      'Exit status: 0 when the operation succeeded, 1 when it failed, 2 when the command line was invalid',
      'an unknown flag fails before anything runs',
      '--json prints one result, {version, ok, operation, jobId, data, error}',
      '{code, message, details, retryable}',
      'waits 90 s for the checkout lease',
      'RESOURCE_BUSY',
      'in the order they asked',
      'godot-dev://workspace',
    ])
      expect(text).toContain(fact)
})

it('says what gets a GUT test and how a failure names it', () => {
  const description = defined(operations.get('test')).description
  expect(description).toContain("A change to a system's logic gets a GUT test")
  expect(description).toContain('<file>.<function> with its assertion and line')
})

it("check tools warns that Fallow's fix removes an export no module uses yet", () => {
  expect(defined(operations.get('check tools')).description).toContain(
    "Fallow's fix removes unused exports: restore one you still mean to use",
  )
})

it('engine run says Godot writes the checkout itself, not a private copy', () => {
  const description = defined(operations.get('engine run')).description
  expect(description).toContain('Godot runs on the checkout itself, not a copy')
  expect(description).not.toContain('private copy')
})

it('a passing check tools prints one line a step, then its verdict', () => {
  const text = defined(defined(operations.get('check tools')).text)
  const steps = [
    { step: 'tool_lint', ok: true, seconds: 1, data: { command: ['oxlint'], log: 'a.log' } },
    { step: 'tool_types', ok: true, seconds: 2, data: { command: ['tsc'], log: 'b.log' } },
  ]
  expect(text({ ...requireSteps(steps, 'TOOL_CHECKS_FAILED'), steps })).toBe(
    'ok    tool_lint  1 s\nok    tool_types  2 s\n2 of 2 steps passed; ok tool_lint, tool_types',
  )
})

it("verify's description names every policy step the profile turns on", () => {
  // Every policy on: the fixture's names, assets and scenarios, and doc budgets.
  const f = fixture()
  const profile = JSON.parse(readFileSync(join(f.ws.root, 'godot-dev.json'), 'utf8')) as {
    policies: Record<string, unknown>
  }
  profile.policies['docBudgets'] = { files: { 'README.md': 100 } }
  f.write('godot-dev.json', JSON.stringify(profile))
  const ctx = { ws: f.ws } as unknown as Context
  const description = defined(operations.get('verify')).description
  for (const { name } of policySteps(ctx))
    expect({ name, named: description.includes(name) }).toEqual({ name, named: true })
})
