import { expect, it } from 'vitest'

import { typesFailed } from '../../src/checks/types-failed.ts'

const script = 'game/limbs.gd'
const dependencyError =
  'Parse Error: The signal "posed" is declared but never used. (Warning treated as error.)'
const dependency = `game/figure_base.gd:17: ${dependencyError}`
const autoloadLog = [
  `SCRIPT ERROR: ${dependencyError}`,
  '   at: GDScript::reload (res://game/figure_base.gd:17)',
  'SCRIPT ERROR: Compile Error: Failed to compile depended scripts.',
  '   at: GDScript::reload (res://game/autoload.gd:0)',
]
const failed = `Failed to compile: res://${script}`

function failure(...lines: readonly string[]) {
  return typesFailed(
    { command: [], exitCode: 1, output: lines.join('\n'), timedOut: false, log: null },
    '',
    [script],
  )
}

it('leads with the checked mistyped constant when an autoload also fails', () => {
  const mistyped = `Mistyped const: res://${script}: LEGS holds elements that aren't its element type`
  const error = failure(...autoloadLog, mistyped, failed)

  expect(error.message).toContain(mistyped)
  expect(error.message).not.toContain(dependency)
  expect(error.details).toMatchObject({
    errors: [mistyped, failed],
    dependencyErrors: [dependency],
  })
})

it('leads with the checked compiler error and its line number', () => {
  const parseError = 'Parse Error: Cannot assign a value of type Array to PackedStringArray.'
  const locatedError = `${script}:5: ${parseError}`
  const error = failure(
    ...autoloadLog,
    `SCRIPT ERROR: ${parseError}`,
    `   at: GDScript::reload (res://${script}:5)`,
    failed,
  )

  expect(error.message).toContain(locatedError)
  expect(error.message).not.toContain(dependency)
  expect(error.details).toMatchObject({
    errors: [locatedError, failed],
    dependencyErrors: [dependency],
  })
})

it('keeps the dependency root cause when the checked script only reports a failure to compile', () => {
  const error = failure(...autoloadLog, failed)

  expect(error.message).toContain(dependency)
  expect(error.details).toMatchObject({ errors: [dependency, failed] })
  expect(error.details).not.toHaveProperty('dependencyErrors')
})

it('surfaces a failure to compile when the engine gives no located diagnostics', () => {
  const error = failure(failed)

  expect(error.message).toContain(failed)
  expect(error.details).toMatchObject({ errors: [failed] })
})
