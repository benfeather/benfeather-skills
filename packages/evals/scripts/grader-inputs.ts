#!/usr/bin/env bun
// Prints the grader's whole input for every cross-condition pair of a fixture's recorded runs,
// one JSON line each: `{a, b, input}`, A and B being run folders' names. It judges nothing and
// costs nothing. `evals/scripts/blinding_audit.py --inputs` reads it.
//
//   bun packages/evals/scripts/grader-inputs.ts <fixture> <runs>/<fixture's name>
import { crossPairInputs } from '../src/cohort-pairs.ts'
import { labelsOf } from '../src/grade-fixture.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { machine } from '../src/machine.ts'
import { readRuns } from '../src/read-runs.ts'

const [fixtureDir, runsDir] = process.argv.slice(2)
if (fixtureDir === undefined || runsDir === undefined) {
  process.stderr.write("usage: grader-inputs.ts <fixture> <the fixture's runs>\n")
  process.exit(2)
}
const [fixture, runs] = await Promise.all([
  loadFixture(fixtureDir, machine.exec),
  readRuns(runsDir),
])
const pairs = await crossPairInputs(runs, { fixture, labels: labelsOf(runs), orders: 'one' })
process.stdout.write(pairs.map((pair) => `${JSON.stringify(pair)}\n`).join(''))
