// A test that fails and calls pending(): GUT's report gives it as pending alone, its Run Summary
// keeps the failure (#328).
import { expect, it } from 'vitest'

import { summaryFailures } from '../../src/game-tests/gut-summary.ts'
import { fileVerdict, parseJunit } from '../../src/game-tests/junit.ts'

const file = 'tests/figure_test.gd'

/** GUT's JUnit report (junit_xml_export.gd) of a test run's three tests, one each way. */
const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="GutTests" failures="1" tests="3" >
  <testsuite name="${file}" tests="3" failures="1" skipped="2" time="0.3" >
      <testcase name="test_holds" assertions="1" status="pass" classname="${file}" time="0.1" >
      </testcase>
      <testcase name="test_a_flat_stop_steps" assertions="1" status="pending" classname="${file}" time="0.1" >
      <skipped message="pending"><![CDATA[stairs come with #401]]></skipped></testcase>
      <testcase name="test_a_ramp_glides" assertions="0" status="pending" classname="${file}" time="0.1" >
      <skipped message="pending"><![CDATA[ramps come with #402]]></skipped></testcase>
  </testsuite>
</testsuites>`

/** GUT's output of the run (summary.gd): the test's own lines, then its Run Summary. */
const output = `res://${file}
* test_holds
* test_a_flat_stop_steps
    [Failed]:  a flat stop steps ([])
      at line 129
    [Pending]:  stairs come with #401
* test_a_ramp_glides
    [Pending]:  ramps come with #402
1/3 passed.

==============================================
= Run Summary
==============================================

res://${file}
- test_a_flat_stop_steps
    [Failed]:  a flat stop steps ([])
          at line 129
    [Pending]:  stairs come with #401
- test_a_ramp_glides
    [Pending]:  ramps come with #402

Totals
------
Scripts               1
Tests                 3
Passing Tests         1
Failing Tests         1
Risky/Pending         2
`

it('counts a test that failed and called pending() failed, with its name, assertion and line', () => {
  const verdict = fileVerdict(file, parseJunit(report, output), output)
  expect(verdict).toMatchObject({ ok: false, ran: 3, passed: 2 })
  expect(verdict.failures).toEqual([
    'figure_test.test_a_flat_stop_steps: a flat stop steps ([]) at line 129',
  ])
})

it('keeps a test that only called pending() unfailed', () => {
  const pendingOnly = output.replaceAll(/ {4}\[Failed\]:.*\n.*at line 129\n/gu, '')
  const verdict = fileVerdict(file, parseJunit(report, pendingOnly), pendingOnly)
  expect(verdict).toMatchObject({ ok: true, ran: 3, passed: 3, failures: [] })
})

it("reads each failing test's first failure under its suite, an inner class's too", () => {
  const inner = `= Run Summary\n\nres://${file}.Inner\n- test_x\n    [Failed]:  first\n          at line 3\n    [Failed]:  second\n          at line 4\n- test_w\n    [Failed]:  third\n- test_y\n    [Risky]:  Did not assert\n\nres://${file}\n- test_x\n    [Pending]:  later\n`
  expect([...summaryFailures(inner)]).toEqual([
    [`${file}.Inner.test_x`, 'first at line 3'],
    [`${file}.Inner.test_w`, 'third'],
  ])
  // Before the Run Summary, a test's output is not its verdict.
  expect(summaryFailures(output.slice(0, output.indexOf('= Run Summary'))).size).toBe(0)
})
