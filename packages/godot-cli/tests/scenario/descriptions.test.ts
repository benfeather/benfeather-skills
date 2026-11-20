import '../../src/registry.ts'
import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'
import { z } from 'zod'

import { projectConfigSchema } from '../../src/core/config.ts'
import { operations } from '../../src/core/operations.ts'
import { defined } from '../support/fixtures.ts'

it('the profile schema file is the source schema, and says what the role variable is for', () => {
  const file = JSON.parse(
    readFileSync(new URL('../../project.schema.json', import.meta.url), 'utf8'),
  ) as unknown
  const source = z.toJSONSchema(projectConfigSchema, { io: 'input' }) as unknown as {
    properties: { scenarios: { properties: Record<string, { description?: string }> } }
  }
  expect(file).toEqual(source)
  expect(source.properties.scenarios.properties['roleEnvironment']?.description).toContain('role')
})

it("scenario run's description gives every part of a copy's verdict", () => {
  const description = defined(operations.get('scenario run')).description
  for (const part of ['startup', 'compile error', 'exit status', 'tally', 'through shutdown'])
    expect({ part, said: description.includes(part) }).toEqual({ part, said: true })
})

it("scenario run's --help says a recipe marked alone: false refuses --alone, and why", () => {
  const { schema } = defined(operations.get('scenario run'))
  const alone = z.toJSONSchema(schema, { io: 'input' }) as unknown as {
    properties: { alone: { description: string } }
  }
  for (const part of ['alone: false', 'SCENARIO_NEEDS_COPIES', 'wait for peers'])
    expect({ part, said: alone.properties.alone.description.includes(part) }).toEqual({
      part,
      said: true,
    })
})
