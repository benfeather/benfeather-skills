import { renderUsage } from 'citty'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { commandTree } from '../../src/core/command.ts'
import { operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { policySteps } from '../../src/verify/policies.ts'
import { rootContext } from '../support/admissions.ts'
import { useFixtures, defined } from '../support/fixtures.ts'

await loadOperations()

const fixture = useFixtures()

// The checks' operations, whose every field MCP clients discover by its description.
const described = [
  'format',
  'format comments',
  'check links',
  'check names',
  'check bare-load',
  'assets audit',
  'verify',
]

function isDescribed(property: Readonly<{ description?: string | undefined }>): boolean {
  return (property.description ?? '') !== ''
}

it('each check operation says when to use it and describes every field', () => {
  for (const name of described) {
    const op = defined(operations.get(name))
    expect(op.description.length).toBeGreaterThan(60)
    const schema = z
      .looseObject({
        properties: z.record(z.string(), z.looseObject({ description: z.string().optional() })),
      })
      .parse(z.toJSONSchema(op.schema))
    for (const [field, property] of Object.entries(schema.properties))
      expect({ name, field, described: isDescribed(property) }).toEqual({
        name,
        field,
        described: true,
      })
  }
})

it("godot-cli help states what holds for every operation's call", async () => {
  const text = await renderUsage(commandTree())
  for (const fact of [
    'Exit status: 0 when the operation succeeded, 1 when it failed, 2 when the command line was invalid',
    'an unknown flag fails before anything runs',
    '--json prints one result, {version, ok, operation, jobId, data, error}',
    '{code, message, details, retryable}',
    'waits 90 s for the checkout lease',
    'RESOURCE_BUSY',
    'in the order they asked',
    'godot-cli://workspace',
  ])
    expect(text).toContain(fact)
})

it('says what gets a GUT test and how a failure names it', () => {
  const description = defined(operations.get('test')).description
  expect(description).toContain("A change to a system's logic gets a GUT test")
  expect(description).toContain('<file>.<function> with its assertion and line')
})

it('engine run says Godot writes the checkout itself, not a private copy', () => {
  const description = defined(operations.get('engine run')).description
  expect(description).toContain('Godot runs on the checkout itself, not a copy')
  expect(description).not.toContain('private copy')
})

it("verify's description names every policy step the profile turns on", () => {
  // Every policy on: the fixture's names, assets and scenarios.
  const f = fixture()
  const ctx = rootContext(f.ws)
  const description = defined(operations.get('verify')).description
  for (const { name } of policySteps(ctx))
    expect({ name, named: description.includes(name) }).toEqual({ name, named: true })
})
