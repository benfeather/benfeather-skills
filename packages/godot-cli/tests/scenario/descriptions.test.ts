import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'
import { z } from 'zod'

import { projectConfigSchema } from '../../src/core/config.ts'
import { operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { softwareStallLimits } from '../../src/scenario/software-stall-limits.ts'
import { defined } from '../support/fixtures.ts'

await loadOperations()

it('the profile schema file is the source schema, and says what the role variable is for', () => {
  const file = JSON.parse(
    readFileSync(new URL('../../project.schema.json', import.meta.url), 'utf8'),
  ) as unknown
  const source = z
    .looseObject({
      properties: z.looseObject({
        scenarios: z.looseObject({
          properties: z.record(z.string(), z.looseObject({ description: z.string().optional() })),
        }),
      }),
    })
    .parse(z.toJSONSchema(projectConfigSchema, { io: 'input' }))
  expect(file).toEqual(source)
  expect(source.properties.scenarios.properties['roleEnvironment']?.description).toContain('role')
})

it("scenario run's description gives every part of a copy's verdict", () => {
  const description = defined(operations.get('scenario run')).description
  for (const part of ['startup', 'compile error', 'exit status', 'tally', 'through shutdown'])
    expect({ part, said: description.includes(part) }).toEqual({ part, said: true })
})

it("scenario run's description gives the driver's log lines a stall check and a step rest on", () => {
  const description = defined(operations.get('scenario run')).description
  const lines = [
    'Scenario: a hitch of <N> ms, at <T> s',
    'Scenario: PASS <check>',
    'Scenario: FAIL <check>',
    'Scenario: <what>, at <T> s',
  ]
  for (const part of lines)
    expect({ part, said: description.includes(part) }).toEqual({ part, said: true })
})

it("scenario run's --help says a recipe marked alone: false refuses --alone, and why", () => {
  const { schema } = defined(operations.get('scenario run'))
  const alone = z
    .looseObject({
      properties: z.looseObject({ alone: z.looseObject({ description: z.string() }) }),
    })
    .parse(z.toJSONSchema(schema, { io: 'input' }))
  for (const part of ['alone: false', 'SCENARIO_NEEDS_COPIES', 'wait for peers'])
    expect({ part, said: alone.properties.alone.description.includes(part) }).toEqual({
      part,
      said: true,
    })
})

it('scenario run and render run say a drawn run may queue past a shell timeout, so start it with job start', () => {
  for (const name of ['scenario run', 'render run']) {
    const { description } = defined(operations.get(name))
    for (const part of ['foreground', 'job start', 'job wait'])
      expect({ name, part, said: description.includes(part) }).toEqual({ name, part, said: true })
  }
})

it("scenario run's --render help says software suits small scenes only, and large levels need gpu", () => {
  const { schema } = defined(operations.get('scenario run'))
  const { render } = z
    .looseObject({
      properties: z.looseObject({ render: z.looseObject({ description: z.string() }) }),
    })
    .parse(z.toJSONSchema(schema, { io: 'input' })).properties
  for (const part of [
    'small scenes only',
    '--render gpu',
    `${softwareStallLimits.hitchMs / 1000} s`,
    `hitches of ${softwareStallLimits.countsMs / 1000} s or more`,
    `${softwareStallLimits.totalMs / 1000} s`,
  ])
    expect({ part, said: render.description.includes(part) }).toEqual({ part, said: true })
})
