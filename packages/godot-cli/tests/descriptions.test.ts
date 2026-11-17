import '../src/operations/index.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { renderUsage } from 'citty'
import { expect, test } from 'vitest'
import { z } from 'zod'

import { commandTree } from '../src/core/command.ts'
import { type Context, operations } from '../src/core/operations.ts'
import { policySteps } from '../src/operations/verify-policies.ts'
import { useFixtures } from './fixtures.ts'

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

test('each check operation says when to use it and describes every field', () => {
  for (const name of described) {
    const op = operations.get(name)!
    expect(op.description.length).toBeGreaterThan(60)
    const schema = z.toJSONSchema(op.schema) as {
      properties: Record<string, { description?: string }>
    }
    for (const [field, property] of Object.entries(schema.properties))
      expect({ name, field, described: (property.description ?? '') !== '' }).toEqual({
        name,
        field,
        described: true,
      })
  }
})

test("godot-dev help and catalog state what holds for every operation's call", async () => {
  const help = await renderUsage(commandTree())
  for (const text of [help, operations.get('catalog')!.description])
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

test('test says what gets a GUT test and how a failure names it', () => {
  const description = operations.get('test')!.description
  expect(description).toContain('A change to a core system gets a GUT test')
  expect(description).toContain('<file>.<function> with its assertion and line')
})

test("check tools warns that Fallow's fix removes an export no module uses yet", () => {
  expect(operations.get('check tools')!.description).toContain(
    "Fallow's fix removes unused exports: restore one you still mean to use",
  )
})

test('engine run says Godot writes the checkout itself, not a private copy', () => {
  const description = operations.get('engine run')!.description
  expect(description).toContain('Godot runs on the checkout itself, not a copy')
  expect(description).not.toContain('private copy')
})

test('a passing check tools prints one line a step', () => {
  const text = operations.get('check tools')!.text!
  expect(
    text([
      { step: 'tool_lint', ok: true, data: { command: ['oxlint'], log: 'a.log' } },
      { step: 'tool_types', ok: true, data: { command: ['tsc'], log: 'b.log' } },
    ]),
  ).toBe('ok    tool_lint\nok    tool_types')
})

test("verify's description names every policy step the profile turns on", () => {
  // Every policy on: the fixture's names, assets and scenarios, and doc budgets.
  const f = fixture()
  const profile = JSON.parse(readFileSync(join(f.ws.root, 'godot-dev.json'), 'utf8')) as {
    policies: Record<string, unknown>
  }
  profile.policies['docBudgets'] = { files: { 'README.md': 100 } }
  f.write('godot-dev.json', JSON.stringify(profile))
  const ctx = { ws: f.ws } as unknown as Context
  const description = operations.get('verify')!.description
  for (const { name } of policySteps(ctx))
    expect({ name, named: description.includes(name) }).toEqual({ name, named: true })
})
